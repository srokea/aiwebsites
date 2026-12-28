// Budzi POST /api/cron każdej restauracji z listy SITES (adresy oddzielone spacją).
// Podwójne wywołanie, np. razem z GitHub Actions, nie wysyła maili dwa razy: claim_reminders i claim_digest
// zaznaczają wysyłkę w bazie pod blokadą, zanim mail wyjdzie.
// Sekrety (wrangler secret put): CRON_SECRET = ten sam co w Pages; opcjonalnie TG_TOKEN i TG_CHAT = alarm na Telegram.

async function wywolaj(site, secret) {
  for (let proba = 0; ; proba++) {
    let blad;
    try {
      const r = await fetch(`${site}/api/cron`, {
        method: 'POST', headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(60_000),
      });
      if (r.ok) return null;
      blad = `HTTP ${r.status}`;
    } catch (e) {
      blad = e.name;
    }
    if (proba) return `${site}: ${blad}`;
  }
}

export async function uruchom(env) {
  const strony = (env.SITES || '').split(/\s+/).filter((s) => s.startsWith('https://'));
  if (!env.CRON_SECRET || !strony.length) throw new Error('Brak CRON_SECRET albo SITES');
  const bledy = (await Promise.all(strony.map((s) => wywolaj(s, env.CRON_SECRET)))).filter(Boolean);
  if (!bledy.length) return;
  if (env.TG_TOKEN && env.TG_CHAT) {
    await fetch(`https://api.telegram.org/bot${env.TG_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TG_CHAT, text: `RSaaS: przypomnienia i poranny mail nie ruszyły.\n${bledy.join('\n')}` }),
    }).catch(() => {});
  }
  throw new Error(bledy.join('; '));   // widoczne jako błąd w panelu Cloudflare
}

export default {
  async scheduled(_event, env) {
    await uruchom(env);
  },
};
