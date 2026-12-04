"""Rolki z Instagrama -> lokalne pakiety do oceny przez Claude'a.

Wszystko ciezkie dzieje sie lokalnie (yt-dlp, faster-whisper na GPU, ffmpeg, OCR),
Claude czyta tylko gotowy digest.md (tekst) i ewentualnie sheet.jpg (siatka klatek).

Uzycie:
  python scripts/reels.py prepare --export <saved_collections.json> [--collection "Nazwa"] [--limit 30]
  python scripts/reels.py prepare --urls reels/linki.txt [--limit 30]
  python scripts/reels.py collections --export <saved_collections.json>   # lista kolekcji w eksporcie
  python scripts/reels.py status

Ciasteczka: reels/secrets/cookies.txt (format Netscape) albo --cookies-from-browser chrome.
Wynik: reels/_work/<id>/{digest.md, sheet.jpg, meta.json} + reels/_work/index.json
"""
from __future__ import annotations

import argparse
import json
import random
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "reels"
WORK = ROOT / "_work"
COOKIES = ROOT / "secrets" / "cookies.txt"
INDEX = WORK / "index.json"

URL_RE = re.compile(r"https?://(?:www\.)?instagram\.com/(?:[\w.]+/)?(?:reel|reels|p|tv)/([\w-]+)")


# ---------- lista linkow ----------

def _walk(obj, cb, ctx):
    """Przechodzi po JSON-ie eksportu; ctx['coll'] = biezaca kolekcja."""
    if isinstance(obj, dict):
        if obj.get("title") == "Collection":
            name = (obj.get("string_map_data", {}).get("Name", {}) or {}).get("value")
            if name:
                ctx["coll"] = name
        for k, v in obj.items():
            if k == "href" and isinstance(v, str):
                cb(v, ctx.get("coll"))
            else:
                _walk(v, cb, ctx)
    elif isinstance(obj, list):
        for v in obj:
            _walk(v, cb, ctx)


def urls_from_export(path: Path) -> list[tuple[str, str | None]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    out: list[tuple[str, str | None]] = []
    _walk(data, lambda href, coll: URL_RE.search(href) and out.append((href, coll)), {})
    return out


def urls_from_file(path: Path) -> list[tuple[str, str | None]]:
    return [(m.group(0), None) for m in URL_RE.finditer(path.read_text(encoding="utf-8"))]


def dedupe(items):
    seen, out = set(), []
    for url, coll in items:
        rid = URL_RE.search(url).group(1)
        if rid not in seen:
            seen.add(rid)
            out.append((rid, f"https://www.instagram.com/reel/{rid}/", coll))
    return out


# ---------- index ----------

def load_index() -> dict:
    return json.loads(INDEX.read_text(encoding="utf-8")) if INDEX.exists() else {}


def save_index(idx: dict):
    WORK.mkdir(parents=True, exist_ok=True)
    INDEX.write_text(json.dumps(idx, ensure_ascii=False, indent=1), encoding="utf-8")


# ---------- kroki ----------

def run(cmd: list[str], **kw) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", **kw)


def download(rid: str, url: str, d: Path, browser: str | None) -> Path:
    vids = [p for p in d.glob("video.*") if p.suffix != ".json"]  # video.info.json zostaje po --keep-video=off
    if vids:
        return vids[0]
    cmd = ["yt-dlp", "-q", "--no-warnings", "--write-info-json", "--no-playlist",
           "-f", "b[height<=1080]/b", "-o", str(d / "video.%(ext)s"), url]
    if browser:
        cmd[1:1] = ["--cookies-from-browser", browser]
    elif COOKIES.exists():
        cmd[1:1] = ["--cookies", str(COOKIES)]
    r = run(cmd)
    vids = [p for p in d.glob("video.*") if p.suffix != ".json"]
    if r.returncode != 0 or not vids:
        raise RuntimeError(f"yt-dlp: {(r.stderr or r.stdout).strip()[-400:]}")
    return vids[0]


_WHISPER = None


def _add_cuda_dll_dirs():
    """Windows: ctranslate2 potrzebuje cuBLAS/cuDNN z paczek pip nvidia-* (jak w gta-clipper)."""
    import importlib.util
    import os
    if os.name != "nt":
        return
    nv = importlib.util.find_spec("nvidia")
    for base in (nv.submodule_search_locations or []) if nv else []:
        for d in Path(base).glob("*/bin"):
            os.add_dll_directory(str(d))
            os.environ["PATH"] = str(d) + os.pathsep + os.environ.get("PATH", "")


def _load_whisper(cpu: bool = False):
    global _WHISPER
    from faster_whisper import WhisperModel
    if cpu:
        _WHISPER = WhisperModel("small", device="cpu", compute_type="int8")
    else:
        _add_cuda_dll_dirs()
        _WHISPER = WhisperModel("large-v3-turbo", device="cuda", compute_type="float16")


def _load_audio(video: Path):
    """Audio przez ffmpeg (16 kHz mono float32), bez PyAV: faster-whisper 1.2 wywoluje
    av.open(metadata_errors=...), czego nowe PyAV (>=16) juz nie ma."""
    import numpy as np
    out = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(video), "-vn", "-ac", "1",
         "-ar", "16000", "-f", "f32le", "-"],
        capture_output=True,
    )
    if out.returncode != 0 or not out.stdout:
        raise RuntimeError("brak sciezki audio" if not out.stderr else out.stderr.decode(errors="ignore").strip())
    return np.frombuffer(out.stdout, dtype=np.float32)


