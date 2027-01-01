#!/usr/bin/env node
// RSaaS. Migracje i testy SQL na jednorazowym, lokalnym Postgresie (bez Dockera i psql).
//   node rsaas/supabase/tests/run-local.mjs [--tylko sql|wyscigi] [--port 54332] [--file <dodatkowy.sql>]
// Kolejność: 0001–0011 → stare testy → 0012 dwa razy → wszystkie testy → wyścigi → --file.
// Łączy się WYŁĄCZNIE z klastrem, który sam zakłada na 127.0.0.1 (port 54331); nie czyta .env.local ani RSAAS_DB_URL.
// Binaria i `pg` instaluje raz w katalogu tymczasowym (RSAAS_PG_DIR, domyślnie <tmp>/rsaas-pg). Na razie tylko Windows x64.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { reservationRaces } from './reservation-races.mjs';

const HOST = '127.0.0.1';
// --tylko sql | wyscigi i --port: dwie połowy da się puścić równolegle na osobnych klastrach
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const PORT = Number(arg('--port') ?? 54331);
const ONLY = arg('--tylko');
const testsDir = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(testsDir, '..', 'migrations');
const repoDir = resolve(testsDir, '..', '..', '..');

const fileArg = process.argv.indexOf('--file');
const extraFile = fileArg > 0 ? resolve(process.argv[fileArg + 1] ?? '') : null;
if (extraFile && !existsSync(extraFile)) fail(`Brak pliku: ${extraFile}`);

function fail(message) {
  console.error(message);
  process.exit(1);
}

// ── paczki i binaria ──────────────────────────────────────────────────
if (process.platform !== 'win32' || process.arch !== 'x64') fail('run-local.mjs obsługuje na razie tylko Windows x64.');
const pgDir = resolve(process.env.RSAAS_PG_DIR || join(tmpdir(), 'rsaas-pg'));
const rel = relative(repoDir, pgDir);
if (!rel.startsWith('..') && !isAbsolute(rel)) fail('RSAAS_PG_DIR musi być poza repo.');

const binDir = join(pgDir, 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'bin');
if (!existsSync(join(binDir, 'postgres.exe')) || !existsSync(join(pgDir, 'node_modules', 'pg'))) {
  console.log(`Instaluję Postgresa i pg w ${pgDir} …`);
  mkdirSync(pgDir, { recursive: true });
  const npm = spawnSync('npm i --ignore-scripts --no-audit --no-fund @embedded-postgres/windows-x64@17.12.0-beta.19 pg@8',
    { cwd: pgDir, shell: true, stdio: 'inherit' });
  if (npm.status !== 0) fail('npm i nie powiódł się.');
}
const { Client } = createRequire(join(pgDir, 'package.json'))('pg');

// ── klaster ───────────────────────────────────────────────────────────
await new Promise((done) => {
  const probe = createServer();
  probe.once('error', () => fail(`Port ${PORT} jest zajęty. Nie łączę się z cudzym serwerem.`));
  probe.listen(PORT, HOST, () => probe.close(done));
});

const dataDir = mkdtempSync(join(tmpdir(), 'rsaas-pgdata-'));
const cluster = join(dataDir, 'db');
let started = false;
const clients = new Set();

function run(exe, args, stdio = 'pipe') {
  const out = spawnSync(join(binDir, exe), args, { stdio, encoding: 'utf8' });
  if (out.status !== 0) throw new Error(`${exe}: kod ${out.status}\n${out.stderr ?? ''}${out.error ?? ''}`);
}

