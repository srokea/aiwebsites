-- RSaaS — test izolacji: obsługa (właściciel) restauracji A próbuje każdej funkcji panelu na danych B.
-- Lista funkcji idzie z bazy: nowa funkcja staff_* bez wpisu tutaj = test nie przechodzi. Nic nie zostawia (rollback).
begin;
do $$
declare
  a uuid; b uuid; ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid();
  tb smallint; rb uuid; gb uuid; cb uuid; ib uuid; wb uuid; ob uuid; d date := current_date + 7;
  calls text[]; c text; v_res text; v_state text; v_before text; v_after text; f text; n int; t text;
begin
  insert into auth.users (id) values (ua), (ub);
  insert into public.restaurants (slug, name) values ('izo-a', 'A') returning id into a;
  insert into public.restaurants (slug, name, notify_email) values ('izo-b', 'B', 'b@example.com') returning id into b;
  insert into public.settings (restaurant_id, max_party) values (a, 2), (b, 2);
  insert into public.opening_hours select x, w, 0, 1440 from unnest(array[a, b]) x, generate_series(1, 7) w;
  insert into public.dining_tables (restaurant_id, label, seats) values (a, '1', 4);
  insert into public.dining_tables (restaurant_id, label, seats) values (b, '1', 4) returning id into tb;
  insert into public.staff (user_id, restaurant_id, role) values (ua, a, 'owner'), (ub, b, 'owner');
  insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, guest_email)
    values (b, gen_random_uuid(), tb, tstzrange(now() - interval '1 hour', now() + interval '1 hour', '[)'), 2, 'Tajny Gość', '+48600999888', 'tajny@example.com')
    returning id, guest_id into rb, gb;
  insert into public.closures (restaurant_id, period, reason) values (b, tstzrange(now() + interval '20 days', now() + interval '21 days', '[)'), 'Tajny Gość') returning id into cb;
  insert into public.inquiries (restaurant_id, request_id, kind, event_date, party_size, guest_name, guest_phone, guest_email)
    values (b, gen_random_uuid(), 'group', d, 20, 'Tajny Gość', '+48600999888', 'tajny@example.com') returning id into ib;
  insert into public.waitlist (restaurant_id, day, party_size, guest_name) values (b, d, 2, 'Tajny Gość') returning id into wb;
  ob := gen_random_uuid();

  calls := array[
    format('staff_config(%L)', 'izo-b'), format('staff_reservations(%L, %L)', 'izo-b', current_date),
    format('staff_create_reservation(%L, gen_random_uuid(), %L, %L, %L, 2, 120, %L, %L)', 'izo-b', 'phone', d, '18:00', 'X', '+48600111222'),
    format('staff_update_reservation(%L, %L, %L, 2, 120)', rb, d, '18:00'),
    format('staff_cancel_reservation(%L, true)', rb), format('cancel_reservation(%L)', rb), format('staff_restore_reservation(%L)', rb),
    format('staff_mark_left(%L)', rb), format('staff_extend(%L, 30)', rb), format('staff_set_eta(%L, 30)', rb),
    format('staff_mark_no_show(%L)', rb), format('staff_undo_no_show(%L)', rb), format('staff_mark_arrived(%L)', rb),
    format('staff_create_closure(%L, %L)', 'izo-b', d), format('staff_closures(%L)', 'izo-b'), format('staff_delete_closure(%L)', cb),
    format('staff_guests(%L)', 'izo-b'), format('staff_guest(%L)', gb), format('staff_update_guest_note(%L, %L)', gb, 'x'), format('staff_delete_guest(%L)', gb),
    format('staff_inquiries(%L)', 'izo-b'), format('staff_set_inquiry_status(%L, %L)', ib, 'handled'),
    format('staff_waitlist(%L, %L)', 'izo-b', d), format('staff_waitlist_add(%L, %L, null, 2, %L)', 'izo-b', d, 'X'), format('staff_waitlist_remove(%L)', wb),
    format('staff_get_settings(%L)', 'izo-b'), format('staff_update_settings(%L, %L)', 'izo-b', '{"soon_min":30}'),
    format('staff_set_opening_hours(%L, %L)', 'izo-b', '[]'), format('staff_add_table(%L, %L, 4)', 'izo-b', '9'),
    format('staff_update_table(%L, %s::smallint, 5)', 'izo-b', tb), format('staff_update_table(%L, %s::smallint, 5)', 'izo-a', tb),
    format('staff_set_table_layout(%L, %L)', 'izo-b', '[]'), format('staff_stats(%L, %L, %L)', 'izo-b', current_date - 7, current_date),
    format('staff_push_subscribe(%L, %L, %L, %L)', 'izo-b', 'https://push.example/x', repeat('A', 87), repeat('A', 22)),
    format('staff_push_unsubscribe(%L, %L)', 'izo-b', 'https://push.example/x')];
  if to_regprocedure('public.staff_orders(text, date)') is not null then
    calls := calls || array[format('staff_orders(%L)', 'izo-b'), format('staff_set_order_status(%L, %L)', ob, 'accepted')];
  end if;
  if to_regprocedure('public.staff_set_soon_min(text, int)') is not null then
    calls := calls || format('staff_set_soon_min(%L, 30)', 'izo-b');
  end if;

  for f in select distinct p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'staff\_%' or p.proname = 'cancel_reservation')
  loop
    if not exists (select 1 from unnest(calls) x where x like replace(f, '_', '\_') || '(%') then
      raise exception 'funkcja % nie ma próby izolacji: dopisz ją tutaj', f;
    end if;
  end loop;

  select md5(string_agg(x, '|')) into v_before from (
    select r::text x from public.reservations r where restaurant_id = b union all select s::text from public.settings s where restaurant_id = b
    union all select q::text from public.dining_tables q where restaurant_id = b union all select g::text from public.guests g where restaurant_id = b
    union all select i::text from public.inquiries i where restaurant_id = b union all select w::text from public.waitlist w where restaurant_id = b
    union all select k::text from public.closures k where restaurant_id = b union all select h::text from public.opening_hours h where restaurant_id = b order by 1) z;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', ua)::text, true);
  execute 'set local role authenticated';
  foreach c in array calls loop
    v_res := null; v_state := null;
    begin
      execute format('select string_agg(q::text, %L) from public.%s q', '|', c) into v_res;
    exception when others then v_state := sqlstate;
    end;
    if v_state is not null and v_state <> '42501' then raise exception '% → nieoczekiwany błąd %', c, v_state; end if;
    if v_res like '%Tajny%' or v_res like '%600999888%' then raise exception 'WYCIEK: % → %', c, v_res; end if;
    if v_state is null and coalesce(v_res, '') !~ 'not_found|not_confirmed|forbidden' then raise exception 'A wykonało % → %', c, v_res; end if;
  end loop;
  -- bezpośrednio z tabel
  foreach t in array array['reservations', 'inquiries', 'waitlist', 'push_subscriptions'] loop
    execute format('select count(id) from public.%I where restaurant_id = %L', t, b) into n;
    if n <> 0 then raise exception 'A czyta % wierszy B z %', n, t; end if;
  end loop;
  execute 'reset role';

  select md5(string_agg(x, '|')) into v_after from (
    select r::text x from public.reservations r where restaurant_id = b union all select s::text from public.settings s where restaurant_id = b
    union all select q::text from public.dining_tables q where restaurant_id = b union all select g::text from public.guests g where restaurant_id = b
    union all select i::text from public.inquiries i where restaurant_id = b union all select w::text from public.waitlist w where restaurant_id = b
    union all select k::text from public.closures k where restaurant_id = b union all select h::text from public.opening_hours h where restaurant_id = b order by 1) z;
  if v_before is distinct from v_after then raise exception 'dane B się zmieniły'; end if;

  -- gość bez konta: żadnej tabeli, żadnej funkcji panelu
  select string_agg(p.proname, ', ') into f from pg_proc p
   where p.pronamespace = 'public'::regnamespace and (p.proname like 'staff\_%' or p.proname like 'claim\_%' or p.proname like 'release\_%')
     and has_function_privilege('anon', p.oid, 'execute');
  if f is not null then raise exception 'anon może wywołać: %', f; end if;
  select string_agg(k.relname, ', ') into f from pg_class k
   where k.relnamespace = 'public'::regnamespace and k.relkind = 'r' and (has_table_privilege('anon', k.oid, 'select') or not k.relrowsecurity);
  if f is not null then raise exception 'anon czyta albo brak RLS: %', f; end if;

  -- odebrany dostęp działa od razu
  delete from public.staff where user_id = ub;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ub)::text, true);
  execute 'set local role authenticated';
  select count(id) into n from public.reservations;
  if n <> 0 then raise exception 'zwolniony pracownik dalej widzi rezerwacje'; end if;
  execute 'reset role';
  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;
rollback;
