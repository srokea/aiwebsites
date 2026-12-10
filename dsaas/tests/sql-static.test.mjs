// Statyczne kontrole SQL DSaaS: czytają pliki, nie łączą się z bazą.
// Uruchom: node --test dsaas/tests/sql-static.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SUPABASE = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase');
const read = (rel) => readFileSync(join(SUPABASE, rel), 'utf8');
// komentarze `-- ...` nie liczą się (nie mogą ani psuć, ani ratować testów)
const strip = (sql) => sql.replace(/--[^\n]*/g, '');

const FILES = [
  'migrations/0001_init.sql',
  'new_clinic.sql',
  'demo_perfect_smile.sql',
  'demo_perfect_smile_usun.sql',
  'tests/dsaas_test.sql',
];
const MIGRATION = strip(read('migrations/0001_init.sql'));

const functions = () => {
  const re = /create\s+(?:or\s+replace\s+)?function\s+((?:public|private)\.[a-z_]+)\s*\(/gi;
  const found = [...MIGRATION.matchAll(re)];
  return found.map((m, i) => {
    const end = i + 1 < found.length ? found[i + 1].index : MIGRATION.length;
    const body = MIGRATION.slice(m.index, end);
    const header = body.slice(0, body.search(/\bas\s+\$\$/i));
    return { name: m[1], schema: m[1].split('.')[0], short: m[1].split('.')[1], header, index: m.index };
  });
};

test('wszystkie pliki SQL istnieją', () => {
  for (const f of FILES) assert.ok(existsSync(join(SUPABASE, f)), `brak pliku ${f}`);
});

test('każda tabela public ma enable row level security i revoke z anon/authenticated', () => {
  const tables = [...MIGRATION.matchAll(/create\s+table\s+public\.([a-z_]+)/gi)].map((m) => m[1]);
  assert.deepEqual(tables.sort(), ['appointment_requests', 'clinics', 'locations', 'mail_tokens', 'patients', 'settings', 'staff']);
  const revoke = MIGRATION.match(/revoke\s+all\s+on\s+([\s\S]*?)\s+from\s+public,\s*anon,\s*authenticated\s*;/i);
  assert.ok(revoke, 'brak zbiorczego revoke na tabelach');
  for (const t of tables) {
    assert.match(MIGRATION, new RegExp(`alter\\s+table\\s+public\\.${t}\\s+enable\\s+row\\s+level\\s+security`, 'i'), `brak RLS: ${t}`);
    assert.match(revoke[1], new RegExp(`public\\.${t}\\b`), `brak revoke na tabeli: ${t}`);
  }
});

test('jedyny odczyt tabel: select na appointment_requests dla authenticated', () => {
  const grants = [...MIGRATION.matchAll(/grant\s+[^;]*\s+on\s+(?!function)[^;]*;/gi)].map((m) => m[0].replace(/\s+/g, ' '));
  assert.equal(grants.length, 1, `nieoczekiwane granty na tabelach: ${grants.join(' | ')}`);
  assert.match(grants[0], /grant select on public\.appointment_requests to authenticated/i);
});

test('każda funkcja public ma jawny grant execute', () => {
  const pub = functions().filter((f) => f.schema === 'public');
  assert.ok(pub.length >= 20, `za mało funkcji public: ${pub.length}`);
  for (const f of pub) {
    assert.match(MIGRATION, new RegExp(`grant\\s+execute\\s+on\\s+function\\s+public\\.${f.short}\\s*\\(`, 'i'), `brak grantu: ${f.name}`);
  }
});

test('zbiorczy revoke po ostatnim create function (public i private)', () => {
  const last = Math.max(...functions().map((f) => f.index));
  for (const schema of ['public', 'private']) {
    const m = MIGRATION.match(new RegExp(`revoke\\s+all\\s+on\\s+all\\s+functions\\s+in\\s+schema\\s+${schema}\\s+from\\s+public,\\s*anon,\\s*authenticated\\s*;`, 'i'));
    assert.ok(m, `brak revoke dla schematu ${schema}`);
    assert.ok(m.index > last, `revoke dla ${schema} jest przed ostatnią funkcją`);
  }
});

test('rola anon nie dostaje niczego', () => {
  for (const f of ['migrations/0001_init.sql', 'new_clinic.sql']) {
    const sql = strip(read(f));
    for (const stmt of sql.split(';')) {
      const s = stmt.trim();
      if (/^grant\b/i.test(s)) assert.ok(!/\banon\b/i.test(s), `grant dla anon: ${s.slice(0, 80)}`);
      if (/^create\s+policy\b/i.test(s)) assert.ok(!/\banon\b/i.test(s), `polityka dla anon: ${s.slice(0, 80)}`);
    }
    assert.ok(!/\bto\s+(?:[a-z_]+\s*,\s*)*anon\b/i.test(sql), `„to anon” w ${f}`);
  }
});

test('grant na funkcje serwerowe tylko dla service_role, na obsługowe tylko dla authenticated', () => {
  const server = ['create_request', 'claim_confirmation', 'release_confirmation', 'claim_reminders', 'release_reminder',
    'claim_review_requests', 'release_review_request', 'claim_recalls', 'release_recall', 'claim_summary', 'release_summary', 'unsubscribe'];
  for (const f of functions().filter((x) => x.schema === 'public')) {
    const g = MIGRATION.match(new RegExp(`grant\\s+execute\\s+on\\s+function\\s+public\\.${f.short}\\s*\\([^;]*?\\)\\s+to\\s+([a-z_, ]+);`, 'i'));
    assert.ok(g, `brak grantu ${f.name}`);
    const to = g[1].trim();
    assert.equal(to, server.includes(f.short) ? 'service_role' : 'authenticated', `zła rola dla ${f.name}: ${to}`);
  }
});

test('każda funkcja ma set search_path = \'\' (security definer obowiązkowo)', () => {
  for (const f of functions()) {
    assert.match(f.header, /set\s+search_path\s*=\s*''/i, `brak search_path: ${f.name}`);
  }
  const definers = functions().filter((f) => /security\s+definer/i.test(f.header));
  assert.ok(definers.length > 0);
});

test('żadnej kolumny na wolny tekst', () => {
  const forbidden = /^(note|notes|comment|comments|message|description|uwagi|uwaga|opis|objawy|symptoms|body|text|content)$/i;
  const keywords = /^(constraint|primary|unique|foreign|check|references)$/i;
  let columns = 0;
  for (const m of MIGRATION.matchAll(/create\s+table\s+public\.([a-z_]+)\s*\(([\s\S]*?)\n\);/gi)) {
    for (const line of m[2].split('\n')) {
      const c = line.match(/^ {2}([a-z_]+)\s/i);
      if (!c || keywords.test(c[1])) continue;
      columns++;
      assert.ok(!forbidden.test(c[1]), `zakazana kolumna ${m[1]}.${c[1]}`);
    }
  }
  assert.ok(columns > 60, `parser znalazł za mało kolumn: ${columns}`);
  assert.ok(!/\b(add\s+column)\b/i.test(MIGRATION), 'migracja dodaje kolumny przez alter, sprawdź je ręcznie');
});

test('visit_kind: dokładnie sześć kodów', () => {
  const m = MIGRATION.match(/visit_kind\s+text[^\n]*check\s*\(\s*visit_kind\s+in\s*\(([^)]*)\)\s*\)/i);
  assert.ok(m, 'brak checku na visit_kind');
  const codes = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  assert.deepEqual(codes, ['dziecko', 'higienizacja', 'leczenie', 'ortodoncja', 'protetyka_implanty', 'przeglad']);
});

