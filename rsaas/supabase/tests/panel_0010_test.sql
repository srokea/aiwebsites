-- =====================================================================
-- RSaaS — testy migracji 0010 (sale, zsunięte stoliki, zmiana / przywrócenie / „wyszli” / „dłużej” / „spóźnią się”,
-- maile od obsługi, „Potwierdzam, będę”, lista oczekujących, licznik spóźnień)
--   psql "$RSAAS_DB_URL" -v ON_ERROR_STOP=1 -f rsaas/supabase/tests/panel_0010_test.sql   (albo cały plik w SQL Editor)
-- Jedna transakcja zakończona ROLLBACK, niczego nie zostawia. Wynik: „WSZYSTKIE TESTY OK” albo „FAIL: …”.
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
  return sqlerrm;
end;
$$;

insert into public.restaurants (slug, name, address, phone, notify_email) values
  ('rsaas-test-a', 'Test A', 'ul. Testowa 1, Gdańsk', '500 000 001', 'a@example.com'),
  ('rsaas-test-b', 'Test B', 'ul. Testowa 2, Gdańsk', '500 000 002', null);

insert into public.settings (restaurant_id, timezone, slot_interval_min, durations_min, default_duration_min, max_party,
  booking_horizon_days, min_lead_min, max_active_per_phone, retention_days, guest_cancel_min_before, rules_text)
select x.id, 'Europe/Warsaw', 30, '{90,120,150,180}', 120, 6, 60, 0, 5, 30, 60, ''
from public.restaurants x where x.slug in ('rsaas-test-a', 'rsaas-test-b');

insert into public.opening_hours (restaurant_id, weekday, opens_min, closes_min)
select x.id, d, 720, 1380 from public.restaurants x, generate_series(1, 7) d where x.slug in ('rsaas-test-a', 'rsaas-test-b');

insert into public.dining_tables (restaurant_id, label, seats, min_party, sort)
select id, v.l, v.s, 1, v.o from public.restaurants, (values ('t2', 2, 1), ('t4', 4, 2), ('t6', 6, 3)) v(l, s, o) where slug = 'rsaas-test-a'
union all
select id, 'b4', 4, 1, 1 from public.restaurants where slug = 'rsaas-test-b';

do $$
declare
  A       constant text := 'rsaas-test-a';
  B       constant text := 'rsaas-test-b';
  tz      constant text := 'Europe/Warsaw';
  v_a     uuid := (select id from public.restaurants where slug = 'rsaas-test-a');
  t2      smallint := (select id from public.dining_tables where restaurant_id = v_a and label = 't2');
  t4      smallint := (select id from public.dining_tables where restaurant_id = v_a and label = 't4');
  t6      smallint := (select id from public.dining_tables where restaurant_id = v_a and label = 't6');
  b4      smallint := (select id from public.dining_tables where label = 'b4');
  u_owner uuid := gen_random_uuid();
  u_staff uuid := gen_random_uuid();
  u_b     uuid := gen_random_uuid();
  d       date := (now() at time zone tz)::date + 5;
  j       jsonb;
  k       jsonb;
  r       record;
  v_id    uuid;
  v_id2   uuid;
  v_tok   text;
  v_guest uuid;
