# rsaas-cron

**Stan: kod gotowy, niewdrożony** (utworzenie Workera i sekret wymagają zgody). Do tego czasu działa tylko `.github/workflows/rsaas-cron.yml`, spóźniony o kilka godzin.

```bash
cd workers/rsaas-cron
npx wrangler login
npx wrangler deploy
npx wrangler secret put CRON_SECRET   # ta sama wartość co CRON_SECRET w projekcie Pages
npx wrangler secret put TG_TOKEN      # opcjonalnie: alarm na Telegram, gdy /api/cron nie odpowie dwa razy
npx wrangler secret put TG_CHAT
```

- Nowa restauracja: dopisz adres do `SITES` w `wrangler.toml` i wdróż ponownie.
- Workflow w GitHubie może zostać jako zapas: podwójne wywołanie nie wysyła maili dwa razy.
- Alarm mówi o błędzie strony. Nie powie, że sam Worker przestał się uruchamiać.