test('brak tabeli visits', () => {
  assert.ok(!/create\s+table\s+public\.visits\b/i.test(MIGRATION));
});

test('realtime tylko dla appointment_requests', () => {
  const adds = [...MIGRATION.matchAll(/add\s+table\s+([a-z_.]+)/gi)].map((m) => m[1]);
  assert.deepEqual(adds, ['public.appointment_requests']);
});

test('pg_cron tylko w bloku warunkowym', () => {
  const i = MIGRATION.indexOf('cron.schedule');
  assert.ok(i > 0, 'brak cron.schedule');
  const before = MIGRATION.slice(0, i);
  const doStart = before.lastIndexOf('do $$');
  assert.ok(doStart > 0, 'cron.schedule poza blokiem do');
  assert.match(before.slice(doStart), /if\s+exists\s*\(\s*select\s+1\s+from\s+pg_available_extensions\s+where\s+name\s*=\s*'pg_cron'\s*\)/i);
  assert.match(MIGRATION, /'dsaas-purge'/);
  assert.match(MIGRATION, /select private\.purge_old_data\(\)/);
});

test('demo: tylko +48999 i @example.com', () => {
  for (const f of ['demo_perfect_smile.sql', 'demo_perfect_smile_usun.sql']) {
    const sql = strip(read(f));
    const phones = [...sql.matchAll(/\+48\d*/g)].map((m) => m[0]);
    assert.ok(phones.length > 0, `${f}: brak telefonów`);
    for (const p of phones) assert.ok(p.startsWith('+48999'), `${f}: telefon spoza +48999: ${p}`);
    for (const m of sql.matchAll(/@[a-z0-9.-]+/gi)) assert.equal(m[0].toLowerCase(), '@example.com', `${f}: adres spoza example.com`);
  }
  const demo = strip(read('demo_perfect_smile.sql'));
  assert.match(demo, /de500000-/);
  assert.match(demo, /@example\.com/);
});

