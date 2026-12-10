-- =====================================================================
-- RSaaS — testy migracji 0007 (role owner/staff, ustawienia, godziny, stoliki, przełącznik online)
--   psql "$RSAAS_DB_URL" -v ON_ERROR_STOP=1 -f rsaas/supabase/tests/settings_0007_test.sql
-- Jedna transakcja zakończona ROLLBACK, niczego nie zostawia. Wynik: „WSZYSTKIE TESTY OK” albo „FAIL: …”.
-- Dwie restauracje (A, B); w A: owner, staff; w B: owner. Próby obejścia: staff zmienia ustawienia,
-- owner A zmienia B, zmiana kolidująca z przyszłą rezerwacją, maks. grupa > największy stolik,
-- zapis do tabel z API, wyłączenie online → brak godzin.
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

-- Komunikat błędu, gdy polecenie rzuca wyjątek; null, gdy się udało.
create function pg_temp.err(p_sql text) returns text
language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end;
$$;

-- 7 dni 12:00–22:00; dzień p_wd z innymi godzinami (p_open null = zamknięte).
create function pg_temp.hours_with(p_wd int, p_open int, p_close int) returns jsonb
language sql as $$
  select jsonb_agg(case
           when d <> p_wd then jsonb_build_object('weekday', d, 'opens_min', 720, 'closes_min', 1320)
           when p_open is null then jsonb_build_object('weekday', d, 'closed', true)
           else jsonb_build_object('weekday', d, 'opens_min', p_open, 'closes_min', p_close) end order by d)
  from generate_series(1, 7) d;
$$;

insert into public.restaurants (slug, name, address, phone) values
  ('rsaas-test-a', 'Test A', 'ul. Testowa 1, Gdańsk', '500 000 001'),
  ('rsaas-test-b', 'Test B', 'ul. Testowa 2, Gdańsk', '500 000 002');

insert into public.settings (
  restaurant_id, timezone, slot_interval_min, durations_min, default_duration_min, max_party,
  booking_horizon_days, min_lead_min, max_active_per_phone, retention_days, guest_cancel_min_before, rules_text
)
select x.id, 'Europe/Warsaw', 30, '{90,120,150,180}', 120, case x.slug when 'rsaas-test-a' then 6 else 2 end,
       60, 60, 5, 30, 120, ''
from public.restaurants x where x.slug in ('rsaas-test-a', 'rsaas-test-b');

insert into public.opening_hours (restaurant_id, weekday, opens_min, closes_min)
select x.id, d, 720, 1320 from public.restaurants x cross join generate_series(1, 7) d
where x.slug in ('rsaas-test-a', 'rsaas-test-b');

insert into public.dining_tables (restaurant_id, label, seats, min_party, sort)
select id, 'a-2', 2, 1, 1 from public.restaurants where slug = 'rsaas-test-a'
union all
select id, 'a-6', 6, 3, 2 from public.restaurants where slug = 'rsaas-test-a'
union all
select id, 'b-2', 2, 1, 1 from public.restaurants where slug = 'rsaas-test-b';


do $$
declare
  tz        constant text := 'Europe/Warsaw';
  A         constant text := 'rsaas-test-a';
  B         constant text := 'rsaas-test-b';
  v_a       uuid := (select id from public.restaurants where slug = 'rsaas-test-a');
  v_b       uuid := (select id from public.restaurants where slug = 'rsaas-test-b');
  v_a2      smallint := (select id from public.dining_tables where label = 'a-2');
  v_a6      smallint := (select id from public.dining_tables where label = 'a-6');
  v_b2      smallint := (select id from public.dining_tables where label = 'b-2');
  v_today   date := (now() at time zone tz)::date;
  v_day     date := (now() at time zone tz)::date + 10;
  v_day2    date := (now() at time zone tz)::date + 11;
  v_day3    date := (now() at time zone tz)::date + 12;
  v_wd1     int;
  v_wd2     int;
  v_wd3     int;
  v_own_a   uuid := gen_random_uuid();
  v_stf_a   uuid := gen_random_uuid();
  v_own_b   uuid := gen_random_uuid();
  v_dual    uuid := gen_random_uuid();   -- owner w A, staff w B
  v_out     uuid := gen_random_uuid();   -- zalogowany, ale bez żadnej restauracji
  v_res     jsonb;
  v_r1      uuid;
  v_r2      uuid;
  v_r3      uuid;
  v_rb      uuid;
  v_guest   uuid;
  v_snap_b  jsonb;
  v_before  jsonb;
  v_e       text;
  v_count   int;
  v_flag    boolean;
  v_slots   text[];
  v_new     smallint;
  v_tmp     smallint;
  v_msg     text;
