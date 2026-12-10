// Zgodność kodu z bazą: nazwy funkcji RPC, granty, kody z options.js i bezpiecznik build.sh.
// Czyta pliki, nie łączy się z siecią. Uruchom: node --test dsaas/tests/contract.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { KIND_CODES, TIME_CODES, CONSENT_VERSION } from '../client/options.js';

const DSAAS = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(DSAAS, '..', 'clients', 'stomatolodzy', 'active', 'perfect-smile');
const read = (path) => readFileSync(path, 'utf8');
const strip = (sql) => sql.replace(/--[^\n]*/g, '');

const SQL = strip(read(join(DSAAS, 'supabase', 'migrations', '0001_init.sql')));
// Funkcje i granty: wszystkie migracje (0003 dodaje funkcje serwerowe i nową wersję create_request).
const SQL_ALL = ['0001_init.sql', '0002_limits.sql', '0003_review.sql']
  .map((f) => strip(read(join(DSAAS, 'supabase', 'migrations', f)))).join('\n');
const API = read(join(DSAAS, 'server', 'api.js'));
const PANEL_API = read(join(DSAAS, 'client', 'panel-api.js'));

// funkcja → zbiór ról z `grant execute`
const grants = new Map();
for (const m of SQL_ALL.matchAll(/grant\s+execute\s+on\s+function\s+public\.([a-z_]+)\s*\([^)]*\)\s*to\s+([a-z_]+)/gi)) {
  if (!grants.has(m[1])) grants.set(m[1], new Set());
  grants.get(m[1]).add(m[2].toLowerCase());
}
const defined = new Set([...SQL_ALL.matchAll(/create\s+(?:or\s+replace\s+)?function\s+public\.([a-z_]+)\s*\(/gi)].map((m) => m[1]));

test('każda funkcja wołana przez api.js istnieje w migracji i ma grant dla service_role', () => {
  const names = new Set([...API.matchAll(/(?:callRpc\(\s*env,|claim\()\s*'([a-z_]+)'/g)].map((m) => m[1]));
  assert.ok(names.size >= 10, `znaleziono tylko ${names.size} nazw RPC w api.js`);
  for (const name of names) {
    assert.ok(defined.has(name), `${name}: brak w migracji`);
    assert.ok(grants.get(name)?.has('service_role'), `${name}: brak grantu dla service_role`);
    assert.ok(!grants.get(name)?.has('anon') && !grants.get(name)?.has('authenticated'), `${name}: nie może być dostępna dla anon/authenticated`);
  }
});

test('każda funkcja wołana przez panel-api.js ma grant dla authenticated', () => {
  const names = new Set([...PANEL_API.matchAll(/\brpc\(\s*'([a-z_]+)'/g)].map((m) => m[1]));
  assert.ok(names.size >= 8, `znaleziono tylko ${names.size} nazw RPC w panel-api.js`);
  for (const name of names) {
    assert.ok(defined.has(name), `${name}: brak w migracji`);
    assert.ok(grants.get(name)?.has('authenticated'), `${name}: brak grantu dla authenticated`);
    assert.ok(!grants.get(name)?.has('anon'), `${name}: nie może być dostępna dla anon`);
  }
});

test('KIND_CODES i TIME_CODES zgodne z checkami w SQL', () => {
  const list = (re) => [...SQL.match(re)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual([...KIND_CODES].sort(), list(/visit_kind\s+text\s+not\s+null\s+check\s*\(visit_kind\s+in\s*\(([^)]*)\)/i));
  assert.deepEqual([...TIME_CODES].sort(), list(/time_of_day\s+text\s+not\s+null\s+default\s+'dowolna'\s+check\s*\(time_of_day\s+in\s*\(([^)]*)\)/i));
});

test('CONSENT_VERSION pasuje do regexu z SQL', () => {
  const m = SQL.match(/consent_version\s+text\s+check\s*\(consent_version is null or consent_version ~ '([^']+)'\)/);
  assert.ok(m, 'nie znaleziono regexu consent_version');
  assert.match(CONSENT_VERSION, new RegExp(m[1]));
});

test('build.sh strony istnieje i ma bezpiecznik sekretów oraz plików roboczych', () => {
  const path = join(SITE, 'build.sh');
  assert.ok(existsSync(path), 'brak build.sh');
  const sh = read(path);
  for (const s of ['sb_secret_', 'service_role', 'TURNSTILE_SECRET', 'CRON_SECRET', 'RESEND_API_KEY']) assert.ok(sh.includes(s), `bezpiecznik nie zna ${s}`);
  for (const f of ['brief.md', 'inspo', 'anty-inspo', 'supabase', 'tests', 'functions', '.dsaas', '.dev.vars', 'wrangler.jsonc']) assert.ok(sh.includes(f), `bezpiecznik nie zna ${f}`);
  assert.ok(!existsSync(join(SITE, 'wrangler.jsonc')) && !existsSync(join(SITE, '.assetsignore')), 'wrangler.jsonc i .assetsignore miały zniknąć');
});

test('js/config.js strony: kody lokalizacji i brak sekretów', () => {
  const cfg = read(join(SITE, 'js', 'config.js'));
  assert.match(cfg, /CLINIC_SLUG\s*=\s*'perfect-smile'/);
  assert.ok(!/sb_secret_|service_role/.test(cfg));
  const codes = [...cfg.matchAll(/code:\s*'([^']+)'/g)].map((m) => m[1]);
  const sqlCodes = [...read(join(DSAAS, 'supabase', 'new_clinic.sql')).matchAll(/\('(lok-\d+)'/g)].map((m) => m[1]);
  assert.deepEqual(codes.sort(), [...new Set(sqlCodes)].sort());
});