test('demo: wszystkie znaczniki wysyłki = now(), nic nie jest do wysłania', () => {
  const demo = strip(read('demo_perfect_smile.sql'));
  assert.ok(!/_sent_at\s*=\s*null/i.test(demo));
  // kolumny znaczników w insertach są zasilane now() albo datą wizyty; nigdy null na stałe
  assert.match(demo, /case when v_appt is not null then now\(\) end,\s*case when v_appt is not null then now\(\) end/);
  assert.match(demo, /recall_sent_at/);
  assert.match(demo, /review_requested_at/);
  assert.ok(!/notify_email/i.test(demo), 'demo nie ustawia adresu recepcji');
});

test('demo_usun kończy się komunikatem i czyści prefiks demo', () => {
  const sql = strip(read('demo_perfect_smile_usun.sql'));
  assert.match(sql, /request_id::text like 'de500000-%'/);
  assert.match(sql, /p\.phone like '\+48999%'/);
  assert.match(sql, /perfect-smile/);
  assert.match(sql, /select 'Demo usunięte'/);
});

test('new_clinic.sql: idempotentny, przerywa przy DO UZUPEŁNIENIA, bez sekretów', () => {
  const raw = read('new_clinic.sql');
  const sql = strip(raw);
  assert.match(sql, /DO UZUPEŁNIENIA/);
  assert.match(sql, /raise\s+exception/i);
  assert.ok(sql.indexOf('raise exception') < sql.indexOf('insert into public.clinics'), 'sprawdzenie musi być przed zapisem');
  assert.match(sql, /on\s+conflict\s*\(slug\)/i);
  assert.match(sql, /on\s+conflict\s*\(clinic_id,\s*code\)/i);
  assert.match(sql, /727 535 444/);
  assert.match(sql, /575 535 444/);
  assert.match(sql, /'lok-1'/);
  assert.match(sql, /'lok-2'/);
  assert.ok(!/notify_email\s*,?\s*\)?\s*values\s*\([^)]*@/i.test(sql), 'adres recepcji nie trafia do repo');
  assert.ok(!/sb_secret_|service_role_key|password/i.test(raw));
});

test('dsaas_test.sql: transakcja z rollback i komunikat końcowy', () => {
  const sql = strip(read('tests/dsaas_test.sql'));
  assert.match(sql, /^\s*begin;/i);
  assert.match(sql, /rollback;\s*$/i);
  assert.match(sql, /raise notice 'WSZYSTKIE TESTY OK'/);
  for (const part of ['create_request', 'claim_confirmation', 'claim_reminders', 'claim_review_requests', 'claim_recalls',
    'claim_summary', 'unsubscribe', 'purge_old_data', 'staff_delete_patient', 'set local role anon', 'set local role authenticated']) {
    assert.ok(sql.includes(part), `test SQL nie obejmuje: ${part}`);
  }
});

test('migracja nie zmienia rsaas i nie zawiera sekretów', () => {
  const raw = read('migrations/0001_init.sql');
  assert.ok(!/sb_secret_|eyJ[a-zA-Z0-9]{20,}/.test(raw));
  assert.ok(!/btree_gist/i.test(raw), 'bez btree_gist');
});

// ——— Migracje 0002 i 0003 ———

/** Pełny tekst funkcji (od create … function do zamykającego $$;), bez komentarzy i z ujednoliconymi spacjami. */
const functionText = (sql, name) => {
  const m = strip(sql).match(new RegExp(`create\\s+or\\s+replace\\s+function\\s+${name.replace('.', '\\.')}\\s*\\([\\s\\S]*?\\n\\$\\$;`, 'i'));
  assert.ok(m, `brak funkcji ${name}`);
  return m[0].replace(/\s+/g, ' ').trim();
};
const M0001 = read('migrations/0001_init.sql');
const M0002 = read('migrations/0002_limits.sql');
const M0003 = read('migrations/0003_review.sql');

