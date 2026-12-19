"""Wspólne funkcje do testów Vapi. Klucze tylko ze zmiennych środowiskowych
(VAPI_API_KEY, ELEVENLABS_API_KEY). Uruchom: set -a; source <plik .env>; set +a; python3 ..."""
import os, json, urllib.request, urllib.error

BASE = "https://api.vapi.ai"

def _key():
    k = os.environ.get("VAPI_API_KEY")
    if not k:
        raise SystemExit("Brak VAPI_API_KEY w środowisku")
    return k

def api(method, path, body=None, headers=None):
    h = {"Authorization": "Bearer " + _key(), "Content-Type": "application/json", "User-Agent": "curl/8.7.1"}
    h.update(headers or {})
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            t = r.read().decode()
            return json.loads(t) if t else {}
    except urllib.error.HTTPError as e:
        raise SystemExit(f"HTTP {e.code} {method} {path}: {e.read().decode()[:800]}")

STATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "state.json")  # ID-ki, bez kluczy

def load_state():
    return json.load(open(STATE)) if os.path.exists(STATE) else {}

def save_state(s):
    json.dump(s, open(STATE, "w"), indent=1)