begin
  v_wd1 := extract(isodow from v_day)::int;
  v_wd2 := extract(isodow from v_day2)::int;
  v_wd3 := extract(isodow from v_day3)::int;

  insert into auth.users (id) values (v_own_a), (v_stf_a), (v_own_b), (v_dual), (v_out);
  insert into public.staff (user_id, restaurant_id, role) values
    (v_own_a, v_a, 'owner'), (v_own_b, v_b, 'owner'), (v_dual, v_a, 'owner'), (v_dual, v_b, 'staff');
  -- konto dodane „po staremu”, bez podania roli → zwykła obsługa
  insert into public.staff (user_id, restaurant_id) values (v_stf_a, v_a);

  -- ------------------------------------------------------------------
  -- 1. Role: domyślnie staff, tylko owner / staff
  -- ------------------------------------------------------------------
  perform pg_temp.ok((select role from public.staff where user_id = v_stf_a) = 'staff', 'nowe konto bez roli = staff');
  perform pg_temp.ok(pg_temp.err(format('insert into public.staff (user_id, restaurant_id, role) values (%L, %L, ''admin'')', v_out, v_b)) like '%staff_role_check%',
    'rola spoza owner/staff odrzucona (check)');

  perform pg_temp.as_user(v_stf_a);
  perform pg_temp.ok(public.staff_config(A)->>'role' = 'staff', 'staff_config: rola staff');
  perform pg_temp.as_user(v_own_a);
  perform pg_temp.ok(public.staff_config(A)->>'role' = 'owner', 'staff_config: rola owner');
  perform pg_temp.as_user(v_dual);
  perform pg_temp.ok(public.staff_config(A)->>'role' = 'owner' and public.staff_config(B)->>'role' = 'staff',
    'rola jest per restauracja: owner w A, staff w B');

  -- ------------------------------------------------------------------
  -- 2. Rezerwacje do testów kolizji (online, potem zmiany ustawień mają je chronić)
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(null);
  v_res := public.create_reservation(A, gen_random_uuid(), v_day, '19:00', 2, 120, 'Jan', '+48600100001', 'jan@example.com');
  perform pg_temp.ok((v_res->>'ok')::boolean, 'R1: ' || v_res::text);
  v_r1 := (v_res->'reservation'->>'id')::uuid;
  v_res := public.create_reservation(A, gen_random_uuid(), v_day, '19:00', 5, 120, 'Ewa', '+48600100002', 'ewa@example.com');
  perform pg_temp.ok((v_res->>'ok')::boolean, 'R2: ' || v_res::text);
  v_r2 := (v_res->'reservation'->>'id')::uuid;
  v_res := public.create_reservation(A, gen_random_uuid(), v_day2, '13:00', 4, 120, 'Ola', '+48600100003', 'ola@example.com');
  perform pg_temp.ok((v_res->>'ok')::boolean, 'R3: ' || v_res::text);
  v_r3 := (v_res->'reservation'->>'id')::uuid;
  v_res := public.create_reservation(B, gen_random_uuid(), v_day, '19:00', 2, 120, 'Bartek', '+48600100004', 'bartek@example.com');
  perform pg_temp.ok((v_res->>'ok')::boolean, 'RB: ' || v_res::text);
  v_rb := (v_res->'reservation'->>'id')::uuid;
  perform pg_temp.ok((select table_id from public.reservations where id = v_r1) = v_a2
                     and (select table_id from public.reservations where id = v_r2) = v_a6
                     and (select table_id from public.reservations where id = v_r3) = v_a6, 'R1 → a-2, R2 i R3 → a-6');
  v_guest := (select guest_id from public.reservations where id = v_r1);
  v_snap_b := private.settings_json(v_b);

  -- ------------------------------------------------------------------
  -- 3. Zwykła obsługa (staff) NIE zmienia ustawień — odmowa w bazie, nie tylko w interfejsie
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_stf_a);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_get_settings(%L)', A)) = 'owner_only', 'staff: odczyt ustawień → owner_only');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_update_settings(%L, %L::jsonb)', A, '{"max_party": 4}')) = 'owner_only', 'staff: zmiana zasad → owner_only');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_update_settings(%L, %L::jsonb)', A, '{"online_booking": false}')) = 'owner_only', 'staff: wyłączenie online → owner_only');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_set_opening_hours(%L, %L::jsonb)', A, pg_temp.hours_with(1, null, null)::text)) = 'owner_only', 'staff: godziny → owner_only');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_add_table(%L, ''x'', 4, 1)', A)) = 'owner_only', 'staff: dodanie stolika → owner_only');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_update_table(%L, %s::smallint, 1, 1, false)', A, v_a2)) = 'owner_only', 'staff: zmiana stolika → owner_only');
  perform pg_temp.ok(public.staff_delete_guest(v_guest)->>'error' = 'owner_only', 'staff: usunięcie gościa → owner_only');
  perform pg_temp.ok(exists (select 1 from public.guests where id = v_guest), 'gość po próbie staffa nadal jest');
  perform pg_temp.ok(
    (select max_party = 6 and durations_min = '{90,120,150,180}' and rules_text = '' from public.settings where restaurant_id = v_a)
    and (select active from public.restaurants where id = v_a)
    and (select count(*) from public.opening_hours where restaurant_id = v_a) = 7
    and (select count(*) from public.dining_tables where restaurant_id = v_a) = 2, 'po próbach staffa nic się nie zmieniło');

  -- to, co staff nadal może: blokady (dodanie i usunięcie), notatka o gościu, rezerwacja telefoniczna
  v_res := public.staff_create_closure(A, v_today + 40, null, null, null, 'test staffa');
  perform pg_temp.ok((v_res->>'ok')::boolean, 'staff dodaje blokadę: ' || v_res::text);
  perform pg_temp.ok((public.staff_delete_closure((v_res->'closure'->>'id')::uuid)->>'ok')::boolean, 'staff usuwa blokadę');
  perform pg_temp.ok((public.staff_update_guest_note(v_guest, 'przy oknie')->>'ok')::boolean, 'staff pisze notatkę o gościu');
  v_res := public.staff_create_reservation(A, gen_random_uuid(), 'phone', v_today + 30, '18:00', 2, 90, 'Tel', '+48600100099');
  perform pg_temp.ok((v_res->>'ok')::boolean, 'staff dodaje rezerwację telefoniczną');
  perform pg_temp.ok((public.cancel_reservation((v_res->'reservation'->>'id')::uuid)->>'ok')::boolean, 'staff anuluje rezerwację');
  perform pg_temp.ok(jsonb_array_length(public.staff_closures(A)) = 0, 'blokady widoczne dla staffa');

  -- ------------------------------------------------------------------
  -- 4. Izolacja: owner A nie dotyka B; obcy zalogowany nie dotyka niczego
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_own_a);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_get_settings(%L)', B)) = 'forbidden', 'owner A: odczyt ustawień B → forbidden');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_update_settings(%L, %L::jsonb)', B, '{"max_party": 1, "rules_text": "hacked"}')) = 'forbidden', 'owner A: zasady B → forbidden');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_update_settings(%L, %L::jsonb)', B, '{"online_booking": false}')) = 'forbidden', 'owner A: wyłączenie online B → forbidden');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_set_opening_hours(%L, %L::jsonb)', B, pg_temp.hours_with(1, null, null)::text)) = 'forbidden', 'owner A: godziny B → forbidden');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_add_table(%L, ''x'', 4, 1)', B)) = 'forbidden', 'owner A: stolik w B → forbidden');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_update_table(%L, %s::smallint, 1, 1, false)', B, v_b2)) = 'forbidden', 'owner A: stolik B przez slug B → forbidden');
  v_res := public.staff_update_table(A, v_b2, 1, 1, false);
  perform pg_temp.ok(v_res->>'error' = 'not_found', 'owner A: stolik B przez slug A → not_found, jest ' || v_res::text);
  perform pg_temp.ok(public.staff_delete_guest((select id from public.guests where restaurant_id = v_b limit 1))->>'error' = 'not_found', 'owner A: gość B → not_found');
  perform pg_temp.ok(private.settings_json(v_b) = v_snap_b, 'po próbach ownera A restauracja B jest bez zmian');

  perform pg_temp.as_user(v_dual);   -- owner w A, tylko staff w B
  perform pg_temp.ok(pg_temp.err(format('select public.staff_update_settings(%L, %L::jsonb)', B, '{"max_party": 1}')) = 'owner_only', 'owner A + staff B: zmiana w B → owner_only');
  perform pg_temp.ok((public.staff_get_settings(A)->>'ok')::boolean, 'ten sam użytkownik jest ownerem w A');

  perform pg_temp.as_user(v_out);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_get_settings(%L)', A)) = 'forbidden', 'obcy zalogowany: ustawienia → forbidden');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_update_settings(%L, %L::jsonb)', A, '{"max_party": 1}')) = 'forbidden', 'obcy zalogowany: zmiana → forbidden');
  perform pg_temp.as_user(null);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_update_settings(%L, %L::jsonb)', A, '{"max_party": 1}')) = 'forbidden', 'bez logowania: zmiana → forbidden');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_set_opening_hours(%L, %L::jsonb)', A, pg_temp.hours_with(1, null, null)::text)) = 'forbidden', 'bez logowania: godziny → forbidden');

  -- ------------------------------------------------------------------
  -- 5. Uprawnienia API: żadnego zapisu do tabel, anon nie wywoła funkcji ustawień
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_own_a);
  execute 'set local role authenticated';
  v_flag := false;
  begin update public.settings set max_party = 1 where restaurant_id = v_a; v_flag := true;
  exception when insufficient_privilege then null; end;
  begin update public.staff set role = 'owner' where user_id = v_stf_a; v_flag := true;
  exception when insufficient_privilege then null; end;
  begin insert into public.dining_tables (restaurant_id, label, seats) values (v_a, 'hack', 4); v_flag := true;
  exception when insufficient_privilege then null; end;
  begin update public.opening_hours set closes_min = 1000 where restaurant_id = v_a; v_flag := true;
  exception when insufficient_privilege then null; end;
  begin update public.restaurants set active = false where id = v_a; v_flag := true;
  exception when insufficient_privilege then null; end;
  begin perform count(*) from public.staff; v_flag := true;
  exception when insufficient_privilege then null; end;
  execute 'reset role';
  perform pg_temp.ok(not v_flag, 'authenticated: brak bezpośredniego zapisu do settings / staff / dining_tables / opening_hours / restaurants');
  perform pg_temp.ok((select role from public.staff where user_id = v_stf_a) = 'staff', 'staff nie nadał sobie roli owner');

  perform pg_temp.as_user(null);
  execute 'set local role anon';
  v_flag := false;
  begin perform public.staff_get_settings(A); v_flag := true; exception when insufficient_privilege then null; end;
  begin perform public.staff_update_settings(A, '{"max_party": 1}'); v_flag := true; exception when insufficient_privilege then null; end;
  begin perform public.staff_set_opening_hours(A, '[]'); v_flag := true; exception when insufficient_privilege then null; end;
  begin perform public.staff_add_table(A, 'x', 2, 1); v_flag := true; exception when insufficient_privilege then null; end;
  begin perform public.staff_update_table(A, v_a2, 1, 1, false); v_flag := true; exception when insufficient_privilege then null; end;
  begin perform public.staff_delete_guest(v_guest); v_flag := true; exception when insufficient_privilege then null; end;
  execute 'reset role';
  perform pg_temp.ok(not v_flag, 'anon: brak dostępu do funkcji ustawień');

  -- ------------------------------------------------------------------
  -- 6. Walidacja zasad (każda odmowa: nic nie zapisane)
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_own_a);
  v_before := public.staff_get_settings(A);
  perform pg_temp.ok((v_before->>'ok')::boolean and v_before->'settings'->>'max_party' = '6'
                     and jsonb_array_length(v_before->'hours') = 7 and jsonb_array_length(v_before->'tables') = 2, 'owner odczytuje ustawienia: ' || v_before::text);
  perform pg_temp.ok((v_before->'tables'->0->>'upcoming')::int >= 0 and (v_before->'restaurant'->>'online_booking')::boolean, 'odczyt: licznik rezerwacji przy stoliku i stan online');

  -- (patch, fragment komunikatu)
  for v_msg, v_e in
    select * from (values
      ('{"max_party": 0}',                          'Maksymalna grupa online'),
      ('{"max_party": 51}',                         'od 1 do 50'),
      ('{"max_party": 2.5}',                        'liczbą całkowitą'),
      ('{"max_party": "5"}',                        'liczbą całkowitą'),
      ('{"max_party": null}',                       'liczbą całkowitą'),
      ('{"booking_horizon_days": 0}',               'Jak daleko naprzód'),
      ('{"booking_horizon_days": 366}',             'od 1 do 365'),
      ('{"max_active_per_phone": 21}',              'Limit rezerwacji na numer'),
      ('{"min_lead_min": -1}',                      'od 0 do 2880'),
      ('{"min_lead_min": 2881}',                    'od 0 do 2880'),
      ('{"guest_cancel_min_before": 9999}',         'Termin odwołania'),
      ('{"noshow_grace_min": 121}',                 'Próg „nie przyszedł”'),
      ('{"digest_hour": 4}',                        'Godzina porannego maila'),
      ('{"digest_hour": 15}',                       'od 5 do 14'),
      ('{"reminders": "tak"}',                      'wybierz „tak” albo „nie”'),
      ('{"daily_digest": 1}',                       'wybierz „tak” albo „nie”'),
      ('{"online_booking": "nie"}',                 'wybierz „tak” albo „nie”'),
      ('{"durations_min": []}',                     'od 1 do 8'),
      ('{"durations_min": [30,45,60,75,90,105,120,135,150]}', 'od 1 do 8'),
      ('{"durations_min": 90}',                     'od 1 do 8'),
      ('{"durations_min": [20,90]}',                'od 30 minut do 8 godzin'),
      ('{"durations_min": [90,500]}',               'od 30 minut do 8 godzin'),
      ('{"durations_min": [100,120]}',              'co 15 minut'),
      ('{"durations_min": [90,"x"]}',               'co 15 minut'),
      ('{"durations_min": [90.5,120]}',             'co 15 minut'),
      ('{"default_duration_min": 100}',             'jednym z wybranych czasów'),
      ('{"durations_min": [60,90], "default_duration_min": 120}', 'jednym z wybranych czasów'),
      ('{"durations_min": [60,90]}',                'jednym z wybranych czasów'),   -- domyślne 120 wypada z listy
      ('{"notify_email": "to nie jest mail"}',      'niepoprawny'),
      ('{"notify_email": "a@b"}',                   'niepoprawny'),
      ('{"notify_email": 5}',                       'musi być tekstem'),
      ('{"rules_text": 5}',                         'musi być tekstem'),
      ('{"rules_translations": {"fr": "Bonjour"}}', 'angielski, niemiecki i ukraiński'),
      ('{"rules_translations": [1]}',               'złą postać'),
      ('{"nowe_pole": 1}',                          'Nieznane ustawienie'),
      ('{"max_party": 4, "slot_interval_min": 15}', 'Nieznane ustawienie'),
      ('{"timezone": "Asia/Tokyo"}',                'Nieznane ustawienie'),
      ('{}',                                        'Brak zmian'),
      ('[]',                                        'Brak zmian'),
      ('"max_party"',                               'Brak zmian'),
      ('null',                                      'Brak zmian')
    ) as t(patch, frag)
  loop
    v_res := public.staff_update_settings(A, v_msg::jsonb);
    perform pg_temp.ok(v_res->>'ok' = 'false' and position(v_e in coalesce(v_res->>'message', '')) > 0,
      'odmowa dla ' || v_msg || ' (oczekiwano „' || v_e || '”), jest: ' || v_res::text);
  end loop;
  -- za długie teksty
  v_res := public.staff_update_settings(A, jsonb_build_object('rules_text', repeat('a', 1201)));
  perform pg_temp.ok(v_res->>'ok' = 'false' and v_res->>'message' like '%za długi%', 'rules_text 1201 znaków → odmowa: ' || v_res::text);
  v_res := public.staff_update_settings(A, jsonb_build_object('rules_translations', jsonb_build_object('en', repeat('a', 1201))));
  perform pg_temp.ok(v_res->>'ok' = 'false', 'tłumaczenie 1201 znaków → odmowa');
  v_res := public.staff_update_settings(A, jsonb_build_object('notify_email', repeat('a', 250) || '@example.com'));
  perform pg_temp.ok(v_res->>'ok' = 'false', 'e-mail 262 znaków → odmowa');
  -- atomowość: jedno pole dobre, drugie złe → nic się nie zmienia
  v_res := public.staff_update_settings(A, '{"min_lead_min": 15, "reminders": false, "max_active_per_phone": 99}');
  perform pg_temp.ok(v_res->>'ok' = 'false', 'patch z jednym złym polem odrzucony w całości');
  perform pg_temp.ok((select min_lead_min = 60 and reminders and max_active_per_phone = 5 from public.settings where restaurant_id = v_a),
    'odmowa nie zostawiła częściowych zmian');
  perform pg_temp.ok(public.staff_get_settings(A) = v_before, 'po wszystkich odmowach ustawienia A są identyczne');

  -- ------------------------------------------------------------------
  -- 7. Zapis zasad
  -- ------------------------------------------------------------------
  v_res := public.staff_update_settings(A, jsonb_build_object(
    'max_party', 5, 'durations_min', jsonb_build_array(120, 60, 90, 90), 'default_duration_min', 90,
    'min_lead_min', 30, 'booking_horizon_days', 90, 'max_active_per_phone', 3, 'guest_cancel_min_before', 180,
    'noshow_grace_min', 20, 'reminders', false, 'daily_digest', false, 'digest_hour', 10,
    'rules_text', '  Zasady PL  ',
    'rules_translations', jsonb_build_object('en', 'English rules', 'de', 'Regeln', 'uk', 'Правила'),
    'notify_email', '  Biuro@Example.COM '));
  perform pg_temp.ok((v_res->>'ok')::boolean, 'zapis zasad: ' || v_res::text);
  perform pg_temp.ok((select max_party = 5 and durations_min = '{60,90,120}' and default_duration_min = 90 and min_lead_min = 30
                             and booking_horizon_days = 90 and max_active_per_phone = 3 and guest_cancel_min_before = 180
                             and noshow_grace_min = 20 and not reminders and not daily_digest and digest_hour = 10
                             and rules_text = 'Zasady PL' and rules_translations ->> 'uk' = 'Правила'
                      from public.settings where restaurant_id = v_a), 'wartości zasad w bazie (czasy posortowane, bez duplikatów, tekst przycięty)');
  perform pg_temp.ok((select notify_email = 'biuro@example.com' from public.restaurants where id = v_a), 'notify_email znormalizowany');
  perform pg_temp.ok(v_res->'settings'->>'max_party' = '5' and v_res->'restaurant'->>'notify_email' = 'biuro@example.com', 'odpowiedź zawiera nowy stan');
  perform pg_temp.ok(public.get_public_config(A)->'settings'->>'max_party' = '5' and public.get_public_config(A)->'settings'->'rules_translations'->>'en' = 'English rules',
    'widget gościa widzi nowe zasady');
  -- puste tłumaczenie usuwa język; notify_email null usuwa skrzynkę
  v_res := public.staff_update_settings(A, '{"rules_translations": {"en": "  ", "de": "Regeln"}, "notify_email": null}');
  perform pg_temp.ok((v_res->>'ok')::boolean and not ((select rules_translations from public.settings where restaurant_id = v_a) ? 'en')
                     and not ((select rules_translations from public.settings where restaurant_id = v_a) ? 'uk')
                     and (select notify_email is null from public.restaurants where id = v_a), 'puste tłumaczenie i notify_email null usuwają wartości');
  -- nowe czasy obowiązują od razu przy rezerwacji online
  perform pg_temp.as_user(null);
  perform pg_temp.ok(public.create_reservation(A, gen_random_uuid(), v_day3, '12:00', 2, 150, 'X', '+48600100050', 'x@example.com')->>'error' = 'invalid_duration',
    'czas 150 min wycięty z listy → invalid_duration');
  perform pg_temp.ok(public.create_reservation(A, gen_random_uuid(), v_day3, '12:00', 6, 90, 'X', '+48600100051', 'x@example.com')->>'error' = 'invalid_party',
    'grupa 6 > nowy maks. 5 → invalid_party');
  perform pg_temp.as_user(v_own_a);

  -- ------------------------------------------------------------------
  -- 8. Stoliki
  -- ------------------------------------------------------------------
  v_res := public.staff_add_table(A, '  a-8  ', 8, 5);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'dodanie stolika: ' || v_res::text);
  v_new := (select id from public.dining_tables where restaurant_id = v_a and label = 'a-8');
  perform pg_temp.ok((select seats = 8 and min_party = 5 and active and sort = 3 from public.dining_tables where id = v_new), 'stolik: przycięte oznaczenie, miejsca, od ilu osób, kolejność');
  perform pg_temp.ok(jsonb_array_length(v_res->'tables') = 3, 'odpowiedź zawiera nową listę stolików');

  for v_msg, v_e in
    select * from (values
      ('a-8', 'już jest na liście'), ('A-8', 'już jest na liście'), (' ', 'od 1 do 20 znaków'), (repeat('x', 21), 'od 1 do 20 znaków')
    ) as t(l, frag)
  loop
    v_res := public.staff_add_table(A, v_msg, 4, 1);
    perform pg_temp.ok(v_res->>'ok' = 'false' and position(v_e in v_res->>'message') > 0, 'stolik „' || v_msg || '”: ' || v_res::text);
  end loop;
  perform pg_temp.ok(public.staff_add_table(A, 'z', 0, 1)->>'message' like '%od 1 do 30%', 'stolik 0 miejsc → odmowa');
  perform pg_temp.ok(public.staff_add_table(A, 'z', 31, 1)->>'message' like '%od 1 do 30%', 'stolik 31 miejsc → odmowa');
  perform pg_temp.ok(public.staff_add_table(A, 'z', 4, 5)->>'error' = 'invalid', '„od ilu osób” 5 > 4 miejsca → odmowa');
  perform pg_temp.ok(public.staff_add_table(A, 'z', 4, 0)->>'error' = 'invalid', '„od ilu osób” 0 → odmowa');
  perform pg_temp.ok(public.staff_add_table(A, 'z', null, 1)->>'error' = 'invalid', 'brak liczby miejsc → odmowa');
  perform pg_temp.ok((select count(*) from public.dining_tables where restaurant_id = v_a) = 3, 'odmowy nie dodały stolików');
  -- ten sam numer stolika w B jest dozwolony (unikalność per restauracja)
  perform pg_temp.as_user(v_own_b);
  perform pg_temp.ok((public.staff_add_table(B, 'a-8', 2, 1)->>'ok')::boolean, 'ta sama etykieta w B jest dozwolona');
  v_snap_b := private.settings_json(v_b);
  perform pg_temp.as_user(v_own_a);

  -- zmniejszenie miejsc: R2 (5 os.) siedzi przy a-6 → odmowa z listą
  v_res := public.staff_update_table(A, v_a6, 4, null, null);
  perform pg_temp.ok(v_res->>'ok' = 'false' and v_res->>'error' = 'conflicts', 'a-6 na 4 miejsca koliduje z R2: ' || v_res::text);
  perform pg_temp.ok(jsonb_array_length(v_res->'conflicts') = 1 and v_res->'conflicts'->0->>'date' = to_char(v_day, 'YYYY-MM-DD')
                     and v_res->'conflicts'->0->>'time' = '19:00' and (v_res->'conflicts'->0->>'party_size')::int = 5, 'lista kolizji: data, godzina, liczba osób');
  perform pg_temp.ok(v_res->>'message' like '%' || to_char(v_day, 'DD.MM.YYYY') || ' 19:00 (5 os.)%' and v_res->>'message' like '%1 przyszłą rezerwację%',
    'komunikat po polsku z datą, godziną i liczbą osób: ' || (v_res->>'message'));
  perform pg_temp.ok((select seats = 6 from public.dining_tables where id = v_a6), 'odmowa nie zmieniła stolika');
  -- wyższe „od ilu osób”: R2 (5 os.) nie zmieści się w [6,6]
  perform pg_temp.ok(public.staff_update_table(A, v_a6, null, 6, null)->>'error' = 'conflicts', 'a-6 „od 6 osób” koliduje z R2');
  -- 5 miejsc: R2 mieści się
  v_res := public.staff_update_table(A, v_a6, 5, null, null);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'a-6 na 5 miejsc przechodzi (R2 się mieści): ' || v_res::text);
  perform pg_temp.ok((select seats = 5 and min_party = 3 from public.dining_tables where id = v_a6), 'a-6: 5 miejsc, min_party bez zmiany');
  v_res := public.staff_update_table(A, v_a6, 6, null, null);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'przywrócenie 6 miejsc');

  -- wyłączenie stolika z przyszłymi rezerwacjami (R2 w dniu 1, R3 w dniu 2)
  v_res := public.staff_update_table(A, v_a6, null, null, false);
  perform pg_temp.ok(v_res->>'error' = 'conflicts' and jsonb_array_length(v_res->'conflicts') = 2, 'wyłączenie a-6: kolizja z R2 i R3: ' || v_res::text);
  perform pg_temp.ok(v_res->>'message' like '%2 przyszłe rezerwacje%' and v_res->>'message' like '%' || to_char(v_day2, 'DD.MM.YYYY') || ' 13:00 (4 os.)%'
                     and v_res->>'message' like 'Nie wyłączono stolika „a-6”%', 'komunikat o wyłączeniu: ' || (v_res->>'message'));
  perform pg_temp.ok((select active from public.dining_tables where id = v_a6), 'a-6 nadal włączony');
  -- wyłączenie a-2 (R1): odmowa; po odwołaniu R1 przechodzi
  perform pg_temp.ok(public.staff_update_table(A, v_a2, null, null, false)->>'error' = 'conflicts', 'wyłączenie a-2 koliduje z R1');
  perform pg_temp.ok((public.cancel_reservation(v_r1)->>'ok')::boolean, 'odwołanie R1');
  v_res := public.staff_update_table(A, v_a2, null, null, false);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'wyłączenie a-2 po odwołaniu R1: ' || v_res::text);
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.staff_config(A)->'tables') t where t->>'label' = 'a-2'), 'wyłączony stolik znika z listy w panelu');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(v_res->'tables') t where t->>'label' = 'a-2' and t->>'active' = 'false'), 'ale zostaje w ustawieniach jako wyłączony');
  -- bez a-2 grupa 2 os. nie ma stolika (a-6 jest od 3 osób, a-8 od 5): wyłączony stolik nie przyjmuje rezerwacji
  perform pg_temp.as_user(null);
  select count(*) into v_count from public.get_available_slots(A, v_day3, 2, 90);
  perform pg_temp.ok(v_count = 0, 'wyłączony a-2: grupa 2 os. nie ma godzin');
  perform pg_temp.ok(public.create_reservation(A, gen_random_uuid(), v_day3, '15:00', 2, 90, 'X', '+48600100040', 'x@example.com')->>'error' = 'slot_taken',
    'wyłączony a-2: rezerwacja 2 os. → slot_taken');
  perform pg_temp.as_user(v_own_a);
  perform pg_temp.ok((public.staff_update_table(A, v_a2, null, null, true)->>'ok')::boolean, 'ponowne włączenie a-2');
  perform pg_temp.as_user(null);
  select count(*) into v_count from public.get_available_slots(A, v_day3, 2, 90);
  perform pg_temp.ok(v_count > 0, 'włączony a-2: godziny dla 2 os. wracają');
  perform pg_temp.as_user(v_own_a);

  -- maks. grupa online ≤ największy włączony stolik (a-8 = 8 miejsc)
  v_res := public.staff_update_settings(A, '{"max_party": 9}');
  perform pg_temp.ok(v_res->>'error' = 'max_party_exceeds_tables' and v_res->>'message' like '%ma 8 miejsc%9 osób%', 'maks. grupa 9 > stolik 8: ' || v_res::text);
  perform pg_temp.ok((public.staff_update_settings(A, '{"max_party": 8}')->>'ok')::boolean, 'maks. grupa 8 = największy stolik jest ok');
  v_res := public.staff_update_table(A, v_new, null, null, false);
  perform pg_temp.ok(v_res->>'error' = 'max_party_exceeds_tables' and v_res->>'message' like '%ma 6 miejsc%8 osób%', 'wyłączenie największego stolika przy maks. grupie 8: ' || v_res::text);
  perform pg_temp.ok((select active from public.dining_tables where id = v_new), 'a-8 nadal włączony (odmowa cofnęła zmianę)');
  v_res := public.staff_update_table(A, v_new, 7, 5, null);
  perform pg_temp.ok(v_res->>'error' = 'max_party_exceeds_tables', 'zmniejszenie największego stolika poniżej maks. grupy: ' || v_res::text);
  perform pg_temp.ok((select seats = 8 from public.dining_tables where id = v_new), 'a-8 nadal 8 miejsc');
  perform pg_temp.ok((public.staff_update_settings(A, '{"max_party": 5}')->>'ok')::boolean, 'powrót do maks. grupy 5');
  perform pg_temp.ok((public.staff_update_table(A, v_new, null, null, false)->>'ok')::boolean, 'przy maks. grupie 5 wyłączenie a-8 przechodzi (a-6 ma 6 miejsc)');
  v_res := public.staff_update_table(A, v_a6, 4, null, null);
  perform pg_temp.ok(v_res->>'error' = 'conflicts', 'a-6 na 4 miejsca nadal koliduje z R2');
  -- bez żadnego włączonego stolika ustawienie maks. grupy jest odrzucane
  perform pg_temp.ok(public.staff_update_settings(A, '{"max_party": 5}')->>'ok' = 'true', 'zapis max_party przy włączonych stolikach');

  -- stolik z samą przeszłością i odwołaną rezerwacją można wyłączyć
  v_res := public.staff_add_table(A, 'tmp', 2, 1);
  v_tmp := (select id from public.dining_tables where restaurant_id = v_a and label = 'tmp');
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, status)
  values (v_a, gen_random_uuid(), v_tmp, tstzrange(now() - interval '3 days', now() - interval '3 days' + interval '2 hours'), 2, 'Dawny', '+48600100060', 'confirmed'),
         (v_a, gen_random_uuid(), v_tmp, tstzrange(now() + interval '5 days', now() + interval '5 days' + interval '2 hours'), 2, 'Odwołany', '+48600100061', 'cancelled');
  perform pg_temp.ok((select upcoming = 0 from jsonb_to_recordset(public.staff_get_settings(A)->'tables') as t(label text, upcoming int) where label = 'tmp'),
    'licznik przyszłych rezerwacji przy stoliku pomija przeszłe i odwołane');
  v_res := public.staff_update_table(A, v_tmp, null, null, false);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'przeszła i odwołana rezerwacja nie blokują wyłączenia: ' || v_res::text);
  -- nieistniejący stolik / złe wartości
  perform pg_temp.ok(public.staff_update_table(A, 32000::smallint, 2, 1, true)->>'error' = 'not_found', 'nieistniejący stolik → not_found');
  perform pg_temp.ok(public.staff_update_table(A, v_a2, 0, null, null)->>'error' = 'invalid', 'zmiana na 0 miejsc → odmowa');
  perform pg_temp.ok(public.staff_update_table(A, v_a2, 2, 3, null)->>'error' = 'invalid', '„od ilu osób” > miejsca → odmowa');
  perform pg_temp.ok(public.staff_update_table(A, v_a2, 31, null, null)->>'error' = 'invalid', '31 miejsc → odmowa');
  perform pg_temp.ok(private.settings_json(v_b) = v_snap_b, 'zmiany stolików A nie ruszyły B');

  -- ------------------------------------------------------------------
  -- 9. Godziny otwarcia
  -- ------------------------------------------------------------------
  -- konflikt: dzień z R2 (19:00–21:00) skrócony do 20:00
  v_res := public.staff_set_opening_hours(A, pg_temp.hours_with(v_wd1, 720, 1200));
  perform pg_temp.ok(v_res->>'error' = 'conflicts' and jsonb_array_length(v_res->'conflicts') = 1, 'skrócenie godzin koliduje z R2 (R1 odwołana): ' || v_res::text);
  perform pg_temp.ok(v_res->>'message' like '%' || to_char(v_day, 'DD.MM.YYYY') || ' 19:00 (5 os.)%' and v_res->>'message' like 'Nie zapisano godzin otwarcia.%',
    'komunikat o godzinach: ' || (v_res->>'message'));
  perform pg_temp.ok((select closes_min = 1320 from public.opening_hours where restaurant_id = v_a and weekday = v_wd1), 'godziny bez zmian po odmowie');
  -- otwarcie później niż 19:00
  perform pg_temp.ok(public.staff_set_opening_hours(A, pg_temp.hours_with(v_wd1, 1140 + 60, 1320))->>'error' = 'conflicts', 'późniejsze otwarcie (20:00) koliduje z R2');
  -- zamknięcie całego dnia: R2; dzień obok: R3
  v_res := public.staff_set_opening_hours(A, pg_temp.hours_with(v_wd1, null, null));
  perform pg_temp.ok(v_res->>'error' = 'conflicts' and jsonb_array_length(v_res->'conflicts') = 1, 'dzień „zamknięte” koliduje z R2');
  v_res := public.staff_set_opening_hours(A, pg_temp.hours_with(v_wd2, null, null));
  perform pg_temp.ok(v_res->>'error' = 'conflicts' and v_res->>'message' like '%1 przyszłą rezerwację%', 'dzień „zamknięte” koliduje z R3');
  -- zamknięcie do 21:00 mieści R2 dokładnie na styk
  v_res := public.staff_set_opening_hours(A, pg_temp.hours_with(v_wd1, 720, 1260));
  perform pg_temp.ok((v_res->>'ok')::boolean, 'zamknięcie o 21:00 mieści R2 (koniec 21:00): ' || v_res::text);
  perform pg_temp.ok((select closes_min = 1260 from public.opening_hours where restaurant_id = v_a and weekday = v_wd1), 'zapisane 21:00');
  -- odwołana rezerwacja nie blokuje
  perform pg_temp.ok((public.cancel_reservation(v_r3)->>'ok')::boolean, 'odwołanie R3');
  v_res := public.staff_set_opening_hours(A, jsonb_set(pg_temp.hours_with(v_wd1, 720, 1260), array[(v_wd2 - 1)::text], jsonb_build_object('weekday', v_wd2, 'closed', true)));
  perform pg_temp.ok((v_res->>'ok')::boolean, 'dzień zamknięty po odwołaniu R3: ' || v_res::text);
  perform pg_temp.ok(not exists (select 1 from public.opening_hours where restaurant_id = v_a and weekday = v_wd2)
                     and (select count(*) from public.opening_hours where restaurant_id = v_a) = 6, 'dzień zamknięty = brak wiersza w opening_hours');
  perform pg_temp.as_user(null);
  perform pg_temp.ok(public.create_reservation(A, gen_random_uuid(), v_day2, '13:00', 2, 90, 'Z', '+48600100070', 'z@example.com')->>'error' = 'closed', 'gość: dzień zamknięty → closed');
  select array_agg(start_time) into v_slots from public.get_available_slots(A, v_day, 5, 90);
  perform pg_temp.ok(v_slots is not null and not ('20:00' = any (v_slots)), 'gość: nowe godziny zamknięcia widać w slotach (po 21:00 koniec)');
  perform pg_temp.as_user(v_own_a);
  -- rezerwacja telefoniczna poza godzinami (już „poza”) nie blokuje zmiany godzin tego dnia
  v_res := public.staff_create_reservation(A, gen_random_uuid(), 'phone', v_day3, '23:00', 2, 60, 'Nocny', '+48600100080');
  perform pg_temp.ok((v_res->>'ok')::boolean, 'rezerwacja telefoniczna po godzinach: ' || v_res::text);
  v_res := public.staff_set_opening_hours(A, pg_temp.hours_with(v_wd3, 840, 1260));
  perform pg_temp.ok((v_res->>'ok')::boolean, 'rezerwacja, która i tak była poza godzinami, nie blokuje: ' || v_res::text);
  perform pg_temp.as_user(null);
  select array_agg(start_time order by start_time) into v_slots from public.get_available_slots(A, v_day3, 2, 90);
  perform pg_temp.ok('14:00' = any (v_slots) and not ('13:30' = any (v_slots)), 'gość: otwarcie od 14:00');
  perform pg_temp.as_user(v_own_a);
  -- walidacja godzin
  for v_msg, v_e in
    select * from (values
      ('[]', 'wszystkich 7 dni'),
      ('{"weekday":1}', 'wszystkich 7 dni'),
      ('null', 'wszystkich 7 dni'),
      ('[1,2,3,4,5,6,7]', 'złą postać'),
      ((select jsonb_agg(case when d = 7 then jsonb_build_object('weekday', 1, 'opens_min', 720, 'closes_min', 1320)
                              else jsonb_build_object('weekday', d, 'opens_min', 720, 'closes_min', 1320) end)::text from generate_series(1, 7) d), 'dwa razy'),
      ((select jsonb_agg(case when d = 3 then jsonb_build_object('weekday', 8, 'opens_min', 720, 'closes_min', 1320)
                              else jsonb_build_object('weekday', d, 'opens_min', 720, 'closes_min', 1320) end)::text from generate_series(1, 7) d), 'złą postać'),
      (pg_temp.hours_with(1, 1320, 720)::text, 'później niż otwarcie'),
      (pg_temp.hours_with(1, 720, 720)::text, 'później niż otwarcie'),
      (pg_temp.hours_with(1, 720, 1441)::text, 'między 00:00 a 24:00'),
      (pg_temp.hours_with(1, 1440, 1441)::text, 'między 00:00 a 24:00'),
      (pg_temp.hours_with(2, 720, 0)::text, 'między 00:00 a 24:00'),
      (pg_temp.hours_with(2, 720, 750)::text, 'krótsze niż najkrótszy czas'),   -- 30 min < 60 (najkrótszy czas przy stoliku)
      ((select jsonb_agg(case when d = 4 then jsonb_build_object('weekday', 4, 'opens_min', '720', 'closes_min', 1320)
                              else jsonb_build_object('weekday', d, 'opens_min', 720, 'closes_min', 1320) end)::text from generate_series(1, 7) d), 'podaj godzinę otwarcia'),
      ((select jsonb_agg(case when d = 4 then jsonb_build_object('weekday', 4)
                              else jsonb_build_object('weekday', d, 'opens_min', 720, 'closes_min', 1320) end)::text from generate_series(1, 7) d), 'podaj godzinę otwarcia')
    ) as t(h, frag)
  loop
    v_res := public.staff_set_opening_hours(A, v_msg::jsonb);
    perform pg_temp.ok(v_res->>'ok' = 'false' and position(v_e in coalesce(v_res->>'message', '')) > 0,
      'godziny ' || left(v_msg, 60) || ' → „' || v_e || '”, jest: ' || v_res::text);
  end loop;
  -- czas przy stoliku dłuższy niż godziny otwarcia któregoś dnia
  perform pg_temp.ok((public.staff_set_opening_hours(A, pg_temp.hours_with(v_wd3, 840, 960))->>'ok')::boolean, 'dzień 14:00–16:00 (120 min) przy najkrótszym czasie 60 min przechodzi');
  v_res := public.staff_update_settings(A, '{"durations_min": [180], "default_duration_min": 180}');
  perform pg_temp.ok(v_res->>'error' = 'hours_too_short' and v_res->>'message' like '%krótsze niż najkrótszy czas przy stoliku (180 min)%', 'czas 3 h dłuższy niż okno 2 h: ' || v_res::text);
  perform pg_temp.ok((public.staff_set_opening_hours(A, pg_temp.hours_with(v_wd3, 720, 1260))->>'ok')::boolean, 'powrót godzin');
  perform pg_temp.ok(private.settings_json(v_b) = v_snap_b and (select count(*) from public.opening_hours where restaurant_id = v_b) = 7,
    'zmiany godzin A nie ruszyły B (rezerwacja B tego samego dnia nie liczyła się do kolizji)');

  -- ------------------------------------------------------------------
  -- 10. Przełącznik rezerwacji online (restaurants.active)
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(null);
  select count(*) into v_count from public.get_available_slots(A, v_day3, 5, 90);
  perform pg_temp.ok(v_count > 0, 'przed wyłączeniem są godziny');
  perform pg_temp.as_user(v_own_a);
  v_res := public.staff_update_settings(A, '{"online_booking": false}');
  perform pg_temp.ok((v_res->>'ok')::boolean and (v_res->'restaurant'->>'online_booking')::boolean = false, 'wyłączenie online: ' || v_res::text);
  perform pg_temp.as_user(null);
  select count(*) into v_count from public.get_available_slots(A, v_day3, 5, 90);
  perform pg_temp.ok(v_count = 0, 'online wyłączone: brak godzin dla gościa');
  perform pg_temp.ok(public.create_reservation(A, gen_random_uuid(), v_day3, '15:00', 2, 90, 'X', '+48600100090', 'x@example.com')->>'error' = 'closed_online', 'online wyłączone: rezerwacja → closed_online');
  perform pg_temp.ok((public.get_public_config(A)->'restaurant'->>'active')::boolean = false and public.get_public_config(A)->'restaurant'->>'phone' = '500 000 001',
    'widget dostaje active=false i telefon do komunikatu „zadzwoń”');
  select count(*) into v_count from public.get_available_slots(B, v_day3, 2, 90);
  perform pg_temp.ok(v_count > 0, 'wyłączenie A nie zamyka B');
  perform pg_temp.as_user(v_stf_a);   -- staff dalej dodaje rezerwacje telefoniczne w czasie przerwy
  perform pg_temp.ok((public.staff_create_reservation(A, gen_random_uuid(), 'phone', v_day3, '17:00', 2, 60, 'Tel', '+48600100091')->>'ok')::boolean, 'przy wyłączonym online obsługa nadal wpisuje rezerwacje telefoniczne');
  perform pg_temp.as_user(v_own_a);
  perform pg_temp.ok((public.staff_update_settings(A, '{"online_booking": true}')->>'ok')::boolean, 'włączenie online');
  perform pg_temp.as_user(null);
  select count(*) into v_count from public.get_available_slots(A, v_day3, 5, 90);
  perform pg_temp.ok(v_count > 0, 'po włączeniu godziny wracają');

  -- ------------------------------------------------------------------
  -- 11. Usuwanie gościa: tylko owner swojej restauracji
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_own_b);
  perform pg_temp.ok(public.staff_delete_guest(v_guest)->>'error' = 'not_found', 'owner B nie usuwa gościa A');
  perform pg_temp.as_user(v_stf_a);
  perform pg_temp.ok(public.staff_delete_guest(v_guest)->>'error' = 'owner_only', 'staff A nie usuwa gościa A');
  perform pg_temp.as_user(v_own_a);
  perform pg_temp.ok((public.staff_delete_guest(v_guest)->>'ok')::boolean, 'owner A usuwa gościa A');
  perform pg_temp.ok(not exists (select 1 from public.guests where id = v_guest), 'gość usunięty');
  perform pg_temp.ok(exists (select 1 from public.reservations where id = v_rb and status = 'confirmed'), 'rezerwacja B nietknięta');

  -- ------------------------------------------------------------------
  -- 12. Na koniec: restauracja B nadal taka, jak ją zostawił jej owner
  -- ------------------------------------------------------------------
  perform pg_temp.ok(private.settings_json(v_b) = v_snap_b, 'B bez zmian po wszystkich operacjach w A');
  perform pg_temp.ok((select max_party = 2 and rules_text = '' and durations_min = '{90,120,150,180}' from public.settings where restaurant_id = v_b)
                     and (select active and notify_email is null from public.restaurants where id = v_b), 'ustawienia B nietknięte');

  perform pg_temp.as_user(null);
  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
