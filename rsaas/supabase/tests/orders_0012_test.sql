-- =====================================================================
-- RSaaS — testy migracji 0012 (zamówienia jedzenia)
--   psql "$RSAAS_DB_URL" -v ON_ERROR_STOP=1 -f rsaas/supabase/tests/orders_0012_test.sql
--   (lokalnie bez psql: node rsaas/supabase/tests/run-local.mjs)
-- Jedna transakcja zakończona ROLLBACK, niczego nie zostawia. Wynik: „WSZYSTKIE TESTY OK” albo „FAIL: …”.
-- Dwie restauracje A i B (izolacja). Godziny testowane przez private.*_at z ustaloną chwilą, więc wynik
-- nie zależy od pory dnia. Wyścigi są w run-local.mjs.
-- =====================================================================

begin;

create function pg_temp.ok(p_cond boolean, p_msg text) returns void
language plpgsql as $$
begin
  if p_cond is distinct from true then
    raise exception 'FAIL: %', p_msg;
  end if;
end;
$$;

create function pg_temp.as_user(p_user uuid) returns void
language sql as $$
  select set_config('request.jwt.claims',
    case when p_user is null then '' else json_build_object('sub', p_user, 'role', 'authenticated')::text end, true);
$$;

create function pg_temp.err(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlstate || ' ' || sqlerrm;
end;
$$;

-- poniedziałek 3.06.2030, czas w Warszawie
create function pg_temp.at(p_time text, p_day date default '2030-06-03') returns timestamptz
language sql as $$ select (p_day + p_time::time) at time zone 'Europe/Warsaw'; $$;

create function pg_temp.tok(p_seed text) returns text
language sql as $$ select encode(sha256(convert_to(p_seed, 'UTF8')), 'hex'); $$;

create sequence pg_temp.phone_seq;

-- Zamówienie z domyślnymi danymi; p_over nadpisuje pola. Domyślnie pozycja „woda” za 1000, odbiór, asap.
create function pg_temp.body(p_over jsonb default '{}') returns jsonb
language sql as $$
  select jsonb_build_object(
    'mode', 'pickup', 'when', 'asap', 'lines', '[{"item":"woda","qty":1,"options":[]}]'::jsonb,
    'name', 'Gość Testowy', 'phone', '+48600' || lpad(nextval('pg_temp.phone_seq')::text, 6, '0'),
    'email', null, 'address', null, 'payment', 'cash', 'comment', null, 'expected_total', 1000, 'ref', null
  ) || p_over;
$$;

create function pg_temp.line(p_line text, p_total int) returns jsonb
language sql as $$
  select pg_temp.body(jsonb_build_object('lines', jsonb_build_array(p_line::jsonb), 'expected_total', p_total));
$$;

create function pg_temp.mk(p_body jsonb, p_slug text default 'rsaas-test-a', p_now timestamptz default null) returns jsonb
language sql as $$
  select private.create_order_at(coalesce(p_now, pg_temp.at('13:00')), p_slug, gen_random_uuid(),
                                 pg_temp.tok(gen_random_uuid()::text), p_body);
$$;

insert into public.restaurants (slug, name, address, phone, notify_email, active) values
  ('rsaas-test-a', 'Test A', 'ul. Testowa 1, Gdańsk', '500 000 001', 'a@example.com', false),
  ('rsaas-test-b', 'Test B', 'ul. Testowa 2, Gdańsk', '500 000 002', 'b@example.com', true),
  ('rsaas-test-c', 'Test C', 'ul. Testowa 3, Gdańsk', '500 000 003', 'c@example.com', true);

insert into public.settings (restaurant_id, timezone)
select id, 'Europe/Warsaw' from public.restaurants where slug in ('rsaas-test-a', 'rsaas-test-b');

-- A: pon 12–22, wtorek zamknięte, pt 12–24, reszta 12–22 (nd. też, dla dni zmiany czasu)
insert into public.opening_hours (restaurant_id, weekday, opens_min, closes_min)
select x.id, d, 720, case when d = 5 then 1440 else 1320 end
from public.restaurants x, generate_series(1, 7) d
where x.slug in ('rsaas-test-a', 'rsaas-test-b') and not (x.slug = 'rsaas-test-a' and d = 2);

insert into public.order_settings (restaurant_id, enabled, menu, pickup, delivery, delivery_min_total, delivery_fee,
  delivery_area, max_per_hour)
select id, true, $menu$
{ "version":"2026-12-31",
  "categories":[
    { "id":"pizza","name":"Pizza","kind":"pizza","short":"Pizza","items":[
      { "id":"p-a","name":"Pizza A","desc":"","sizes":[{"id":"26","label":"26 cm","price":3000},{"id":"32","label":"32 cm","price":3700}],"groups":["dodatki"] } ]},
    { "id":"inne","name":"Inne","note":null,"items":[
      { "id":"woda","name":"Woda","desc":"0,5 l","price":1000 },
      { "id":"burger","name":"Burger","desc":"wołowina","price":3300,"groups":["sos"] },
      { "id":"off-item","name":"Wyłączone","price":1000,"off":true,"groups":[] },
      { "id":"dine-item","name":"Na miejscu","price":1000,"dine":true,"groups":[] },
      { "id":"drogie","name":"Drogie","price":100000 } ]}],
  "groups":{
    "dodatki":{ "name":"Dodatki","min":0,"max":2,"options":[
      {"id":"ser","name":"Ser","prices":{"26":700,"32":850}},
      {"id":"oliwa","name":"Oliwa","price":300},
      {"id":"bazylia","name":"Bazylia","price":0},
      {"id":"tylko26","name":"Tylko 26","prices":{"26":100}},
      {"id":"brak","name":"Brak","price":100,"off":true} ]},
    "sos":{ "name":"Sos","min":1,"max":1,"options":[
      {"id":"bbq","name":"BBQ","price":0},
      {"id":"czosnkowy","name":"Czosnkowy","price":200} ]}} }
$menu$::jsonb, true, true, 4000, 800, 'Testowo, do 5 km', 1000
from public.restaurants where slug = 'rsaas-test-a';

insert into public.order_settings (restaurant_id, enabled, menu, max_per_hour)
select id, true, '{"categories":[{"id":"k","name":"K","items":[{"id":"zupa","name":"Zupa B","price":1500}]}]}'::jsonb, 1000
from public.restaurants where slug = 'rsaas-test-b';

do $$
declare
  A        constant text := 'rsaas-test-a';
  B        constant text := 'rsaas-test-b';
  v_a      uuid := (select id from public.restaurants where slug = 'rsaas-test-a');
  v_b      uuid := (select id from public.restaurants where slug = 'rsaas-test-b');
  u_a      uuid := gen_random_uuid();
  u_b      uuid := gen_random_uuid();
  u_out    uuid := gen_random_uuid();
  j        jsonb;
  k        jsonb;
  v_body   jsonb;
  v_req    uuid := gen_random_uuid();
  v_tok    text := pg_temp.tok('t1');
  v_tok2   text := pg_temp.tok('t2');
  v_menu   jsonb;
  v_times  text[];
  v_id     uuid;
  v_id2    uuid;
  v_bad    text;
  v_f      text;
  v_role   text;
begin
  insert into auth.users (id, email) values (u_a, 'oa@example.com'), (u_b, 'ob@example.com'), (u_out, 'x@example.com');
  insert into public.staff (user_id, restaurant_id) values (u_a, v_a), (u_b, v_b);
  select menu into v_menu from public.order_settings where restaurant_id = v_a;

  -- ── 1. Ceny ────────────────────────────────────────────────────────
  j := pg_temp.mk(pg_temp.line('{"item":"p-a","size":"32","options":["ser","oliwa"],"qty":2,"note":" bez cebuli "}', 9700));
  perform pg_temp.ok((j->>'ok')::boolean and (j->'order'->>'total')::int = 9700, 'rozmiar + opcje ' || j::text);
  perform pg_temp.ok(j->'order'->'lines'->0 = '{"name":"Pizza A","size_label":"32 cm","options":["Ser","Oliwa"],"qty":2,"note":"bez cebuli","total":9700}'::jsonb,
    'kształt pozycji ' || (j->'order'->'lines')::text);
  j := pg_temp.mk(pg_temp.line('{"item":"p-a","size":"26","options":["ser","bazylia"],"qty":1}', 3700));
  perform pg_temp.ok((j->>'ok')::boolean, 'cena opcji dla rozmiaru 26 i opcja za 0 ' || j::text);
  j := pg_temp.mk(pg_temp.line('{"item":"burger","options":["bbq"],"qty":1}', 3300));
  perform pg_temp.ok((j->>'ok')::boolean and j->'order'->'lines'->0->'size_label' = 'null'::jsonb, 'bez rozmiaru ' || j::text);
  -- cena z żądania nic nie znaczy
  j := pg_temp.mk(pg_temp.line('{"item":"woda","qty":3,"price":1,"total":3,"unit":1}', 3000));
  perform pg_temp.ok((j->>'ok')::boolean and (j->'order'->>'subtotal')::int = 3000, 'cena z żądania ignorowana');
  j := pg_temp.mk(pg_temp.line('{"item":"woda","qty":3,"price":1}', 3));
  perform pg_temp.ok(j->>'error' = 'price_changed' and (j->>'total')::int = 3000, 'price_changed z kwotą ' || j::text);

  foreach v_bad in array array[
    '{"item":"nie-ma","qty":1}', '{"item":"off-item","qty":1}', '{"item":"dine-item","qty":1}',
    '{"item":"p-a","size":"50","qty":1}', '{"item":"p-a","size":"32","options":["tylko26"],"qty":1}',
    '{"item":"p-a","size":"32","options":["brak"],"qty":1}', '{"item":"p-a","size":"32","options":["zniknela"],"qty":1}']
  loop
    j := pg_temp.mk(pg_temp.line(v_bad, 1));
    perform pg_temp.ok(j->>'error' = 'unavailable' and j->>'item' = v_bad::jsonb->>'item', 'unavailable: ' || v_bad || ' → ' || j::text);
  end loop;

  foreach v_bad in array array[
    '{"item":"p-a","qty":1}',                                                  -- brak wymaganego rozmiaru
    '{"item":"woda","size":"26","qty":1}',                                     -- rozmiar przy pozycji bez rozmiarów
    '{"item":"p-a","size":"26","options":["ser","ser"],"qty":1}',              -- powtórzona opcja
    '{"item":"woda","options":["ser"],"qty":1}',                               -- opcja spoza grup pozycji
    '{"item":"burger","options":[],"qty":1}',                                  -- poniżej min
    '{"item":"burger","options":["bbq","czosnkowy"],"qty":1}',                 -- powyżej max
    '{"item":"p-a","size":"26","options":["ser","oliwa","bazylia"],"qty":1}',  -- powyżej max
    '{"item":"woda","qty":0}', '{"item":"woda","qty":21}', '{"item":"woda","qty":2.5}', '{"item":"woda","qty":"1"}',
    '{"item":"woda","qty":1,"options":"ser"}', '{"item":"woda","qty":1,"options":[1]}', '{"item":5,"qty":1}',
    '"woda"']
  loop
    j := pg_temp.mk(pg_temp.line(v_bad, 1));
    perform pg_temp.ok(j->>'error' = 'invalid', 'invalid: ' || v_bad || ' → ' || j::text);
  end loop;
  j := pg_temp.mk(pg_temp.line(jsonb_build_object('item', 'woda', 'qty', 1, 'note', repeat('a', 141))::text, 1000));
  perform pg_temp.ok(j->>'error' = 'invalid', 'notatka 141 znaków');

  -- dowóz: minimum liczone bez dowozu, koszt doliczony
  v_body := '{"mode":"delivery","address":{"street":"ul. Testowa 5","city":"Testowo","flat":"2"}}';
  j := pg_temp.mk(pg_temp.body(v_body || '{"lines":[{"item":"woda","qty":3}],"expected_total":3800}'));
  perform pg_temp.ok(j->>'error' = 'min_total' and (j->>'min_total')::int = 4000, 'min_total bez dowozu ' || j::text);
  j := pg_temp.mk(pg_temp.body(v_body || '{"lines":[{"item":"woda","qty":4}],"expected_total":4800}'));
  perform pg_temp.ok((j->>'ok')::boolean and (j->'order'->>'delivery_fee')::int = 800 and (j->'order'->>'total')::int = 4800
    and j->'order'->>'mode' = 'delivery', 'dowóz ' || j::text);

  -- max_total
  j := pg_temp.mk(pg_temp.line('{"item":"drogie","qty":1}', 100000));
  perform pg_temp.ok(j->>'error' = 'limit', 'ponad max_total ' || j::text);

  -- zmiana menu nie rusza starych zamówień
  v_req := gen_random_uuid();
  j := private.create_order_at(pg_temp.at('13:00'), A, v_req, v_tok, pg_temp.body('{"phone":"+48600999001"}'));
  update public.order_settings set menu = jsonb_set(menu, '{categories,1,items,0,price}', '9999') where restaurant_id = v_a;
  k := public.get_order_by_token(v_tok);
  perform pg_temp.ok((k->'order'->>'total')::int = 1000 and (k->'order'->'lines'->0->>'total')::int = 1000, 'snapshot po zmianie menu');
  update public.order_settings set menu = v_menu where restaurant_id = v_a;

  -- ── 2. Widok po tokenie: bez danych gościa ─────────────────────────
  j := private.create_order_at(pg_temp.at('13:00'), A, gen_random_uuid(), v_tok2,
    pg_temp.body('{"mode":"delivery","name":"Ktos Tajny","phone":"+48600999002","email":"Tajny@Example.com","comment":"tajny komentarz",
      "address":{"street":"ul. Sekretna 7","city":"Testowo"},"lines":[{"item":"woda","qty":4}],"expected_total":4800,"ref":"ulotka"}'));
  perform pg_temp.ok((j->>'ok')::boolean, 'zamówienie z pełnymi danymi ' || j::text);
  -- klucz „address” ma tylko restauracja, więc sprawdzamy samą część „order”
  foreach v_bad in array array[(j->'order')::text, (public.get_order_by_token(v_tok2)->'order')::text] loop
    perform pg_temp.ok(v_bad !~* 'Tajny|600999002|Sekretna|komentarz|ulotka|guest_|address|example\.com', 'dane gościa w widoku: ' || v_bad);
  end loop;
  k := public.get_order_by_token(v_tok2);
  perform pg_temp.ok((select array_agg(x order by x) from jsonb_object_keys(k->'order') x)
    = array['cancellable','created_at','delivery_fee','eta','lines','mode','number','overdue','payment','reject_reason','status','subtotal','total','when'],
    'klucze ORDER_VIEW ' || (k->'order')::text);
  perform pg_temp.ok(k->'restaurant' = '{"name":"Test A","address":"ul. Testowa 1, Gdańsk","phone":"500 000 001"}'::jsonb, 'RESTAURANT');
  perform pg_temp.ok(public.get_order_by_token('zly')->>'error' = 'not_found' and public.get_order_by_token(null)->>'error' = 'not_found'
    and public.get_order_by_token(pg_temp.tok('inny'))->>'error' = 'not_found', 'zły token');
  update public.orders set created_at = now() - interval '9 minutes' where token_hash = private.token_hash(v_tok2);
  perform pg_temp.ok(not (public.get_order_by_token(v_tok2)->'order'->>'overdue')::boolean, '9 min: jeszcze nie overdue');
  update public.orders set created_at = now() - interval '11 minutes' where token_hash = private.token_hash(v_tok2);
  perform pg_temp.ok((public.get_order_by_token(v_tok2)->'order'->>'overdue')::boolean, '11 min: overdue');
  update public.orders set created_at = pg_temp.at('13:00') where token_hash = private.token_hash(v_tok2);

  -- ── 3. Kody błędów i dane ──────────────────────────────────────────
  perform pg_temp.ok(pg_temp.mk(pg_temp.body(), 'nie-ma')->>'error' = 'not_found', 'zły slug');
  perform pg_temp.ok(pg_temp.mk(pg_temp.body(), 'rsaas-test-c')->>'error' = 'not_configured', 'brak settings');
  perform pg_temp.ok(private.create_order_at(pg_temp.at('13:00'), A, null, v_tok, pg_temp.body())->>'error' = 'invalid', 'brak request_id');
  perform pg_temp.ok(private.create_order_at(pg_temp.at('13:00'), A, gen_random_uuid(), 'abc', pg_temp.body())->>'error' = 'invalid', 'zły token');
  perform pg_temp.ok(private.create_order_at(pg_temp.at('13:00'), A, gen_random_uuid(), v_tok, pg_temp.body())->>'error' = 'invalid',
    'token użyty przy innym zamówieniu');
  perform pg_temp.ok(private.create_order_at(pg_temp.at('13:00'), A, gen_random_uuid(), pg_temp.tok('n'), null)->>'error' = 'invalid', 'brak treści');
  foreach v_bad in array array[
    '{"mode":"drone"}', '{"payment":"blik"}', '{"name":"  "}', '{"name":5}', '{"phone":"600000000"}', '{"phone":null}',
    '{"email":"zly"}', '{"when":"25:00"}', '{"when":null}', '{"expected_total":"1000"}', '{"expected_total":null}',
    '{"lines":[]}', '{"lines":{}}', '{"ref":"Zły Ref"}',
    '{"mode":"delivery"}', '{"mode":"delivery","address":{"city":"X"}}', '{"mode":"delivery","address":{"street":"X","city":" "}}',
    '{"mode":"delivery","address":{"street":"X","city":"Y","flat":"123456789012345678901"}}']
  loop
    j := pg_temp.mk(pg_temp.body(v_bad::jsonb));
    perform pg_temp.ok(j->>'error' = 'invalid', 'dane: ' || v_bad || ' → ' || j::text);
  end loop;
  j := pg_temp.mk(pg_temp.body(jsonb_build_object('name', repeat('a', 81))));
  perform pg_temp.ok(j->>'error' = 'invalid', 'imię 81 znaków');
  j := pg_temp.mk(pg_temp.body(jsonb_build_object('comment', repeat('a', 301))));
  perform pg_temp.ok(j->>'error' = 'invalid', 'komentarz 301 znaków');
  j := pg_temp.mk(pg_temp.body(jsonb_build_object('lines',
    (select jsonb_agg('{"item":"woda","qty":1}'::jsonb) from generate_series(1, 31)), 'expected_total', 31000)));
  perform pg_temp.ok(j->>'error' = 'invalid', '31 pozycji');
  j := pg_temp.mk(pg_temp.body('{"address":{"street":"ul. Zbędna 1","city":"X"},"phone":"+48600999003"}'));
  perform pg_temp.ok((j->>'ok')::boolean and (select address is null from public.orders where guest_phone = '+48600999003'),
    'odbiór: adres nie jest zapisywany');

  -- disabled
  update public.order_settings set pay_card = false where restaurant_id = v_a;
  perform pg_temp.ok(pg_temp.mk(pg_temp.body('{"payment":"card"}'))->>'error' = 'invalid', 'karta wyłączona');
  perform pg_temp.ok(private.order_config_at(pg_temp.at('13:00'), A)->'payments' = '["cash"]'::jsonb, 'payments bez karty');
  update public.order_settings set pay_card = true where restaurant_id = v_a;
  perform pg_temp.ok(pg_temp.mk(pg_temp.body('{"mode":"delivery"}'), B)->>'error' = 'disabled', 'B bez dowozu');
  update public.order_settings set enabled = false where restaurant_id = v_a;
  perform pg_temp.ok(pg_temp.mk(pg_temp.body())->>'error' = 'disabled', 'enabled=false');
  j := private.order_config_at(pg_temp.at('13:00'), A);
  perform pg_temp.ok((j->>'ok')::boolean and not (j->>'enabled')::boolean and j->'menu' = 'null'::jsonb and j->'times' = '[]'::jsonb
    and j->'delivery'->'times' = '[]'::jsonb and j->'payments' = '[]'::jsonb, 'config wyłączony ' || j::text);
  update public.order_settings set enabled = true where restaurant_id = v_a;
  update public.restaurants set notify_email = null where id = v_a;
  perform pg_temp.ok(pg_temp.mk(pg_temp.body())->>'error' = 'disabled', 'brak notify_email');
  perform pg_temp.ok(not (private.order_config_at(pg_temp.at('13:00'), A)->>'enabled')::boolean, 'config bez notify_email');
  update public.restaurants set notify_email = 'a@example.com' where id = v_a;
  perform pg_temp.ok(public.get_order_config('nie-ma')->>'error' = 'not_found'
    and public.get_order_config('rsaas-test-c')->>'error' = 'not_found', 'config: not_found');
  perform pg_temp.ok((public.get_order_config(A)->>'ok')::boolean, 'publiczne get_order_config działa');
  perform pg_temp.ok(public.create_order('nie-ma', gen_random_uuid(), v_tok, pg_temp.body())->>'error' = 'not_found', 'publiczne create_order działa');

  -- ── 4. Powtórka ────────────────────────────────────────────────────
  v_req := gen_random_uuid();
  v_body := pg_temp.body('{"phone":"+48600999010"}');
  j := private.create_order_at(pg_temp.at('13:00'), A, v_req, pg_temp.tok('r1'), v_body);
  k := private.create_order_at(pg_temp.at('13:01'), A, v_req, pg_temp.tok('r1'), v_body);
  perform pg_temp.ok((j->>'created')::boolean and not (k->>'created')::boolean and (k->>'ok')::boolean
    and k->'order'->>'number' = j->'order'->>'number', 'powtórka ' || k::text);
  k := private.create_order_at(pg_temp.at('23:00'), A, v_req, pg_temp.tok('r1'), v_body);
  perform pg_temp.ok((k->>'ok')::boolean and not (k->>'created')::boolean, 'powtórka po zamknięciu');
  k := private.create_order_at(pg_temp.at('13:02'), A, v_req, pg_temp.tok('r1'), v_body || '{"phone":"+48600999011"}');
  perform pg_temp.ok(k->>'error' = 'invalid', 'powtórka z innym telefonem ' || k::text);
  k := private.create_order_at(pg_temp.at('13:02'), A, v_req, pg_temp.tok('r2'), v_body);
  perform pg_temp.ok((k->>'ok')::boolean and public.get_order_by_token(pg_temp.tok('r2'))->>'ok' = 'true'
    and public.get_order_by_token(pg_temp.tok('r1'))->>'error' = 'not_found', 'powtórka z nowym tokenem podmienia skrót');
  perform pg_temp.ok((select count(*) from public.orders where request_id = v_req) = 1, 'jedno zamówienie');
  j := private.create_order_at(pg_temp.at('13:00'), B, v_req, pg_temp.tok('rb'),
         pg_temp.body('{"lines":[{"item":"zupa","qty":1}],"expected_total":1500}'));
  perform pg_temp.ok((j->>'created')::boolean, 'ten sam request_id w B to osobne zamówienie ' || j::text);

  -- ── 5. Godziny ─────────────────────────────────────────────────────
  delete from public.orders where restaurant_id = v_a;
  perform pg_temp.ok(not private.order_open(v_a, pg_temp.at('11:59')) and private.order_times(v_a, 30, pg_temp.at('11:59')) = '{}', 'przed otwarciem');
  j := private.order_config_at(pg_temp.at('11:59'), A);
  perform pg_temp.ok(not (j->>'open')::boolean and j->'times' = '[]'::jsonb and j->'delivery'->'times' = '[]'::jsonb and (j->>'enabled')::boolean, 'config przed otwarciem');
  perform pg_temp.ok(pg_temp.mk(pg_temp.body(), A, pg_temp.at('11:59'))->>'error' = 'closed', 'asap przed otwarciem');
  perform pg_temp.ok(pg_temp.mk(pg_temp.body('{"when":"13:00"}'), A, pg_temp.at('11:59'))->>'error' = 'closed', 'godzina przed otwarciem');
  v_times := private.order_times(v_a, 30, pg_temp.at('12:00'));
  perform pg_temp.ok(private.order_open(v_a, pg_temp.at('12:00')) and v_times[1] = '12:30' and v_times[cardinality(v_times)] = '22:00', 'otwarcie ' || v_times::text);
  j := private.order_config_at(pg_temp.at('12:01'), A);
  perform pg_temp.ok(j->'times'->>0 = '12:45' and j->'delivery'->'times'->>0 = '13:15' and (j->>'open')::boolean
    and (j->>'prep_min')::int = 30 and (j->>'delivery_min')::int = 60 and j->'payments' = '["cash","card"]'::jsonb
    and (j->'delivery'->>'fee')::int = 800 and (j->'delivery'->>'min_total')::int = 4000 and j->'menu' ? 'categories', 'config ' || (j - 'menu')::text);
  perform pg_temp.ok(private.order_open(v_a, pg_temp.at('21:30')) and private.order_times(v_a, 30, pg_temp.at('21:30')) = array['22:00'], '21:30');
  perform pg_temp.ok(not private.order_open(v_a, pg_temp.at('21:31')) and private.order_times(v_a, 30, pg_temp.at('21:31')) = '{}', '21:31');
  perform pg_temp.ok(pg_temp.mk(pg_temp.body(), A, pg_temp.at('21:31'))->>'error' = 'closed', 'asap tuż przed zamknięciem');
  j := pg_temp.mk(pg_temp.body('{"when":"22:00"}'), A, pg_temp.at('21:39'));
  perform pg_temp.ok((j->>'ok')::boolean and j->'order'->>'when' = '22:00', 'zapas 10 minut ' || j::text);
  perform pg_temp.ok(pg_temp.mk(pg_temp.body('{"when":"22:00"}'), A, pg_temp.at('21:41'))->>'error' = 'closed', 'po zapasie');
  perform pg_temp.ok(pg_temp.mk(pg_temp.body('{"when":"13:10"}'), A, pg_temp.at('12:00'))->>'error' = 'closed', 'nie kwadrans');
  perform pg_temp.ok(pg_temp.mk(pg_temp.body('{"when":"12:15"}'), A, pg_temp.at('12:00'))->>'error' = 'closed', 'za wcześnie');
  -- dzień bez godzin (wtorek)
  perform pg_temp.ok(not private.order_open(v_a, pg_temp.at('13:00', '2030-06-04'))
    and pg_temp.mk(pg_temp.body(), A, pg_temp.at('13:00', '2030-06-04'))->>'error' = 'closed', 'dzień bez godzin');
  -- blokada 15:00–16:00
  insert into public.closures (restaurant_id, period) values (v_a, tstzrange(pg_temp.at('15:00'), pg_temp.at('16:00'), '[)'));
  perform pg_temp.ok(not private.order_open(v_a, pg_temp.at('15:30')) and private.order_times(v_a, 30, pg_temp.at('15:30')) = '{}', 'w blokadzie');
  perform pg_temp.ok(not private.order_open(v_a, pg_temp.at('14:45')), 'gotowe wpada w blokadę');
  v_times := private.order_times(v_a, 30, pg_temp.at('14:00'));
  perform pg_temp.ok(v_times[1] = '14:30' and '14:45' = any (v_times) and not ('15:00' = any (v_times)) and not ('15:45' = any (v_times))
    and '16:00' = any (v_times), 'blokada wycięta ' || v_times::text);
  j := pg_temp.mk(pg_temp.body('{"when":"16:30"}'), A, pg_temp.at('14:45'));
  perform pg_temp.ok((j->>'ok')::boolean, 'na godzinę po blokadzie ' || j::text);
  perform pg_temp.ok(pg_temp.mk(pg_temp.body('{"when":"15:15"}'), A, pg_temp.at('14:00'))->>'error' = 'closed', 'godzina w blokadzie');
  delete from public.closures where restaurant_id = v_a;
  -- zamknięcie o północy (piątek 7.06)
  v_times := private.order_times(v_a, 30, pg_temp.at('23:00', '2030-06-07'));
  perform pg_temp.ok(v_times = array['23:30', '23:45'], 'do północy ' || v_times::text);
  perform pg_temp.ok(private.order_open(v_a, pg_temp.at('23:30', '2030-06-07')) and not private.order_open(v_a, pg_temp.at('23:31', '2030-06-07')), 'północ: asap');
  perform pg_temp.ok((pg_temp.mk(pg_temp.body('{"when":"23:45"}'), A, pg_temp.at('23:00', '2030-06-07'))->>'ok')::boolean, 'na 23:45');
  -- dni zmiany czasu (31.03 i 27.10.2030, niedziele)
  foreach v_bad in array array['2030-03-31', '2030-10-27'] loop
    v_times := private.order_times(v_a, 30, pg_temp.at('12:00', v_bad::date));
    perform pg_temp.ok(not private.order_open(v_a, pg_temp.at('11:59', v_bad::date)) and private.order_open(v_a, pg_temp.at('12:00', v_bad::date))
      and v_times[1] = '12:30' and v_times[cardinality(v_times)] = '22:00' and cardinality(v_times) = 39, 'zmiana czasu ' || v_bad);
    j := pg_temp.mk(pg_temp.body('{"when":"18:00"}'), A, pg_temp.at('12:00', v_bad::date));
    perform pg_temp.ok(j->'order'->>'when' = '18:00', 'zmiana czasu: godzina lokalna ' || j::text);
  end loop;

  -- ── 6. Limity i numeracja ──────────────────────────────────────────
  delete from public.orders where restaurant_id in (v_a, v_b);
  v_body := pg_temp.body('{"phone":"+48600999020","email":"limit@example.com"}');
  perform pg_temp.ok((pg_temp.mk(v_body)->>'ok')::boolean and (pg_temp.mk(v_body)->>'ok')::boolean, 'dwa aktywne');
  perform pg_temp.ok(pg_temp.mk(v_body || '{"email":null}')->>'error' = 'limit', 'trzeci z tego numeru');
  perform pg_temp.ok(pg_temp.mk(pg_temp.body('{"email":"limit@example.com"}'))->>'error' = 'limit', 'trzeci z tego e-maila');
  perform pg_temp.ok((pg_temp.mk(pg_temp.body('{"email":null}'))->>'ok')::boolean, 'brak e-maila nie liczy się jako wspólny');
  perform pg_temp.ok((pg_temp.mk(pg_temp.body('{"phone":"+48600999020","lines":[{"item":"zupa","qty":1}],"expected_total":1500}'), B)->>'ok')::boolean,
    'limit osobno na restaurację');
  perform pg_temp.ok((pg_temp.mk(v_body, A, pg_temp.at('16:01'))->>'ok')::boolean, 'po 3 godzinach znów można');
  update public.orders set status = 'done' where restaurant_id = v_a and guest_phone = '+48600999020';
  perform pg_temp.ok((pg_temp.mk(v_body)->>'ok')::boolean, 'zakończone nie liczą się do limitu');
  delete from public.orders where restaurant_id = v_a;
  update public.order_settings set max_per_hour = 2 where restaurant_id = v_a;
  j := pg_temp.mk(pg_temp.body());
  k := pg_temp.mk(pg_temp.body());
  perform pg_temp.ok(j->'order'->>'number' = '1' and k->'order'->>'number' = '2', 'numeracja 1, 2');
  perform pg_temp.ok(pg_temp.mk(pg_temp.body())->>'error' = 'limit', 'limit na godzinę');
  perform pg_temp.ok((pg_temp.mk(pg_temp.body(), A, pg_temp.at('14:01'))->>'ok')::boolean, 'po godzinie');
  update public.order_settings set max_per_hour = 1000 where restaurant_id = v_a;
  j := pg_temp.mk(pg_temp.body(), A, pg_temp.at('13:00', '2030-06-05'));
  perform pg_temp.ok(j->'order'->>'number' = '1', 'numeracja od 1 następnego dnia ' || j::text);

  -- ── 7. Powiadomienia i anulowanie ──────────────────────────────────
  delete from public.orders where restaurant_id in (v_a, v_b);
  perform private.create_order_at(pg_temp.at('13:00'), A, gen_random_uuid(), v_tok,
    pg_temp.body('{"name":"Anna Test","phone":"+48600999030","email":"anna@example.com"}'));
  j := public.claim_order_notice(B, v_tok);
  perform pg_temp.ok(j->>'error' = 'not_found', 'claim: cudzy slug');
  perform pg_temp.ok(public.claim_order_notice('nie-ma', v_tok)->>'error' = 'not_found', 'claim: zły slug');
  j := public.claim_order_notice(A, v_tok);
  perform pg_temp.ok((j->>'ok')::boolean and j->'order'->>'guest_name' = 'Anna Test' and j->'order'->>'guest_phone' = '+48600999030'
    and j->>'notify_email' = 'a@example.com' and j->'order'->>'day' = '2030-06-03' and j->'order' ? 'id' and j->'restaurant'->>'name' = 'Test A', 'claim ' || j::text);
  perform pg_temp.ok(public.claim_order_notice(A, v_tok)->>'error' = 'already_sent', 'claim drugi raz');
  update public.orders set notice_claimed_at = now() - interval '2 minutes' where guest_phone = '+48600999030';
  perform pg_temp.ok((public.claim_order_notice(A, v_tok)->>'ok')::boolean, 'po minucie bez potwierdzenia: znów');
  perform public.report_order_notice(B, v_tok, 'new', false);
  perform pg_temp.ok(public.claim_order_notice(A, v_tok)->>'error' = 'already_sent', 'raport innej restauracji nie działa');
  perform pg_temp.ok((public.report_order_notice(A, v_tok, 'new', false)->>'ok')::boolean and (public.claim_order_notice(A, v_tok)->>'ok')::boolean,
    'nieudana wysyłka zwalnia blokadę');
  perform public.report_order_notice(A, v_tok, 'new', true);
  update public.orders set notice_claimed_at = now() - interval '2 minutes' where guest_phone = '+48600999030';
  perform pg_temp.ok(public.claim_order_notice(A, v_tok)->>'error' = 'already_sent', 'wysłane: już nigdy');

  perform pg_temp.ok(public.claim_order_cancel(B, v_tok)->>'error' = 'not_found'
    and (select status = 'new' from public.orders where guest_phone = '+48600999030'), 'anulowanie: cudzy slug');
  j := public.claim_order_cancel(A, v_tok);
  perform pg_temp.ok((j->>'ok')::boolean and (j->>'claimed')::boolean and j->'order'->>'status' = 'cancelled'
    and j->>'notify_email' = 'a@example.com' and j::text !~* 'Anna|600999030|guest_', 'claim_order_cancel ' || j::text);
  j := public.claim_order_cancel(A, v_tok);
  perform pg_temp.ok((j->>'ok')::boolean and not (j->>'claimed')::boolean, 'anulowanie drugi raz');
  perform public.report_order_notice(A, v_tok, 'cancelled', false);
  perform pg_temp.ok((public.claim_order_cancel(A, v_tok)->>'claimed')::boolean, 'po nieudanej wysyłce znów claimed');
  perform public.report_order_notice(A, v_tok, 'cancelled', true);
  perform pg_temp.ok(not (public.claim_order_cancel(A, v_tok)->>'claimed')::boolean, 'po udanej już nie');
  perform pg_temp.ok((public.cancel_order_by_token(v_tok)->>'ok')::boolean, 'ponowne anulowanie przez gościa jest ok');

  perform private.create_order_at(pg_temp.at('13:00'), A, gen_random_uuid(), v_tok2, pg_temp.body('{"phone":"+48600999031"}'));
  j := public.cancel_order_by_token(v_tok2);
  perform pg_temp.ok((j->>'ok')::boolean and j->'order'->>'status' = 'cancelled' and not (j->'order'->>'cancellable')::boolean
    and j->'restaurant'->>'name' = 'Test A', 'cancel_order_by_token ' || j::text);
  perform pg_temp.ok((public.claim_order_cancel(A, v_tok2)->>'claimed')::boolean, 'anulowane przez RPC, zgłasza serwer');
  perform pg_temp.ok(public.cancel_order_by_token(pg_temp.tok('nic'))->>'error' = 'not_found'
    and public.claim_order_cancel(A, pg_temp.tok('nic'))->>'error' = 'not_found', 'anulowanie: zły token');

  -- ── 8. Panel: izolacja i statusy ───────────────────────────────────
  delete from public.orders where restaurant_id in (v_a, v_b);
  perform private.create_order_at(pg_temp.at('13:00'), A, gen_random_uuid(), v_tok, pg_temp.body('{"phone":"+48600999040"}'));
  perform private.create_order_at(pg_temp.at('13:05'), A, gen_random_uuid(), v_tok2,
    pg_temp.body('{"mode":"delivery","when":"15:00","address":{"street":"ul. Testowa 9","city":"Testowo"},"lines":[{"item":"woda","qty":4}],"expected_total":4800,"phone":"+48600999041"}'));
  perform private.create_order_at(pg_temp.at('13:00'), B, gen_random_uuid(), pg_temp.tok('b'),
    pg_temp.body('{"lines":[{"item":"zupa","qty":1}],"expected_total":1500,"phone":"+48600999042"}'));
  select id into v_id from public.orders where guest_phone = '+48600999040';
  select id into v_id2 from public.orders where guest_phone = '+48600999041';

  perform pg_temp.as_user(u_a);
  j := public.staff_orders(A, '2030-06-03');
  perform pg_temp.ok(jsonb_array_length(j) = 2 and j->0->>'number' = '2' and j->0->'address'->>'street' = 'ul. Testowa 9'
    and j->0->'address' ? 'flat' and j->1->>'guest_phone' = '+48600999040' and j::text !~ '600999042', 'staff_orders ' || j::text);
  perform pg_temp.ok(public.staff_orders(A) = '[]'::jsonb, 'domyślnie dziś');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_orders(%L)', B)) like '42501%', 'A nie widzi B');
  perform pg_temp.as_user(u_b);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_orders(%L, %L)', A, '2030-06-03')) like '42501%', 'B nie widzi A');
  perform pg_temp.ok(public.staff_set_order_status(v_id, 'accepted')->>'error' = 'not_found'
    and public.staff_set_order_status(v_id, 'rejected')->>'error' = 'not_found', 'B nie zmienia zamówień A');
  perform pg_temp.ok(jsonb_array_length(public.staff_orders(B, '2030-06-03')) = 1, 'B widzi tylko swoje');
  perform pg_temp.as_user(u_out);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_orders(%L)', A)) like '42501%'
    and public.staff_set_order_status(v_id, 'accepted')->>'error' = 'not_found', 'obcy zalogowany');
  perform pg_temp.as_user(null);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_set_order_status(%L, ''accepted'')', v_id)) like '42501%'
    and pg_temp.err(format('select public.staff_orders(%L)', A)) like '42501%', 'bez logowania: forbidden');
  perform pg_temp.ok((select bool_and(status = 'new') from public.orders where restaurant_id = v_a), 'nic się nie zmieniło');

  perform pg_temp.as_user(u_a);
  foreach v_bad in array array[
    'null', '''new''', '''cancelled''', '''x''', '''accepted'', 4', '''accepted'', 241',
    '''rejected'', null, repeat(''a'', 201)']
  loop
    execute format('select public.staff_set_order_status(%L, %s)', v_id, v_bad) into j;
    perform pg_temp.ok(j->>'error' = 'invalid', 'status invalid: ' || v_bad || ' → ' || j::text);
  end loop;
  perform pg_temp.ok(public.staff_set_order_status(gen_random_uuid(), 'done')->>'error' = 'not_found', 'nieznane id');
  foreach v_bad in array array['ready', 'on_the_way', 'done'] loop
    j := public.staff_set_order_status(v_id, v_bad);
    perform pg_temp.ok(j->>'error' = 'conflict' and j->>'status' = 'new', 'new → ' || v_bad || ' ' || j::text);
  end loop;
  j := public.staff_set_order_status(v_id, 'accepted');
  perform pg_temp.ok((j->>'ok')::boolean and j->'order'->>'status' = 'accepted' and j->'order'->>'accepted_at' is not null
    and j->'order'->>'eta' = to_char((now() + interval '30 minutes') at time zone 'Europe/Warsaw', 'HH24:MI'), 'przyjęcie: teraz + prep ' || j::text);
  j := public.staff_set_order_status(v_id, 'accepted', 45);
  perform pg_temp.ok(j->'order'->>'eta' = to_char((now() + interval '45 minutes') at time zone 'Europe/Warsaw', 'HH24:MI'), 'zmiana czasu przy accepted');
  j := public.staff_set_order_status(v_id, 'accepted');
  perform pg_temp.ok((j->>'ok')::boolean and j->'order'->>'eta' = to_char((now() + interval '45 minutes') at time zone 'Europe/Warsaw', 'HH24:MI'), 'accepted bez czasu nic nie zmienia');
  perform pg_temp.ok(public.cancel_order_by_token(v_tok)->>'error' = 'too_late' and public.claim_order_cancel(A, v_tok)->>'error' = 'too_late', 'po przyjęciu za późno');
  perform pg_temp.ok(public.claim_order_notice(A, v_tok)->>'error' = 'already_sent', 'claim po przyjęciu');
  perform pg_temp.ok(public.staff_set_order_status(v_id, 'on_the_way')->>'error' = 'conflict', 'odbiór nie jedzie');
  perform pg_temp.ok((public.staff_set_order_status(v_id, 'ready')->>'ok')::boolean, 'accepted → ready');
  perform pg_temp.ok(public.staff_set_order_status(v_id, 'rejected')->>'error' = 'conflict'
    and public.staff_set_order_status(v_id, 'accepted')->>'error' = 'conflict'
    and public.staff_set_order_status(v_id, 'on_the_way')->>'error' = 'conflict', 'z ready');
  perform pg_temp.ok((public.staff_set_order_status(v_id, 'done')->>'ok')::boolean and (public.staff_set_order_status(v_id, 'done')->>'ok')::boolean, 'done dwa razy');
  perform pg_temp.ok(public.staff_set_order_status(v_id, 'accepted')->>'status' = 'done', 'z done nigdzie');
  j := public.staff_set_order_status(v_id2, 'accepted');
  perform pg_temp.ok(j->'order'->>'eta' = '15:00', 'eta = zamówiona godzina ' || j::text);
  perform pg_temp.ok((public.staff_set_order_status(v_id2, 'ready')->>'ok')::boolean
    and (public.staff_set_order_status(v_id2, 'on_the_way')->>'ok')::boolean, 'dowóz: ready → on_the_way');
  perform pg_temp.ok(public.staff_set_order_status(v_id2, 'ready')->>'error' = 'conflict'
    and public.staff_set_order_status(v_id2, 'rejected')->>'error' = 'conflict', 'z on_the_way');
  perform pg_temp.ok((public.staff_set_order_status(v_id2, 'done')->>'ok')::boolean, 'on_the_way → done');
  update public.orders set status = 'accepted' where id = v_id2;
  perform pg_temp.ok((public.staff_set_order_status(v_id2, 'on_the_way')->>'ok')::boolean, 'accepted → on_the_way');
  update public.orders set status = 'accepted' where id = v_id2;
  perform pg_temp.ok((public.staff_set_order_status(v_id2, 'done')->>'ok')::boolean, 'accepted → done');
  update public.orders set status = 'accepted' where id = v_id2;
  j := public.staff_set_order_status(v_id2, 'rejected', p_reason => '  Zabrakło ciasta ');
  perform pg_temp.ok(j->'order'->>'reject_reason' = 'Zabrakło ciasta' and public.get_order_by_token(v_tok2)->'order'->>'reject_reason' = 'Zabrakło ciasta', 'odrzucenie z powodem');
  update public.orders set status = 'new' where id = v_id2;
  perform pg_temp.ok((public.staff_set_order_status(v_id2, 'rejected')->>'ok')::boolean, 'new → rejected');
  update public.orders set status = 'cancelled' where id = v_id2;
  perform pg_temp.ok(public.staff_set_order_status(v_id2, 'accepted')->>'status' = 'cancelled', 'anulowanego nie da się przyjąć');
  perform pg_temp.as_user(null);

  -- ── 9. Porządki ────────────────────────────────────────────────────
  delete from public.orders where restaurant_id in (v_a, v_b);
  for i in 1..6 loop
    perform private.create_order_at(pg_temp.at('13:00'), A, gen_random_uuid(), pg_temp.tok('p' || i), pg_temp.body());
  end loop;
  update public.orders set day = (now() at time zone 'Europe/Warsaw')::date - 1, created_at = now() - interval '1 day'
   where restaurant_id = v_a;
  update public.orders set status = 'accepted' where token_hash = private.token_hash(pg_temp.tok('p2'));
  update public.orders set status = 'on_the_way' where token_hash = private.token_hash(pg_temp.tok('p3'));
  update public.orders set status = 'cancelled' where token_hash = private.token_hash(pg_temp.tok('p4'));
  update public.orders set day = day - 14, created_at = now() - interval '15 days' where token_hash = private.token_hash(pg_temp.tok('p5'));
  update public.orders set day = day + 1, created_at = now() where token_hash = private.token_hash(pg_temp.tok('p6'));
  perform pg_temp.ok(private.purge_old_orders() = 1, 'skasowane jedno starsze niż 14 dni');
  perform pg_temp.ok((select status = 'rejected' and reject_reason = 'Restauracja nie potwierdziła zamówienia' from public.orders where token_hash = private.token_hash(pg_temp.tok('p1'))), 'new → rejected');
  perform pg_temp.ok((select bool_and(status = 'done') from public.orders where token_hash in (private.token_hash(pg_temp.tok('p2')), private.token_hash(pg_temp.tok('p3')))), 'otwarte → done');
  perform pg_temp.ok((select status = 'cancelled' from public.orders where token_hash = private.token_hash(pg_temp.tok('p4'))), 'anulowane bez zmian');
  perform pg_temp.ok((select status = 'new' from public.orders where token_hash = private.token_hash(pg_temp.tok('p6'))), 'dzisiejsze bez zmian');
  perform pg_temp.ok((select count(*) from public.orders where restaurant_id = v_a) = 5, 'zostało pięć');

  -- ── 10. Złe menu ───────────────────────────────────────────────────
  perform pg_temp.ok(private.menu_problem(v_menu) is null and private.menu_problem(null) is null, 'dobre menu');
  foreach v_bad in array array[
    '[]', '"x"', '1', 'null', '{}', '{"categories":{}}', '{"categories":[],"groups":[]}', '{"categories":[1]}',
    '{"categories":[{"id":"K","name":"K","items":[]}]}',
    '{"categories":[{"id":"k","name":5,"items":[]}]}',
    '{"categories":[{"id":"k","name":"K","items":{}}]}',
    '{"categories":[{"id":"k","name":"K","kind":1,"items":[]}]}',
    '{"categories":[{"id":"k","name":"K","items":[null]}]}',
    '{"categories":[{"id":"k","name":"K","items":[]},{"id":"k","name":"K","items":[]}]}']
  loop
    perform pg_temp.ok(private.menu_problem(v_bad::jsonb) is not null, 'złe menu przeszło: ' || v_bad);
  end loop;
  -- pojedyncza zła pozycja
  foreach v_bad in array array[
    '{"id":"a","name":"A"}', '{"id":"a","name":"A","price":100,"sizes":[{"id":"1","label":"1","price":5}]}',
    '{"id":"a","name":"A","price":"100"}', '{"id":"a","name":"A","price":10.5}', '{"id":"a","name":"A","price":0}',
    '{"id":"a","name":"A","price":100001}', '{"id":"a","name":"A","price":1e400}', '{"id":"a","name":"","price":1}',
    '{"id":"a a","name":"A","price":1}', '{"id":"a","name":"A","price":1,"off":"tak"}', '{"id":"a","name":"A","price":1,"dine":1}',
    '{"id":"a","name":"A","price":1,"desc":[]}', '{"id":"a","name":"A","price":1,"groups":"g"}',
    '{"id":"a","name":"A","price":1,"groups":["nie-ma"]}', '{"id":"a","name":"A","price":1,"groups":[1]}',
    '{"id":"a","name":"A","sizes":[]}', '{"id":"a","name":"A","sizes":"x"}', '{"id":"a","name":"A","sizes":[1]}',
    '{"id":"a","name":"A","sizes":[{"id":"1","price":5}]}',
    '{"id":"a","name":"A","sizes":[{"id":"1","label":"x","price":5},{"id":"1","label":"y","price":6}]}']
  loop
    perform pg_temp.ok(private.menu_problem(jsonb_build_object('categories', jsonb_build_array(
      jsonb_build_object('id', 'k', 'name', 'K', 'items', jsonb_build_array(v_bad::jsonb))))) is not null, 'zła pozycja przeszła: ' || v_bad);
  end loop;
  -- pojedyncza zła grupa
  foreach v_bad in array array[
    '1', '{"name":"G","min":0,"max":1}', '{"name":"G","min":2,"max":1,"options":[]}', '{"name":"G","min":0,"max":31,"options":[]}',
    '{"name":"G","min":"0","max":1,"options":[]}', '{"name":"G","min":0,"max":1,"options":{}}',
    '{"name":"G","min":0,"max":1,"options":[1]}', '{"name":"G","min":0,"max":1,"options":[{"id":"o","name":"O"}]}',
    '{"name":"G","min":0,"max":1,"options":[{"id":"o","name":"O","price":1,"prices":{"1":1}}]}',
    '{"name":"G","min":0,"max":1,"options":[{"id":"o","name":"O","price":-1}]}',
    '{"name":"G","min":0,"max":1,"options":[{"id":"o","name":"O","prices":[]}]}',
    '{"name":"G","min":0,"max":1,"options":[{"id":"o","name":"O","prices":{"1":"5"}}]}',
    '{"name":"G","min":0,"max":1,"options":[{"id":"o","name":"O","price":1},{"id":"o","name":"P","price":1}]}']
  loop
    perform pg_temp.ok(private.menu_problem(jsonb_build_object('categories', '[]'::jsonb, 'groups', jsonb_build_object('g', v_bad::jsonb))) is not null,
      'zła grupa przeszła: ' || v_bad);
  end loop;
  perform pg_temp.ok(private.menu_problem('{"categories":[{"id":"k","name":"K","items":[{"id":"a","name":"A","price":1},{"id":"a","name":"B","price":1}]}]}') is not null, 'powtórzone id pozycji');
  perform pg_temp.ok(private.menu_problem('{"categories":[],"groups":{"g":{"name":"G","min":0,"max":1,"options":[{"id":"o","name":"O","price":1}]},"h":{"name":"H","min":0,"max":1,"options":[{"id":"o","name":"O","price":1}]}}}') is not null, 'id opcji unikalne w całym menu');
  perform pg_temp.ok(private.menu_problem(jsonb_build_object('categories', '[]'::jsonb, 'x', repeat('a', 210000))) like '%200 KB%', 'za duże menu');
  perform pg_temp.ok(pg_temp.err(format('update public.order_settings set menu = %L::jsonb where restaurant_id = %L', '{"categories":1}', v_a)) like '23514 menu:%', 'wyzwalacz rzuca tekst');
  perform pg_temp.ok(pg_temp.err(format('update public.order_settings set menu = null where restaurant_id = %L', v_a)) like '23514%', 'włączone bez menu');
  perform pg_temp.ok(pg_temp.err(format('update public.order_settings set pickup = false, delivery = false where restaurant_id = %L', v_a)) like '23514%', 'włączone bez trybu');
  perform pg_temp.ok(pg_temp.err(format('update public.order_settings set pay_cash = false, pay_card = false where restaurant_id = %L', v_a)) like '23514%', 'włączone bez płatności');
  perform pg_temp.ok(pg_temp.err(format('update public.order_settings set delivery = true where restaurant_id = %L', v_b)) like '23514%', 'dowóz bez cen');
  perform pg_temp.ok(pg_temp.err(format('update public.order_settings set prep_min = 90 where restaurant_id = %L', v_a)) like '23514%', 'delivery_min < prep_min');
  insert into public.settings (restaurant_id) select id from public.restaurants where slug = 'rsaas-test-c';
  insert into public.order_settings (restaurant_id) select id from public.restaurants where slug = 'rsaas-test-c';
  perform pg_temp.ok((select not o.enabled and o.pickup and not o.delivery and o.prep_min = 30 and o.delivery_min = 60
      and o.max_active_per_phone = 2 and o.max_per_hour = 30 and o.max_total = 50000 and o.call_after_min = 10
      and o.retention_days = 14 and o.pay_cash and o.pay_card
    from public.order_settings o join public.restaurants x on x.id = o.restaurant_id where x.slug = 'rsaas-test-c'), 'wartości domyślne');

  -- ── 11. Uprawnienia ────────────────────────────────────────────────
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    foreach v_f in array array['get_order_config(text)', 'get_order_by_token(text)', 'cancel_order_by_token(text)'] loop
      -- service_role pomijamy: zależy od domyślnych praw projektu (na produkcji ich nie ma), a serwer tych funkcji nie woła
      perform pg_temp.ok(v_role = 'service_role' or has_function_privilege(v_role, 'public.' || v_f, 'execute'), v_role || ' ' || v_f);
    end loop;
    foreach v_f in array array['create_order(text, uuid, text, jsonb)', 'claim_order_notice(text, text)',
                               'claim_order_cancel(text, text)', 'report_order_notice(text, text, text, boolean)'] loop
      perform pg_temp.ok(has_function_privilege(v_role, 'public.' || v_f, 'execute') = (v_role = 'service_role'), v_role || ' ' || v_f);
    end loop;
    -- service_role jak wyżej; nawet z domyślnymi prawami funkcje panelu odmawiają bez auth.uid()
    foreach v_f in array array['staff_orders(text, date)', 'staff_set_order_status(uuid, text, int, text)'] loop
      perform pg_temp.ok(has_function_privilege(v_role, 'public.' || v_f, 'execute') = (v_role = 'authenticated') or v_role = 'service_role', v_role || ' ' || v_f);
    end loop;
    foreach v_f in array array['order_settings', 'orders'] loop
      foreach v_bad in array array['select', 'insert', 'update', 'delete'] loop
        perform pg_temp.ok(v_role = 'service_role' or not has_table_privilege(v_role, 'public.' || v_f, v_bad), v_role || ' ' || v_bad || ' ' || v_f);
      end loop;
    end loop;
  end loop;
  perform pg_temp.ok((select bool_and(not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute'))
    from pg_proc p where p.pronamespace = 'private'::regnamespace), 'funkcje private niedostępne');
  perform pg_temp.ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.orders'::regclass, 'public.order_settings'::regclass))
    and not exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('orders', 'order_settings'))
    and not exists (select 1 from pg_publication_tables where schemaname = 'public' and tablename in ('orders', 'order_settings')),
    'RLS włączone, bez polityk i realtime');
  perform pg_temp.ok((select bool_and(p.prosecdef and p.proconfig @> array['search_path=""']) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('get_order_config', 'get_order_by_token', 'cancel_order_by_token',
      'create_order', 'claim_order_notice', 'claim_order_cancel', 'report_order_notice', 'staff_orders', 'staff_set_order_status')),
    'security definer i pusty search_path');

  -- naprawdę jako te role
  execute 'set local role anon';
  perform pg_temp.ok((public.get_order_config(A)->>'ok')::boolean and public.get_order_by_token(v_tok)->>'ok' is not null, 'anon: odczyt');
  perform pg_temp.ok(public.cancel_order_by_token('x')->>'error' = 'not_found', 'anon: anulowanie');
  execute 'reset role';
  foreach v_role in array array['anon', 'authenticated'] loop
    execute 'set local role ' || v_role;
    foreach v_bad in array array[
      'select public.create_order(''rsaas-test-a'', gen_random_uuid(), ''x'', ''{}'')',
      'select public.claim_order_notice(''rsaas-test-a'', ''x'')',
      'select public.claim_order_cancel(''rsaas-test-a'', ''x'')',
      'select public.report_order_notice(''rsaas-test-a'', ''x'', ''new'', true)',
      'select * from public.orders', 'select * from public.order_settings',
      'update public.order_settings set enabled = true']
    loop
      v_f := pg_temp.err(v_bad);
      execute 'reset role';
      perform pg_temp.ok(v_f like '42501%', v_role || ' powinien dostać odmowę: ' || v_bad || ' → ' || coalesce(v_f, 'ok'));
      execute 'set local role ' || v_role;
    end loop;
    execute 'reset role';
  end loop;
  execute 'set local role service_role';
  v_f := public.create_order('nie-ma', gen_random_uuid(), 'x', '{}')->>'error';
  k := public.claim_order_notice(A, 'x');
  j := public.claim_order_cancel(A, 'x');
  execute 'reset role';
  perform pg_temp.ok(v_f = 'not_found' and k->>'error' = 'not_found' and j->>'error' = 'not_found', 'service_role: RPC serwera');
  perform pg_temp.as_user(u_a);
  execute 'set local role authenticated';
  j := public.staff_orders(A, '2030-06-03');
  execute 'reset role';
  perform pg_temp.ok(jsonb_typeof(j) = 'array', 'authenticated: panel');
  perform pg_temp.as_user(null);

  -- kaskada
  delete from public.restaurants where id = v_b;
  perform pg_temp.ok(not exists (select 1 from public.order_settings where restaurant_id = v_b)
    and not exists (select 1 from public.orders where restaurant_id = v_b), 'kaskada');

  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