begin
  insert into auth.users (id, email) values (u_owner, 'o@example.com'), (u_staff, 's@example.com'), (u_b, 'b@example.com');
  insert into public.staff (user_id, restaurant_id, role) values (u_owner, v_a, 'owner'), (u_staff, v_a, 'staff'),
    (u_b, (select id from public.restaurants where slug = B), 'owner');

  -- 1. Sale
  perform pg_temp.as_user(u_owner);
  j := public.staff_update_table(A, t6, p_room => '  Piętro ');
  perform pg_temp.ok((j->>'ok')::boolean and (select room from public.dining_tables where id = t6) = 'Piętro', 'sala zapisana ' || j::text);
  perform public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', t6, 'x', 10, 'y', 10)));
  perform public.staff_update_table(A, t6, p_seats => 6);
  perform pg_temp.ok((select room = 'Piętro' and pos_x = 10 from public.dining_tables where id = t6), 'zmiana miejsc nie rusza sali ani pozycji');
  perform public.staff_update_table(A, t6, p_room => 'Ogródek');
  perform pg_temp.ok((select pos_x is null from public.dining_tables where id = t6), 'zmiana sali kasuje pozycję');
  j := public.staff_add_table(A, 't9', 2, 1, 'Ogródek');
  perform pg_temp.ok((j->>'ok')::boolean, 'nowy stolik z salą');
  perform public.staff_update_table(A, (select id from public.dining_tables where restaurant_id = v_a and label = 't9'), p_active => false);
  j := public.staff_config(A);
  perform pg_temp.ok((j->>'version')::int = 10 and j->'tables'->2->>'room' = 'Ogródek', 'staff_config: wersja i sala');
  perform pg_temp.as_user(u_staff);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_update_table(%L, %s::smallint, p_room => ''x'')', A, t6)) is not null, 'staff nie zmienia sali');

  -- 2. Zsunięte stoliki
  j := public.staff_create_reservation(A, gen_random_uuid(), 'phone', d, '18:00', 10, 120, 'Grupa', '+48600000010', p_table_id => t6, p_extra_table_ids => array[t4]);
  perform pg_temp.ok((j->>'ok')::boolean and j->'reservation'->>'table_label' = 't6 + t4', '10 osób przy t6 + t4: ' || j::text);
  v_id := (j->'reservation'->>'id')::uuid;
  select * into r from public.staff_reservations(A, d) x where x.id = v_id;
  perform pg_temp.ok(r.table_label = 't6 + t4' and r.table_seats = 10 and r.table_ids = array[t6, t4], 'lista dnia: oba stoliki');
  j := public.staff_create_reservation(A, gen_random_uuid(), 'phone', d, '19:00', 4, 120, 'Ktoś', '+48600000011', p_table_id => t4);
  perform pg_temp.ok(j->>'error' = 'table_taken', 'dostawiony stolik jest zajęty');
  j := public.staff_create_reservation(A, gen_random_uuid(), 'phone', d, '20:00', 4, 90, 'Styk', '+48600000012', p_table_id => t4);
  perform pg_temp.ok((j->>'ok')::boolean, 'start równo z końcem: wolny');
  perform pg_temp.ok(not exists (select 1 from public.get_available_slots(A, d, 4, 120) s where s.start_time = '18:00'), 'online też widzi, że zajęte');
  j := public.staff_create_reservation(A, gen_random_uuid(), 'phone', d, '12:00', 10, 90, 'X', '+48600000013', p_table_id => t6, p_extra_table_ids => array[t2]);
  perform pg_temp.ok(j->>'error' = 'invalid', 'za mało miejsc razem (8 dla 10)');
  j := public.staff_create_reservation(A, gen_random_uuid(), 'phone', d, '12:00', 7, 90, 'X', '+48600000013', p_table_id => t6, p_extra_table_ids => array[t6]);
  perform pg_temp.ok(j->>'error' = 'invalid', 'ten sam stolik dwa razy');
  j := public.staff_create_reservation(A, gen_random_uuid(), 'phone', d, '12:00', 7, 90, 'X', '+48600000013', p_table_id => t6, p_extra_table_ids => array[b4]);
  perform pg_temp.ok(j->>'error' = 'invalid', 'stolik innej restauracji');
  perform pg_temp.as_user(u_owner);
  j := public.staff_update_table(A, t4, p_active => false);
  perform pg_temp.ok(not (j->>'ok')::boolean, 'nie da się wyłączyć dostawionego stolika z przyszłą rezerwacją');
  j := public.staff_update_table(A, t4, p_seats => 3, p_min_party => 1);
  perform pg_temp.ok(not (j->>'ok')::boolean, 'nie da się zmniejszyć dostawionego poniżej grupy');
  perform pg_temp.as_user(u_staff);

  -- 3. Zmiana przez obsługę
  j := public.staff_create_reservation(A, gen_random_uuid(), 'phone', d, '13:00', 2, 90, 'Anna', '+48600000020', 'anna@example.com', p_table_id => t2);
  v_id := (j->'reservation'->>'id')::uuid;
  j := public.staff_update_reservation(v_id, d, '13:00', 2, 90, array[t4], true);
  perform pg_temp.ok((j->>'ok')::boolean and j->>'table_label' = 't4' and not (j ? 'notice_token'), 'sam stolik: bez maila ' || j::text);
  perform pg_temp.ok((select moved_from = 't2' and staff_changed_at is null and hold_from is null from public.reservations where id = v_id), 'ślad: z t2');
  -- 0011: powrót na poprzedni stolik (np. „Cofnij”) kasuje ślad, każde inne przejście go zostawia
  j := public.staff_update_reservation(v_id, d, '13:00', 2, 90, array[t2], false);
  perform pg_temp.ok((select (j->>'ok')::boolean and table_id = t2 and moved_from is null from public.reservations where id = v_id), 'powrót na t2: bez śladu ' || j::text);
  j := public.staff_update_reservation(v_id, d, '13:00', 2, 90, array[t6, t4], false);
  j := public.staff_update_reservation(v_id, d, '13:00', 2, 90, array[t4], false);
  perform pg_temp.ok((select moved_from = 't6 + t4' from public.reservations where id = v_id), 'z dwóch stolików na jeden z nich: ślad zostaje');
  j := public.staff_update_reservation(v_id, d, '13:00', 2, 90, array[t6, t4], false);
  perform pg_temp.ok((select moved_from is null from public.reservations where id = v_id), 'powrót na oba stoliki: bez śladu');
  j := public.staff_update_reservation(v_id, d, '13:00', 2, 90, array[t4], false);
  -- formularz otwarty na starych danych nie cofa cudzej zmiany
  perform pg_temp.ok((select public.staff_update_reservation(v_id, d, '13:00', 2, 90, null, false, lower(period) - interval '1 hour', upper(period), 2)->>'error' = 'stale'
    from public.reservations where id = v_id), 'inny początek niż widziany: stale');
  perform pg_temp.ok((select public.staff_update_reservation(v_id, d, '13:00', 2, 90, null, false, lower(period), upper(period), 3)->>'error' = 'stale'
    from public.reservations where id = v_id), 'inna liczba osób: stale');
  perform pg_temp.ok((select (public.staff_update_reservation(v_id, d, '13:00', 2, 90, null, false, lower(period), upper(period), 2)->>'ok')::boolean
    from public.reservations where id = v_id), 'to samo, co widziane: ok');
  j := public.staff_update_reservation(v_id, d, '13:00', 6, 90, null, false);
  perform pg_temp.ok((j->>'ok')::boolean and j->>'table_label' = 't6', '6 osób: t4 za mały, dobrany t6 ' || j::text);
  j := public.staff_update_reservation(v_id, d, '14:30', 3, 120, null, true);
  v_tok := j->>'notice_token';
  perform pg_temp.ok((j->>'ok')::boolean and j->'reservation'->>'time' = '14:30' and v_tok is not null and j->>'table_label' = 't6'
    and (j->'reservation'->>'revision')::int = 2, 'nowa godzina: mail i ten sam stolik ' || j::text);
  perform pg_temp.ok((select moved_from is null and staff_changed_at is not null from public.reservations where id = v_id), 'po zmianie godziny bez śladu stolika');
  j := public.claim_notice_mail(B, v_tok);
  perform pg_temp.ok(j->>'error' = 'not_found', 'mail: token nie działa dla innej restauracji');
  j := public.claim_notice_mail(A, v_tok);
  perform pg_temp.ok(j->>'kind' = 'changed' and j->>'to' = 'anna@example.com' and j->'reservation'->>'time' = '14:30', 'mail o zmianie ' || j::text);
  perform pg_temp.ok(public.claim_notice_mail(A, v_tok)->>'error' = 'already_sent', 'mail tylko raz');
  perform public.release_notice_mail(A, v_tok);
  perform pg_temp.ok((public.claim_notice_mail(A, v_tok)->>'ok')::boolean, 'po nieudanej wysyłce można ponowić');
  perform pg_temp.ok((public.reservation_by_token(v_tok)->>'ok')::boolean, 'link z tego maila otwiera rezerwację');
  j := public.staff_update_reservation(v_id, d, '18:30', 4, 120, array[t4]);
  perform pg_temp.ok(j->>'error' = 'table_taken', 'zajęty stolik');
  j := public.staff_update_reservation(v_id, d, '18:30', 4, 120, null);
  perform pg_temp.ok(j->>'error' = 'no_table' and (select to_char(lower(period) at time zone tz, 'HH24:MI') = '14:30' from public.reservations where id = v_id), 'brak stolika: nic się nie zmieniło');
  perform pg_temp.ok(public.staff_update_reservation(v_id, d, '25:00', 4, 120)->>'error' = 'invalid'
    and public.staff_update_reservation(v_id, d, '15:00', 0, 120)->>'error' = 'invalid'
    and public.staff_update_reservation(v_id, d, '15:00', 2, 9999)->>'error' = 'invalid'
    and public.staff_update_reservation(v_id, d - 30, '15:00', 2, 90)->>'error' = 'invalid'
    and public.staff_update_reservation(v_id, d, '15:00', 2, 90, '{}'::smallint[])->>'error' = 'invalid'
    and public.staff_update_reservation(v_id, d, '15:00', 2, 90, array[b4])->>'error' = 'invalid', 'złe wartości');

  -- izolacja: obsługa B, obcy, niezalogowany
  perform pg_temp.as_user(u_b);
  perform pg_temp.ok(public.staff_update_reservation(v_id, d, '15:00', 2, 90)->>'error' = 'not_found'
    and public.staff_cancel_reservation(v_id)->>'error' = 'not_found'
    and public.staff_restore_reservation(v_id)->>'error' = 'not_found'
    and public.staff_mark_left(v_id)->>'error' = 'not_found'
    and public.staff_extend(v_id)->>'error' = 'not_found'
    and public.staff_set_eta(v_id, 15)->>'error' = 'not_confirmed', 'obsługa B nie rusza rezerwacji A');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_waitlist(%L, current_date)', A)) = 'forbidden', 'lista oczekujących A zamknięta dla B');
  perform pg_temp.as_user(null);
  perform pg_temp.ok(public.staff_update_reservation(v_id, d, '15:00', 2, 90)->>'error' = 'not_found', 'niezalogowany');
  perform pg_temp.as_user(u_staff);

  -- 4. Zmiana przez gościa kasuje zsunięte stoliki i „będę”
  j := public.confirm_attendance_by_token(v_tok);
  perform pg_temp.ok((j->>'ok')::boolean and (j->'reservation'->>'attendance_confirmed')::boolean, 'potwierdzam, będę ' || j::text);
  perform pg_temp.ok((select guest_confirmed_at is not null from public.staff_reservations(A, d) x where x.id = v_id), 'panel widzi potwierdzenie');
  perform pg_temp.ok(public.confirm_attendance_by_token(repeat('0', 64))->>'error' = 'not_found', 'zły token');
  perform pg_temp.ok((public.staff_update_reservation(v_id, d, '14:30', 3, 120, array[t4, t2])->>'ok')::boolean, 'dostawiony stolik przy zmianie');
  j := public.change_reservation_by_token(v_tok, d, '15:00', 2, 90);
  perform pg_temp.ok((j->>'ok')::boolean, 'gość przesuwa termin ' || j::text);
  perform pg_temp.ok((select extra_table_ids = '{}' and guest_confirmed_at is null and moved_from is null from public.reservations where id = v_id)
    and (select count(*) = 1 from private.table_holds where reservation_id = v_id), 'jeden stolik, potwierdzenie do ponowienia');

  -- 5. Anulowanie z mailem, przywrócenie
  j := public.staff_cancel_reservation(v_id, true);
  v_tok := j->>'notice_token';
  perform pg_temp.ok((j->>'ok')::boolean and v_tok is not null and not exists (select 1 from private.table_holds where reservation_id = v_id), 'anulowana: stolik wolny');
  j := public.staff_restore_reservation(v_id);
  perform pg_temp.ok((j->>'ok')::boolean and not (j ? 'notice_token'), 'przywrócona zanim mail wyszedł: gość nic nie dostaje');
  perform pg_temp.ok(public.claim_notice_mail(A, v_tok)->>'error' = 'not_found', 'mail o anulowaniu przywróconej już nie wyjdzie');
  v_tok := public.staff_cancel_reservation(v_id, true)->>'notice_token';
  j := public.claim_notice_mail(A, v_tok);
  perform pg_temp.ok(j->>'kind' = 'cancelled', 'mail o anulowaniu');
  j := public.staff_restore_reservation(v_id);
  perform pg_temp.ok(j ? 'notice_token', 'przywrócona po mailu: gość dostaje potwierdzenie');
  perform pg_temp.ok(public.claim_notice_mail(A, j->>'notice_token')->>'kind' = 'confirmed', 'rodzaj maila: potwierdzenie');
  perform public.staff_cancel_reservation(v_id);
  k := public.staff_create_reservation(A, gen_random_uuid(), 'phone', d, '15:30', 2, 90, 'Zajął', '+48600000021',
         p_table_id => (select table_id from public.reservations where id = v_id));
  perform pg_temp.ok((k->>'ok')::boolean, 'ktoś zajął: ' || k::text);
  perform pg_temp.ok(public.staff_restore_reservation(v_id)->>'error' = 'table_taken', 'nie przywracamy na zajęty stolik');
  perform pg_temp.ok((select status = 'cancelled' from public.reservations where id = v_id), 'dalej anulowana');

  -- 6. Goście już siedzą: przesadzenie, wyszli, dłużej. Terminy wprost, bo now() stoi w miejscu.
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, source, arrived_at)
  values (v_a, gen_random_uuid(), t4, tstzrange(date_trunc('minute', now()) - interval '3 hours', date_trunc('minute', now()) - interval '10 minutes'), 2, 'Wcześniej', '+48600000030', 'phone', now() - interval '3 hours');
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, source, arrived_at)
  values (v_a, gen_random_uuid(), t2, tstzrange(date_trunc('minute', now()) - interval '1 hour', date_trunc('minute', now()) + interval '1 hour'), 2, 'Siedzą', '+48600000031', 'phone', now() - interval '35 minutes')
  returning id into v_id;
  select (lower(period) at time zone tz)::date as day, to_char(lower(period) at time zone tz, 'HH24:MI') as hm into r from public.reservations where id = v_id;
  j := public.staff_update_reservation(v_id, r.day, r.hm, 2, 120, array[t4]);
  perform pg_temp.ok((j->>'ok')::boolean, 'przesadzeni na stolik, na którym wcześniej ktoś siedział ' || j::text);
  perform pg_temp.ok((select lower(period) = date_trunc('minute', now()) from private.table_holds where reservation_id = v_id)
    and (select lower(period) = date_trunc('minute', now()) - interval '1 hour' from public.reservations where id = v_id), 'nowy stolik zajęty od teraz, wizyta od początku');
  perform pg_temp.ok(public.staff_update_reservation(v_id, d, '19:00', 2, 120)->>'error' = 'arrived', 'siedzącym nie zmieniamy początku');
  j := public.staff_create_reservation(A, gen_random_uuid(), 'walk_in', null, null, 2, 30, null, p_table_id => t2);
  perform pg_temp.ok((j->>'ok')::boolean, 'poprzedni stolik od razu wolny ' || j::text);

  -- siedzących nikt nie przesadza sam: za mało miejsc bez wskazania stolika to odmowa, nie nowy stolik
  perform pg_temp.ok(public.staff_update_reservation(v_id, r.day, r.hm, 5, 120)->>'error' = 'no_table', 'siedzący zostają przy stoliku');
  perform pg_temp.ok((select table_id = t4 and party_size = 2 from public.reservations where id = v_id), 'nic się nie zmieniło');

  j := public.staff_mark_left(v_id);
  perform pg_temp.ok((j->>'ok')::boolean and (select upper(period) = date_trunc('minute', now()) + interval '1 minute' from public.reservations where id = v_id), 'wyszli: koniec teraz');
  perform pg_temp.ok(public.staff_mark_left(v_id)->>'error' = 'not_confirmed', 'wyszli drugi raz');
  perform pg_temp.ok(public.staff_update_reservation(v_id, r.day, r.hm, 2, 120)->>'error' = 'not_confirmed', 'po wyjściu bez zmian');
  perform pg_temp.ok((public.staff_mark_left(v_id, false)->>'ok')::boolean, 'cofnięcie „wyszli”');
  perform pg_temp.ok((select upper(period) = date_trunc('minute', now()) + interval '1 hour' and left_at is null from public.reservations where id = v_id), 'cofnięcie wraca do planu');

  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, source)
  values (v_a, gen_random_uuid(), t4, tstzrange(date_trunc('minute', now()) + interval '100 minutes', date_trunc('minute', now()) + interval '200 minutes'), 2, 'Następni', '+48600000032', 'phone');
  perform pg_temp.ok((public.staff_extend(v_id, 30)->>'ok')::boolean, 'dłużej o 30 min');
  j := public.staff_extend(v_id, 30);
  perform pg_temp.ok(j->>'error' = 'table_taken' and j->>'next_time' = to_char((now() + interval '100 minutes') at time zone tz, 'HH24:MI'), 'dłużej: następni o … ' || j::text);
  perform pg_temp.ok(public.staff_extend(v_id, 9999)->>'error' = 'invalid', 'dłużej: zła wartość');

  -- 7. Spóźnią się
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, source)
  values (v_a, gen_random_uuid(), t6, tstzrange(date_trunc('minute', now()) - interval '20 minutes', date_trunc('minute', now()) + interval '100 minutes'), 5, 'Spóźniony', '+48600000040', 'phone')
  returning id into v_id2;
  perform pg_temp.ok((public.staff_set_eta(v_id2, 30)->>'ok')::boolean and public.staff_mark_no_show(v_id2)->>'error' = 'too_early', 'zapowiedziane spóźnienie: na „nie przyszedł” za wcześnie');
  perform pg_temp.ok(public.staff_set_eta(v_id2, 1000)->>'error' = 'invalid', 'spóźnienie: zła wartość');
  perform pg_temp.ok((public.staff_set_eta(v_id2, null)->>'ok')::boolean and (public.staff_mark_no_show(v_id2)->>'ok')::boolean, 'bez zapowiedzi: 20 min po czasie można');
  perform pg_temp.ok((public.staff_undo_no_show(v_id2)->>'ok')::boolean, 'cofnięcie');

  -- 8. Licznik spóźnień, profil bez e-maila
  select guest_id into v_guest from public.reservations where id = v_id;       -- „Siedzą”: przyszli 25 min po czasie
  delete from public.reservations where restaurant_id = v_a and guest_name in ('Wcześniej', 'Następni');
  update public.reservations set period = tstzrange(now() - interval '3 hours', now() - interval '1 minute'), arrived_at = now() - interval '155 minutes' where id = v_id;
  perform private.record_visits();
  j := public.staff_guest(v_guest);
  perform pg_temp.ok((j->'guest'->>'visits')::int = 1 and (j->'guest'->>'lates')::int = 1 and not (j->'guest' ? 'email'), 'spóźnienie policzone ' || j::text);
  perform pg_temp.ok((select party_size is null and late_min = 25 from public.guest_visits where reservation_id = v_id), 'historia: sama data i minuty spóźnienia');
  perform pg_temp.ok(not exists (select 1 from public.guests where restaurant_id = v_a and email is not null), 'profil gościa bez e-maila');
  perform pg_temp.ok((select guest_retention_months = 12 from public.settings where restaurant_id = v_a), 'domyślnie 12 miesięcy');

  -- 9. Oczekujący
  perform pg_temp.ok((public.staff_waitlist_add(A, d, '19:00', 4, 'Czeka', '+48600000050', 'może być przy barze')->>'ok')::boolean
    and (public.staff_waitlist_add(A, d, null, 2, 'Bez numeru')->>'ok')::boolean, 'dopisani');
  perform pg_temp.ok(public.staff_waitlist_add(A, d - 30, null, 2, 'X')->>'error' = 'invalid' and public.staff_waitlist_add(A, d, '99:00', 2, 'X')->>'error' = 'invalid'
    and public.staff_waitlist_add(A, d, null, 2, ' ')->>'error' = 'invalid' and public.staff_waitlist_add(A, d, null, 2, 'X', '123')->>'error' = 'invalid', 'oczekujący: złe wartości');
  j := public.staff_waitlist(A, d);
  perform pg_temp.ok(jsonb_array_length(j) = 2 and j->0->>'guest_name' = 'Czeka', 'lista po kolei');
  perform pg_temp.as_user(u_b);
  perform pg_temp.ok(public.staff_waitlist_remove((j->0->>'id')::uuid)->>'error' = 'not_found', 'B nie skasuje wpisu A');
  perform pg_temp.as_user(u_staff);
  perform pg_temp.ok((public.staff_waitlist_remove((j->0->>'id')::uuid)->>'ok')::boolean, 'usunięcie z listy');
  perform pg_temp.ok(jsonb_array_length(public.staff_waitlist(A, d)) = 1, 'usunięty z listy');
  update public.waitlist set day = current_date - 3 where restaurant_id = v_a;
  perform private.purge_old_reservations();
  perform pg_temp.ok(not exists (select 1 from public.waitlist where restaurant_id = v_a), 'lista znika po dniu');

  -- 10. Powiadomienie o odwołaniu przez gościa: raz
  j := public.staff_create_reservation(A, gen_random_uuid(), 'phone', d + 1, '19:00', 2, 90, 'Odwoła', '+48600000060', 'odwola@example.com');
  v_tok := j->>'cancel_token';
  perform pg_temp.ok(public.claim_guest_cancel_push(A, v_tok)->>'error' = 'not_found', 'nieodwołana: brak powiadomienia');
  perform public.cancel_reservation_by_token(v_tok);
  perform pg_temp.ok(public.claim_guest_cancel_push(B, v_tok)->>'error' = 'not_found', 'inna restauracja');
  perform pg_temp.ok((public.claim_guest_cancel_push(A, v_tok)->>'ok')::boolean and public.claim_guest_cancel_push(A, v_tok)->>'error' = 'not_found', 'raz');

  -- 11. Usunięcie gościa zabiera też zapytania na jego adres i listę oczekujących
  insert into public.inquiries (restaurant_id, request_id, kind, event_date, party_size, guest_name, guest_phone, guest_email)
  values (v_a, gen_random_uuid(), 'group', d, 20, 'Odwoła', '+48600000099', 'odwola@example.com');
  perform public.staff_waitlist_add(A, d, null, 2, 'Odwoła', '+48600000060');
  perform pg_temp.as_user(u_owner);
  perform pg_temp.ok((public.staff_delete_guest((select id from public.guests where restaurant_id = v_a and phone = '+48600000060'))->>'ok')::boolean, 'usunięcie gościa');
  perform pg_temp.ok(not exists (select 1 from public.inquiries where guest_email = 'odwola@example.com')
    and not exists (select 1 from public.waitlist where guest_phone = '+48600000060'), 'usunięty wszędzie');

  -- 12. Każda potwierdzona rezerwacja ma wpis w zajętości i odwrotnie
  perform pg_temp.ok(not exists (select 1 from public.reservations x where x.status = 'confirmed' and not exists (select 1 from private.table_holds o where o.reservation_id = x.id and o.table_id = x.table_id))
    and not exists (select 1 from private.table_holds o join public.reservations x on x.id = o.reservation_id where x.status <> 'confirmed'), 'zajętość zgodna z rezerwacjami');

  -- 13. Uprawnienia
  perform pg_temp.ok(not has_function_privilege('anon', 'public.staff_update_reservation(uuid, date, text, int, int, smallint[], boolean, timestamptz, timestamptz, int)', 'execute')
    and not has_function_privilege('anon', 'public.staff_waitlist(text, date)', 'execute')
    and not has_function_privilege('authenticated', 'public.claim_notice_mail(text, text)', 'execute')
    and not has_function_privilege('anon', 'public.claim_guest_cancel_push(text, text)', 'execute')
    and has_function_privilege('service_role', 'public.claim_notice_mail(text, text)', 'execute')
    and has_function_privilege('anon', 'public.confirm_attendance_by_token(text)', 'execute')
    and not has_table_privilege('anon', 'public.waitlist', 'select')
    and not has_schema_privilege('anon', 'private', 'usage'), 'kto co może wywołać');

  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
