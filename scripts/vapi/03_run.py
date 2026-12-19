"""Uruchom suite na wybranym asystencie. Użycie: 03_run.py <nazwa_asystenta> <voice|chat> <iteracje>"""
import sys, time, uuid, json
from vapi_lib import api, load_state, save_state
name, mode, it = sys.argv[1], sys.argv[2], int(sys.argv[3])
st = load_state()
prov = "vapi.websocket" if mode == "voice" else "vapi.webchat"
run = api("POST", "/eval/simulation/run", {
    "simulations": [{"type": "simulationSuite", "simulationSuiteId": st["suite"]}],
    "target": {"type": "assistant", "assistantId": st["assistants"][name]},
    "transport": {"provider": prov}, "iterations": it},
    headers={"Idempotency-Key": str(uuid.uuid4())})
st.setdefault("runs", []).append({"id": run["id"], "assistant": name, "mode": mode, "iterations": it}); save_state(st)
print("run", run["id"])
for _ in range(90):
    time.sleep(10)
    r = api("GET", "/eval/simulation/run/" + run["id"])
    print(r["status"], r.get("itemCounts"))
    if r["status"] == "ended": break
