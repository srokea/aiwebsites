-- =====================================================================
-- RSaaS — testy funkcji z migracji 0004 (blokady, telefon / z ulicy, „nie przyszedł”,
-- zmiana terminu, baza gości, zapytania, przypomnienia, poranny mail) + izolacja A/B.
--
-- Jak booking_test.sql: jedna transakcja zakończona ROLLBACK, niczego nie zostawia.
--   psql "$RSAAS_DB_URL" -v ON_ERROR_STOP=1 -f rsaas/supabase/tests/features_test.sql
-- Wynik: „WSZYSTKIE TESTY OK” albo „FAIL: …”.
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

-- Całą dobę otwarte, żeby testy „teraz” (walk-in, przypomnienia) nie zależały od godziny uruchomienia.
insert into public.opening_hours (restaurant_id, weekday, opens_min, closes_min)
select x.id, d, 0, 1440 from public.restaurants x cross join generate_series(1, 7) d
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
  v_hour    int := extract(hour from now() at time zone tz)::int;
  v_staff   uuid := gen_random_uuid();
  v_staff_b uuid := gen_random_uuid();
  v_res     jsonb;
  v_res2    jsonb;
  v_id      uuid;
  v_id2     uuid;
  v_token   text;
  v_slots   text[];
  v_cl      uuid;
  v_guest   uuid;
  v_count   int;
  v_txt     text;
  v_bool    boolean;
  v_anon    jsonb := '{}'::jsonb;
