-- =====================================================================
-- DSaaS — testy bazy (migracje 0001-0003): prośby, umawianie, maile w tle, wypis,
-- podsumowanie, retencja i izolacja dwóch gabinetów A/B.
--
-- Jedna transakcja zakończona ROLLBACK, niczego nie zostawia. Uruchom na pustym
-- projekcie testowym albo na produkcji (nic nie zostaje):
--   psql "$DSAAS_DB_URL" -v ON_ERROR_STOP=1 -f dsaas/supabase/tests/dsaas_test.sql
-- Wynik: „WSZYSTKIE TESTY OK” albo „FAIL: …”.
-- Testy zależne od godziny ustawiają gabinetowi strefę czasową, w której jest akurat
-- południe (albo 3:00), więc wynik nie zależy od pory uruchomienia.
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

-- Strefa „Etc/GMT±N”, w której teraz jest godzina p_hour.
create function pg_temp.tz_for_hour(p_hour int) returns text
language plpgsql as $$
declare
  v_utc int := extract(hour from now() at time zone 'UTC')::int;
  v_off int := (((p_hour - v_utc + 12) % 24) + 24) % 24 - 12;
begin
  return case when v_off = 0 then 'Etc/GMT'
              when v_off > 0 then 'Etc/GMT-' || v_off
              else 'Etc/GMT+' || (-v_off) end;
end;
$$;

-- Prośba od formularza do umówionej (opcjonalnie odbytej) wizyty. Zwraca id prośby.
create function pg_temp.mk(p_slug text, p_phone text, p_email text, p_recall boolean, p_review boolean,
                           p_user uuid, p_done boolean) returns uuid
language plpgsql as $$
declare
  v_res jsonb;
  v_id  uuid;
begin
  v_res := public.create_request(p_slug, gen_random_uuid(), 'lok-1', 'przeglad', '{}'::int[], 'dowolna',
    'Pacjent ' || right(p_phone, 4), p_phone, p_email, p_recall, p_review,
    case when p_recall or p_review then '2026-11-v1' end);
  if not (v_res->>'ok')::boolean then raise exception 'FAIL: mk create: %', v_res; end if;
  v_id := (v_res->'request'->>'id')::uuid;
  perform pg_temp.as_user(p_user);
  v_res := public.staff_schedule_request(v_id, ((now() at time zone 'Etc/GMT-12')::date + 5), '10:00', 'lok-1', 30);
  if not (v_res->>'ok')::boolean then raise exception 'FAIL: mk schedule: %', v_res; end if;
  if p_done then
    update public.appointment_requests set appointment_at = now() - interval '4 hours' where id = v_id;
    v_res := public.staff_set_request_status(v_id, 'odbyta');
    if not (v_res->>'ok')::boolean then raise exception 'FAIL: mk odbyta: %', v_res; end if;
    update public.appointment_requests set done_at = now() - interval '3 hours' where id = v_id;
  end if;
  return v_id;
end;
$$;

insert into public.clinics (slug, name) values
  ('dsaas-test-a', 'Gabinet Test A'),
  ('dsaas-test-b', 'Gabinet Test B');

insert into public.settings (clinic_id, max_requests_per_hour)
select id, case when slug = 'dsaas-test-a' then 200 else 20 end
from public.clinics where slug in ('dsaas-test-a', 'dsaas-test-b');

insert into public.locations (clinic_id, code, name, address, phone, sort)
select id, 'lok-1', 'A Centrum', 'ul. Testowa 1', '500 000 001', 1 from public.clinics where slug = 'dsaas-test-a'
union all
select id, 'lok-2', 'A Osiedle', 'ul. Testowa 2', '500 000 002', 2 from public.clinics where slug = 'dsaas-test-a'
union all
select id, 'lok-1', 'B Centrum', 'ul. Inna 1', '500 000 011', 1 from public.clinics where slug = 'dsaas-test-b'
union all
select id, 'lok-b', 'B Osiedle', 'ul. Inna 2', '500 000 012', 2 from public.clinics where slug = 'dsaas-test-b';


do $$
declare
  A         constant text := 'dsaas-test-a';
  B         constant text := 'dsaas-test-b';
  TOKEN0    constant text := repeat('0', 64);
  v_a       uuid := (select id from public.clinics where slug = 'dsaas-test-a');
  v_b       uuid := (select id from public.clinics where slug = 'dsaas-test-b');
  v_a1      uuid := (select id from public.locations where clinic_id = (select id from public.clinics where slug = 'dsaas-test-a') and code = 'lok-1');
  v_staff_a uuid := gen_random_uuid();
  v_staff_b uuid := gen_random_uuid();
  v_today   date := (now() at time zone 'Europe/Warsaw')::date;
  v_d       date;
  v_res     jsonb;
  v_res2    jsonb;
  v_id      uuid;
  v_id2     uuid;
  v_b_req   uuid;
  v_b_pat   uuid;
  v_pat     uuid;
  v_token   text;
  v_token2  text;
  v_count   int;
  v_n       int;
  v_leak    jsonb := '{}'::jsonb;
  v_prev    timestamptz;
  v_txt     text;
