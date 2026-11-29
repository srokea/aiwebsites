"""Zdalne sterowanie kliperem z telefonu / Maca przez ntfy.

Komputer nasluchuje tematu `<NTFY_TOPIC>-cmd` (dlugie polaczenie strumieniowe) i wykonuje
proste komendy tekstowe: start, stop, status, wylacz, uspij, anuluj. Odpowiedzi leca na
glowny temat `<NTFY_TOPIC>` (ten sam, na ktorym przychodza klipy).

Kto zna temat, steruje komputerem, wiec NTFY_TOPIC musi zostac tajny.
"""
from __future__ import annotations

import json
import logging
import os
import re
import signal
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta

import requests

from . import approve, config

log = logging.getLogger(__name__)

STOP_GRACE_S = 60.0              # tyle czekamy na grzeczne zatrzymanie sesji, potem kill
SHUTDOWN_DELAY_S = 120
TICK_S = 5.0
MAX_BACKOFF_S = 60.0
READ_TIMEOUT_S = 90.0            # ntfy wysyla keepalive co ok. 45 s

_ALIASES = {
    "start": "start", "uruchom": "start", "odpal": "start", "wlacz": "start",
    "stop": "stop", "zatrzymaj": "stop", "koniec": "stop",
    "status": "status",
    "wylacz": "shutdown", "shutdown": "shutdown",
    "anuluj": "cancel", "cancel": "cancel",
    "uspij": "sleep", "sleep": "sleep",
}
_CHANNEL_RE = re.compile(r"^[a-z0-9_]{2,25}$")
_TIME_RE = re.compile(r"^(\d{1,2}):(\d{2})$")

HELP = ("Komendy: start [kanaly] [do HH:MM] [auto], stop, status, "
        "wylacz (shutdown), uspij (sleep), anuluj (cancel).")


@dataclass
class Command:
    kind: str                                    # start|stop|status|shutdown|cancel|sleep
    channels: list[str] = field(default_factory=list)
    until: datetime | None = None
    auto: bool = False


class CommandError(ValueError):
    """Komenda rozpoznana, ale z blednymi argumentami (tekst trafia do odpowiedzi)."""


def next_occurrence(hhmm: str, now: datetime) -> datetime:
    """Najblizsza przyszla godzina HH:MM (czas lokalny)."""
    m = _TIME_RE.match(hhmm)
    if not m or int(m.group(1)) > 23 or int(m.group(2)) > 59:
        raise CommandError(f"Zla godzina '{hhmm}', podaj HH:MM, np. 03:00.")
    t = now.replace(hour=int(m.group(1)), minute=int(m.group(2)), second=0, microsecond=0)
    if t <= now:
        t += timedelta(days=1)
    return t


def parse_command(text: str, now: datetime | None = None) -> Command | None:
    """None = nieznana komenda. CommandError = znana komenda ze zlymi argumentami."""
    now = now or datetime.now()
    words = (text or "").lower().replace(",", " ").split()
    if not words or words[0] not in _ALIASES:
        return None
    cmd = Command(kind=_ALIASES[words[0]])
    if cmd.kind != "start":
        return cmd
    rest = words[1:]
    i = 0
    while i < len(rest):
        w = rest[i]
        if w in ("do", "until"):
            if i + 1 >= len(rest):
                raise CommandError("Po 'do' podaj godzine HH:MM.")
            cmd.until = next_occurrence(rest[i + 1], now)
            i += 2
            continue
        if w == "auto":
            cmd.auto = True
        elif _CHANNEL_RE.match(w):
            if w not in cmd.channels:
                cmd.channels.append(w)
        else:
            raise CommandError(f"Nie rozumiem '{w}'. {HELP}")
        i += 1
    if not cmd.channels:
        cmd.channels = config.default_channels()
    return cmd


def python_exe() -> str:
    venv = config.ROOT / ".venv" / "Scripts" / "python.exe"
    return str(venv) if venv.exists() else sys.executable


def clip_stats() -> tuple[int, list[str]]:
    """(ile klipow dzis, tytuly 3 ostatnich)."""
    from . import tracker

    conn = tracker.connect()
    try:
        n = conn.execute("SELECT COUNT(*) FROM clips WHERE date(created_at, 'localtime') "
                         "= date('now', 'localtime')").fetchone()[0]
        titles = [r["title"] or "(bez tytulu)" for r in
                  conn.execute("SELECT title FROM clips ORDER BY id DESC LIMIT 3")]
    finally:
        conn.close()
    return int(n), titles