test('create_request w 0001 i 0002 jest identyczne (0002 nie cofa poprawek z 0001)', () => {
  assert.equal(functionText(M0002, 'public.create_request'), functionText(M0001, 'public.create_request'));
});

test('0003 powtarza funkcje z 0001 słowo w słowo (nowa baza: 0001+0002+0003 = baza po aktualizacji)', () => {
  for (const name of ['private.upsert_patient', 'public.staff_schedule_request']) {
    assert.equal(functionText(M0003, name), functionText(M0001, name), name);
  }
});

test('upsert_patient: niepusty email i imię nie są nadpisywane', () => {
  const f = functionText(M0001, 'private.upsert_patient');
  assert.match(f, /name = coalesce\(nullif\(btrim\(p\.name\), ''\), excluded\.name\)/);
  assert.match(f, /email = coalesce\(nullif\(p\.email, ''\), excluded\.email\)/);
  assert.ok(!/name\s*=\s*excluded\.name\s*,/.test(f), 'imię nie może być nadpisywane wprost');
  assert.ok(!/coalesce\(excluded\.email, p\.email\)/.test(f), 'email z prośby nie może mieć pierwszeństwa');
});

test('staff_schedule_request: token i znaczniki wysyłki zerowane tylko przy zmianie terminu albo braku tokenu', () => {
  const f = functionText(M0001, 'public.staff_schedule_request');
  assert.match(f, /v_reset := v_changed or r\.confirm_token_hash is null;/);
  assert.match(f, /if v_reset and r\.patient_email is not null then v_token := private\.new_token\(\);/);
  assert.match(f, /confirmation_sent_at = case when v_reset then null else confirmation_sent_at end/);
  assert.match(f, /reminder_sent_at = case when v_reset then null else reminder_sent_at end/);
  assert.match(f, /confirm_token_hash = case when v_reset then private\.token_hash\(v_token\) else confirm_token_hash end/);
  assert.ok(!/reminder_sent_at = null,|confirmation_sent_at = null,/.test(f), 'bezwarunkowe zerowanie znaczników');
});

test('0003: kolumny, limit 5/h na skrót IP, brak surowego IP, stara wersja create_request usunięta', () => {
  const sql = strip(M0003);
  assert.match(sql, /add column clinic_notified_at timestamptz/i);
  assert.match(sql, /add column if not exists ip_hash text check \(ip_hash is null or ip_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/i);
  assert.ok(!/\b(ip|ip_address|remote_addr|client_ip)\s+(text|inet|cidr)/i.test(sql), 'surowy adres IP w bazie');
  assert.match(sql, /drop function if exists public\.create_request\(text, uuid, text, text, int\[\], text, text, text, text, boolean, boolean, text\);/i);
  const f = functionText(M0003, 'public.create_request');
  assert.match(f, /p_consent_version text, p_ip_hash text default null \) returns jsonb/);
  assert.match(f, /ip_hash = p_ip_hash and created_at > now\(\) - interval '1 hour'\) >= 5 then return jsonb_build_object\('ok', false, 'error', 'busy'\)/);
  assert.match(f, /consent_version, ip_hash\) values/);
  // reszta funkcji jak w 0002: ten sam kod poza parametrem, walidacją skrótu, limitem i insertem
  const strip3 = (t) => t
    .replace(', p_ip_hash text default null', '')
    .replace(/ and \(p_ip_hash is null or p_ip_hash ~ '[^']+'\)/, '')
    .replace(/ if p_ip_hash is not null and \(select count\(\*\).*?>= 5 then return jsonb_build_object\('ok', false, 'error', 'busy'\); end if;/, '')
    .replace(', ip_hash)', ')')
    .replace(', p_ip_hash)', ')');
  assert.equal(strip3(f), functionText(M0002, 'public.create_request'));
});

