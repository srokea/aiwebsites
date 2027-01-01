// RSaaS. Wyścigi przy rezerwacjach stolików. Odpala je run-local.mjs na jednorazowym Postgresie.
// Bramka: admin trzyma SHARE na private.table_holds, więc wszyscy zdążą sprawdzić „wolne”
// i stają dopiero przy zapisie zajętości. Po zwolnieniu ruszają naraz.
import { randomUUID } from 'node:crypto';

const DAY = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

export async function reservationRaces({ connect, close, report, waitForLocks }) {
  console.log('\nWyścigi: rezerwacje stolików');
  const admin = await connect();
  const one = async (sql, args) => (await admin.query(sql, args)).rows[0];
  const { id: rest } = await one(`insert into public.restaurants (slug, name) values ('rsaas-stoliki', 'Stoliki') returning id`);
  await admin.query('insert into public.settings (restaurant_id, max_party) values ($1, 2)', [rest]);
  const userId = randomUUID();
  await admin.query('insert into auth.users (id) values ($1)', [userId]);
  await admin.query(`insert into public.staff (user_id, restaurant_id, role) values ($1, $2, 'owner')`, [userId, rest]);

  const day = DAY(7);
  const reset = async (tables) => {
    await admin.query('delete from public.reservations where restaurant_id = $1', [rest]);
    await admin.query('delete from public.closures where restaurant_id = $1', [rest]);
    await admin.query('delete from public.guests where restaurant_id = $1', [rest]);
    await admin.query('delete from public.dining_tables where restaurant_id = $1', [rest]);
    await admin.query('delete from public.opening_hours where restaurant_id = $1', [rest]);
    await admin.query(`insert into public.opening_hours select $1, d, 720, 1380 from generate_series(1, 7) d`, [rest]);
    return (await admin.query(`insert into public.dining_tables (restaurant_id, label, seats, sort)
      select $1, n::text, 2, n from generate_series(1, $2::int) n returning id`, [rest, tables])).rows.map((r) => r.id);
  };
  const settle = (p) => p.then((q) => q.rows[0].r, (e) => ({ ok: false, raw: `${e.code} ${e.message}` }));
  const asStaff = async (c) => {
    await c.query('set role authenticated');
    await c.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: userId })]);
  };
  const guest = (c, i, { time = '18:00', id = randomUUID() } = {}) => settle(c.query(
    `select public.create_reservation('rsaas-stoliki', $1, $2, $3, 2, 120, 'Gość', $4, 'g@example.com') as r`,
    [id, day, time, `+48600${String(100000 + i)}`]));
  const staffAdd = (c, id, table = null) => settle(c.query(
    `select public.staff_create_reservation('rsaas-stoliki', $1, 'phone', $2, '18:00', 2, 120, 'Telefon', '+48700100200', null, null, $3) as r`,
    [id, day, table]));

  /** Wszystkie wywołania naraz; `during` leci, gdy pierwsi stoją już na bramce. */
  async function gate(n, call, { staff = false, during } = {}) {
    const workers = await Promise.all(Array.from({ length: n }, () => connect()));
    if (staff) await Promise.all(workers.map(asStaff));
    await admin.query('begin');
    await admin.query('lock table private.table_holds in share mode');
    const pending = workers.map((c, i) => call(c, i));
    const overlapped = await waitForLocks(admin, n);
    const extra = during?.();
    if (extra) await new Promise((r) => setTimeout(r, 300));
    await admin.query('commit');
    const results = await Promise.all(pending);
    const side = await extra;
    await Promise.all(workers.map(close));
    return { results, overlapped, side };
  }
  const errors = (rs) => rs.filter((r) => r.raw).map((r) => r.raw);
  const held = async () => (await one(`select count(*)::int as n from public.reservations where restaurant_id = $1 and status = 'confirmed'`, [rest])).n;

  // 1. Dwunastu gości, trzy stoliki, ta sama godzina: trzy rezerwacje, reszta czyste „zajęte”.
  const raw = []; let bad = 0; let naraz = true;
  for (let round = 0; round < 3; round += 1) {
    await reset(3);
    const { results, overlapped } = await gate(12, (c, i) => guest(c, i));
    raw.push(...errors(results)); naraz &&= overlapped;
    if (await held() !== 3 || results.filter((r) => r.ok).length !== 3 || results.filter((r) => r.error === 'slot_taken').length !== 9) bad += 1;
  }
  report(naraz && !bad && !raw.length, '12 gości na 3 stoliki → 3 rezerwacje, 9 × „zajęte”', `złe rundy ${bad}, błędy serwera ${raw.length} ${raw[0] ?? ''}`);

  // 2. Dwa kliknięcia „Zapisz” w panelu: jedna rezerwacja, obie odpowiedzi ok.
  await reset(3);
  const same = randomUUID();
  let { results } = await gate(4, (c) => staffAdd(c, same), { staff: true });
  report(await held() === 1 && results.every((r) => r.ok), 'panel: 4 × ten sam zapis → 1 rezerwacja, bez błędu', errors(results)[0]);

  // 3. Obsługa zamienia dwie pary stolikami z dwóch telefonów naraz.
  raw.length = 0;
  for (let round = 0; round < 3; round += 1) {
    const [t1, t2] = await reset(2);
    const setup = await connect(); await asStaff(setup);
    const a = await staffAdd(setup, randomUUID(), t1); const b = await staffAdd(setup, randomUUID(), t2);
    await close(setup);
    const moves = [[a.reservation.id, t2], [b.reservation.id, t1]];
    ({ results } = await gate(2, (c, i) => settle(c.query(
      `select public.staff_update_reservation($1, $2, '18:00', 2, 120, array[$3]::smallint[]) as r`, [moves[i][0], day, moves[i][1]])), { staff: true }));
    raw.push(...errors(results));
  }
  report(!raw.length, 'zamiana dwóch stolików naraz → zrozumiała odpowiedź', `błędy serwera ${raw.length} ${raw[0] ?? ''}`);

  // 4–6. Właściciel zamyka termin w chwili, gdy gość właśnie zapisuje rezerwację.
  // Dobrze: gość dostał odmowę ALBO właściciel widzi tę rezerwację w odpowiedzi.
  const owner = await connect(); await asStaff(owner);
  const against = async (label, sql, args, seen) => {
    const tables = await reset(1);
    const { results: [g], side } = await gate(1, (c) => guest(c, 1), { during: () => settle(owner.query(sql, args(tables))) });
    report(!g.raw && !side.raw && (!g.ok || seen(side)), label, `gość: ${g.ok ? 'zapisany' : g.error ?? g.raw}, właściciel: ${side.raw ?? (seen(side) ? 'widzi' : 'NIE widzi')}`);
  };
  await against('blokada dnia kontra rezerwacja w tej samej chwili',
    `select public.staff_create_closure('rsaas-stoliki', $1) as r`, () => [day], (r) => r.affected?.length === 1);
  await against('wyłączenie stolika kontra rezerwacja w tej samej chwili',
    `select public.staff_update_table('rsaas-stoliki', $1::smallint, null, null, false) as r`, ([t]) => [t], (r) => r.conflicts?.length === 1);
  const hours = JSON.stringify(Array.from({ length: 7 }, (_, i) => ({ weekday: i + 1, opens_min: 720, closes_min: 1080 })));
  await against('krótsze godziny kontra rezerwacja w tej samej chwili',
    `select public.staff_set_opening_hours('rsaas-stoliki', $1::jsonb) as r`, () => [hours], (r) => r.conflicts?.length === 1);


  // 7–9. Odwrotnie: zmiana właściciela już leci, ale jeszcze się nie zapisała, a gość klika „Rezerwuj”.
  const late = async (label, sql, args) => {
    const tables = await reset(1);
    const c = await connect();
    await owner.query('begin');
    const side = await settle(owner.query(sql, args(tables)));
    const pending = guest(c, 1);
    await new Promise((r) => setTimeout(r, 300));
    await owner.query('commit');
    const g = await pending;
    await close(c);
    report(side.ok === true && !g.ok && !g.raw, label, `gość: ${g.ok ? 'zapisany mimo zmiany' : g.error ?? g.raw}`);
  };
  await late('rezerwacja tuż po blokadzie dnia → odmowa', `select public.staff_create_closure('rsaas-stoliki', $1) as r`, () => [day]);
  await late('rezerwacja tuż po skróceniu godzin → odmowa', `select public.staff_set_opening_hours('rsaas-stoliki', $1::jsonb) as r`, () => [hours]);
  // wyłączyć wolno tylko, gdy zostaje inny stolik dla grupy, więc drugi jest na tę godzinę zajęty
  {
    const [t1, t2] = await reset(2);
    await staffAdd(owner, randomUUID(), t2);
    const c = await connect();
    await owner.query('begin');
    const side = await settle(owner.query(`select public.staff_update_table('rsaas-stoliki', $1::smallint, null, null, false) as r`, [t1]));
    const pending = guest(c, 1);
    await new Promise((r) => setTimeout(r, 300));
    await owner.query('commit');
    const g = await pending;
    await close(c);
    report(side.ok === true && !g.ok && !g.raw, 'rezerwacja na stolik właśnie wyłączany → odmowa', `gość: ${g.ok ? 'zapisany przy wyłączonym stoliku' : g.error ?? g.raw}`);
  }

  await reset(0);
  await admin.query('delete from public.restaurants where id = $1', [rest]);
  await admin.query('delete from auth.users where id = $1', [userId]);
  await Promise.all([admin, owner].map(close));
}