def transcribe(video: Path) -> tuple[str, str]:
    try:
        audio = _load_audio(video)
    except Exception as e:
        return f"(brak audio: {str(e)[:80]})", "-"
    if _WHISPER is None:
        try:
            _load_whisper()
        except Exception as e:
            print(f"  (whisper na CPU: {str(e)[:120]})", file=sys.stderr)
            _load_whisper(cpu=True)
    try:
        segs, info = _WHISPER.transcribe(audio, vad_filter=True, beam_size=5)
        segs = list(segs)
    except Exception as e:
        msg = str(e)
        if any(k in msg.lower() for k in ("cublas", "cudnn", "cuda")):  # GPU padlo w trakcie -> CPU
            print(f"  (whisper na CPU: {msg[:120]})", file=sys.stderr)
            _load_whisper(cpu=True)
            segs, info = _WHISPER.transcribe(audio, vad_filter=True, beam_size=5)
            segs = list(segs)
        else:  # np. rolka bez sciezki audio
            return f"(brak audio: {msg[:80]})", "-"
    lines = [f"[{int(s.start)//60}:{int(s.start)%60:02d}] {s.text.strip()}" for s in segs]
    return "\n".join(lines), info.language


def duration(video: Path) -> float:
    r = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(video)])
    try:
        return float(r.stdout.strip())
    except ValueError:
        return 0.0


def _thumb(img) -> list[int]:
    img = img.convert("L").resize((32, 32))
    return list(img.get_flattened_data() if hasattr(img, "get_flattened_data") else img.getdata())


def _differs(a: list[int], b: list[int], thr: float = 10.0) -> bool:
    """Srednia roznica jasnosci 32x32 - prosto i odporne na jednolite tla."""
    return sum(abs(x - y) for x, y in zip(a, b)) / len(a) > thr


def frames(video: Path, d: Path, n_max: int) -> list[Path]:
    """Klatki przy zmianach sceny + co 2 s jako kandydaci, potem odrzucenie duplikatow."""
    from PIL import Image
    fd = d / "frames"
    if fd.exists():
        for p in fd.glob("*.jpg"):
            p.unlink()
    fd.mkdir(exist_ok=True)
    run(["ffmpeg", "-v", "error", "-i", str(video), "-vf",
         "select='gt(scene,0.25)+not(mod(n,60))',scale=720:-2", "-fps_mode", "vfr",
         "-q:v", "3", str(fd / "f%04d.jpg")])
    cands = sorted(fd.glob("*.jpg"))
    if not cands:  # awaryjnie: 1 klatka/s
        run(["ffmpeg", "-v", "error", "-i", str(video), "-vf", "fps=1,scale=720:-2",
             "-q:v", "3", str(fd / "f%04d.jpg")])
        cands = sorted(fd.glob("*.jpg"))
    kept, thumbs = [], []
    for p in cands:
        t = _thumb(Image.open(p))
        if all(_differs(t, o) for o in thumbs):
            kept.append(p)
            thumbs.append(t)
    if len(kept) > n_max:  # rownomiernie po czasie
        step = len(kept) / n_max
        kept = [kept[int(i * step)] for i in range(n_max)]
    return kept


