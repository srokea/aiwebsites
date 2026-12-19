"""Suma kosztów wszystkich połączeń w organizacji (target + tester) i liczba minut."""
from vapi_lib import api
from datetime import datetime as D
calls = api("GET", "/call?limit=1000")
f = lambda s: D.fromisoformat(s.replace("Z", "+00:00"))
tot = sum(c.get("cost") or 0 for c in calls)
mins = sum((f(c["endedAt"]) - f(c["startedAt"])).total_seconds() for c in calls if c.get("endedAt") and c.get("startedAt")) / 60
print(f"połączeń={len(calls)} minut={mins:.1f} koszt_razem=${tot:.3f}")