begin
  insert into auth.users (id) values (v_staff), (v_staff_b);
  -- od 0007 usuwanie gości wymaga roli owner (nowe konta domyślnie 'staff')
  insert into public.staff (user_id, restaurant_id, role) values (v_staff, v_a, 'owner'), (v_staff_b, v_b, 'owner');

  -- ------------------------------------------------------------------
  -- 1. Rezerwacja online zapisuje język i źródło; gość trafia do bazy gości
  -- ------------------------------------------------------------------
  v_res := public.create_reservation(A, gen_random_uuid(), v_day, '19:00', 2, 120, 'Hans', '+491701234567', 'hans@example.de', null, 'de', 'google');
  perform pg_temp.ok((v_res->>'ok')::boolean, 'online de: ' || v_res::text);
  v_id := (v_res->'reservation'->>'id')::uuid;
  v_token := v_res->>'cancel_token';
  perform pg_temp.ok((select lang = 'de' and ref = 'google' and source = 'online' and guest_id is not null and confirmation_sent_at is not null
                      from public.reservations where id = v_id), 'online: lang, ref, source, gość, confirmation_sent_at');
  perform pg_temp.ok(v_res->'reservation'->>'lang' = 'de' and (v_res->'reservation'->>'duration_min')::int = 120, 'odpowiedź: lang i czas trwania');
  perform pg_temp.ok(public.create_reservation(A, gen_random_uuid(), v_day, '13:00', 2, 120, 'X', '+48600000001', 'x@example.com', null, 'fr')->>'error' = 'invalid', 'nieznany język → invalid');
  v_res2 := public.create_reservation(A, gen_random_uuid(), v_day, '13:00', 2, 120, 'Олена', '+380671234567', 'olena@example.com', null, 'uk');
  perform pg_temp.ok((v_res2->>'ok')::boolean and v_res2->'reservation'->>'lang' = 'uk', 'online uk: ' || v_res2::text);
  perform pg_temp.ok(public.create_reservation(A, gen_random_uuid(), v_day, '13:00', 2, 120, 'X', '+48600000001', 'x@example.com', null, 'pl', 'Zły Ref!')->>'error' = 'invalid', 'zły ref → invalid');

  -- ten sam numer drugi raz → ten sam gość, imię odświeżone
  v_res2 := public.create_reservation(A, gen_random_uuid(), v_day2, '19:00', 2, 120, 'Hans M.', '+491701234567', 'hans@example.de', null, 'de');
  perform pg_temp.ok((select count(*) from public.guests where restaurant_id = v_a and phone = '+491701234567') = 1, 'jeden gość na numer');
  perform pg_temp.ok((select name from public.guests where restaurant_id = v_a and phone = '+491701234567') = 'Hans', 'imię profilu z pierwszej rezerwacji (cudzy numer nie podmieni danych)');
  v_guest := (select guest_id from public.reservations where id = v_id);

  -- ten sam numer w B → osobny gość B
  perform public.create_reservation(B, gen_random_uuid(), v_day, '19:00', 2, 120, 'Hans', '+491701234567', 'hans@example.de', null, 'de');
  perform pg_temp.ok((select count(*) from public.guests where phone = '+491701234567') = 2, 'izolacja: A i B mają osobnych gości');

  -- ------------------------------------------------------------------
  -- 2. Blokady
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_staff);
  v_res := public.staff_create_closure(A, v_day, null, '18:00', '20:00', 'awaria');
  perform pg_temp.ok((v_res->>'ok')::boolean, 'blokada godzin: ' || v_res::text);
  v_cl := (v_res->'closure'->>'id')::uuid;
  perform pg_temp.ok(jsonb_array_length(v_res->'affected') = 1 and v_res->'affected'->0->>'guest_name' = 'Hans',
    'blokada pokazuje rezerwację Hansa do obdzwonienia');
  perform pg_temp.ok((select status = 'confirmed' from public.reservations where id = v_id), 'blokada nie odwołuje istniejących rezerwacji');

  -- grupa 3 os. → stolik a-6, który jest pusty cały dzień (a-2 ma Hans)
  select array_agg(start_time) into v_slots from public.get_available_slots(A, v_day, 3, 90);
  perform pg_temp.ok('16:30' = any (v_slots), '16:30–18:00 styka się z blokadą → dostępne');
  perform pg_temp.ok(not ('17:00' = any (v_slots)), '17:00–18:30 nachodzi na blokadę → brak');
  perform pg_temp.ok(not ('19:30' = any (v_slots)), '19:30 w blokadzie → brak');
  perform pg_temp.ok('20:00' = any (v_slots), '20:00 po blokadzie → dostępne');
  perform pg_temp.ok(public.create_reservation(A, gen_random_uuid(), v_day, '18:30', 3, 90, 'Ola', '+48600000002', 'ola@example.com')->>'error' = 'blocked',
    'rezerwacja online w blokadzie → blocked');
  perform pg_temp.ok(not (public.get_public_config(A)->'closed_dates' ? to_char(v_day, 'YYYY-MM-DD')), 'blokada kilku godzin nie wyszarza całego dnia');

  select count(*) into v_count from public.get_available_slots(B, v_day, 2, 90) where start_time = '17:00';
  perform pg_temp.ok(v_count = 1, 'izolacja: blokada A nie zamyka B');

  v_res := public.staff_create_closure(A, v_day2, v_day2 + 1, null, null, 'święta');
  perform pg_temp.ok((v_res->>'ok')::boolean, 'blokada dwóch dni: ' || v_res::text);
  perform pg_temp.ok(public.get_public_config(A)->'closed_dates' ? to_char(v_day2, 'YYYY-MM-DD')
                     and public.get_public_config(A)->'closed_dates' ? to_char(v_day2 + 1, 'YYYY-MM-DD')
                     and not (public.get_public_config(A)->'closed_dates' ? to_char(v_day2 + 2, 'YYYY-MM-DD')),
    'cały dzień w blokadzie → closed_dates (oba dni, następny już nie)');
  perform pg_temp.ok(not exists (select 1 from public.get_available_slots(A, v_day2, 2, 90)), 'dzień w blokadzie: brak godzin');
  perform pg_temp.ok(jsonb_array_length(public.staff_closures(A)) = 2, 'lista blokad A: 2');
  perform pg_temp.ok(jsonb_array_length(public.staff_closures(A, v_day)) = 1, 'blokady jednego dnia: 1');
  perform pg_temp.ok(public.staff_create_closure(A, v_today - 3, v_today - 2)->>'error' = 'in_past', 'blokada w przeszłości → in_past');
  perform pg_temp.ok(public.staff_create_closure(A, v_day, v_day - 1)->>'error' = 'invalid', 'koniec przed początkiem → invalid');

  -- obsługa B nie widzi i nie usuwa blokad A
  perform pg_temp.as_user(v_staff_b);
  begin
    perform public.staff_closures(A);
    raise exception 'FAIL: obsługa B pobrała blokady A';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.staff_create_closure(A, v_day, null, null, null, 'atak');
    raise exception 'FAIL: obsługa B dodała blokadę w A';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.ok(public.staff_delete_closure(v_cl)->>'error' = 'not_found', 'obsługa B nie usuwa blokady A');

  perform pg_temp.as_user(v_staff);
  perform pg_temp.ok((public.staff_delete_closure(v_cl)->>'ok')::boolean, 'obsługa A usuwa blokadę');
  perform pg_temp.ok(exists (select 1 from public.get_available_slots(A, v_day, 3, 90) where start_time = '18:00'), 'po usunięciu blokady 18:00 wraca');

  -- ------------------------------------------------------------------
  -- 3. Rezerwacja telefoniczna i gość z ulicy
  -- ------------------------------------------------------------------
  -- telefon: na dziś za 20 min (online nie przeszłoby: min. 60 min), godzina spoza siatki
  v_txt := to_char(now() at time zone tz + interval '20 minutes', 'HH24:MI');
  v_res := public.staff_create_reservation(A, gen_random_uuid(), 'phone',
             (now() at time zone tz + interval '20 minutes')::date, v_txt, 2, 105, 'Pan Telefon', '+48600000003');
  perform pg_temp.ok((v_res->>'ok')::boolean and not (v_res ? 'cancel_token'), 'telefon bez maila: ok, bez tokenu ' || v_res::text);
  v_id2 := (v_res->'reservation'->>'id')::uuid;
  perform pg_temp.ok((select source = 'phone' and created_by = v_staff and confirmation_sent_at is null from public.reservations where id = v_id2),
    'telefon: źródło i kto dodał');

  perform pg_temp.ok(public.staff_create_reservation(A, gen_random_uuid(), 'phone', v_day, '12:00', 2, 120, 'Bez numeru', null)->>'error' = 'invalid',
    'telefon bez numeru → invalid');
  perform pg_temp.ok(public.staff_create_reservation(A, gen_random_uuid(), 'online', v_day, '12:00', 2, 120, 'X', '+48600000004')->>'error' = 'invalid',
    'obsługa nie tworzy rezerwacji „online”');

  -- z maila: token zwrócony, potwierdzenie można odebrać tylko raz
  v_res := public.staff_create_reservation(A, gen_random_uuid(), 'phone', v_day, '12:00', 2, 120, 'Pani Mail', '+48600000005', 'mail@example.com', null, null, 'en');
  perform pg_temp.ok(v_res->>'cancel_token' ~ '^[0-9a-f]{64}$', 'telefon z mailem: token do potwierdzenia');
  v_txt := v_res->>'cancel_token';
  v_res := public.claim_confirmation_mail(A, v_txt);
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->>'to' = 'mail@example.com' and v_res->>'lang' = 'en', 'claim_confirmation_mail: dane maila ' || v_res::text);
  perform pg_temp.ok(public.claim_confirmation_mail(A, v_txt)->>'error' = 'already_sent', 'drugie potwierdzenie → already_sent');
  perform public.release_confirmation_mail(B, v_txt);
  perform pg_temp.ok(public.claim_confirmation_mail(A, v_txt)->>'error' = 'already_sent', 'izolacja: release z B nie zwalnia potwierdzenia A');
  perform public.release_confirmation_mail(A, v_txt);
  perform pg_temp.ok((public.claim_confirmation_mail(A, v_txt)->>'ok')::boolean, 'po release_confirmation_mail można wysłać ponownie');
  perform pg_temp.ok(public.claim_confirmation_mail(B, v_txt)->>'error' = 'not_found', 'izolacja: token A podany jako B → not_found');

  -- walk-in: teraz, bez danych → „Gość z ulicy”
  v_res := public.staff_create_reservation(A, gen_random_uuid(), 'walk_in', null, null, 2, 60, null, null);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'walk-in bez danych: ' || v_res::text);
  v_id2 := (v_res->'reservation'->>'id')::uuid;
  perform pg_temp.ok((select guest_name = 'Gość z ulicy' and guest_phone is null and guest_id is null and source = 'walk_in'
                        and lower(period) <= now() and lower(period) > now() - interval '1 minute'
                      from public.reservations where id = v_id2), 'walk-in: start teraz, bez gościa w bazie');
  -- stolik 2-os. zajęty walk-inem (a telefon wyżej zaczyna się za 20 min, też 2-os.? — przy 2 os. dostał a-2 albo a-6)
  -- kolejna para z ulicy: system bierze dowolny stolik z miejscem (a-6 ignoruje min_party 3)
  v_res := public.staff_create_reservation(A, gen_random_uuid(), 'walk_in', null, null, 2, 60, 'Para', null);
  v_res2 := public.staff_create_reservation(A, gen_random_uuid(), 'walk_in', null, null, 2, 60, 'Trzecia para', null);
  perform pg_temp.ok(((v_res->>'ok')::boolean and v_res2->>'error' = 'no_table')
                     or (v_res->>'error' = 'no_table'),
    'walk-in: gdy brak stolika → no_table ' || v_res::text || ' / ' || v_res2::text);
  perform pg_temp.ok(public.staff_create_reservation(A, gen_random_uuid(), 'walk_in', null, null, 2, 60, 'Na B', null, null, null, v_b2)->>'error' = 'invalid',
    'izolacja: stolik B wskazany w A → invalid');
  perform pg_temp.ok(public.staff_create_reservation(A, gen_random_uuid(), 'phone', v_day, '19:00', 2, 120, 'Konkretny', '+48600000006', null, null, (select table_id from public.reservations where id = v_id))->>'error' = 'table_taken',
    'wskazany stolik zajęty → table_taken');

  perform pg_temp.as_user(v_staff_b);
  begin
    perform public.staff_create_reservation(A, gen_random_uuid(), 'walk_in', null, null, 2, 60, 'Atak', null);
    raise exception 'FAIL: obsługa B dodała rezerwację w A';
  exception when insufficient_privilege then null;
  end;

  -- ------------------------------------------------------------------
  -- 4. „Nie przyszedł” i licznik niestawień
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_staff);
  -- rezerwacja Hansa za 10 dni → za wcześnie
  perform pg_temp.ok(public.staff_mark_no_show(v_id)->>'error' = 'too_early', 'nie przyszedł przed czasem → too_early');

  -- rezerwacja, która zaczęła się 20 min temu
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, guest_email)
  values (v_b, gen_random_uuid(), v_b2, tstzrange(now() - interval '20 minutes', now() + interval '100 minutes'), 2, 'Spóźniony', '+491701234567', 'hans@example.de')
  returning id into v_id2;
  perform pg_temp.ok(public.staff_mark_no_show(v_id2)->>'error' = 'not_found', 'izolacja: obsługa A nie oznacza gościa B');

  perform pg_temp.as_user(v_staff_b);
  update public.settings set noshow_grace_min = 30 where restaurant_id = v_b;
  perform pg_temp.ok(public.staff_mark_no_show(v_id2)->>'error' = 'too_early', 'po 20 min przy progu 30 min → too_early');
  update public.settings set noshow_grace_min = 15 where restaurant_id = v_b;
  perform pg_temp.ok((public.staff_mark_no_show(v_id2)->>'ok')::boolean, 'po 20 min przy progu 15 min → nie przyszedł');
  perform pg_temp.ok((select status = 'no_show' and no_show_by = v_staff_b from public.reservations where id = v_id2), 'status no_show, kto oznaczył');
  perform pg_temp.ok((select guest_no_shows from public.staff_reservations(B, v_today) where id = v_id2) = 1, 'licznik niestawień przy gościu = 1');
  perform pg_temp.ok((select count(*) from public.guest_visits where reservation_id = v_id2 and outcome = 'no_show') = 1, 'niestawienie w historii');

  -- stolik wolny → walk-in na b-2
  v_res := public.staff_create_reservation(B, gen_random_uuid(), 'walk_in', null, null, 2, 60, 'Zamiast', null, null, null, v_b2);
  perform pg_temp.ok((v_res->>'ok')::boolean, 'po „nie przyszedł” stolik wolny dla walk-ina ' || v_res::text);
  perform pg_temp.ok(public.staff_undo_no_show(v_id2)->>'error' = 'table_taken', 'cofnięcie, gdy stolik już zajęty → table_taken');
  delete from public.reservations where id = (v_res->'reservation'->>'id')::uuid;
  perform pg_temp.ok((public.staff_undo_no_show(v_id2)->>'ok')::boolean, 'cofnięcie „nie przyszedł”');
  perform pg_temp.ok((select count(*) from public.guest_visits where reservation_id = v_id2) = 0, 'cofnięcie usuwa niestawienie z historii');

  -- „Przyszli”: zdejmuje „spóźnia się”, blokuje „nie przyszedł”, da się cofnąć
  perform pg_temp.ok(public.staff_mark_arrived(v_id)->>'error' = 'not_found', 'izolacja: obsługa B nie oznacza gościa A');
  perform pg_temp.as_user(v_staff);
  perform pg_temp.ok(public.staff_mark_arrived(v_id)->>'error' = 'too_early', 'przyszli 10 dni przed → too_early');
  perform pg_temp.ok(public.staff_mark_arrived(v_id2)->>'error' = 'not_found', 'izolacja: obsługa A nie oznacza „przyszli” w B');
  perform pg_temp.as_user(v_staff_b);
  perform pg_temp.ok((public.staff_mark_arrived(v_id2)->>'ok')::boolean, 'przyszli');
  perform pg_temp.ok((select arrived_at is not null from public.staff_reservations(B, v_today) where id = v_id2), 'panel widzi arrived_at');
  perform pg_temp.ok(public.staff_mark_no_show(v_id2)->>'error' = 'arrived', 'po „przyszli” nie da się dać „nie przyszedł”');
  perform pg_temp.ok((public.staff_mark_arrived(v_id2, false)->>'ok')::boolean, 'cofnięcie „przyszli”');
  perform pg_temp.ok((select arrived_at is null from public.reservations where id = v_id2), 'po cofnięciu arrived_at puste');

  -- ------------------------------------------------------------------
  -- 5. Zmiana terminu przez gościa
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(null);
  -- Hans ma v_day 19:00 przy a-2. Inna para zajmuje a-6 o 19:00 → sala pełna o 19:00.
  perform public.create_reservation(A, gen_random_uuid(), v_day, '19:00', 3, 120, 'Grupa', '+48600000007', 'g@example.com');
  perform pg_temp.ok(not exists (select 1 from public.get_available_slots(A, v_day, 2, 120) where start_time = '19:30'), 'zwykły kalendarz: 19:30 zajęte');
  perform pg_temp.ok(exists (select 1 from public.available_slots_for_change(v_token, v_day, 2, 120) where start_time = '19:30'),
    'kalendarz zmiany: własny stolik Hansa się nie liczy → 19:30 wolne');
  perform pg_temp.ok(not exists (select 1 from public.available_slots_for_change(repeat('0', 64), v_day, 2, 120)), 'obcy token → brak godzin');

  v_res := public.change_reservation_by_token(v_token, v_day, '19:30', 2, 150);
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->'reservation'->>'time' = '19:30' and v_res->'reservation'->>'end_time' = '22:00'
                     and (v_res->'reservation'->>'revision')::int = 1 and v_res->>'to' = 'hans@example.de' and v_res->>'lang' = 'de',
    'zmiana: nowy termin, revision 1, dane do maila ' || v_res::text);
  perform pg_temp.ok((public.reservation_by_token(v_token)->'reservation'->>'time') = '19:30', 'ten sam link z maila pokazuje nowy termin');
  perform pg_temp.ok(public.change_reservation_by_token(v_token, v_day, '19:30', 2, 150)->>'error' = 'unchanged', 'bez zmian → unchanged');
  perform pg_temp.ok(public.change_reservation_by_token(v_token, v_day, '19:30', 9, 150)->>'error' = 'invalid_party', 'zmiana na grupę ponad limit → invalid_party');
  perform pg_temp.ok(public.change_reservation_by_token(v_token, v_day, '19:15', 2, 120)->>'error' = 'outside_hours', 'godzina spoza siatki → outside_hours');
  perform pg_temp.ok(not exists (select 1 from public.available_slots_for_change(v_token, v_day, 2, -2000000000)), 'zmiana: absurdalny czas → brak godzin, bez pętli');
  perform pg_temp.ok(not exists (select 1 from public.get_available_slots(A, v_day, 2, -2000000000)), 'kalendarz: absurdalny czas → brak godzin, bez pętli');
  perform pg_temp.ok(not exists (select 1 from public.get_available_slots(A, v_day, 2, 100)), 'kalendarz: czas spoza listy → brak godzin');
  update public.reservations set revision = 5 where id = v_id;
  perform pg_temp.ok(public.change_reservation_by_token(v_token, v_day, '20:00', 2, 120)->>'error' = 'too_many_changes', '6. zmiana → too_many_changes');
  update public.reservations set revision = 1 where id = v_id;
  v_res := public.change_reservation_by_token(v_token, v_day, '19:00', 4, 120);
  perform pg_temp.ok(v_res->>'error' = 'slot_taken', '4 os. o 19:00, gdy a-6 zajęty → slot_taken ' || v_res::text);
  perform pg_temp.ok((select lower(period) at time zone tz from public.reservations where id = v_id) = (v_day + time '19:30'), 'nieudana zmiana nie rusza rezerwacji');

  -- za późno: start za 130 min, termin odwołania podniesiony do 180 min
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, guest_email, cancel_token_hash)
  values (v_a, gen_random_uuid(), v_a2, tstzrange(now() + interval '130 minutes', now() + interval '4 hours'), 2, 'Późny', '+48600000008',
          'p@example.com', private.token_hash(repeat('c', 64)));
  perform pg_temp.ok((public.reservation_by_token(repeat('c', 64))->'reservation'->>'changeable')::boolean, 'start za 130 min, termin 120 min: changeable');
  update public.settings set guest_cancel_min_before = 180 where restaurant_id = v_a;
  perform pg_temp.ok(public.change_reservation_by_token(repeat('c', 64), v_day, '13:00', 2, 120)->>'error' = 'too_late', 'zmiana po terminie → too_late');
  perform pg_temp.ok(not (public.reservation_by_token(repeat('c', 64))->'reservation'->>'changeable')::boolean, 'podgląd: changeable = false');
  update public.settings set guest_cancel_min_before = 120 where restaurant_id = v_a;

  -- ------------------------------------------------------------------
  -- 6. Przypomnienia
  -- ------------------------------------------------------------------
  -- start za 20 godz., zarobiona 2 dni temu
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, guest_email, created_at, lang)
  values (v_b, gen_random_uuid(), v_b2, tstzrange(now() + interval '20 hours', now() + interval '22 hours'), 2, 'Jutro', '+48600000009',
          'jutro@example.com', now() - interval '2 days', 'en');
  -- zarobiona 5 godz. przed → bez przypomnienia (potwierdzenie jest świeże)
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, guest_email, created_at)
  values (v_b, gen_random_uuid(), v_b2, tstzrange(now() + interval '23 hours', now() + interval '24 hours'), 2, 'Świeża', '+48600000010',
          'swieza@example.com', now() + interval '18 hours');

  v_res := public.claim_reminders(B);
  if v_hour >= 9 and v_hour < 21 then
    perform pg_temp.ok(jsonb_array_length(v_res->'items') = 1 and v_res->'items'->0->'reservation'->>'guest_name' = 'Jutro'
                       and v_res->'items'->0->>'lang' = 'en' and v_res->'items'->0->>'token' ~ '^[0-9a-f]{64}$',
      'przypomnienie: tylko „Jutro” ' || v_res::text);
    v_txt := v_res->'items'->0->>'token';
    perform pg_temp.ok(public.reservation_by_token(v_txt)->'reservation'->>'guest_name' = 'Jutro', 'token z przypomnienia otwiera rezerwację');
    perform pg_temp.ok(jsonb_array_length(public.claim_reminders(B)->'items') = 0, 'drugie wywołanie: nic nowego');
    perform public.release_reminder(A, (v_res->'items'->0->'reservation'->>'id')::uuid);
    perform pg_temp.ok(jsonb_array_length(public.claim_reminders(B)->'items') = 0, 'izolacja: release z A nie zwalnia przypomnienia B');
    perform public.release_reminder(B, (v_res->'items'->0->'reservation'->>'id')::uuid);
    perform pg_temp.ok(jsonb_array_length(public.claim_reminders(B)->'items') = 1, 'po release_reminder przypomnienie wraca');
    perform pg_temp.ok(jsonb_array_length(public.claim_reminders(A)->'items') = 0, 'izolacja: A nie dostaje przypomnień B');
    update public.settings set reminders = false where restaurant_id = v_b;
    update public.reservations set reminder_sent_at = null where guest_name = 'Jutro';
    perform pg_temp.ok(jsonb_array_length(public.claim_reminders(B)->'items') = 0, 'przypomnienia wyłączone → nic');
  else
    perform pg_temp.ok(jsonb_array_length(v_res->'items') = 0, 'w nocy (poza 9–21) przypomnienia nie wychodzą');
    raise notice 'Teraz jest % w Warszawie — część testów przypomnień pominięta (uruchom między 9 a 21).', v_hour;
  end if;

  -- ------------------------------------------------------------------
  -- 7. Poranny mail
  -- ------------------------------------------------------------------
  perform pg_temp.ok((select daily_digest from public.settings where restaurant_id = v_b), 'poranny mail domyślnie włączony');
  perform pg_temp.ok((public.claim_digest(A)->>'due')::boolean = false, 'brak notify_email → due false');
  update public.restaurants set notify_email = 'szef@example.com' where id = v_a;
  update public.settings set daily_digest = false, digest_hour = 5 where restaurant_id = v_a;
  perform pg_temp.ok((public.claim_digest(A)->>'due')::boolean = false, 'digest wyłączony → due false');
  update public.settings set daily_digest = true, digest_hour = 5 where restaurant_id = v_a;
  v_res := public.claim_digest(A);
  if v_hour >= 5 then
    perform pg_temp.ok((v_res->>'due')::boolean and v_res->>'to' = 'szef@example.com' and v_res->>'date' = to_char(v_today, 'YYYY-MM-DD')
                       and jsonb_array_length(v_res->'reservations') >= 1,
      'digest: lista dnia ' || v_res::text);
    perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(v_res->'reservations') e where e->>'guest_name' = 'Spóźniony'),
      'izolacja: w digeście A nie ma gości B');
    perform pg_temp.ok((public.claim_digest(A)->>'due')::boolean = false, 'digest raz dziennie');
    perform public.release_digest(A);
    perform pg_temp.ok((public.claim_digest(A)->>'due')::boolean, 'po release_digest można wysłać ponownie');
  else
    perform pg_temp.ok((v_res->>'due')::boolean = false, 'przed digest_hour → due false');
  end if;

  -- ------------------------------------------------------------------
  -- 8. Zapytania o grupy
  -- ------------------------------------------------------------------
  perform pg_temp.ok(public.create_inquiry(B, gen_random_uuid(), 'group', v_day, '19:00', 30, 'Firma', '+48600000011', 'f@example.com')->>'error' = 'disabled',
    'restauracja bez notify_email → disabled');
  perform pg_temp.ok((public.get_public_config(A)->'settings'->>'inquiries')::boolean and not (public.get_public_config(B)->'settings'->>'inquiries')::boolean,
    'get_public_config: zapytania tylko tam, gdzie jest skrzynka');
  perform pg_temp.ok(not (public.get_public_config(A)->'restaurant' ? 'notify_email'), 'gość nie widzi skrzynki restauracji');
  perform pg_temp.ok(public.create_inquiry(A, gen_random_uuid(), 'group', v_day, '19:00', 6, 'Mała', '+48600000011', 'f@example.com')->>'error' = 'too_small',
    'grupa w limicie online → too_small (niech rezerwuje normalnie)');
  v_res := public.create_inquiry(A, gen_random_uuid(), 'group', v_day, '19:00', 30, 'Firma', '+48600000011', ' F@Example.com ', 'wigilia firmowa', 'en');
  perform pg_temp.ok((v_res->>'ok')::boolean and v_res->>'notify_email' = 'szef@example.com' and v_res->'inquiry'->>'guest_email' = 'f@example.com',
    'zapytanie: ok, skrzynka restauracji do maila ' || v_res::text);
  perform pg_temp.ok((public.create_inquiry(A, gen_random_uuid(), 'exclusive', v_day, null, 4, 'Firma', '+48600000011', 'f@example.com')->>'ok')::boolean,
    'lokal na wyłączność: każda liczba osób');
  perform pg_temp.ok((public.create_inquiry(A, gen_random_uuid(), 'exclusive', v_day, null, 40, 'Firma', '+48600000011', 'f@example.com')->>'ok')::boolean, '3. zapytanie');
  perform pg_temp.ok(public.create_inquiry(A, gen_random_uuid(), 'exclusive', v_day, null, 40, 'Firma', '+48600000011', 'f@example.com')->>'error' = 'limit',
    '4. nieobsłużone zapytanie z numeru → limit');
  perform pg_temp.ok(public.create_inquiry(A, gen_random_uuid(), 'exclusive', v_day, null, 40, 'Firma', '+48600000014', 'f@example.com')->>'error' = 'limit',
    'ten sam e-mail z innego numeru → limit');
  perform pg_temp.ok(public.create_inquiry(A, gen_random_uuid(), null, v_day, null, 40, 'X', '+48600000015', 'x@example.com')->>'error' = 'invalid',
    'brak rodzaju zapytania → invalid (nie błąd bazy)');
  perform pg_temp.ok(public.create_inquiry(A, gen_random_uuid(), 'group', v_today - 1, null, 30, 'Firma', '+48600000012', 'f@example.com')->>'error' = 'invalid',
    'data w przeszłości → invalid');

  perform pg_temp.as_user(v_staff);
  perform pg_temp.ok(jsonb_array_length(public.staff_inquiries(A)) = 3, 'panel A: 3 zapytania');
  v_id2 := (public.staff_inquiries(A)->0->>'id')::uuid;
  perform pg_temp.as_user(v_staff_b);
  begin
    perform public.staff_inquiries(A);
    raise exception 'FAIL: obsługa B pobrała zapytania A';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.ok(public.staff_set_inquiry_status(v_id2, 'handled')->>'error' = 'not_found', 'obsługa B nie zmienia zapytań A');
  perform pg_temp.as_user(v_staff);
  perform pg_temp.ok((public.staff_set_inquiry_status(v_id2, 'handled')->>'ok')::boolean, 'obsługa A: obsłużone');
  perform pg_temp.ok((select status = 'handled' and handled_by = v_staff from public.inquiries where id = v_id2), 'status handled, kto');

  -- ------------------------------------------------------------------
  -- 9. Baza gości
  -- ------------------------------------------------------------------
  perform pg_temp.ok(jsonb_array_length(public.staff_guests(A, 'hans')) = 1, 'szukanie po imieniu');
  perform pg_temp.ok(jsonb_array_length(public.staff_guests(A, '170 123')) = 1, 'szukanie po fragmencie numeru');
  perform pg_temp.ok(jsonb_array_length(public.staff_guests(A, '%')) = 0, 'znak % nie jest wieloznacznikiem');
  perform pg_temp.ok((public.staff_update_guest_note(v_guest, 'woli stolik przy oknie')->>'ok')::boolean, 'notatka o gościu');
  perform pg_temp.ok((select guest_note from public.staff_reservations(A, v_day) where id = v_id) = 'woli stolik przy oknie', 'notatka widoczna przy rezerwacji');

  -- zakończona wizyta → historia
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone)
  values (v_a, gen_random_uuid(), v_a2, tstzrange(now() - interval '5 days', now() - interval '5 days' + interval '2 hours'), 2, 'Hans', '+491701234567');
  perform private.record_visits();
  v_res := public.staff_guest(v_guest);
  perform pg_temp.ok((v_res->'guest'->>'visits')::int = 1 and (v_res->'guest'->>'no_shows')::int = 0, 'gość A: 1 wizyta, 0 niestawień ' || v_res::text);
  perform pg_temp.ok(jsonb_array_length(v_res->'history') = 3, 'historia: wizyta + 2 nadchodzące, jest ' || jsonb_array_length(v_res->'history'));

  perform pg_temp.as_user(v_staff_b);
  perform pg_temp.ok(public.staff_guest(v_guest)->>'error' = 'not_found', 'izolacja: obsługa B nie widzi gościa A');
  perform pg_temp.ok(public.staff_delete_guest(v_guest)->>'error' = 'not_found', 'izolacja: obsługa B nie usuwa gościa A');
  perform pg_temp.ok(public.staff_update_guest_note(v_guest, 'x')->>'error' = 'not_found', 'izolacja: obsługa B nie pisze notatki A');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(public.staff_guests(B, '')) e where e->>'id' = v_guest::text), 'izolacja: lista gości B bez gościa A');

  perform pg_temp.as_user(v_staff);
  perform pg_temp.ok((public.staff_delete_guest(v_guest)->>'ok')::boolean, 'usunięcie gościa (RODO)');
  perform pg_temp.ok(not exists (select 1 from public.guests where id = v_guest) and not exists (select 1 from public.guest_visits where guest_id = v_guest),
    'profil i historia usunięte');
  perform pg_temp.ok((select guest_id is null and status = 'confirmed' from public.reservations where id = v_id), 'bieżąca rezerwacja zostaje, bez powiązania');
  perform pg_temp.ok(not exists (select 1 from public.reservations where restaurant_id = v_a and guest_phone = '+491701234567' and upper(period) <= now()),
    'zakończona rezerwacja usuniętego gościa usunięta od razu');
  perform pg_temp.ok(exists (select 1 from public.guests where restaurant_id = v_b and phone = '+491701234567'), 'usunięcie gościa A nie rusza gościa B');
  perform pg_temp.as_user(null);
  perform pg_temp.ok((public.change_reservation_by_token(v_token, v_day, '20:00', 2, 120)->>'ok')::boolean, 'zmiana terminu po usunięciu gościa działa');
  perform pg_temp.ok(not exists (select 1 from public.guests where restaurant_id = v_a and phone = '+491701234567')
                     and (select guest_id is null from public.reservations where id = v_id),
    'zmiana terminu nie odtwarza usuniętego gościa');
  perform pg_temp.as_user(v_staff);

  -- retencja: gość widziany 25 mies. temu znika, wizyta sprzed 25 mies. też
  insert into public.guests (restaurant_id, phone, name, last_seen_at) values (v_b, '+48600000099', 'Dawny', now() - interval '25 months')
  returning id into v_guest;
  insert into public.guest_visits values (gen_random_uuid(), v_guest, v_b, now() - interval '25 months', 2, 'visit');
  perform private.purge_old_reservations();
  perform pg_temp.ok(not exists (select 1 from public.guests where id = v_guest), 'retencja: gość po 24 mies. usunięty');
  perform pg_temp.ok(exists (select 1 from public.guests where restaurant_id = v_b and phone = '+491701234567'), 'retencja: aktywny gość zostaje');

  -- ------------------------------------------------------------------
  -- 10. Uprawnienia ról API
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(null);
  execute 'set local role anon';
  begin perform public.staff_create_reservation(A, gen_random_uuid(), 'walk_in', null, null, 2, 60, null, null); v_anon := v_anon || '{"staff_create":true}';
  exception when insufficient_privilege then null; end;
  begin perform public.change_reservation_by_token(v_token, v_day, '20:00', 2, 120); v_anon := v_anon || '{"change":true}';
  exception when insufficient_privilege then null; end;
  begin perform public.create_inquiry(A, gen_random_uuid(), 'group', v_day, null, 30, 'X', '+48600000013', 'x@example.com'); v_anon := v_anon || '{"inquiry":true}';
  exception when insufficient_privilege then null; end;
  begin perform public.claim_reminders(A); v_anon := v_anon || '{"reminders":true}';
  exception when insufficient_privilege then null; end;
  begin perform public.claim_digest(A); v_anon := v_anon || '{"digest":true}';
  exception when insufficient_privilege then null; end;
  begin perform public.claim_confirmation_mail(A, v_token); v_anon := v_anon || '{"confirm":true}';
  exception when insufficient_privilege then null; end;
  begin perform count(*) from public.guests; v_anon := v_anon || '{"guests":true}';
  exception when insufficient_privilege then null; end;
  begin perform count(*) from public.inquiries; v_anon := v_anon || '{"inquiries":true}';
  exception when insufficient_privilege then null; end;
  begin perform count(*) from public.closures; v_anon := v_anon || '{"closures":true}';
  exception when insufficient_privilege then null; end;
  begin perform public.staff_guests(A, ''); v_anon := v_anon || '{"staff_guests":true}';
  exception when insufficient_privilege then null; end;
  select count(*) into v_count from public.available_slots_for_change(v_token, v_day, 2, 120);
  execute 'reset role';
  perform pg_temp.ok(v_anon = '{}'::jsonb, 'anon: brak dostępu do funkcji obsługi i serwera, jest ' || v_anon::text);
  perform pg_temp.ok(v_count > 0, 'anon z tokenem: wolne godziny do zmiany');

  -- zalogowany spoza obsługi nie widzi zapytań (RLS realtime)
  perform pg_temp.as_user(gen_random_uuid());
  execute 'set local role authenticated';
  select count(*) into v_count from public.inquiries;
  execute 'reset role';
  perform pg_temp.ok(v_count = 0, 'RLS: obcy zalogowany nie widzi zapytań');
  perform pg_temp.as_user(v_staff_b);
  execute 'set local role authenticated';
  select count(*) into v_count from public.inquiries;
  execute 'reset role';
  perform pg_temp.ok(v_count = 0, 'RLS: obsługa B nie widzi zapytań A');

  perform pg_temp.as_user(null);
  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
