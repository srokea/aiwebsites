-- =====================================================================
-- RSaaS — testy migracji 0006 (closed_dates z sumy blokad, cofnięcie wizyty po odwołaniu)
--   psql "$RSAAS_DB_URL" -v ON_ERROR_STOP=1 -f rsaas/supabase/tests/fixes_0006_test.sql
-- Jedna transakcja zakończona ROLLBACK. Wynik: „WSZYSTKIE TESTY OK” albo „FAIL: …”.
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

insert into public.restaurants (slug, name, address, phone) values
  ('rsaas-test-a', 'Test A', 'ul. Testowa 1, Gdańsk', '500 000 001'),
  ('rsaas-test-b', 'Test B', 'ul. Testowa 2, Gdańsk', '500 000 002');

insert into public.settings (
  restaurant_id, timezone, slot_interval_min, durations_min, default_duration_min, max_party,
  booking_horizon_days, min_lead_min, max_active_per_phone, retention_days, guest_cancel_min_before, rules_text
)
select id, 'Europe/Warsaw', 30, '{90,120,150,180}', 120, 8, 60, 60, 5, 30, 120, ''
from public.restaurants where slug in ('rsaas-test-a', 'rsaas-test-b');

-- Otwarte 12:00-22:00 (720-1320) codziennie
insert into public.opening_hours (restaurant_id, weekday, opens_min, closes_min)
select x.id, d, 720, 1320 from public.restaurants x cross join generate_series(1, 7) d
where x.slug in ('rsaas-test-a', 'rsaas-test-b');

insert into public.dining_tables (restaurant_id, label, seats, min_party, sort)
select id, 'a-2', 2, 1, 1 from public.restaurants where slug = 'rsaas-test-a'
union all
select id, 'b-2', 2, 1, 1 from public.restaurants where slug = 'rsaas-test-b';


do $$
declare
  tz      constant text := 'Europe/Warsaw';
  v_a     uuid := (select id from public.restaurants where slug = 'rsaas-test-a');
  v_b     uuid := (select id from public.restaurants where slug = 'rsaas-test-b');
  v_a2    smallint := (select id from public.dining_tables where label = 'a-2');
  v_d1    date := (now() at time zone tz)::date + 10;  -- dwie sąsiednie blokady
  v_d2    date := (now() at time zone tz)::date + 12;  -- dwie nachodzące blokady
  v_d3    date := (now() at time zone tz)::date + 14;  -- luka 1 minuta
  v_d4    date := (now() at time zone tz)::date + 16;  -- blokada tylko w B
  v_id    uuid;
  v_guest uuid;
  v_staff uuid := gen_random_uuid();
  v_res   jsonb;
  v_cd    jsonb;