def contact_sheet(imgs: list[Path], out: Path, long_edge: int = 1500):
    """Siatka 3 kolumny, dluzszy bok ~1500 px (tyle Claude widzi bez skalowania)."""
    from PIL import Image, ImageDraw
    if not imgs:
        return
    ims = [Image.open(p).convert("RGB") for p in imgs]
    cols = min(3, len(ims))
    rows = (len(ims) + cols - 1) // cols
    w, h = ims[0].size
    sheet = Image.new("RGB", (cols * w, rows * h), "white")
    dr = ImageDraw.Draw(sheet)
    for i, im in enumerate(ims):
        x, y = (i % cols) * w, (i // cols) * h
        sheet.paste(im.resize((w, h)), (x, y))
        dr.rectangle([x, y, x + 34, y + 30], fill="black")
        dr.text((x + 8, y + 6), str(i + 1), fill="white")
    scale = long_edge / max(sheet.size)
    if scale < 1:
        sheet = sheet.resize((int(sheet.width * scale), int(sheet.height * scale)))
    sheet.save(out, quality=82)


_OCR = None


def ocr(imgs: list[Path]) -> str:
    global _OCR
    try:
        if _OCR is None:
            from rapidocr_onnxruntime import RapidOCR
            _OCR = RapidOCR()
    except ImportError:
        return "(OCR niedostepny: pip install rapidocr_onnxruntime)"
    seen, out = set(), []
    for i, p in enumerate(imgs, 1):
        res, _ = _OCR(str(p))
        lines = [t for _, t, conf in (res or []) if float(conf) > 0.6 and len(t.strip()) > 2]
        new = [t for t in lines if t.lower() not in seen]
        seen.update(t.lower() for t in new)
        if new:
            out.append(f"[klatka {i}] " + " | ".join(new))
    return "\n".join(out)


def build_digest(rid: str, url: str, coll: str | None, d: Path, transcript: str, lang: str,
                 ocr_text: str, n_frames: int, dur: float) -> str:
    info = {}
    for p in d.glob("*.info.json"):
        info = json.loads(p.read_text(encoding="utf-8"))
    caption = (info.get("description") or "").strip()
    if len(caption) > 1500:
        caption = caption[:1500] + " [...]"
    author = info.get("uploader") or info.get("channel") or "?"
    return f"""# {rid}
- link: {url}
- autor: {author}
- kolekcja: {coll or '-'}
- dlugosc: {int(dur)} s, jezyk mowy: {lang}, klatek w sheet.jpg: {n_frames}

## Opis
{caption or '(brak)'}

## Transkrypcja
{transcript or '(brak mowy)'}

## Tekst z ekranu (OCR)
{ocr_text or '(brak)'}
"""


def process(rid, url, coll, args) -> dict:
    d = WORK / rid
    d.mkdir(parents=True, exist_ok=True)
    video = download(rid, url, d, args.cookies_from_browser)
    dur = duration(video)
    transcript, lang = transcribe(video)
    fr = frames(video, d, args.frames)
    contact_sheet(fr, d / "sheet.jpg")
    ocr_text = ocr(fr)
    (d / "digest.md").write_text(
        build_digest(rid, url, coll, d, transcript, lang, ocr_text, len(fr), dur), encoding="utf-8")
    if not args.keep_video:
        video.unlink(missing_ok=True)
    return {"url": url, "collection": coll, "status": "ready", "duration": int(dur)}


# ---------- komendy ----------

def cmd_collections(args):
    items = urls_from_export(Path(args.export))
    counts: dict = {}
    for _, c in items:
        counts[c] = counts.get(c, 0) + 1
    for c, n in sorted(counts.items(), key=lambda x: -x[1]):
        print(f"{n:5d}  {c or '(bez kolekcji)'}")


def cmd_prepare(args):
    if args.export:
        items = urls_from_export(Path(args.export))
        if args.collection:
            items = [i for i in items if (i[1] or "").lower() == args.collection.lower()]
    elif args.urls:
        items = urls_from_file(Path(args.urls))
    else:
        sys.exit("Podaj --export albo --urls")
    todo = dedupe(items)
    idx = load_index()
    todo = [t for t in todo if idx.get(t[0], {}).get("status") not in ("ready", "reviewed")]
    if args.limit:
        todo = todo[: args.limit]
    print(f"Do przetworzenia: {len(todo)}")
    for n, (rid, url, coll) in enumerate(todo, 1):
        print(f"[{n}/{len(todo)}] {rid}", flush=True)
        t0 = time.time()
        try:
            idx[rid] = process(rid, url, coll, args)
            print(f"  ok ({time.time() - t0:.0f} s)")
        except Exception as e:
            idx[rid] = {"url": url, "collection": coll, "status": "error", "error": str(e)[:400]}
            print(f"  BLAD: {str(e)[:200]}")
            if "login" in str(e).lower() or "rate" in str(e).lower() or "429" in str(e):
                save_index(idx)
                sys.exit("Instagram blokuje (logowanie/limit). Przerwane - sprawdz cookies, odczekaj.")
        save_index(idx)
        if n < len(todo):
            time.sleep(random.uniform(args.min_pause, args.min_pause * 2))
    cmd_status(args)


def cmd_status(args):
    idx = load_index()
    counts: dict = {}
    for v in idx.values():
        counts[v["status"]] = counts.get(v["status"], 0) + 1
    print("Status:", ", ".join(f"{k}: {v}" for k, v in counts.items()) or "pusto")
    for rid, v in idx.items():
        if v["status"] == "error":
            print(f"  blad {rid}: {v.get('error', '')[:150]}")


def cmd_mark(args):
    idx = load_index()
    for rid in args.ids:
        if rid in idx:
            idx[rid]["status"] = "reviewed"
    save_index(idx)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("--export")
    p.add_argument("--collection")
    p.add_argument("--urls")
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--frames", type=int, default=6)
    p.add_argument("--min-pause", type=float, default=8.0, help="sekundy przerwy miedzy rolkami (losowo x1-x2)")
    p.add_argument("--cookies-from-browser", default=None)
    p.add_argument("--keep-video", action="store_true")
    p.set_defaults(fn=cmd_prepare)
    c = sub.add_parser("collections")
    c.add_argument("--export", required=True)
    c.set_defaults(fn=cmd_collections)
    s = sub.add_parser("status")
    s.set_defaults(fn=cmd_status)
    m = sub.add_parser("mark-reviewed")
    m.add_argument("ids", nargs="+")
    m.set_defaults(fn=cmd_mark)
    args = ap.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