function cleanup() {
  if (started) {
    spawnSync(join(binDir, 'pg_ctl.exe'), ['-D', cluster, '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' });
    started = false;
  }
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.on('SIGINT', () => { cleanup(); process.exit(130); });

async function connect(notices) {
  const client = new Client({ host: HOST, port: PORT, user: 'postgres', password: '', database: 'postgres', ssl: false });
  await client.connect();
  clients.add(client);
  if (notices) client.on('notice', (n) => notices.push(n.message));
  client.on('error', () => {});
  return client;
}

async function close(client) {
  clients.delete(client);
  await client.end();
}

async function runFile(path, { echo = false } = {}) {
  const notices = [];
  const client = await connect(notices);
  try {
    const result = await client.query(readFileSync(path, 'utf8'));
    if (echo) {
      for (const message of notices) console.log('   notice:', message);
      for (const r of [result].flat()) if (r.command === 'SELECT' && r.rows.length) console.log(r.rows);
    }
    return notices;
  } catch (error) {
    const where = error.where ? `\n${error.where}` : '';
    throw new Error(`${path}\n${error.message}${error.position ? ` (pozycja ${error.position})` : ''}${where}`);
  } finally {
    await close(client);
  }
}

// ── atrapy tego, co w Supabase już jest ───────────────────────────────
const STUBS = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create schema auth;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid;
$$;
grant usage on schema auth to anon, authenticated, service_role;

create schema realtime;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
  returns void language sql as $$ select $$;
create table realtime.messages (topic text, payload jsonb, event text, private boolean);
create publication supabase_realtime;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

// ── testy ─────────────────────────────────────────────────────────────
let failures = 0;
const report = (ok, label, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
};

async function runTests(files, stage) {
  console.log(`\n${stage}`);
  for (const file of files) {
    try {
      const notices = await runFile(join(testsDir, file));
      report(notices.includes('WSZYSTKIE TESTY OK'), file);
    } catch (error) {
      report(false, file, error.message);
    }
  }
}

// ── wyścigi: osobne połączenia, start wstrzymany wspólną blokadą ───────
const token = () => createHash('sha256').update(randomUUID()).digest('hex');
const NOON = '2030-06-03 12:00+02';

async function waitForLocks(admin, count) {
  for (let i = 0; i < 200; i += 1) {
    // pg_locks, nie pg_stat_activity: to drugie jest w otwartej transakcji zamrożone
    const { rows } = await admin.query('select count(*)::int as n from pg_locks where not granted');
    if (rows[0].n >= count) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

async function races() {
  console.log('\nWyścigi');
  const admin = await connect();
  const { rows: [{ id: restaurant }] } = await admin.query(`
    insert into public.restaurants (slug, name, notify_email) values ('rsaas-race', 'Wyścig', 'race@example.com') returning id`);
  await admin.query('insert into public.settings (restaurant_id) values ($1)', [restaurant]);
  await admin.query(`insert into public.opening_hours (restaurant_id, weekday, opens_min, closes_min)
    select $1, d, 0, 1440 from generate_series(1, 7) d`, [restaurant]);
  await admin.query(`insert into public.order_settings (restaurant_id, enabled, menu, max_per_hour)
    values ($1, true, '{"categories":[{"id":"k","name":"K","items":[{"id":"woda","name":"Woda","price":1000}]}]}', 1000)`, [restaurant]);
  const userId = randomUUID();
  await admin.query('insert into auth.users (id) values ($1)', [userId]);
  await admin.query('insert into public.staff (user_id, restaurant_id) values ($1, $2)', [userId, restaurant]);

  const body = (phone) => JSON.stringify({
    mode: 'pickup', when: 'asap', lines: [{ item: 'woda', qty: 1, options: [] }], name: 'Test', phone,
    payment: 'cash', expected_total: 1000,
  });

  // Wszyscy stają na blokadzie restauracji (po sprawdzeniu powtórki), potem ruszają naraz.
  async function together(calls) {
    const workers = await Promise.all(calls.map(() => connect()));
    await admin.query('begin');
    await admin.query(`select pg_advisory_xact_lock(hashtextextended('orders:' || $1::text, 0))`, [restaurant]);
    const pending = calls.map(([requestId, phone], i) => workers[i]
      .query('select private.create_order_at($1, $2, $3, $4, $5) as r', [NOON, 'rsaas-race', requestId, token(), body(phone)])
      .then((q) => q.rows[0].r, (e) => ({ ok: false, error: e.message })));
    const overlapped = await waitForLocks(admin, calls.length);
    await admin.query('commit');
    const results = await Promise.all(pending);
    await Promise.all(workers.map(close));
    return { results, overlapped };
  }
  const reset = () => admin.query('delete from public.orders where restaurant_id = $1', [restaurant]);
  const count = async () => (await admin.query('select count(*)::int as n from public.orders where restaurant_id = $1', [restaurant])).rows[0].n;

  const same = randomUUID();
  let { results, overlapped } = await together(Array.from({ length: 10 }, () => [same, '+48600100000']));
  let n = await count();
  report(overlapped && n === 1 && results.every((r) => r.ok) && results.filter((r) => r.created).length === 1,
    '10 × ten sam request_id → 1 zamówienie', `zapisane ${n}, created ${results.filter((r) => r.created).length}, naraz: ${overlapped}`);

  await reset();
  ({ results, overlapped } = await together(Array.from({ length: 10 }, (_, i) => [randomUUID(), `+4860020000${i}`])));
  const numbers = results.map((r) => r.order?.number).sort((a, b) => a - b);
  report(overlapped && numbers.join() === '1,2,3,4,5,6,7,8,9,10', '10 numerów telefonu → numery bez dziur i powtórek', numbers.join());

  await reset();
  ({ results, overlapped } = await together(Array.from({ length: 5 }, () => [randomUUID(), '+48600300000'])));
  n = await count();
  report(overlapped && n === 2 && results.filter((r) => r.error === 'limit').length === 3,
    '5 × ten sam telefon → najwyżej 2', `zapisane ${n}, limit ${results.filter((r) => r.error === 'limit').length}`);

  // Przyjęcie i anulowanie naraz: wiersz trzyma trzecia transakcja, obie strony na nim czekają.
  const rounds = 10;
  const tally = { accepted: 0, cancelled: 0, bad: 0 };
  const [guest, staff] = await Promise.all([connect(), connect()]);
  await guest.query('set role anon');
  await staff.query('set role authenticated');
  await staff.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: userId })]);
  for (let i = 0; i < rounds; i += 1) {
    await reset();
    const tok = token();
    await admin.query('select private.create_order_at($1, $2, $3, $4, $5)', [NOON, 'rsaas-race', randomUUID(), tok, body('+48600400000')]);
    const { rows: [{ id }] } = await admin.query('select id from public.orders where restaurant_id = $1', [restaurant]);
    await admin.query('begin');
    await admin.query('select 1 from public.orders where id = $1 for update', [id]);
    const cancel = () => guest.query('select public.cancel_order_by_token($1) as r', [tok]).then((q) => q.rows[0].r);
    const accept = () => staff.query(`select public.staff_set_order_status($1, 'accepted') as r`, [id]).then((q) => q.rows[0].r);
    // na zmianę, kto pierwszy stanie w kolejce
    const first = (i % 2 ? accept : cancel)();
    await waitForLocks(admin, 1);
    const second = (i % 2 ? cancel : accept)();
    const both = await waitForLocks(admin, 2);
    await admin.query('commit');
    const [a, b] = await Promise.all([first, second]);
    const [accepted, cancelled] = i % 2 ? [a, b] : [b, a];
    const { rows: [{ status }] } = await admin.query('select status from public.orders where id = $1', [id]);
    if (both && accepted.ok && cancelled.error === 'too_late' && status === 'accepted') tally.accepted += 1;
    else if (both && cancelled.ok && accepted.error === 'conflict' && status === 'cancelled') tally.cancelled += 1;
    else tally.bad += 1;
  }
  report(tally.bad === 0 && tally.accepted > 0 && tally.cancelled > 0, `przyjęcie i anulowanie naraz (${rounds} prób) → wygrywa jedno`,
    `przyjęte ${tally.accepted}, anulowane ${tally.cancelled}, błędne ${tally.bad}`);

  await admin.query('delete from public.restaurants where id = $1', [restaurant]);
  await admin.query('delete from auth.users where id = $1', [userId]);
  await Promise.all([admin, guest, staff].map(close));
}

