// „Na żywo” w kopii: co sekundę pyta serwer, co się zmieniło (strona i panel w osobnych kartach widzą to samo).
const EVERY_MS = 1000;
const listeners = new Set();
let seen = null;
let timer = null;

async function tick() {
  try {
    const res = await fetch(`/lokalnie/zmiany?od=${seen ?? ''}`);
    const { last, changes } = await res.json();
    seen = last;
    for (const c of changes) for (const cb of listeners) cb(c.kind, c.dates);
  } catch { /* serwer właśnie się restartuje */ }
  timer = listeners.size ? setTimeout(tick, EVERY_MS) : null;
}

/** cb(kind, dates). Zwraca funkcję wyrejestrowującą. */
export function onChange(cb) {
  listeners.add(cb);
  timer ??= setTimeout(tick, 0);
  return () => listeners.delete(cb);
}
