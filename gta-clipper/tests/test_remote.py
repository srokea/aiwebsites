import json
import subprocess
from datetime import datetime

import pytest

from clipper import config, remote
from clipper.remote import CommandError, RemoteAgent, parse_command

NOW = datetime(2026, 11, 17, 22, 0)


@pytest.fixture(autouse=True)
def _defaults(monkeypatch):
    monkeypatch.setattr(config, "default_channels", lambda: ["lysium"])


class FakeProc:
    def __init__(self):
        self.pid = 4242
        self.code = None
        self.hangs = False
        self.signals = []
        self.killed = False

    def poll(self):
        return self.code

    def send_signal(self, sig):
        self.signals.append(sig)
        if not self.hangs:
            self.code = 0

    def terminate(self):
        self.code = 1

    def kill(self):
        self.killed = True
        self.code = -9

    def wait(self, timeout=None):
        if self.code is None:
            raise subprocess.TimeoutExpired("x", timeout)
        return self.code


@pytest.fixture
def env(monkeypatch, tmp_path):
    notes, popens, runs = [], [], []
    monkeypatch.setattr(config, "subdir", lambda name: tmp_path)
    monkeypatch.setattr(remote.approve, "notify",
                        lambda title, message, priority=3: notes.append((title, message, priority)) or "id")

    def popen(args, **kw):
        p = FakeProc()
        popens.append((args, kw, p))
        return p

    def run(cmd, **kw):
        runs.append(cmd)
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(remote.subprocess, "Popen", popen)
    monkeypatch.setattr(remote.subprocess, "run", run)
    monkeypatch.setattr(remote, "clip_stats", lambda: (3, ["A", "B", "C"]))
    agent = RemoteAgent(run_async=False)
    return agent, notes, popens, runs


# --- parsowanie -------------------------------------------------------------

def test_parse_start_full():
    c = parse_command("Start lysium deansocool do 03:00 auto", NOW)
    assert c.kind == "start" and c.channels == ["lysium", "deansocool"] and c.auto
    assert c.until == datetime(2026, 11, 18, 3, 0)


def test_parse_until_same_day_and_past():
    assert parse_command("start do 23:30", NOW).until == datetime(2026, 11, 17, 23, 30)
    assert parse_command("start do 22:00", NOW).until == datetime(2026, 11, 18, 22, 0)


def test_parse_default_channels_and_aliases():
    assert parse_command("odpal", NOW).channels == ["lysium"]
    assert parse_command("WYLACZ", NOW).kind == "shutdown"
    assert parse_command("shutdown", NOW).kind == "shutdown"
    assert parse_command("anuluj", NOW).kind == "cancel"
    assert parse_command("cancel", NOW).kind == "cancel"
    assert parse_command("uspij", NOW).kind == "sleep"
    assert parse_command("sleep", NOW).kind == "sleep"
    assert parse_command("zatrzymaj", NOW).kind == "stop"
    assert parse_command("pizza", NOW) is None


def test_parse_errors():
    with pytest.raises(CommandError):
        parse_command("start do 25:99", NOW)
    with pytest.raises(CommandError):
        parse_command("start do", NOW)
    with pytest.raises(CommandError):
        parse_command("start $$$", NOW)


# --- wykonanie ----------------------------------------------------------------

def test_start_spawns_child_and_refuses_second(env):
    agent, notes, popens, _ = env
    agent.handle("start lysium auto do 03:00")
    assert len(popens) == 1
    args, kw, _ = popens[0]
    assert args[1:] == ["-m", "clipper.cli", "live", "lysium", "--auto-publish"]
    assert kw["creationflags"] == subprocess.CREATE_NEW_PROCESS_GROUP
    assert "Start: lysium" in notes[-1][1] and notes[-1][0] == "Kliper" and notes[-1][2] == 3
    agent.handle("start formal")
    assert len(popens) == 1
    assert "juz dziala" in notes[-1][1]


def test_status(env):
    agent, notes, *_ = env
    agent.handle("status")
    assert "nie dziala" in notes[-1][1] and "Klipow dzis: 3" in notes[-1][1]
    agent.handle("start lysium")
    agent.handle("status")
    assert "Sesja dziala: lysium" in notes[-1][1] and "A; B; C" in notes[-1][1]


def test_stop_graceful(env):
    agent, notes, popens, _ = env
    agent.handle("start lysium")
    agent.handle("stop")
    proc = popens[0][2]
    assert len(proc.signals) == 1 and not proc.killed
    assert not agent.running() and "zatrzymana" in notes[-1][1]
    agent.handle("stop")
    assert "nie dzialala" in notes[-1][1]


def test_stop_kills_after_timeout(env, monkeypatch):
    agent, notes, popens, _ = env
    monkeypatch.setattr(remote, "STOP_GRACE_S", 0.01)
    agent.handle("start lysium")
    popens[0][2].hangs = True
    agent.handle("stop")
    assert popens[0][2].killed and not agent.running()


def test_shutdown_stops_session_first_then_powers_off(env, monkeypatch):
    agent, notes, popens, runs = env
    order = []
    agent.handle("start lysium")
    proc = popens[0][2]
    orig = proc.send_signal

    def send(sig):
        order.append("stop")
        orig(sig)

    proc.send_signal = send

    def run(cmd, **kw):
        order.append(cmd[0])
        runs.append(cmd)
        return subprocess.CompletedProcess(cmd, 0)

    monkeypatch.setattr(remote.subprocess, "run", run)
    agent.handle("wylacz")
    assert order == ["stop", "shutdown"]
    assert runs[-1] == ["shutdown", "/s", "/t", "120"]
    agent.handle("anuluj")
    assert runs[-1] == ["shutdown", "/a"]


def test_sleep_command(env):
    agent, notes, _, runs = env
    agent.handle("uspij")
    assert runs[-1][0] == "rundll32.exe" and "SetSuspendState" in runs[-1][1]


def test_unknown_command_lists_commands(env):
    agent, notes, *_ = env
    agent.handle("tancz")
    assert "Komendy:" in notes[-1][1] and "status" in notes[-1][1]


def test_tick_stops_at_deadline_and_reports_exit(env):
    agent, notes, popens, _ = env
    agent.handle("start lysium")
    agent._until = datetime(2026, 11, 17, 23, 0)
    agent.tick(datetime(2026, 11, 17, 22, 59))
    assert agent.running()
    agent.tick(datetime(2026, 11, 17, 23, 0))
    assert not agent.running() and "Koniec czasu" in notes[-1][1]
    agent.handle("start lysium")
    popens[1][2].code = 3
    agent.tick()
    assert "kod 3" in notes[-1][1]


# --- strumien ----------------------------------------------------------------

def _line(text, t, mid="1", event="message"):
    return json.dumps({"id": mid, "time": t, "event": event, "message": text})


def test_ignores_old_events_keepalive_and_duplicates(env):
    agent, notes, *_ = env
    agent.started_at = 1000.0
    agent.handle_line(_line("status", 900, "old"))
    agent.handle_line(_line("", 1100, "k", event="keepalive"))
    agent.handle_line(_line("", 1100, "o", event="open"))
    agent.handle_line("not json")
    assert notes == []
    agent.handle_line(_line("status", 1100, "new"))
    agent.handle_line(_line("status", 1100, "new"))
    assert len(notes) == 1