begin
  insert into auth.users (id) values (v_staff_a), (v_staff_b);
  insert into public.staff (user_id, clinic_id) values (v_staff_a, v_a), (v_staff_b, v_b);

  -- ------------------------------------------------------------------
  -- 1. create_request
  -- ------------------------------------------------------------------
  v_res := public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{1,3}', 'rano',
    'Anna Test', '+48999200001', 'anna@example.com', true, true, '2026-11-v1');
  perform pg_temp.ok((v_res->>'ok')::boolean and (v_res->>'created')::boolean, 'create_request OK: ' || v_res::text);
  v_id := (v_res->'request'->>'id')::uuid;
  perform pg_temp.ok(v_res->'request'->>'status' = 'nowa' and v_res->'request'->'location'->>'code' = 'lok-1'
                     and v_res->'request'->'days' = '[1,3]'::jsonb and v_res->'location'->>'name' = 'A Centrum'
                     and v_res->'clinic'->>'name' = 'Gabinet Test A' and v_res->'notify_email' = 'null'::jsonb,
                     'odpowiedź create_request: ' || v_res::text);
  perform pg_temp.ok((select count(*) from public.patients where clinic_id = v_a) = 0, 'prośba nie tworzy pacjenta');
  perform pg_temp.ok((select recall_consent and review_consent and consent_version = '2026-11-v1'
                      from public.appointment_requests where id = v_id), 'zgody i wersja zapisane');

  -- idempotencja
  v_res2 := public.create_request(A, (select request_id from public.appointment_requests where id = v_id), 'lok-1', 'przeglad', '{}', 'dowolna',
    'Anna Test', '+48999200001', 'anna@example.com', false, false, null);
  perform pg_temp.ok((v_res2->>'ok')::boolean and not (v_res2->>'created')::boolean, 'powtórka request_id: created=false');
  perform pg_temp.ok((select count(*) from public.appointment_requests where clinic_id = v_a) = 1, 'powtórka nie dubluje');

  -- granice poprawne: imię 80 znaków, puste dni, bez e-maila
  v_res := public.create_request(A, gen_random_uuid(), 'lok-2', 'ortodoncja', '{}', null,
    repeat('a', 80), '+48999200002', null, false, false, null);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'imię 80 znaków, puste dni, brak e-maila: ' || v_res::text);
  perform pg_temp.ok((select time_of_day = 'dowolna' and consent_version is null from public.appointment_requests
                      where id = (v_res->'request'->>'id')::uuid), 'brak pory = dowolna');

  -- błędne parametry
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-b', 'przeglad', '{}', 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'lokalizacja gabinetu B przy slugu A -> invalid');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'LOK-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'wielkie litery w kodzie lokalizacji');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), null, 'przeglad', '{}', 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'brak lokalizacji');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'implanty', '{}', 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'nieznany rodzaj wizyty');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', null, '{}', 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'brak rodzaju wizyty');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', array[0], 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'dzień 0');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', array[7], 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'dzień 7');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', array[1,1], 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'zdublowany dzień');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', array[1,2,3,4,5,6,1], 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'siedem dni');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', array[1,null]::int[], 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'null w dniach');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'wieczor', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'zła pora');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', '', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'puste imię');
  perform pg_temp.ok(public.create_request(A, null, 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid', 'brak request_id');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', repeat('a', 81), '+48999200010', null, false, false, null)->>'error' = 'invalid', 'imię 81 znaków');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '123', null, false, false, null)->>'error' = 'invalid', 'zły telefon');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48 999 200 010', null, false, false, null)->>'error' = 'invalid', 'telefon ze spacjami (serwer normalizuje)');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', null, null, false, false, null)->>'error' = 'invalid', 'brak telefonu');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', 'zly-adres', false, false, null)->>'error' = 'invalid', 'zły e-mail');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', E'a@example.com\nBcc: b@example.com', false, false, null)->>'error' = 'invalid', 'e-mail z nową linią');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', null, true, false, '2026-11-v1')->>'error' = 'invalid', 'zgoda na przegląd bez e-maila');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', null, false, true, '2026-11-v1')->>'error' = 'invalid', 'zgoda na opinię bez e-maila');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', 'x@example.com', true, false, null)->>'error' = 'invalid', 'zgoda bez wersji');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', 'x@example.com', true, false, 'ZLA WERSJA')->>'error' = 'invalid', 'zgoda ze złą wersją');
  perform pg_temp.ok((select count(*) from public.appointment_requests where clinic_id = v_a) = 2, 'błędne prośby niczego nie zapisały');

  -- e-mail: wielkie litery normalizowane do małych
  v_res := public.create_request(A, gen_random_uuid(), 'lok-1', 'dziecko', '{2}', 'popoludnie', 'Jan', '+48999200003', ' JAN@Example.COM ', false, false, null);
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->'request'->>'email' = 'jan@example.com', 'e-mail normalizowany: ' || v_res::text);

  -- nieznany slug, wyłączony gabinet, wyłączone prośby
  perform pg_temp.ok(public.create_request('nie-ma', gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'not_found', 'zły slug -> not_found');
  update public.settings set requests_enabled = false where clinic_id = v_a;
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'disabled', 'requests_enabled=false -> disabled');
  update public.settings set requests_enabled = true where clinic_id = v_a;
  update public.clinics set active = false where id = v_a;
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'disabled', 'active=false -> disabled');
  update public.clinics set active = true where id = v_a;

  -- limit otwartych prośb z numeru (2) i z e-maila (2)
  perform public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'L1', '+48999200009', 'l1@example.com', false, false, null);
  perform public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'L2', '+48999200009', 'l2@example.com', false, false, null);
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'L3', '+48999200009', 'l3@example.com', false, false, null)->>'error' = 'limit', 'trzecia otwarta prośba z numeru -> limit');
  perform public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'E1', '+48999200021', 'e@example.com', false, false, null);
  perform public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'E2', '+48999200022', 'e@example.com', false, false, null);
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'E3', '+48999200023', 'e@example.com', false, false, null)->>'error' = 'limit', 'trzecia otwarta prośba z e-maila -> limit');

  -- gabinet B: pierwsza prośba, potem cudze request_id przy slugu A
  v_res := public.create_request(B, gen_random_uuid(), 'lok-b', 'higienizacja', '{}', 'rano', 'Bea', '+48999300001', 'bea@example.com', false, false, null);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'prośba w gabinecie B: ' || v_res::text);
  v_b_req := (v_res->'request'->>'id')::uuid;
  perform pg_temp.ok(public.create_request(A, (select request_id from public.appointment_requests where id = v_b_req), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200010', null, false, false, null)->>'error' = 'invalid',
    'request_id gabinetu B przy slugu A -> invalid');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999200011', null, false, false, null)->>'ok' = 'true', 'A dalej przyjmuje prośby');

  -- limit na godzinę (B: 5) i na dobę (100)
  update public.settings set max_requests_per_hour = 5 where clinic_id = v_b;
  v_n := 0;
  for i in 1..10 loop
    v_res := public.create_request(B, gen_random_uuid(), 'lok-1', 'leczenie', '{}', 'dowolna', 'H' || i, '+4899931' || lpad(i::text, 4, '0'), null, false, false, null);
    exit when (v_res->>'error') = 'busy';
    v_n := i;
  end loop;
  perform pg_temp.ok((select count(*) from public.appointment_requests where clinic_id = v_b) = 5 and v_n = 4,
    'limit na godzinę: 5 prośb, potem busy (limit gabinetu, nie osoby)');
  update public.settings set max_requests_per_hour = 20 where clinic_id = v_b;
  delete from public.appointment_requests where clinic_id = v_b and id <> v_b_req;
  insert into public.appointment_requests (clinic_id, request_id, location_id, visit_kind, patient_name, patient_phone,
                                           status, created_at, status_changed_at)
  select v_b, gen_random_uuid(), (select id from public.locations where clinic_id = v_b and code = 'lok-1'), 'leczenie',
         'Masowy', '+4899932' || lpad(g::text, 4, '0'), 'nieumowiona', now() - interval '2 hours', now()
  from generate_series(1, 100) g;
  perform pg_temp.ok(public.create_request(B, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999300099', null, false, false, null)->>'error' = 'busy',
    'limit 100 prośb na dobę (domyślny max_requests_per_day) -> busy');
  delete from public.appointment_requests where patient_name = 'Masowy';

  -- limit dobowy z ustawień (zamiast 100 na sztywno) i limit otwartych prośb z e-maila z ustawień
  perform pg_temp.ok((select max_requests_per_day = 100 and max_open_per_email = 2 from public.settings where clinic_id = v_b),
    'domyślnie: 100 prośb na dobę i 2 otwarte z e-maila');
  update public.settings set max_requests_per_day = 10 where clinic_id = v_b;
  insert into public.appointment_requests (clinic_id, request_id, location_id, visit_kind, patient_name, patient_phone,
                                           status, created_at, status_changed_at)
  select v_b, gen_random_uuid(), (select id from public.locations where clinic_id = v_b and code = 'lok-1'), 'leczenie',
         'Masowy', '+4899933' || lpad(g::text, 4, '0'), 'nieumowiona', now() - interval '2 hours', now()
  from generate_series(1, 10) g;
  perform pg_temp.ok(public.create_request(B, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'X', '+48999300098', null, false, false, null)->>'error' = 'busy',
    'max_requests_per_day = 10 z ustawień -> busy');
  update public.settings set max_requests_per_day = 100 where clinic_id = v_b;
  delete from public.appointment_requests where patient_name = 'Masowy';
  update public.settings set max_open_per_email = 1 where clinic_id = v_b;
  perform pg_temp.ok(public.create_request(B, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'Bea2', '+48999300097', 'bea@example.com', false, false, null)->>'error' = 'limit',
    'max_open_per_email = 1 z ustawień -> limit (dane osoby, nie busy)');
  update public.settings set max_open_per_email = 2 where clinic_id = v_b;
  perform pg_temp.ok(public.create_request(B, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'Bea2', '+48999300097', 'bea@example.com', false, false, null)->>'ok' = 'true',
    'max_open_per_email = 2: druga prośba z e-maila przechodzi');
  delete from public.appointment_requests where clinic_id = v_b and id <> v_b_req;

  -- ------------------------------------------------------------------
  -- 2. Statusy i umawianie
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_staff_a);
  v_res := public.staff_config(A);
  perform pg_temp.ok(jsonb_array_length(v_res->'locations') = 2 and v_res->'locations'->0->>'code' = 'lok-1'
                     and v_res->'settings'->>'visit_duration_min' = '30' and v_res->'clinic'->>'slug' = A, 'staff_config: ' || v_res::text);
  perform pg_temp.ok(public.staff_requests(A)->0->>'status' = 'nowa', 'staff_requests: nowe na początku');

  v_res := public.staff_schedule_request(v_id, v_today + 3, '10:30', 'lok-2', 30);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'umówienie: ' || v_res::text);
  v_token := v_res->>'confirm_token';
  perform pg_temp.ok(length(v_token) = 64, 'jest token potwierdzenia');
  perform pg_temp.ok(v_res->'request'->>'status' = 'umowiona' and (v_res->'request'->>'revision')::int = 0
                     and v_res->'request'->'appointment'->'location'->>'code' = 'lok-2'
                     and v_res->'request'->'appointment'->>'time' = '10:30'
                     and v_res->'request'->'appointment'->>'end_time' = '11:00'
                     and v_res->'request'->'appointment'->>'date' = to_char(v_today + 3, 'YYYY-MM-DD'), 'dane terminu: ' || v_res::text);
  perform pg_temp.ok((select confirm_token_hash = sha256(convert_to(v_token, 'UTF8')) and confirmation_sent_at is null and scheduled_at is not null
                      from public.appointment_requests where id = v_id), 'w bazie tylko skrót tokenu');
  perform pg_temp.ok((select count(*) from public.patients where clinic_id = v_a) = 1, 'pacjent powstał dopiero przy umówieniu');
  v_pat := (select patient_id from public.appointment_requests where id = v_id);
  perform pg_temp.ok((select name = 'Anna Test' and recall_consent_at is not null and review_consent_at is not null
                             and recall_consent_version = '2026-11-v1' and last_visit_at is null
                      from public.patients where id = v_pat), 'pacjent ze zgodami z prośby');

  -- zmiana terminu: revision + 1, reset przypomnienia i potwierdzenia, nowy token
  update public.appointment_requests set reminder_sent_at = now(), confirmation_sent_at = now() where id = v_id;
  v_res := public.staff_schedule_request(v_id, v_today + 3, '11:00', 'lok-2', 30);
  perform pg_temp.ok((v_res->>'ok')::boolean and (v_res->'request'->>'revision')::int = 1, 'zmiana terminu: revision 1');
  perform pg_temp.ok(v_res->>'confirm_token' <> v_token, 'nowy token po zmianie terminu');
  perform pg_temp.ok((select reminder_sent_at is null and confirmation_sent_at is null from public.appointment_requests where id = v_id), 'zmiana terminu zeruje przypomnienie i potwierdzenie');
  v_res := public.staff_schedule_request(v_id, v_today + 3, '11:00', 'lok-2', 30);
  perform pg_temp.ok((v_res->'request'->>'revision')::int = 1, 'ten sam termin: revision bez zmian');
  perform pg_temp.ok((select count(*) from public.patients where clinic_id = v_a) = 1, 'ponowne umówienie nie dubluje pacjenta');

  -- błędne umówienia
  perform pg_temp.ok(public.staff_schedule_request(v_id, v_today - 1, '10:00', 'lok-1', 30)->>'error' = 'invalid', 'data w przeszłości');
  perform pg_temp.ok(public.staff_schedule_request(v_id, v_today + 366, '10:00', 'lok-1', 30)->>'error' = 'invalid', 'data za daleko');
  perform pg_temp.ok(public.staff_schedule_request(v_id, v_today + 3, '25:00', 'lok-1', 30)->>'error' = 'invalid', 'zła godzina');
  perform pg_temp.ok(public.staff_schedule_request(v_id, v_today + 3, '10:00', 'lok-1', 10)->>'error' = 'invalid', 'czas za krótki');
  perform pg_temp.ok(public.staff_schedule_request(v_id, v_today + 3, '10:00', 'lok-1', 241)->>'error' = 'invalid', 'czas za długi');
  perform pg_temp.ok(public.staff_schedule_request(v_id, v_today + 3, '10:00', 'lok-b', 30)->>'error' = 'invalid', 'lokalizacja gabinetu B');
  perform pg_temp.ok(public.staff_schedule_request(v_id, null, '10:00', 'lok-1', 30)->>'error' = 'invalid', 'brak daty');

  -- prośba bez e-maila: umówienie bez tokenu, pacjent bez zgód
  v_id2 := (select id from public.appointment_requests where patient_phone = '+48999200002');
  v_res := public.staff_schedule_request(v_id2, v_today + 4, '09:00', 'lok-1', 45);
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->'confirm_token' = 'null'::jsonb, 'bez e-maila: brak tokenu');
  perform pg_temp.ok((select recall_consent_at is null and review_consent_at is null and email is null
                      from public.patients where phone = '+48999200002' and clinic_id = v_a), 'pacjent bez zgód');

  -- przejścia statusów
  v_id2 := (select id from public.appointment_requests where patient_phone = '+48999200003');
  perform pg_temp.ok(public.staff_set_request_status(v_id2, 'xx')->>'error' = 'invalid', 'nieznany status');
  perform pg_temp.ok(public.staff_set_request_status(v_id2, 'odbyta')->>'error' = 'invalid_transition', 'nowa -> odbyta niedozwolone');
  perform pg_temp.ok(public.staff_set_request_status(v_id2, 'umowiona')->>'error' = 'invalid_transition', 'nowa -> umowiona tylko przez umówienie');
  perform pg_temp.ok(public.staff_set_request_status(v_id2, 'nowa')->>'error' = 'invalid_transition', 'nowa -> nowa');
  perform pg_temp.ok((public.staff_set_request_status(v_id2, 'oddzwoniono')->>'ok')::boolean, 'nowa -> oddzwoniono');
  perform pg_temp.ok((public.staff_set_request_status(v_id2, 'nowa')->>'ok')::boolean, 'oddzwoniono -> nowa');
  perform pg_temp.ok((public.staff_set_request_status(v_id2, 'nieumowiona')->>'ok')::boolean, 'nowa -> nieumowiona');
  perform pg_temp.ok((public.staff_set_request_status(v_id2, 'nowa')->>'ok')::boolean, 'nieumowiona -> nowa');
  perform pg_temp.ok((select count(*) from public.patients where phone = '+48999200003') = 0, 'nieumówiona prośba nie tworzy pacjenta');
  perform pg_temp.ok(public.staff_set_request_status(v_id, 'odbyta')->>'error' = 'invalid_transition', 'odbyta za wcześnie (termin za 3 dni)');
  perform pg_temp.ok(public.staff_requests(A)->>0 is not null and
                     (select (e->>'status') from jsonb_array_elements(public.staff_requests(A)) e where e->>'id' = v_id::text) = 'umowiona', 'umowiona na liście');

  -- odbyta -> umowiona (cofnięcie) i last_visit
  update public.appointment_requests set appointment_at = now() - interval '2 hours' where id = v_id;
  v_res := public.staff_set_request_status(v_id, 'odbyta');
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->'request'->>'done_at' is not null, 'odbyta: ' || v_res::text);
  perform pg_temp.ok((select last_visit_at = (select appointment_at from public.appointment_requests where id = v_id)
                             and last_location_id = (select id from public.locations where clinic_id = v_a and code = 'lok-2')
                      from public.patients where id = v_pat), 'odbyta ustawia last_visit_at i lokalizację');
  update public.appointment_requests set review_sent_at = now() where id = v_id;
  perform pg_temp.ok(public.staff_set_request_status(v_id, 'umowiona')->>'error' = 'invalid_transition', 'cofnięcie odbytej zablokowane po prośbie o opinię');
  update public.appointment_requests set review_sent_at = null where id = v_id;
  v_res := public.staff_set_request_status(v_id, 'umowiona');
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->'request'->>'done_at' is null, 'odbyta -> umowiona');
  perform pg_temp.ok((select last_visit_at is null and last_location_id is null from public.patients where id = v_pat), 'cofnięcie czyści last_visit_at');
  -- dwa kroki: podzapytanie w tym samym poleceniu widziałoby stan sprzed wywołania funkcji
  perform pg_temp.ok((public.staff_set_request_status(v_id, 'nieumowiona')->>'ok')::boolean, 'umowiona -> nieumowiona');
  perform pg_temp.ok((select appointment_at is null and confirm_token_hash is null from public.appointment_requests where id = v_id),
                     'umowiona -> nieumowiona czyści termin');

  -- usunięcie prośby
  perform pg_temp.ok((public.staff_delete_request(v_id)->>'ok')::boolean, 'staff_delete_request ok');
  perform pg_temp.ok(not exists (select 1 from public.appointment_requests where id = v_id), 'staff_delete_request usuwa wiersz');
  perform pg_temp.ok(public.staff_delete_request(v_id)->>'error' = 'not_found', 'drugie usunięcie -> not_found');
  perform pg_temp.ok((select count(*) from public.patients where id = v_pat) = 1, 'usunięcie prośby zostawia pacjenta');
  delete from public.patients where id = v_pat;

  -- ------------------------------------------------------------------
  -- 3. claim_confirmation / release_confirmation
  -- ------------------------------------------------------------------
  v_id := pg_temp.mk(A, '+48999210001', 'c1@example.com', false, false, v_staff_a, false);
  v_res := public.staff_set_request_status(v_id, 'nieumowiona');   -- ma wrócić do umówienia z nowym tokenem
  v_res := public.staff_schedule_request(v_id, v_today + 6, '12:00', 'lok-1', 30);
  v_token := v_res->>'confirm_token';
  perform pg_temp.ok(length(v_token) = 64, 'token do potwierdzenia po ponownym umówieniu');
  perform pg_temp.as_user(null);
  v_res := public.claim_confirmation(A, v_token);
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->>'to' = 'c1@example.com' and v_res->'clinic'->>'name' = 'Gabinet Test A'
                     and v_res->'request'->'appointment'->>'time' = '12:00', 'claim_confirmation: ' || v_res::text);
  perform pg_temp.ok(public.claim_confirmation(A, v_token)->>'error' = 'already_sent', 'drugi raz -> already_sent');
  perform public.release_confirmation(A, v_token);
  perform pg_temp.ok((public.claim_confirmation(A, v_token)->>'ok')::boolean, 'po release można ponownie');
  perform pg_temp.ok(public.claim_confirmation(A, TOKEN0)->>'error' = 'not_found', 'zły token -> not_found');
  perform pg_temp.ok(public.claim_confirmation(A, 'krotki')->>'error' = 'not_found', 'token zły kształt -> not_found');
  perform pg_temp.ok(public.claim_confirmation(B, v_token)->>'error' = 'not_found', 'token A przy slugu B -> not_found');
  perform pg_temp.ok(public.claim_confirmation('nie-ma', v_token)->>'error' = 'not_found', 'zły slug -> not_found');

  -- ------------------------------------------------------------------
  -- 4. claim_reminders (strefa: teraz 12:00 w gabinecie)
  -- ------------------------------------------------------------------
  update public.settings set timezone = pg_temp.tz_for_hour(12) where clinic_id = v_a;
  update public.appointment_requests
     set appointment_at = now() + interval '10 hours', scheduled_at = now() - interval '2 days', reminder_sent_at = null
   where id = v_id;
  v_id2 := pg_temp.mk(A, '+48999210002', 'c2@example.com', false, false, v_staff_a, false);   -- umówiona < 24 h przed terminem
  update public.appointment_requests
     set appointment_at = now() + interval '10 hours', scheduled_at = now() - interval '2 hours' where id = v_id2;
  perform pg_temp.as_user(null);
  v_res := public.claim_reminders(A, 50);
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->'clinic'->>'name' = 'Gabinet Test A', 'claim_reminders: ' || v_res::text);
  perform pg_temp.ok((select count(*) from jsonb_array_elements(v_res->'items') e where e->>'id' = v_id::text) = 1, 'przypomnienie dla terminu za 10 h');
  perform pg_temp.ok((select e->'request'->'appointment'->'location'->>'name' = 'A Centrum' and e->>'to' = 'c1@example.com'
                      from jsonb_array_elements(v_res->'items') e where e->>'id' = v_id::text), 'item: to i lokalizacja w request');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(v_res->'items') e where e->>'id' = v_id2::text), 'termin umówiony < 24 h przed wizytą odpada');
  perform pg_temp.ok((select reminder_sent_at is not null from public.appointment_requests where id = v_id), 'znacznik przypomnienia ustawiony');
  perform pg_temp.ok(jsonb_array_length(public.claim_reminders(A, 50)->'items') = 0, 'drugi raz nic');
  perform public.release_reminder(A, v_id);
  perform pg_temp.ok(jsonb_array_length(public.claim_reminders(A, 50)->'items') = 1, 'po release wraca do kolejki');
  perform public.release_reminder(B, v_id);   -- cudzy slug nic nie zmienia
  perform pg_temp.ok((select reminder_sent_at is not null from public.appointment_requests where id = v_id), 'release przy cudzym slugu nie działa');
  update public.appointment_requests set appointment_at = now() + interval '40 hours', reminder_sent_at = null where id = v_id;
  perform pg_temp.ok(jsonb_array_length(public.claim_reminders(A, 50)->'items') = 0, 'termin za 40 h: za wcześnie');
  update public.appointment_requests set appointment_at = now() + interval '2 hours' where id = v_id;
  perform pg_temp.ok(jsonb_array_length(public.claim_reminders(A, 50)->'items') = 0, 'termin za 2 h: za późno');
  update public.appointment_requests set appointment_at = now() + interval '10 hours' where id = v_id;
  update public.settings set timezone = pg_temp.tz_for_hour(3) where clinic_id = v_a;
  perform pg_temp.ok(jsonb_array_length(public.claim_reminders(A, 50)->'items') = 0, 'o 3:00 przypomnienia nie wychodzą');
  update public.settings set timezone = pg_temp.tz_for_hour(12), reminders = false where clinic_id = v_a;
  perform pg_temp.ok(jsonb_array_length(public.claim_reminders(A, 50)->'items') = 0, 'reminders=false');
  update public.settings set reminders = true where clinic_id = v_a;
  perform pg_temp.ok(jsonb_array_length(public.claim_reminders(A, 50)->'items') = 1, 'po włączeniu przypomnienie wychodzi');
  update public.appointment_requests set status = 'nieumowiona', appointment_at = null, appointment_min = null,
         appointment_location_id = null, scheduled_at = null where id in (v_id, v_id2);

  -- ------------------------------------------------------------------
  -- 5. claim_review_requests (strefa: 12:00)
  -- ------------------------------------------------------------------
  v_id := pg_temp.mk(A, '+48999220001', 'r1@example.com', false, true, v_staff_a, true);     -- kwalifikuje się
  v_id2 := pg_temp.mk(A, '+48999220002', 'r2@example.com', false, true, v_staff_a, true);
  update public.appointment_requests set done_at = now() - interval '1 hour' where id = v_id2;       -- za wcześnie (opóźnienie 120 min)
  perform pg_temp.mk(A, '+48999220003', 'r3@example.com', false, true, v_staff_a, true);
  update public.appointment_requests set done_at = now() - interval '4 days' where patient_phone = '+48999220003';   -- za późno
  perform pg_temp.mk(A, '+48999220004', 'r4@example.com', true, false, v_staff_a, true);             -- bez zgody na opinię
  perform pg_temp.mk(A, '+48999220005', 'r5@example.com', false, true, v_staff_a, true);
  update public.patients set review_requested_at = now() - interval '100 days' where phone = '+48999220005' and clinic_id = v_a;   -- opinia niedawno
  perform pg_temp.mk(A, '+48999220006', 'r6@example.com', false, true, v_staff_a, true);
  update public.patients set review_consent_at = null, review_consent_version = null, consent_withdrawn_at = now()
   where phone = '+48999220006' and clinic_id = v_a;                                                -- wycofana zgoda
  perform pg_temp.mk(A, '+48999220007', 'r7@example.com', false, true, v_staff_a, true);
  update public.patients set review_requested_at = now() - interval '400 days' where phone = '+48999220007' and clinic_id = v_a;   -- opinia dawno
  perform pg_temp.as_user(null);

  v_res := public.claim_review_requests(A, 50);
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->'clinic'->>'name' = 'Gabinet Test A', 'claim_review_requests: ' || v_res::text);
  perform pg_temp.ok(jsonb_array_length(v_res->'items') = 2, 'dwie prośby o opinię (r1, r7): ' || jsonb_array_length(v_res->'items'));
  perform pg_temp.ok((select e->>'to' = 'r1@example.com' and length(e->>'token') = 64 and e->>'name' is not null
                      from jsonb_array_elements(v_res->'items') e where e->>'id' = v_id::text), 'item: to, name, token');
  v_token := (select e->>'token' from jsonb_array_elements(v_res->'items') e where e->>'id' = v_id::text);
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(v_res->'items') e where e->>'id' = v_id2::text), 'opóźnienie review_delay_min');
  perform pg_temp.ok((select review_sent_at is not null from public.appointment_requests where id = v_id)
                     and (select review_requested_at is not null from public.patients where phone = '+48999220001' and clinic_id = v_a), 'znaczniki opinii ustawione');
  perform pg_temp.ok(exists (select 1 from public.mail_tokens where token_hash = sha256(convert_to(v_token, 'UTF8')) and clinic_id = v_a
                             and expires_at > now() + interval '12 months'), 'token wypisu w bazie jako skrót, ważny 13 mies.');
  perform pg_temp.ok(jsonb_array_length(public.claim_review_requests(A, 50)->'items') = 0, 'drugi raz nic');
  perform public.release_review_request(A, v_id);
  perform pg_temp.ok((select review_sent_at is null from public.appointment_requests where id = v_id)
                     and (select review_requested_at is null from public.patients where phone = '+48999220001' and clinic_id = v_a), 'release zeruje oba znaczniki');
  perform pg_temp.ok(jsonb_array_length(public.claim_review_requests(A, 50)->'items') = 1, 'po release wraca (tylko r1)');
  perform public.release_review_request(A, v_id);
  update public.settings set timezone = pg_temp.tz_for_hour(3) where clinic_id = v_a;
  perform pg_temp.ok(jsonb_array_length(public.claim_review_requests(A, 50)->'items') = 0, 'o 3:00 opinie nie wychodzą');
  update public.settings set timezone = pg_temp.tz_for_hour(12) where clinic_id = v_a;

  -- ------------------------------------------------------------------
  -- 6. claim_recalls i unsubscribe
  -- ------------------------------------------------------------------
  v_id := pg_temp.mk(A, '+48999230001', 'p1@example.com', true, false, v_staff_a, false);
  update public.patients set last_visit_at = now() - interval '7 months', last_location_id = v_a1
   where phone = '+48999230001' and clinic_id = v_a;
  update public.appointment_requests set status = 'nieumowiona', appointment_at = null, appointment_min = null,
         appointment_location_id = null, scheduled_at = null where id = v_id;   -- bez przyszłej wizyty
  perform pg_temp.mk(A, '+48999230002', 'p2@example.com', true, false, v_staff_a, false);
  update public.patients set last_visit_at = now() - interval '5 months' where phone = '+48999230002' and clinic_id = v_a;    -- za wcześnie
  perform pg_temp.mk(A, '+48999230003', 'p3@example.com', true, false, v_staff_a, false);
  update public.patients set last_visit_at = now() - interval '11 months' where phone = '+48999230003' and clinic_id = v_a;   -- za późno
  perform pg_temp.mk(A, '+48999230004', 'p4@example.com', true, false, v_staff_a, false);
  update public.patients set last_visit_at = now() - interval '7 months' where phone = '+48999230004' and clinic_id = v_a;    -- ma przyszłą wizytę (umówiona z mk)
  perform pg_temp.mk(A, '+48999230005', 'p5@example.com', false, true, v_staff_a, false);
  update public.patients set last_visit_at = now() - interval '7 months' where phone = '+48999230005' and clinic_id = v_a;    -- bez zgody na przegląd
  perform pg_temp.as_user(null);
  update public.appointment_requests set status = 'nieumowiona', appointment_at = null, appointment_min = null,
         appointment_location_id = null, scheduled_at = null
   where patient_phone in ('+48999230002', '+48999230003', '+48999230005');

  v_res := public.claim_recalls(A, 50);
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->'clinic'->>'name' = 'Gabinet Test A', 'claim_recalls: ' || v_res::text);
  perform pg_temp.ok(jsonb_array_length(v_res->'items') = 1, 'jeden pacjent do przypomnienia: ' || jsonb_array_length(v_res->'items'));
  v_pat := (select id from public.patients where phone = '+48999230001' and clinic_id = v_a);
  perform pg_temp.ok((select e->>'patient_id' = v_pat::text and e->>'to' = 'p1@example.com' and (e->>'months')::int = 6
                             and e->'location'->>'name' = 'A Centrum' and e->'location'->>'phone' = '500 000 001' and length(e->>'token') = 64
                      from jsonb_array_elements(v_res->'items') e), 'item przypomnienia');
  v_token := v_res->'items'->0->>'token';
  perform pg_temp.ok((select recall_sent_at is not null from public.patients where id = v_pat), 'recall_sent_at ustawiony');
  perform pg_temp.ok(jsonb_array_length(public.claim_recalls(A, 50)->'items') = 0, 'drugi raz nic');
  perform public.release_recall(A, v_pat);
  perform pg_temp.ok((select recall_sent_at is null from public.patients where id = v_pat), 'release_recall');
  perform pg_temp.ok(jsonb_array_length(public.claim_recalls(A, 50)->'items') = 1, 'po release wraca');
  -- recall_sent_at starszy niż ostatnia wizyta też wraca do kolejki
  update public.patients set recall_sent_at = last_visit_at - interval '1 day' where id = v_pat;
  v_res := public.claim_recalls(A, 50);
  v_token := v_res->'items'->0->>'token';
  perform pg_temp.ok(length(v_token) = 64, 'token wypisu z przypomnienia');

  -- wypis
  perform pg_temp.ok(public.unsubscribe(B, v_token)->>'error' = 'not_found', 'token A przy slugu B -> not_found');
  perform pg_temp.ok(public.unsubscribe(A, TOKEN0)->>'error' = 'not_found', 'nieistniejący token -> not_found');
  perform pg_temp.ok(public.unsubscribe(A, upper(v_token))->>'error' = 'not_found', 'token wielkimi literami -> not_found');
  v_res := public.unsubscribe(A, v_token);
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->'already' is null, 'wypis: ' || v_res::text);
  perform pg_temp.ok((select recall_consent_at is null and review_consent_at is null and consent_withdrawn_at is not null
                      from public.patients where id = v_pat), 'wypis zeruje zgody');
  perform pg_temp.ok((public.unsubscribe(A, v_token)->>'already')::boolean, 'ponowne kliknięcie -> already');
  update public.patients set last_visit_at = now() - interval '7 months', recall_sent_at = null where id = v_pat;
  perform pg_temp.ok(jsonb_array_length(public.claim_recalls(A, 50)->'items') = 0, 'po wypisie przypomnienia nie wychodzą');
  update public.mail_tokens set expires_at = now() - interval '1 day' where token_hash = sha256(convert_to(v_token, 'UTF8'));
  perform pg_temp.ok(public.unsubscribe(A, v_token)->>'error' = 'not_found', 'wygasły token -> not_found');

  -- ------------------------------------------------------------------
  -- 7. claim_summary (strefa 12:00, wszystkie prośby przeniesione do poprzedniego miesiąca)
  -- ------------------------------------------------------------------
  v_prev := (date_trunc('month', now() at time zone pg_temp.tz_for_hour(12)) - interval '15 days') at time zone pg_temp.tz_for_hour(12);
  update public.appointment_requests set created_at = v_prev where clinic_id = v_a;
  update public.clinics set notify_email = 'recepcja@example.com' where id = v_a;
  v_res := public.claim_summary(A);
  perform pg_temp.ok((v_res->>'due')::boolean and v_res->>'to' = 'recepcja@example.com'
                     and v_res->>'month' = to_char((now() at time zone pg_temp.tz_for_hour(12) - interval '1 month'), 'YYYY-MM')
                     and v_res->'clinic'->>'name' = 'Gabinet Test A', 'claim_summary due: ' || v_res::text);
  v_n := (select count(*) from public.appointment_requests where clinic_id = v_a);
  perform pg_temp.ok((v_res->'totals'->>'requests')::int = v_n, 'totals.requests = ' || v_n);
  perform pg_temp.ok((v_res->'totals'->>'done')::int = (select count(*) from public.appointment_requests where clinic_id = v_a and status = 'odbyta')
                     and (v_res->'totals'->>'scheduled')::int = (select count(*) from public.appointment_requests where clinic_id = v_a and status in ('umowiona', 'odbyta'))
                     and (v_res->'totals'->>'not_scheduled')::int = (select count(*) from public.appointment_requests where clinic_id = v_a and status = 'nieumowiona')
                     and (v_res->'totals'->>'open')::int = (select count(*) from public.appointment_requests where clinic_id = v_a and status in ('nowa', 'oddzwoniono')),
                     'totals: umówione, odbyte, nieumówione, otwarte');
  perform pg_temp.ok((select sum((e->>'requests')::int) from jsonb_array_elements(v_res->'by_location') e) = v_n and jsonb_array_length(v_res->'by_location') = 2, 'by_location sumuje się do całości');
  perform pg_temp.ok(jsonb_typeof(v_res->'mails'->'reminders') = 'number' and jsonb_typeof(v_res->'consents_active') = 'number' and jsonb_typeof(v_res->'unsubscribed') = 'number', 'mails i zgody to liczby');
  v_txt := v_res::text;
  perform pg_temp.ok(position('+48' in v_txt) = 0 and position('Pacjent' in v_txt) = 0
                     and position('@example.com' in replace(v_txt, 'recepcja@example.com', '')) = 0,
                     'podsumowanie bez danych pacjentów');
  perform pg_temp.ok((public.claim_summary(A)->>'due')::boolean = false, 'drugi raz due=false');
  perform public.release_summary(A);
  perform pg_temp.ok((public.claim_summary(A)->>'due')::boolean, 'po release due=true');
  perform public.release_summary(A);
  update public.clinics set notify_email = null where id = v_a;
  perform pg_temp.ok((public.claim_summary(A)->>'due')::boolean = false, 'bez notify_email due=false');
  update public.clinics set notify_email = 'recepcja@example.com' where id = v_a;
  update public.settings set monthly_summary = false where clinic_id = v_a;
  perform pg_temp.ok((public.claim_summary(A)->>'due')::boolean = false, 'monthly_summary=false');
  update public.settings set monthly_summary = true, timezone = pg_temp.tz_for_hour(3) where clinic_id = v_a;
  perform pg_temp.ok((public.claim_summary(A)->>'due')::boolean = false, 'przed summary_hour due=false');
  update public.settings set timezone = 'Europe/Warsaw' where clinic_id = v_a;
  perform pg_temp.ok(public.claim_summary('nie-ma')->>'error' = 'not_found', 'claim_summary: zły slug');

  -- ------------------------------------------------------------------
  -- 8. Izolacja A / B
  -- ------------------------------------------------------------------
  v_id := pg_temp.mk(B, '+48999310001', 'b1@example.com', true, false, v_staff_b, false);
  v_b_pat := (select patient_id from public.appointment_requests where id = v_id);
  perform pg_temp.as_user(v_staff_a);
  begin perform public.staff_requests(B); v_leak := v_leak || '{"requests":true}'; exception when insufficient_privilege then null; end;
  begin perform public.staff_patients(B, ''); v_leak := v_leak || '{"patients":true}'; exception when insufficient_privilege then null; end;
  begin perform public.staff_config(B); v_leak := v_leak || '{"config":true}'; exception when insufficient_privilege then null; end;
  begin perform public.staff_requests('nie-ma'); v_leak := v_leak || '{"slug":true}'; exception when insufficient_privilege then null; end;
  perform pg_temp.ok(v_leak = '{}'::jsonb, 'staff A nie czyta gabinetu B: ' || v_leak::text);
  perform pg_temp.ok(public.staff_set_request_status(v_b_req, 'oddzwoniono')->>'error' = 'not_found', 'set_status na wierszu B -> not_found');
  perform pg_temp.ok(public.staff_schedule_request(v_b_req, v_today + 3, '10:00', 'lok-1', 30)->>'error' = 'not_found', 'schedule na wierszu B -> not_found');
  perform pg_temp.ok(public.staff_delete_request(v_b_req)->>'error' = 'not_found', 'delete_request na wierszu B -> not_found');
  perform pg_temp.ok(public.staff_delete_patient(v_b_pat)->>'error' = 'not_found', 'delete_patient na pacjencie B -> not_found');
  perform pg_temp.ok(public.staff_withdraw_consent(v_b_pat)->>'error' = 'not_found', 'withdraw_consent na pacjencie B -> not_found');
  perform pg_temp.ok(exists (select 1 from public.appointment_requests where id = v_b_req)
                     and (select recall_consent_at is not null from public.patients where id = v_b_pat), 'dane B nietknięte');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.staff_requests(A)) e where e->>'id' = v_b_req::text), 'lista A bez prośb B');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.staff_patients(A, '')) e where e->>'id' = v_b_pat::text), 'pacjenci A bez pacjentów B');
  perform pg_temp.as_user(v_staff_b);
  perform pg_temp.ok(jsonb_array_length(public.staff_requests(B)) >= 2, 'staff B widzi swoje');
  perform pg_temp.as_user(null);
  begin perform public.staff_requests(A); v_leak := v_leak || '{"no_user":true}'; exception when insufficient_privilege then null; end;
  perform pg_temp.ok(v_leak = '{}'::jsonb, 'bez zalogowania brak dostępu do staff_*');

  -- SELECT jako authenticated: RLS
  perform pg_temp.as_user(v_staff_a);
  execute 'set local role authenticated';
  select count(*) into v_count from public.appointment_requests where clinic_id = v_b;
  select count(*) into v_n from public.appointment_requests where clinic_id = v_a;
  execute 'reset role';
  perform pg_temp.ok(v_count = 0 and v_n > 0, 'RLS: staff A widzi tylko prośby A');
  perform pg_temp.as_user(gen_random_uuid());
  execute 'set local role authenticated';
  select count(*) into v_count from public.appointment_requests;
  execute 'reset role';
  perform pg_temp.ok(v_count = 0, 'RLS: obcy zalogowany nie widzi prośb');

  -- uprawnienia ról
  perform pg_temp.as_user(null);
  execute 'set local role anon';
  begin perform count(*) from public.appointment_requests; v_leak := v_leak || '{"a_requests":true}'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.patients; v_leak := v_leak || '{"a_patients":true}'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.clinics; v_leak := v_leak || '{"a_clinics":true}'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.locations; v_leak := v_leak || '{"a_locations":true}'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.mail_tokens; v_leak := v_leak || '{"a_tokens":true}'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.settings; v_leak := v_leak || '{"a_settings":true}'; exception when insufficient_privilege then null; end;
  begin perform public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'Hacker', '+48999999991', null, false, false, null); v_leak := v_leak || '{"a_create":true}'; exception when insufficient_privilege then null; end;
  begin perform public.claim_reminders(A, 1); v_leak := v_leak || '{"a_claim":true}'; exception when insufficient_privilege then null; end;
  begin perform public.unsubscribe(A, TOKEN0); v_leak := v_leak || '{"a_unsub":true}'; exception when insufficient_privilege then null; end;
  begin perform public.claim_clinic_notifications(A, 1); v_leak := v_leak || '{"a_notify":true}'; exception when insufficient_privilege then null; end;
  begin perform public.staff_resend_confirmation(gen_random_uuid()); v_leak := v_leak || '{"a_resend":true}'; exception when insufficient_privilege then null; end;
  begin perform public.staff_requests(A); v_leak := v_leak || '{"a_staff":true}'; exception when insufficient_privilege then null; end;
  begin perform public.is_staff(v_a); v_leak := v_leak || '{"a_is_staff":true}'; exception when insufficient_privilege then null; end;
  begin perform public.my_clinics(); v_leak := v_leak || '{"a_my":true}'; exception when insufficient_privilege then null; end;
  execute 'reset role';
  perform pg_temp.ok(v_leak = '{}'::jsonb, 'anon: zero dostępu, jest ' || v_leak::text);

  perform pg_temp.as_user(v_staff_a);
  execute 'set local role authenticated';
  begin perform public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'Hacker', '+48999999992', null, false, false, null); v_leak := v_leak || '{"u_create":true}'; exception when insufficient_privilege then null; end;
  begin perform public.claim_confirmation(A, TOKEN0); v_leak := v_leak || '{"u_confirm":true}'; exception when insufficient_privilege then null; end;
  begin perform public.claim_reminders(A, 1); v_leak := v_leak || '{"u_reminders":true}'; exception when insufficient_privilege then null; end;
  begin perform public.claim_review_requests(A, 1); v_leak := v_leak || '{"u_reviews":true}'; exception when insufficient_privilege then null; end;
  begin perform public.claim_recalls(A, 1); v_leak := v_leak || '{"u_recalls":true}'; exception when insufficient_privilege then null; end;
  begin perform public.claim_summary(A); v_leak := v_leak || '{"u_summary":true}'; exception when insufficient_privilege then null; end;
  begin perform public.release_summary(A); v_leak := v_leak || '{"u_release":true}'; exception when insufficient_privilege then null; end;
  begin perform public.unsubscribe(A, TOKEN0); v_leak := v_leak || '{"u_unsub":true}'; exception when insufficient_privilege then null; end;
  begin perform public.claim_clinic_notifications(A, 1); v_leak := v_leak || '{"u_notify":true}'; exception when insufficient_privilege then null; end;
  begin perform public.mark_clinic_notified(A, gen_random_uuid()); v_leak := v_leak || '{"u_mark":true}'; exception when insufficient_privilege then null; end;
  begin perform public.release_clinic_notification(A, gen_random_uuid()); v_leak := v_leak || '{"u_release_n":true}'; exception when insufficient_privilege then null; end;
  begin perform public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'Hacker', '+48999999994', null, false, false, null, repeat('a', 64)); v_leak := v_leak || '{"u_create_ip":true}'; exception when insufficient_privilege then null; end;
  begin perform confirm_token_hash from public.appointment_requests; v_leak := v_leak || '{"u_token_hash":true}'; exception when insufficient_privilege then null; end;
  begin perform status_by from public.appointment_requests; v_leak := v_leak || '{"u_status_by":true}'; exception when insufficient_privilege then null; end;
  begin perform ip_hash from public.appointment_requests; v_leak := v_leak || '{"u_ip_hash":true}'; exception when insufficient_privilege then null; end;
  begin perform id, patient_name, status, appointment_at, review_sent_at from public.appointment_requests limit 1; exception when insufficient_privilege then v_leak := v_leak || '{"u_panel_cols":true}'; end;
  begin perform count(*) from public.patients; v_leak := v_leak || '{"u_patients":true}'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.mail_tokens; v_leak := v_leak || '{"u_tokens":true}'; exception when insufficient_privilege then null; end;
  begin perform count(*) from public.clinics; v_leak := v_leak || '{"u_clinics":true}'; exception when insufficient_privilege then null; end;
  begin perform private.purge_old_data(); v_leak := v_leak || '{"u_private":true}'; exception when insufficient_privilege then null; end;
  begin insert into public.appointment_requests (clinic_id, request_id, location_id, visit_kind, patient_name, patient_phone)
        values (v_a, gen_random_uuid(), v_a1, 'przeglad', 'Hacker', '+48999999993'); v_leak := v_leak || '{"u_insert":true}'; exception when insufficient_privilege then null; end;
  perform pg_temp.ok(public.is_staff(v_a) and not public.is_staff(v_b), 'is_staff działa dla authenticated');
  perform pg_temp.ok((select count(*) from public.my_clinics()) = 1, 'my_clinics: jeden gabinet');
  execute 'reset role';
  perform pg_temp.ok(v_leak = '{}'::jsonb, 'authenticated: bez claim_*, create_request, tabel i private, jest ' || v_leak::text);

  -- ------------------------------------------------------------------
  -- 9. Retencja (purge_old_data), ustawienia A: recall_months 12 => pacjent ze zgodą 18 mies.
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(null);
  delete from public.appointment_requests where clinic_id in (v_a, v_b) and id <> v_b_req;
  delete from public.patients where clinic_id in (v_a, v_b);
  update public.settings set recall_months = 12 where clinic_id = v_a;

  insert into public.appointment_requests (clinic_id, request_id, location_id, visit_kind, patient_name, patient_phone,
      status, status_changed_at, created_at, appointment_at, appointment_min, appointment_location_id, done_at)
  values
    (v_a, gen_random_uuid(), v_a1, 'leczenie', 'Stara odbyta', '+48999400001', 'odbyta', now() - interval '100 days', now() - interval '110 days', now() - interval '100 days', 30, v_a1, now() - interval '100 days'),
    (v_a, gen_random_uuid(), v_a1, 'leczenie', 'Nowa odbyta', '+48999400002', 'odbyta', now() - interval '10 days', now() - interval '20 days', now() - interval '10 days', 30, v_a1, now() - interval '10 days'),
    (v_a, gen_random_uuid(), v_a1, 'leczenie', 'Stara nieumowiona', '+48999400003', 'nieumowiona', now() - interval '100 days', now() - interval '110 days', null, null, null, null),
    (v_a, gen_random_uuid(), v_a1, 'leczenie', 'Stara nowa', '+48999400004', 'nowa', now() - interval '100 days', now() - interval '100 days', null, null, null, null),
    (v_a, gen_random_uuid(), v_a1, 'leczenie', 'Swieza nowa', '+48999400005', 'nowa', now() - interval '1 day', now() - interval '1 day', null, null, null, null),
    (v_a, gen_random_uuid(), v_a1, 'leczenie', 'Stara umowiona', '+48999400006', 'umowiona', now() - interval '100 days', now() - interval '110 days', now() - interval '100 days', 30, v_a1, null),
    (v_a, gen_random_uuid(), v_a1, 'leczenie', 'Przyszla umowiona', '+48999400007', 'umowiona', now() - interval '2 days', now() - interval '3 days', now() + interval '5 days', 30, v_a1, null);

  insert into public.patients (clinic_id, phone, name, email, recall_consent_at, recall_consent_version, last_activity_at)
  values
    (v_a, '+48999410001', 'Bez zgody 13 mies.', null, null, null, now() - interval '13 months'),
    (v_a, '+48999410002', 'Bez zgody 11 mies.', null, null, null, now() - interval '11 months'),
    (v_a, '+48999410003', 'Ze zgoda 17 mies.', 'z3@example.com', now() - interval '20 months', '2026-11-v1', now() - interval '17 months'),
    (v_a, '+48999410004', 'Ze zgoda 19 mies.', 'z4@example.com', now() - interval '22 months', '2026-11-v1', now() - interval '19 months'),
    (v_a, '+48999400002', 'Stary z prosba', null, null, null, now() - interval '30 months'),
    (v_b, '+48999410005', 'B bez zgody 13 mies.', null, null, null, now() - interval '13 months');   -- B ma 12 mies.: też do usunięcia
  insert into public.mail_tokens (token_hash, clinic_id, patient_id, expires_at)
  select sha256(convert_to('stary-token', 'UTF8')), clinic_id, id, now() - interval '1 day'
  from public.patients where phone = '+48999410002';
  insert into public.mail_tokens (token_hash, clinic_id, patient_id)
  select sha256(convert_to('swiezy-token', 'UTF8')), clinic_id, id from public.patients where phone = '+48999410002';

  perform private.purge_old_data();
  perform pg_temp.ok(not exists (select 1 from public.appointment_requests where patient_name in ('Stara odbyta', 'Stara nieumowiona', 'Stara nowa', 'Stara umowiona')), 'retencja usuwa stare prośby');
  perform pg_temp.ok((select count(*) from public.appointment_requests where patient_name in ('Nowa odbyta', 'Swieza nowa', 'Przyszla umowiona')) = 3, 'retencja zostawia świeże prośby');
  perform pg_temp.ok(not exists (select 1 from public.patients where phone = '+48999410001'), 'pacjent bez zgody 13 mies. usunięty');
  perform pg_temp.ok(exists (select 1 from public.patients where phone = '+48999410002'), 'pacjent bez zgody 11 mies. zostaje');
  perform pg_temp.ok(exists (select 1 from public.patients where phone = '+48999410003'), 'pacjent ze zgodą 17 mies. zostaje (recall_months + 6 = 18)');
  perform pg_temp.ok(not exists (select 1 from public.patients where phone = '+48999410004'), 'pacjent ze zgodą 19 mies. usunięty');
  perform pg_temp.ok(exists (select 1 from public.patients where phone = '+48999400002'), 'pacjent z istniejącą prośbą zostaje');
  perform pg_temp.ok(not exists (select 1 from public.patients where phone = '+48999410005'), 'retencja działa też w B');
  perform pg_temp.ok((select count(*) from public.mail_tokens where token_hash in (sha256(convert_to('stary-token', 'UTF8')), sha256(convert_to('swiezy-token', 'UTF8')))) = 1
                     and exists (select 1 from public.mail_tokens where token_hash = sha256(convert_to('swiezy-token', 'UTF8'))), 'wygasłe tokeny usunięte');
  perform pg_temp.ok(exists (select 1 from public.appointment_requests where id = v_b_req), 'retencja nie rusza świeżych prośb B');

  -- ------------------------------------------------------------------
  -- 10. staff_patients, wycofanie zgód, usunięcie pacjenta
  -- ------------------------------------------------------------------
  perform pg_temp.mk(A, '+48999420001', 'd1@example.com', true, true, v_staff_a, false);
  perform pg_temp.mk(A, '+48999420002', 'd2@example.com', false, false, v_staff_a, false);
  perform pg_temp.as_user(v_staff_a);
  v_res := public.staff_patients(A, '420001');
  perform pg_temp.ok(jsonb_array_length(v_res) = 1 and v_res->0->>'phone' = '+48999420001' and v_res->0->>'last_location_name' is null and v_res->0 ? 'last_location_name', 'szukanie po cyfrach telefonu');
  perform pg_temp.ok(jsonb_array_length(public.staff_patients(A, '+48 999 420 002')) = 1, 'szukanie po telefonie ze spacjami');
  perform pg_temp.ok(jsonb_array_length(public.staff_patients(A, 'PACJENT 0001')) = 1, 'szukanie po fragmencie imienia, bez rozróżniania wielkości');
  perform pg_temp.ok(jsonb_array_length(public.staff_patients(A, '%')) = 0, 'procent nie jest wieloznacznikiem');
  perform pg_temp.ok(jsonb_array_length(public.staff_patients(A, null)) >= 2, 'brak zapytania = wszyscy');
  perform pg_temp.ok(position('przeglad' in public.staff_patients(A, '')::text) = 0 and position('visit_kind' in public.staff_patients(A, '')::text) = 0, 'staff_patients bez rodzaju wizyty');

  v_pat := (select id from public.patients where phone = '+48999420001' and clinic_id = v_a);
  insert into public.mail_tokens (token_hash, clinic_id, patient_id) values (sha256(convert_to('tok-del', 'UTF8')), v_a, v_pat);
  perform pg_temp.ok((public.staff_withdraw_consent(v_pat)->>'ok')::boolean, 'withdraw_consent');
  perform pg_temp.ok((select recall_consent_at is null and review_consent_at is null and recall_consent_version is null
                             and review_consent_version is null and consent_withdrawn_at is not null from public.patients where id = v_pat), 'zgody wyzerowane');
  perform pg_temp.ok(public.staff_withdraw_consent(gen_random_uuid())->>'error' = 'not_found', 'withdraw nieistniejącego -> not_found');

  -- ta sama osoba prosi ponownie ze zgodą po wycofaniu: nowsza zgoda obowiązuje
  v_res := public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'Pacjent 0001', '+48999420001', 'd1@example.com', true, false, '2026-11-v1');
  update public.appointment_requests set created_at = now() + interval '1 minute' where id = (v_res->'request'->>'id')::uuid;
  update public.patients set consent_withdrawn_at = now() where id = v_pat;
  perform pg_temp.as_user(v_staff_a);
  perform public.staff_schedule_request((v_res->'request'->>'id')::uuid, v_today + 7, '10:00', 'lok-1', 30);
  perform pg_temp.ok((select recall_consent_at is not null and consent_withdrawn_at is null from public.patients where id = v_pat), 'nowa zgoda po wycofaniu obowiązuje');

  perform pg_temp.ok((public.staff_delete_patient(v_pat)->>'ok')::boolean, 'staff_delete_patient');
  perform pg_temp.ok(not exists (select 1 from public.patients where id = v_pat)
                     and not exists (select 1 from public.appointment_requests where clinic_id = v_a and patient_phone = '+48999420001')
                     and not exists (select 1 from public.mail_tokens where token_hash = sha256(convert_to('tok-del', 'UTF8'))), 'pacjent, jego prośby i tokeny usunięte');
  perform pg_temp.ok(exists (select 1 from public.patients where phone = '+48999420002' and clinic_id = v_a), 'inni pacjenci zostają');
  perform pg_temp.ok(exists (select 1 from public.appointment_requests where clinic_id = v_a and patient_phone = '+48999420002'), 'prośby innych pacjentów zostają');


  -- ------------------------------------------------------------------
  -- 11. Poprawki z review (migracja 0003)
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(null);
  delete from public.appointment_requests where clinic_id = v_a;
  delete from public.patients where clinic_id = v_a;
  update public.settings set max_requests_per_hour = 200, max_requests_per_day = 2000 where clinic_id = v_a;

  -- limit 5 próśb na godzinę z jednego skrótu IP; inny skrót i brak skrótu nie są dotknięte
  for i in 1..5 loop
    v_res := public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'IP' || i, '+4899950' || lpad(i::text, 4, '0'), null, false, false, null, repeat('a', 64));
    perform pg_temp.ok((v_res->>'ok')::boolean, 'IP: prośba ' || i || ' przechodzi');
  end loop;
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'IP6', '+48999500006', null, false, false, null, repeat('a', 64))->>'error' = 'busy',
                     'IP: szósta prośba z jednego skrótu -> busy');
  perform pg_temp.ok((public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'IP7', '+48999500007', null, false, false, null, repeat('b', 64))->>'ok')::boolean, 'IP: inny skrót przechodzi');
  perform pg_temp.ok((public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'IP8', '+48999500008', null, false, false, null)->>'ok')::boolean, 'IP: bez skrótu (12 argumentów) przechodzi');
  perform pg_temp.ok(public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'IP9', '+48999500009', null, false, false, null, 'nie-hex')->>'error' = 'invalid', 'IP: zły skrót -> invalid');
  update public.appointment_requests set created_at = now() - interval '2 hours' where ip_hash = repeat('a', 64);
  perform pg_temp.ok((public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'IP10', '+48999500010', null, false, false, null, repeat('a', 64))->>'ok')::boolean, 'IP: po godzinie limit się zwalnia');
  perform pg_temp.ok((select count(*) from public.appointment_requests where ip_hash = repeat('a', 64)) = 6, 'skrót zapisany przy prośbie');
  delete from public.appointment_requests where clinic_id = v_a;

  -- upsert_patient: niepusty adres i imię pacjenta nie są nadpisywane przez obcą prośbę z tym numerem
  v_id := pg_temp.mk(A, '+48999510001', 'wlasciciel@example.com', false, false, v_staff_a, false);
  perform pg_temp.as_user(null);
  v_res := public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'Ktos Obcy', '+48999510001', 'obcy@example.com', false, false, null);
  perform pg_temp.as_user(v_staff_a);
  perform public.staff_schedule_request((v_res->'request'->>'id')::uuid, v_today + 9, '11:00', 'lok-1', 30);
  perform pg_temp.ok((select email = 'wlasciciel@example.com' and name = 'Pacjent 0001' from public.patients where clinic_id = v_a and phone = '+48999510001'),
                     'upsert_patient: email i imię zostają przy konflikcie');
  -- puste pole zostaje uzupełnione
  v_id := pg_temp.mk(A, '+48999510002', null, false, false, v_staff_a, false);
  perform pg_temp.as_user(null);
  v_res := public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'Ten Sam', '+48999510002', 'nowy@example.com', false, false, null);
  perform pg_temp.as_user(v_staff_a);
  perform public.staff_schedule_request((v_res->'request'->>'id')::uuid, v_today + 9, '11:30', 'lok-1', 30);
  perform pg_temp.ok((select email = 'nowy@example.com' from public.patients where clinic_id = v_a and phone = '+48999510002'), 'upsert_patient: brakujący email jest uzupełniany');

  -- staff_schedule_request: ten sam termin niczego nie zeruje, zmiana terminu tak
  v_id := pg_temp.mk(A, '+48999510003', 'tok@example.com', false, false, v_staff_a, false);
  perform pg_temp.as_user(null);
  update public.appointment_requests set confirmation_sent_at = now() - interval '1 hour', reminder_sent_at = now() - interval '30 minutes' where id = v_id;
  perform pg_temp.as_user(v_staff_a);
  v_d := (select (r.appointment_at at time zone st.timezone)::date from public.appointment_requests r
          join public.settings st on st.clinic_id = r.clinic_id where r.id = v_id);
  v_res := public.staff_schedule_request(v_id, v_d, '10:00', 'lok-1', 30);   -- ten sam termin co w mk()
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->>'confirm_token' is null, 'ten sam termin: bez nowego tokenu');
  perform pg_temp.ok((select confirmation_sent_at is not null and reminder_sent_at is not null and revision = 0 from public.appointment_requests where id = v_id),
                     'ten sam termin: znaczniki wysyłki zostają');
  v_res := public.staff_schedule_request(v_id, v_d + 1, '10:00', 'lok-1', 30);
  perform pg_temp.ok(length(v_res->>'confirm_token') = 64, 'zmiana terminu: nowy token');
  perform pg_temp.ok((select confirmation_sent_at is null and reminder_sent_at is null and revision = 1
                             and confirm_token_hash = sha256(convert_to(v_res->>'confirm_token', 'UTF8'))
                      from public.appointment_requests where id = v_id), 'zmiana terminu: znaczniki wyzerowane, revision + 1');
  -- powrót z „nieumówiona”: brak tokenu = nowy token
  perform public.staff_set_request_status(v_id, 'nieumowiona');
  v_res := public.staff_schedule_request(v_id, v_d + 2, '10:00', 'lok-1', 30);
  perform pg_temp.ok(length(v_res->>'confirm_token') = 64, 'po „nieumówiona” umówienie daje nowy token');

  -- „Wyślij potwierdzenie ponownie”
  v_token := v_res->>'confirm_token';
  perform pg_temp.as_user(null);
  perform public.claim_confirmation(A, v_token);
  perform pg_temp.as_user(v_staff_a);
  v_res := public.staff_resend_confirmation(v_id);
  perform pg_temp.ok((v_res->>'ok')::boolean and length(v_res->>'confirm_token') = 64 and v_res->>'confirm_token' <> v_token, 'resend: nowy token');
  perform pg_temp.ok((select confirmation_sent_at is null from public.appointment_requests where id = v_id), 'resend: znacznik wysyłki wyzerowany');
  perform pg_temp.as_user(null);
  perform pg_temp.ok(public.claim_confirmation(A, v_token)->>'error' = 'not_found', 'resend: stary token nie działa');
  perform pg_temp.ok((public.claim_confirmation(A, v_res->>'confirm_token')->>'ok')::boolean, 'resend: nowy token działa');
  perform pg_temp.as_user(v_staff_a);
  perform pg_temp.ok(public.staff_resend_confirmation(gen_random_uuid())->>'error' = 'not_found', 'resend: nieznana prośba -> not_found');
  v_id2 := pg_temp.mk(A, '+48999510004', null, false, false, v_staff_a, false);
  perform pg_temp.as_user(v_staff_a);
  perform pg_temp.ok(public.staff_resend_confirmation(v_id2)->>'error' = 'invalid_transition', 'resend: bez e-maila -> invalid_transition');
  perform pg_temp.as_user(v_staff_b);
  perform pg_temp.ok(public.staff_resend_confirmation(v_id)->>'error' = 'not_found', 'resend: obsługa B nie rusza próśb A');
  perform pg_temp.as_user(null);
  delete from public.appointment_requests where clinic_id = v_a;
  delete from public.patients where clinic_id = v_a;

  -- M1 do recepcji: znacznik, ponawianie po 15 minutach
  update public.clinics set notify_email = 'recepcja@example.com' where id = v_a;
  v_res := public.create_request(A, gen_random_uuid(), 'lok-1', 'przeglad', '{}', 'rano', 'M1 test', '+48999520001', null, false, false, null);
  v_id := (v_res->'request'->>'id')::uuid;
  perform pg_temp.ok((select clinic_notified_at is null from public.appointment_requests where id = v_id), 'nowa prośba: bez znacznika M1');
  perform pg_temp.ok(jsonb_array_length(public.claim_clinic_notifications(A, 10)->'items') = 0, 'cron: świeża prośba (< 15 min) nie jest ponawiana');
  update public.appointment_requests set created_at = now() - interval '20 minutes' where id = v_id;
  v_res := public.claim_clinic_notifications(A, 10);
  perform pg_temp.ok(v_res->>'to' = 'recepcja@example.com' and jsonb_array_length(v_res->'items') = 1 and (v_res->'items'->0->>'id')::uuid = v_id
                     and v_res->'items'->0->'location'->>'name' = 'A Centrum', 'cron: prośba > 15 min bez znacznika jest do ponowienia: ' || v_res::text);
  perform pg_temp.ok(position('M1 test' in v_res::text) = 0 and position('+48999520001' in v_res::text) = 0, 'claim M1 bez danych pacjenta');
  perform pg_temp.ok(jsonb_array_length(public.claim_clinic_notifications(A, 10)->'items') = 0, 'claim ustawia znacznik: drugi raz pusto');
  perform public.release_clinic_notification(A, v_id);
  perform pg_temp.ok(jsonb_array_length(public.claim_clinic_notifications(A, 10)->'items') = 1, 'release przywraca do kolejki');
  perform public.release_clinic_notification(A, v_id);
  perform public.mark_clinic_notified(A, v_id);
  perform pg_temp.ok(jsonb_array_length(public.claim_clinic_notifications(A, 10)->'items') = 0, 'mark_clinic_notified: koniec ponawiania');
  perform public.release_clinic_notification(A, v_id);
  perform public.mark_clinic_notified(B, v_id);
  perform pg_temp.ok(jsonb_array_length(public.claim_clinic_notifications(A, 10)->'items') = 1, 'mark_clinic_notified przez slug B nie rusza prośby A');
  update public.appointment_requests set status = 'oddzwoniono', clinic_notified_at = null where id = v_id;
  perform pg_temp.ok(jsonb_array_length(public.claim_clinic_notifications(A, 10)->'items') = 0, 'prośba już obsłużona (nie „nowa”) nie jest ponawiana');
  update public.appointment_requests set status = 'nowa', created_at = now() - interval '4 days' where id = v_id;
  perform pg_temp.ok(jsonb_array_length(public.claim_clinic_notifications(A, 10)->'items') = 0, 'prośba starsza niż 3 dni nie jest ponawiana');
  update public.appointment_requests set created_at = now() - interval '20 minutes' where id = v_id;
  update public.clinics set notify_email = null where id = v_a;
  v_res := public.claim_clinic_notifications(A, 10);
  perform pg_temp.ok((v_res->>'ok')::boolean and jsonb_array_length(v_res->'items') = 0, 'bez notify_email nic do ponowienia');
  delete from public.appointment_requests where clinic_id = v_a;

  -- backfill: kolumny dodane przez 0003 mają znaczniki
  perform pg_temp.ok(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'appointment_requests' and column_name = 'clinic_notified_at')
                     and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'appointment_requests' and column_name = 'ip_hash'), 'kolumny z 0003 istnieją');
  perform pg_temp.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_request') = 1, 'create_request: jedna wersja (bez przeciążenia 12 argumentów)');

  perform pg_temp.as_user(null);
  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
