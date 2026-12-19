"""Tworzy credential ElevenLabs (z env) i 3 warianty asystenta 'Recepcja — Salon Test'."""
import os, json
from vapi_lib import api, load_state, save_state
HERE = os.path.dirname(os.path.abspath(__file__))
prompt = open(os.path.join(HERE, "prompt_salon.txt")).read()
st = load_state()

if "el_cred" not in st:
    k = os.environ.get("ELEVENLABS_API_KEY")
    if not k: raise SystemExit("Brak ELEVENLABS_API_KEY")
    c = api("POST", "/credential", {"provider": "11labs", "apiKey": k, "name": "elevenlabs-test"})
    st["el_cred"] = c["id"]; save_state(st)

FIRST = "Dzień dobry, tu asystent AI salonu Salon Test. Rozmowa może być nagrywana i transkrybowana w celu umówienia wizyty. W czym mogę pomóc?"
VOICES = {
  "A_11labs_sarah_flash": {"provider": "11labs", "voiceId": "EXAVITQu4vr4xnSDxMaL", "model": "eleven_flash_v2_5", "language": "pl"},
  "B_azure_zofia": {"provider": "azure", "voiceId": "pl-PL-ZofiaNeural"},
  "C_11labs_matilda_multi": {"provider": "11labs", "voiceId": "XrExE9yKIg1WjnnlVkGX", "model": "eleven_multilingual_v2", "language": "pl"},
}
st.setdefault("assistants", {})
for name, voice in VOICES.items():
    if name in st["assistants"]: continue
    body = {
      "name": f"Recepcja — Salon Test [{name}]"[:40],
      "firstMessage": FIRST,
      "transcriber": {"provider": "deepgram", "model": "nova-3", "language": "pl"},
      "model": {"provider": "openai", "model": "gpt-4.1-mini", "temperature": 0.3, "maxTokens": 200,
                "messages": [{"role": "system", "content": prompt}]},
      "voice": voice,
      "maxDurationSeconds": 240,
      "backgroundDenoisingEnabled": False,
    }
    a = api("POST", "/assistant", body)
    st["assistants"][name] = a["id"]; save_state(st)
    print("utworzono", name)
print(list(st["assistants"]))
