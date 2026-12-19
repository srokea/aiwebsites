"""Zbiera wyniki wszystkich runów (state.json): pass/fail, latencje, koszt target-calla, transkrypty.
Zapis: results.json (bez kluczy) + tabela zbiorcza na stdout."""
import json, statistics as S
from collections import defaultdict
from vapi_lib import api, load_state
st = load_state()
rows = []
for run in st.get("runs", []):
    items = api("GET", "/eval/simulation/run/%s/item" % run["id"])
    items = items.get("results", items) if isinstance(items, dict) else items
    for it in items:
        if it.get("status") not in ("passed", "failed"): continue
        sc = [k for k, v in st["sims"].items() if v == it.get("simulationId")]
        row = {"assistant": run["assistant"], "scenario": sc[0] if sc else "?", "status": it["status"],
               "evals": {e["name"]: e["passed"] for e in (it.get("results") or {}).get("evaluations", [])},
               "latency": (it.get("results") or {}).get("latencyMetrics"), "callId": it.get("callId")}
        if it.get("callId"):
            c = api("GET", "/call/" + it["callId"])
            pm = (c.get("artifact") or {}).get("performanceMetrics") or {}
            tl = [t["turnLatency"] for t in pm.get("turnLatencies", []) if "turnLatency" in t]
            from datetime import datetime as D
            f = lambda s: D.fromisoformat(s.replace("Z", "+00:00"))
            dur = (f(c["endedAt"]) - f(c["startedAt"])).total_seconds() if c.get("endedAt") and c.get("startedAt") else None
            row.update({"cost": c.get("cost"), "dur_s": dur, "turn_lat": tl, "interrupted": pm.get("numAssistantInterrupted"),
                        "endedReason": c.get("endedReason"), "breakdown": {k: v for k, v in (c.get("costBreakdown") or {}).items() if k in ("stt","llm","tts","vapi","transport","total")},
                        "transcript": (c.get("artifact") or {}).get("transcript")})
        rows.append(row)
json.dump(rows, open("results.json", "w"), indent=1, ensure_ascii=False)
g = defaultdict(list)
for r in rows: g[r["assistant"]].append(r)
for a, rs in g.items():
    tl = [x for r in rs for x in r.get("turn_lat", [])]
    cost = sum(r.get("cost") or 0 for r in rs); dur = sum(r.get("dur_s") or 0 for r in rs)
    print(f"{a}: sym={len(rs)} pass={sum(r['status']=='passed' for r in rs)} turny={len(tl)} mediana={S.median(tl) if tl else None} p90={sorted(tl)[int(len(tl)*.9)-1] if tl else None} koszt/min(target)={cost/(dur/60) if dur else None:.4f} suma_target={cost:.3f}")
print("RAZEM wydane (tylko target; tester ~tyle samo):", round(sum(r.get('cost') or 0 for r in rows), 3))