test('0003: nowe funkcje mają search_path, revoke z anon/authenticated i właściwy grant', () => {
  const s = strip(M0003);
  const fns = [...s.matchAll(/create\s+or\s+replace\s+function\s+((?:public|private)\.[a-z_]+)\s*\(/gi)].map((m) => m[1]);
  assert.deepEqual(fns, ['private.upsert_patient', 'public.staff_schedule_request', 'public.create_request', 'public.mark_clinic_notified',
    'public.claim_clinic_notifications', 'public.release_clinic_notification', 'public.staff_resend_confirmation']);
  for (const name of fns) {
    const m = s.match(new RegExp(`create\\s+or\\s+replace\\s+function\\s+${name.replace('.', '\\.')}\\s*\\([\\s\\S]*?\\bas\\s+\\$\\$`, 'i'));
    assert.match(m[0], /set\s+search_path\s*=\s*''/i, `brak search_path: ${name}`);
  }
  const server = ['mark_clinic_notified', 'claim_clinic_notifications', 'release_clinic_notification', 'create_request'];
  for (const short of [...server, 'staff_resend_confirmation']) {
    assert.match(s, new RegExp(`revoke\\s+all\\s+on\\s+function\\s+public\\.${short}\\s*\\([^)]*\\)\\s+from\\s+public,\\s*anon,\\s*authenticated;`, 'i'), `brak revoke: ${short}`);
    const g = s.match(new RegExp(`grant\\s+execute\\s+on\\s+function\\s+public\\.${short}\\s*\\([^)]*\\)\\s+to\\s+([a-z_, ]+);`, 'i'));
    assert.ok(g, `brak grantu: ${short}`);
    assert.equal(g[1].trim(), server.includes(short) ? 'service_role' : 'authenticated', short);
  }
  assert.ok(!/\banon\b[^;]*;/.test(s.replace(/revoke[^;]*;/gi, '')), 'anon poza revoke');
});

test('0003: odczyt appointment_requests przez authenticated bez confirm_token_hash, status_by, ip_hash, clinic_notified_at', () => {
  const s = strip(M0003);
  assert.match(s, /revoke select on public\.appointment_requests from authenticated;/i);
  const g = s.match(/grant select \(([\s\S]*?)\) on public\.appointment_requests to authenticated;/i);
  assert.ok(g, 'brak grantu kolumnowego');
  const cols = g[1].split(',').map((c) => c.trim());
  for (const hidden of ['confirm_token_hash', 'status_by', 'ip_hash', 'clinic_notified_at']) assert.ok(!cols.includes(hidden), hidden);
  for (const needed of ['id', 'clinic_id', 'status', 'patient_phone', 'appointment_at', 'review_sent_at', 'created_at']) assert.ok(cols.includes(needed), needed);
  // każda kolumna z grantu istnieje w tabeli (0001 + kolumny dodane w 0003)
  const table = strip(M0001).match(/create\s+table\s+public\.appointment_requests\s*\(([\s\S]*?)\n\);/i)[1];
  const real = new Set([...table.split('\n')].map((l) => l.match(/^ {2}([a-z_]+)\s/i)?.[1]).filter(Boolean));
  for (const c of cols) assert.ok(real.has(c), `kolumna spoza tabeli: ${c}`);
});

test('panel (dsaas/client) nie czyta tabeli appointment_requests wprost ani przez select *', () => {
  for (const f of ['panel.js', 'panel-api.js', 'unsubscribe.js', 'request.js']) {
    const src = readFileSync(join(SUPABASE, '..', 'client', f), 'utf8');
    assert.ok(!/\.from\(\s*['"`]/.test(src), `${f}: .from(...)`);
    assert.ok(!/select\(\s*['"`]\s*\*/.test(src), `${f}: select('*')`);
    assert.ok(!/confirm_token_hash|status_by|ip_hash|clinic_notified_at/.test(src), `${f}: kolumna techniczna`);
  }
});

test('0003: M1 ponawiany po 15 minutach dla „nowa” bez znacznika, resend tworzy nowy token', () => {
  const claim = functionText(M0003, 'public.claim_clinic_notifications');
  assert.match(claim, /status = 'nowa' and clinic_notified_at is null and created_at < now\(\) - interval '15 minutes'/);
  assert.match(claim, /for update skip locked/);
  assert.ok(!/patient_name|patient_phone|patient_email|visit_kind/.test(claim), 'M1 bez danych pacjenta');
  const resend = functionText(M0003, 'public.staff_resend_confirmation');
  assert.match(resend, /r\.status <> 'umowiona' or r\.patient_email is null/);
  assert.match(resend, /private\.new_token\(\)/);
  assert.match(resend, /confirmation_sent_at = null/);
  assert.match(resend, /public\.is_staff\(q\.clinic_id\)/);
});

test('dsaas_test.sql obejmuje poprawki z 0003', () => {
  const sql = strip(read('tests/dsaas_test.sql'));
  for (const part of ["repeat('a', 64)", 'ip_hash', 'claim_clinic_notifications', 'mark_clinic_notified', 'staff_resend_confirmation', 'upsert_patient',
    'ten sam termin', 'confirm_token_hash', 'status_by']) assert.ok(sql.includes(part), part);
});