class RemoteAgent:
    def __init__(self, *, run_async: bool = True) -> None:
        self.started_at = time.time()
        self._run_async = run_async
        self._stop_evt = threading.Event()
        self._lock = threading.RLock()
        self._proc: subprocess.Popen | None = None
        self._log_fh = None
        self._channels: list[str] = []
        self._since: datetime | None = None
        self._until: datetime | None = None
        self._seen: set[str] = set()

    # --- odpowiedzi ----------------------------------------------------------

    def reply(self, message: str) -> None:
        try:
            approve.notify("Kliper", message, priority=3)
        except (requests.RequestException, approve.NtfyConfigError):
            log.warning("Nie udalo sie wyslac odpowiedzi: %s", message, exc_info=True)

    def _background(self, fn) -> None:
        if not self._run_async:
            fn()
            return
        threading.Thread(target=fn, name="clipper-remote-cmd", daemon=True).start()

    # --- komendy -------------------------------------------------------------

    def running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def handle(self, text: str, now: datetime | None = None) -> None:
        log.info("Komenda zdalna: %.100r", text)
        try:
            cmd = parse_command(text, now)
        except CommandError as e:
            self.reply(str(e))
            return
        if cmd is None:
            self.reply(f"Nie znam komendy. {HELP}")
            return
        if cmd.kind == "start":
            self._start(cmd)
        elif cmd.kind == "status":
            self._status()
        elif cmd.kind == "stop":
            self._background(lambda: self._stop_cmd())
        elif cmd.kind == "shutdown":
            self._background(lambda: self._power(["shutdown", "/s", "/t", str(SHUTDOWN_DELAY_S)],
                                                 "Wylaczam komputer za 2 minuty. 'anuluj' przerywa."))
        elif cmd.kind == "sleep":
            self._background(lambda: self._power(["rundll32.exe", "powrprof.dll,SetSuspendState", "0,1,0"],
                                                 "Usypiam komputer."))
        elif cmd.kind == "cancel":
            self._cancel()

    def _start(self, cmd: Command) -> None:
        with self._lock:
            if self.running():
                self.reply(f"Sesja juz dziala ({', '.join(self._channels)}). Najpierw 'stop'.")
                return
            args = [python_exe(), "-m", "clipper.cli", "live", *cmd.channels]
            if cmd.auto:
                args.append("--auto-publish")
            logs = config.subdir("logs")
            out = logs / f"live_{datetime.now():%Y-%m-%d}.out"
            kwargs: dict = {}
            if os.name == "nt":
                kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
            try:
                self._log_fh = open(out, "ab")
                self._proc = subprocess.Popen(args, cwd=str(config.ROOT), stdout=self._log_fh,
                                              stderr=subprocess.STDOUT, **kwargs)
            except OSError as e:
                log.exception("Nie udalo sie uruchomic sesji")
                self._close_log()
                self.reply(f"Nie udalo sie uruchomic sesji: {e}")
                return
            self._channels = list(cmd.channels)
            self._since = datetime.now()
            self._until = cmd.until
            log.info("Sesja live uruchomiona: %s (pid %s)", args, self._proc.pid)
        msg = f"Start: {', '.join(cmd.channels)}"
        msg += f", do {cmd.until:%H:%M}" if cmd.until else ", bez limitu czasu"
        msg += ", auto-upload wlaczony." if cmd.auto else "."
        self.reply(msg)

    def _status(self) -> None:
        try:
            n, titles = clip_stats()
            clips = f"Klipow dzis: {n}." + (" Ostatnie: " + "; ".join(titles) if titles else "")
        except Exception:
            log.exception("Nie moge odczytac statystyk klipow")
            clips = "Nie moge odczytac klipow z bazy."
        if self.running():
            lim = f", do {self._until:%H:%M}" if self._until else ""
            head = f"Sesja dziala: {', '.join(self._channels)} od {self._since:%H:%M}{lim}."
        else:
            head = "Sesja nie dziala."
        self.reply(f"{head} {clips}")

    def _close_log(self) -> None:
        if self._log_fh is not None:
            try:
                self._log_fh.close()
            except OSError:
                log.warning("Nie moge zamknac logu sesji", exc_info=True)
            self._log_fh = None

    def stop_session(self) -> bool:
        """Zatrzymuje sesje (CTRL_BREAK, po STOP_GRACE_S kill). True, jesli cos dzialalo."""
        with self._lock:
            proc = self._proc
            if proc is None or proc.poll() is not None:
                self._proc = None
                self._close_log()
                return False
        try:
            if os.name == "nt":
                proc.send_signal(signal.CTRL_BREAK_EVENT)
            else:
                proc.send_signal(signal.SIGINT)
        except (OSError, ValueError):
            log.warning("Nie udalo sie wyslac sygnalu stop, koncze proces", exc_info=True)
            proc.terminate()
        try:
            proc.wait(timeout=STOP_GRACE_S)
        except subprocess.TimeoutExpired:
            log.warning("Sesja nie zakonczyla sie w %.0f s, zabijam proces", STOP_GRACE_S)
            proc.kill()
            proc.wait()
        with self._lock:
            self._proc = None
            self._until = None
            self._close_log()
        return True

    def _stop_cmd(self) -> None:
        self.reply("Sesja zatrzymana." if self.stop_session() else "Sesja nie dzialala.")

    def _power(self, command: list[str], message: str) -> None:
        was = self.stop_session()
        try:
            r = subprocess.run(command, check=False)
        except OSError as e:
            log.exception("Komenda zasilania nie ruszyla")
            self.reply(f"Nie udalo sie: {e}")
            return
        if r.returncode != 0:
            self.reply(f"Komenda zasilania zwrocila kod {r.returncode}.")
            return
        self.reply(("Sesja zatrzymana. " if was else "") + message)

    def _cancel(self) -> None:
        try:
            r = subprocess.run(["shutdown", "/a"], check=False)
        except OSError as e:
            log.exception("shutdown /a nie ruszyl")
            self.reply(f"Nie udalo sie anulowac: {e}")
            return
        self.reply("Wylaczanie anulowane." if r.returncode == 0
                   else "Nie ma czego anulowac (wylaczanie nie jest zaplanowane).")

    # --- pilnowanie dzialajacej sesji -----------------------------------------

    def tick(self, now: datetime | None = None) -> None:
        now = now or datetime.now()
        with self._lock:
            proc, until = self._proc, self._until
        if proc is None:
            return
        code = proc.poll()
        if code is not None:
            with self._lock:
                self._proc = None
                self._until = None
                self._close_log()
            self.reply(f"Sesja zakonczyla sie (kod {code}).")
        elif until is not None and now >= until:
            self._until = None
            self._background(lambda: (self.stop_session(), self.reply("Koniec czasu, sesja zatrzymana.")))

    def _monitor(self) -> None:
        while not self._stop_evt.wait(TICK_S):
            try:
                self.tick()
            except Exception:
                log.exception("Blad w pilnowaniu sesji")

    # --- strumien ntfy ----------------------------------------------------------

    def handle_line(self, line: str) -> None:
        """Jedna linia strumienia JSON z ntfy."""
        line = line.strip()
        if not line:
            return
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            log.warning("ntfy: nieczytelna linia: %.120r", line)
            return
        if not isinstance(msg, dict) or msg.get("event") != "message":
            return                                        # open / keepalive / inne
        mid = str(msg.get("id", ""))
        if mid and mid in self._seen:
            return
        if mid:
            self._seen.add(mid)
        if float(msg.get("time", 0)) < self.started_at - 1:
            return                                        # stara komenda, nie powtarzamy
        self.handle(str(msg.get("message", "")))

    def _stream_once(self) -> None:
        url = f"{approve._base()}/{approve._topic()}-cmd/json"
        with requests.get(url, params={"since": str(int(self.started_at))}, stream=True,
                          timeout=(10, READ_TIMEOUT_S)) as resp:
            resp.raise_for_status()
            self._backoff = 2.0                            # polaczenie dziala
            log.info("Nasluchuje komend na temacie -cmd")
            for raw in resp.iter_lines(decode_unicode=True):
                if self._stop_evt.is_set():
                    return
                if raw:
                    self.handle_line(raw)

    def run(self) -> None:
        approve._topic()                                   # NtfyConfigError od razu, nie po godzinie
        threading.Thread(target=self._monitor, name="clipper-remote-monitor", daemon=True).start()
        self._backoff = 2.0
        log.info("Zdalne sterowanie wystartowalo")
        while not self._stop_evt.is_set():
            try:
                self._stream_once()
                log.warning("Strumien ntfy zamkniety, lacze ponownie")
            except requests.RequestException as e:
                log.warning("Strumien ntfy padl (%s), ponowie za %.0f s", e, self._backoff)
            if self._stop_evt.wait(self._backoff):
                break
            self._backoff = min(self._backoff * 2, MAX_BACKOFF_S)

    def close(self) -> None:
        self._stop_evt.set()