begin
  insert into auth.users (id) values (v_staff);
  insert into public.staff (user_id, restaurant_id) values (v_staff, v_a);

  -- ------------------------------------------------------------------
  -- 1. closed_dates: suma blokad
  -- ------------------------------------------------------------------
  -- d1: 12:00-17:00 + 17:00-22:00 (sąsiednie)
  insert into public.closures (restaurant_id, period) values
    (v_a, tstzrange((v_d1::timestamp + interval '12 hours') at time zone tz, (v_d1::timestamp + interval '17 hours') at time zone tz)),
    (v_a, tstzrange((v_d1::timestamp + interval '17 hours') at time zone tz, (v_d1::timestamp + interval '22 hours') at time zone tz));
  -- d2: 11:00-18:00 + 15:00-23:00 (nachodzące, wystają poza godziny otwarcia)
  insert into public.closures (restaurant_id, period) values
    (v_a, tstzrange((v_d2::timestamp + interval '11 hours') at time zone tz, (v_d2::timestamp + interval '18 hours') at time zone tz)),
    (v_a, tstzrange((v_d2::timestamp + interval '15 hours') at time zone tz, (v_d2::timestamp + interval '23 hours') at time zone tz));
  -- d3: 12:00-17:00 + 17:01-22:00 (luka)
  insert into public.closures (restaurant_id, period) values
    (v_a, tstzrange((v_d3::timestamp + interval '12 hours') at time zone tz, (v_d3::timestamp + interval '17 hours') at time zone tz)),
    (v_a, tstzrange((v_d3::timestamp + interval '17 hours 1 minute') at time zone tz, (v_d3::timestamp + interval '22 hours') at time zone tz));
  -- d4: cała doba, ale w restauracji B
  insert into public.closures (restaurant_id, period) values
    (v_b, tstzrange(v_d4::timestamp at time zone tz, (v_d4 + 1)::timestamp at time zone tz));

  v_cd := public.get_public_config('rsaas-test-a')->'closed_dates';
  perform pg_temp.ok(v_cd ? to_char(v_d1, 'YYYY-MM-DD'), 'dwie sąsiednie blokady zasłaniają dzień');
  perform pg_temp.ok(v_cd ? to_char(v_d2, 'YYYY-MM-DD'), 'dwie nachodzące blokady zasłaniają dzień');
  perform pg_temp.ok(not (v_cd ? to_char(v_d3, 'YYYY-MM-DD')), 'luka między blokadami: dzień NIE jest zasłonięty');
  perform pg_temp.ok(not (v_cd ? to_char(v_d4, 'YYYY-MM-DD')), 'izolacja: blokada B nie zasłania dnia w A');
  perform pg_temp.ok(not (v_cd ? to_char(v_d1 + 1, 'YYYY-MM-DD')), 'dzień obok bez blokad nie jest zasłonięty');

  v_cd := public.get_public_config('rsaas-test-b')->'closed_dates';
  perform pg_temp.ok(v_cd ? to_char(v_d4, 'YYYY-MM-DD'), 'B: własna blokada całego dnia zasłania dzień');
  perform pg_temp.ok(not (v_cd ? to_char(v_d1, 'YYYY-MM-DD')) and not (v_cd ? to_char(v_d2, 'YYYY-MM-DD')), 'izolacja: blokady A nie zasłaniają dni w B');

  -- ------------------------------------------------------------------
  -- 2. Odwołanie po zakończeniu cofa wizytę
  -- ------------------------------------------------------------------
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone)
  values (v_a, gen_random_uuid(), v_a2, tstzrange(now() - interval '5 days', now() - interval '5 days' + interval '2 hours'), 2, 'Jan', '+48600100200')
  returning id, guest_id into v_id, v_guest;
  -- druga, niezależna wizyta tego samego gościa, która ma zostać
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone)
  values (v_a, gen_random_uuid(), v_a2, tstzrange(now() - interval '8 days', now() - interval '8 days' + interval '2 hours'), 2, 'Jan', '+48600100200');
  -- i niestawienie, które też ma zostać
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone)
  values (v_a, gen_random_uuid(), v_a2, tstzrange(now() - interval '9 days', now() - interval '9 days' + interval '2 hours'), 2, 'Jan', '+48600100200');
  update public.reservations set status = 'no_show'
   where guest_id = v_guest and lower(period) < now() - interval '8 days 12 hours';

  perform private.record_visits();
  perform pg_temp.ok((select count(*) from public.guest_visits where guest_id = v_guest and outcome = 'visit') = 2, 'przed odwołaniem: 2 wizyty');
  perform pg_temp.ok((select count(*) from public.guest_visits where guest_id = v_guest and outcome = 'no_show') = 1, 'przed odwołaniem: 1 niestawienie');

  perform pg_temp.as_user(v_staff);
  v_res := public.cancel_reservation(v_id);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'odwołanie zakończonej rezerwacji: ' || v_res::text);
  perform pg_temp.ok((select count(*) from public.guest_visits where guest_id = v_guest and outcome = 'visit') = 1, 'po odwołaniu: 1 wizyta (odjęta dokładnie jedna)');
  perform pg_temp.ok(not exists (select 1 from public.guest_visits where reservation_id = v_id), 'wpis odwołanej rezerwacji zniknął z historii');
  perform pg_temp.ok((select count(*) from public.guest_visits where guest_id = v_guest and outcome = 'no_show') = 1, 'licznik niestawień bez zmian');

  -- idempotencja: drugie odwołanie nic nie odejmuje, record_visits nie przywraca
  v_res := public.cancel_reservation(v_id);
  perform pg_temp.ok(v_res->>'error' = 'not_found', 'podwójne odwołanie: not_found');
  perform private.record_visits();
  perform pg_temp.ok((select count(*) from public.guest_visits where guest_id = v_guest and outcome = 'visit') = 1, 'po drugim odwołaniu i record_visits nadal 1 wizyta');
  update public.reservations set status = 'cancelled' where id = v_id;  -- bezpośredni update tego samego statusu
  perform pg_temp.ok((select count(*) from public.guest_visits where guest_id = v_guest and outcome = 'visit') = 1, 'ponowny update statusu nie odejmuje drugi raz');

  perform pg_temp.as_user(null);
  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