// ── przebieg ──────────────────────────────────────────────────────────
try {
  run('initdb.exe', ['-D', cluster, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--locale=C',
    '--locale-provider=builtin', '--builtin-locale=C.UTF-8']);
  // stdio 'ignore': z potokami pg_ctl potrafi zawisnąć, bo serwer dziedziczy uchwyty
  run('pg_ctl.exe', ['-D', cluster, '-l', join(dataDir, 'server.log'), '-o', `-p ${PORT} -c listen_addresses=${HOST} -c fsync=off`, '-w', 'start'], 'ignore');
  started = true;

  const setup = await connect();
  await setup.query(STUBS);
  const { rows: [{ version }] } = await setup.query('select version()');
  await close(setup);
  console.log(version);

  const migrations = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  const before = migrations.filter((f) => f < '0012');
  for (const file of before) await runFile(join(migrationsDir, file));
  console.log(`Migracje ${before[0].slice(0, 4)}–${before.at(-1).slice(0, 4)}: ${before.length} plików`);

  const tests = readdirSync(testsDir).filter((f) => f.endsWith('_test.sql')).sort();
  const oldTests = tests.filter((f) => !['orders_0012_test.sql', 'soon_min_0013_test.sql', 'staff_soon_min_0014_test.sql', 'same_moment_0015_test.sql', 'isolation_test.sql'].includes(f));
  if (ONLY !== 'wyscigi') await runTests(oldTests, `Stare testy przed 0012 (${oldTests.length})`);

  console.log('');
  const after = migrations.filter((f) => f >= '0012');
  for (const file of after) {
    await runFile(join(migrationsDir, file));
    await runFile(join(migrationsDir, file));
    report(true, `${file} × 2`);
  }

  if (ONLY !== 'wyscigi') await runTests(tests, `Wszystkie testy po 0012 (${tests.length})`);
  if (ONLY !== 'sql') {
    await races();
    await reservationRaces({ connect, close, report, waitForLocks });
  }

  if (extraFile) {
    console.log(`\nDodatkowy plik: ${extraFile}`);
    await runFile(extraFile, { echo: true });
    report(true, 'dodatkowy plik');
  }
} catch (error) {
  report(false, 'przerwane', error.message);
} finally {
  await Promise.allSettled([...clients].map(close));
  cleanup();
}

console.log(failures ? `\nBŁĘDY: ${failures}` : '\nWSZYSTKO OK');
process.exitCode = failures ? 1 : 0;
