-- =====================================================================
-- RSaaS — testy statystyk (migracja 0005): kanały, liczby, historia po sprzątaniu, izolacja A/B.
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
  ('rsaas-stat-a', 'Stat A', 'ul. Testowa 1', '500 000 001'),
  ('rsaas-stat-b', 'Stat B', 'ul. Testowa 2', '500 000 002');
insert into public.settings (
  restaurant_id, timezone, slot_interval_min, durations_min, default_duration_min, max_party,
  booking_horizon_days, min_lead_min, max_active_per_phone, retention_days, guest_cancel_min_before, rules_text
)
select id, 'Europe/Warsaw', 30, '{90,120,150,180}', 120, 8, 60, 60, 5, 30, 120, ''
from public.restaurants where slug in ('rsaas-stat-a', 'rsaas-stat-b');
insert into public.dining_tables (restaurant_id, label, seats, min_party, sort)
select id, 'sa-' || n, 4, 1, n from public.restaurants, generate_series(1, 9) n where slug = 'rsaas-stat-a'
union all
select id, 'sb-1', 4, 1, 1 from public.restaurants where slug = 'rsaas-stat-b';

do $$
declare
  tz      constant text := 'Europe/Warsaw';
  v_a     uuid := (select id from public.restaurants where slug = 'rsaas-stat-a');
  v_b     uuid := (select id from public.restaurants where slug = 'rsaas-stat-b');
  v_day   date := (now() at time zone tz)::date + 3;
  v_staff uuid := gen_random_uuid();
  v_stb   uuid := gen_random_uuid();
  v_res   jsonb;
  v_ch    jsonb;
  i       int;
  -- (źródło, ref, osoby, status)
  rows_a  text[][] := array[
    ['online','google','2','confirmed'], ['online','google','4','confirmed'], ['online','google','2','no_show'],
    ['online','instagram','3','confirmed'], ['online','','2','confirmed'], ['online','ulotka','2','confirmed'],
    ['phone','','6','confirmed'], ['walk_in','','2','confirmed'], ['online','google','2','cancelled']];
begin
  insert into auth.users (id) values (v_staff), (v_stb);
  insert into public.staff (user_id, restaurant_id) values (v_staff, v_a), (v_stb, v_b);

  for i in 1..array_length(rows_a, 1) loop
    insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, source, ref, status)
    values (v_a, gen_random_uuid(),
            (select id from public.dining_tables where label = 'sa-' || i),
            tstzrange((v_day + time '19:00') at time zone tz, (v_day + time '21:00') at time zone tz),
            rows_a[i][3]::int, 'Gość ' || i,
            case when rows_a[i][1] = 'walk_in' then null else '+4860000' || lpad(i::text, 4, '0') end,
            rows_a[i][1], nullif(rows_a[i][2], ''), rows_a[i][4]);
  end loop;
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, source, ref)
  values (v_b, gen_random_uuid(), (select id from public.dining_tables where label = 'sb-1'),
          tstzrange((v_day + time '19:00') at time zone tz, (v_day + time '21:00') at time zone tz), 4, 'B', '+48600009999', 'online', 'google');

  -- bez logowania / cudza restauracja → brak dostępu
  perform pg_temp.as_user(null);
  begin
    perform public.staff_stats('rsaas-stat-a', v_day, v_day);
    raise exception 'FAIL: anonim widzi statystyki';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.as_user(v_stb);
  begin
    perform public.staff_stats('rsaas-stat-a', v_day, v_day);
    raise exception 'FAIL: obsługa B widzi statystyki A';
  exception when insufficient_privilege then null;
  end;

  perform pg_temp.as_user(v_staff);
  perform pg_temp.ok(public.staff_stats('rsaas-stat-a', v_day, v_day - 1)->>'error' = 'invalid', 'odwrócony okres → invalid');
  perform pg_temp.ok(public.staff_stats('rsaas-stat-a', v_day - 800, v_day)->>'error' = 'invalid', 'ponad 2 lata → invalid');

  v_res := public.staff_stats('rsaas-stat-a', v_day, v_day);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'statystyki A: ' || v_res::text);
  v_ch := (select c from jsonb_array_elements(v_res->'channels') c where c->>'source' = 'online' and c->>'ref' = 'google');
  perform pg_temp.ok((v_ch->>'bookings')::int = 3 and (v_ch->>'guests')::int = 8
                     and (v_ch->>'no_shows')::int = 1 and (v_ch->>'cancelled')::int = 1, 'google: 3 rezerwacje, 8 osób, 1 nie przyszedł, 1 odwołana: ' || v_ch::text);
  perform pg_temp.ok((v_res->'channels'->0->>'ref') = 'google', 'najpierw kanał z największą liczbą rezerwacji');
  perform pg_temp.ok(jsonb_array_length(v_res->'channels') = 6, 'kanały: google, instagram, bez źródła, ulotka, telefon, z ulicy');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(v_res->'channels') c where c->>'source' = 'walk_in' and (c->>'guests')::int = 2), 'z ulicy policzone');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(v_res->'channels') c where c->>'source' = 'online' and c->>'ref' = 'ulotka'), 'własny dopisek ?ref=ulotka osobno');
  perform pg_temp.ok((select coalesce(sum((c->>'bookings')::int), 0) from jsonb_array_elements(v_res->'channels') c) = 8, 'razem A: 8 (bez odwołanej)');

  -- izolacja: B ma tylko swoje
  perform pg_temp.as_user(v_stb);
  v_res := public.staff_stats('rsaas-stat-b', v_day, v_day);
  perform pg_temp.ok(jsonb_array_length(v_res->'channels') = 1 and (v_res->'channels'->0->>'bookings')::int = 1, 'izolacja: B widzi 1 swoją rezerwację');

  -- historia przetrwa sprzątanie: stary dzień z liczbami, rezerwacji już brak
  insert into public.daily_stats (restaurant_id, day, source, ref, bookings, guests)
  values (v_a, (now() at time zone tz)::date - 200, 'online', 'google', 7, 15);
  perform pg_temp.as_user(v_staff);
  v_res := public.staff_stats('rsaas-stat-a', (now() at time zone tz)::date - 200, (now() at time zone tz)::date - 200);
  perform pg_temp.ok((v_res->'channels'->0->>'bookings')::int = 7, 'stary dzień: liczby zostają mimo braku rezerwacji');

  -- zmiana statusu widoczna od razu
  update public.reservations set status = 'cancelled' where restaurant_id = v_a and source = 'phone';
  v_res := public.staff_stats('rsaas-stat-a', v_day, v_day);
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(v_res->'channels') c where c->>'source' = 'phone' and (c->>'bookings')::int > 0),
                     'odwołanie telefonicznej od razu w statystykach');

  -- tabela niedostępna wprost
  perform pg_temp.ok(not has_table_privilege('authenticated', 'public.daily_stats', 'select'), 'authenticated nie czyta daily_stats wprost');
  perform pg_temp.ok(not has_function_privilege('anon', 'public.staff_stats(text, date, date)', 'execute'), 'anon nie wywoła staff_stats');

  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
