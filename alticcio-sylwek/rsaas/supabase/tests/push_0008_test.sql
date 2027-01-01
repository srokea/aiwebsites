-- =====================================================================
-- RSaaS — testy migracji 0008 (subskrypcje push obsługi)
--   psql "$RSAAS_DB_URL" -v ON_ERROR_STOP=1 -f rsaas/supabase/tests/push_0008_test.sql
-- Jedna transakcja zakończona ROLLBACK, niczego nie zostawia. Wynik: „WSZYSTKIE TESTY OK” albo „FAIL: …”.
-- Dwie restauracje (A, B): w A owner i staff, w B owner. Sprawdza: izolację (nikt nie widzi ani nie kasuje
-- cudzych subskrypcji, w tym przez API tabeli), przejęcie endpointu bez kluczy, walidację, limit urządzeń,
-- kaskadę przy odebraniu dostępu i usunięciu konta, raport serwera (404/410), brak dostępu anon i staff do RPC serwera.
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

-- Poprawny klucz: 87 / 22 znaki base64url, różne dla różnych n.
create function pg_temp.p256(n int) returns text language sql as $$ select 'B' || repeat(chr(64 + n), 86) $$;
create function pg_temp.authk(n int) returns text language sql as $$ select repeat(chr(64 + n), 22) $$;

insert into public.restaurants (slug, name, address, phone) values
  ('rsaas-test-a', 'Test A', 'ul. Testowa 1, Gdańsk', '500 000 001'),
  ('rsaas-test-b', 'Test B', 'ul. Testowa 2, Gdańsk', '500 000 002');

do $$
declare
  A constant text := 'rsaas-test-a';
  B constant text := 'rsaas-test-b';
  v_a uuid := (select id from public.restaurants where slug = 'rsaas-test-a');
  v_b uuid := (select id from public.restaurants where slug = 'rsaas-test-b');
  v_own_a uuid := gen_random_uuid();
  v_stf_a uuid := gen_random_uuid();
  v_own_b uuid := gen_random_uuid();
  v_out   uuid := gen_random_uuid();
  v_res   jsonb;
  v_n     int;
  v_msg   text;
  v_json  jsonb;
  ep1 constant text := 'https://push.example.test/send/own-a-1';
  ep2 constant text := 'https://push.example.test/send/stf-a-1';
  ep3 constant text := 'https://push.example.test/send/own-b-1';
begin
  insert into auth.users (id) values (v_own_a), (v_stf_a), (v_own_b), (v_out);
  insert into public.staff (user_id, restaurant_id, role) values
    (v_own_a, v_a, 'owner'), (v_stf_a, v_a, 'staff'), (v_own_b, v_b, 'owner');

  -- ------------------------------------------------------------------
  -- 1. Subskrypcja: owner i staff mogą włączyć u siebie; obcy i niezalogowany nie
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_own_a);
  v_res := public.staff_push_subscribe(A, ep1, pg_temp.p256(1), pg_temp.authk(1), 'Mozilla/5.0 (Android)');
  perform pg_temp.ok(v_res->>'ok' = 'true', 'owner A włącza powiadomienia');
  perform pg_temp.as_user(v_stf_a);
  v_res := public.staff_push_subscribe(A, ep2, pg_temp.p256(2), pg_temp.authk(2), null);
  perform pg_temp.ok(v_res->>'ok' = 'true', 'staff A włącza powiadomienia');
  perform pg_temp.as_user(v_own_b);
  v_res := public.staff_push_subscribe(B, ep3, pg_temp.p256(3), pg_temp.authk(3), null);
  perform pg_temp.ok(v_res->>'ok' = 'true', 'owner B włącza powiadomienia');

  perform pg_temp.as_user(v_out);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_push_subscribe(%L, %L, %L, %L)', A, 'https://push.example.test/x', pg_temp.p256(4), pg_temp.authk(4))) like '%forbidden%',
    'obcy (bez dostępu do A) nie włączy powiadomień w A');
  perform pg_temp.as_user(v_own_b);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_push_subscribe(%L, %L, %L, %L)', A, 'https://push.example.test/x', pg_temp.p256(4), pg_temp.authk(4))) like '%forbidden%',
    'owner B nie włączy powiadomień w A');
  perform pg_temp.as_user(null);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_push_subscribe(%L, %L, %L, %L)', A, 'https://push.example.test/x', pg_temp.p256(4), pg_temp.authk(4))) like '%forbidden%',
    'niezalogowany nie włączy powiadomień');

  -- ------------------------------------------------------------------
  -- 2. Izolacja odczytu i kasowania (RLS) — tak jak widzi to klient API
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_own_a);
  execute 'set local role authenticated';
  select count(*) into v_n from public.push_subscriptions;
  perform pg_temp.ok(v_n = 1, 'owner A widzi tylko swoją subskrypcję (1), widzi ' || v_n);
  perform pg_temp.ok((select endpoint from public.push_subscriptions) = ep1, 'owner A widzi swój endpoint');
  -- Kolumny z kluczami są dla przeglądarki niedostępne.
  perform pg_temp.ok(pg_temp.err('select p256dh from public.push_subscriptions') like '%permission denied%', 'p256dh niedostępne dla authenticated');
  perform pg_temp.ok(pg_temp.err('select auth_secret from public.push_subscriptions') like '%permission denied%', 'auth_secret niedostępne dla authenticated');
  perform pg_temp.ok(pg_temp.err('select * from public.push_subscriptions') like '%permission denied%', 'select * odrzucone (klucze)');
  -- Cudzy wiersz: delete nie trafia, nic nie znika.
  delete from public.push_subscriptions where endpoint = ep2;
  delete from public.push_subscriptions where endpoint = ep3;
  -- Zapis bezpośrednio do tabeli odrzucony.
  perform pg_temp.ok(pg_temp.err(format('insert into public.push_subscriptions (restaurant_id, user_id, endpoint, p256dh, auth_secret) values (%L, %L, %L, %L, %L)',
      v_a, v_own_a, 'https://push.example.test/direct', pg_temp.p256(5), pg_temp.authk(5))) like '%permission denied%', 'insert z API tabeli odrzucony');
  perform pg_temp.ok(pg_temp.err(format('update public.push_subscriptions set user_id = %L', v_stf_a)) like '%permission denied%', 'update z API tabeli odrzucony');
  execute 'reset role';
  select count(*) into v_n from public.push_subscriptions where endpoint in (ep1, ep2, ep3);
  perform pg_temp.ok(v_n = 3, 'cudze subskrypcje po próbie kasowania nietknięte (3), jest ' || v_n);

  execute 'set local role anon';
  perform pg_temp.ok(pg_temp.err('select count(*) from public.push_subscriptions') like '%permission denied%', 'anon nie czyta tabeli');
  execute 'reset role';

  perform pg_temp.as_user(v_stf_a);
  execute 'set local role authenticated';
  select count(*) into v_n from public.push_subscriptions;
  perform pg_temp.ok(v_n = 1 and (select endpoint from public.push_subscriptions) = ep2, 'staff A widzi tylko własną subskrypcję');
  execute 'reset role';

  -- ------------------------------------------------------------------
  -- 3. Wyłączenie: tylko własny endpoint
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_own_b);
  perform public.staff_push_unsubscribe(B, ep1);   -- endpoint A w B: nic
  perform pg_temp.ok((select count(*) from public.push_subscriptions where endpoint = ep1) = 1, 'owner B nie wyłączy endpointu owner A (też podając slug B)');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_push_unsubscribe(%L, %L)', A, ep1)) like '%forbidden%', 'owner B nie wywoła unsubscribe w A');
  perform pg_temp.as_user(v_stf_a);
  perform public.staff_push_unsubscribe(A, ep1);   -- cudzy endpoint (owner A) w tej samej restauracji
  perform pg_temp.ok((select count(*) from public.push_subscriptions where endpoint = ep1) = 1, 'staff A nie wyłączy endpointu owner A');
  perform public.staff_push_unsubscribe(A, ep2);
  perform pg_temp.ok((select count(*) from public.push_subscriptions where endpoint = ep2) = 0, 'staff A wyłącza własny endpoint');
  v_res := public.staff_push_unsubscribe(A, ep2);
  perform pg_temp.ok(v_res->>'ok' = 'true', 'wyłączenie jest idempotentne');

  -- ------------------------------------------------------------------
  -- 4. Ponowne włączenie (synchronizacja przy starcie) i przejęcie endpointu
  -- ------------------------------------------------------------------
  v_res := public.staff_push_subscribe(A, ep2, pg_temp.p256(2), pg_temp.authk(2), null);
  perform pg_temp.ok(v_res->>'ok' = 'true', 'staff A włącza ponownie');
  v_res := public.staff_push_subscribe(A, ep2, pg_temp.p256(2), pg_temp.authk(2), null);
  perform pg_temp.ok(v_res->>'ok' = 'true' and (select count(*) from public.push_subscriptions where endpoint = ep2) = 1, 'ponowne włączenie nie dubluje wiersza');

  -- Obcy zna endpoint, ale nie klucze: nie przejmie.
  perform pg_temp.as_user(v_own_b);
  v_res := public.staff_push_subscribe(B, ep2, pg_temp.p256(9), pg_temp.authk(9), null);
  perform pg_temp.ok(v_res->>'error' = 'conflict', 'cudzy endpoint z innymi kluczami → conflict');
  perform pg_temp.ok((select user_id from public.push_subscriptions where endpoint = ep2) = v_stf_a, 'endpoint dalej należy do staff A');
  -- Ten sam telefon, inna osoba (zna klucze, bo to to samo urządzenie): przechodzi na nowego.
  perform pg_temp.as_user(v_own_a);
  v_res := public.staff_push_subscribe(A, ep2, pg_temp.p256(2), pg_temp.authk(2), null);
  perform pg_temp.ok(v_res->>'ok' = 'true' and (select user_id from public.push_subscriptions where endpoint = ep2) = v_own_a,
    'ten sam telefon po zalogowaniu innej osoby przechodzi na nią');
  -- Endpoint z A nie przejdzie do B nawet z kluczami, jeśli nowa osoba nie jest w A… ale jest w B: przechodzi i wtedy A go traci.
  perform pg_temp.as_user(v_own_b);
  v_res := public.staff_push_subscribe(B, ep2, pg_temp.p256(2), pg_temp.authk(2), null);
  perform pg_temp.ok(v_res->>'ok' = 'true' and (select restaurant_id from public.push_subscriptions where endpoint = ep2) = v_b,
    'urządzenie z kluczami przechodzi do drugiej restauracji, a nie jest w obu naraz');
  perform pg_temp.ok((select count(*) from public.push_subscriptions where endpoint = ep2) = 1, 'endpoint zawsze w jednym miejscu');
  delete from public.push_subscriptions where endpoint = ep2;

  -- ------------------------------------------------------------------
  -- 5. Walidacja danych
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_own_a);
  perform pg_temp.ok(public.staff_push_subscribe(A, 'http://push.example.test/x', pg_temp.p256(1), pg_temp.authk(1))->>'error' = 'invalid', 'endpoint bez https odrzucony');
  perform pg_temp.ok(public.staff_push_subscribe(A, 'https://push.example.test/x y', pg_temp.p256(1), pg_temp.authk(1))->>'error' = 'invalid', 'endpoint ze spacją odrzucony');
  perform pg_temp.ok(public.staff_push_subscribe(A, 'https://push.example.test/' || repeat('a', 2100), pg_temp.p256(1), pg_temp.authk(1))->>'error' = 'invalid', 'zbyt długi endpoint odrzucony');
  perform pg_temp.ok(public.staff_push_subscribe(A, 'https://push.example.test/x', 'krotki', pg_temp.authk(1))->>'error' = 'invalid', 'zły p256dh odrzucony');
  perform pg_temp.ok(public.staff_push_subscribe(A, 'https://push.example.test/x', pg_temp.p256(1), 'za?')->>'error' = 'invalid', 'zły auth odrzucony');
  perform pg_temp.ok(public.staff_push_subscribe(A, null, pg_temp.p256(1), pg_temp.authk(1))->>'error' = 'invalid', 'null endpoint odrzucony');
  perform public.staff_push_subscribe(A, 'https://push.example.test/ua', pg_temp.p256(1), pg_temp.authk(1), repeat('x', 500) || chr(7));
  perform pg_temp.ok((select length(user_agent) from public.push_subscriptions where endpoint = 'https://push.example.test/ua') = 120, 'User-Agent skrócony do 120 znaków');
  delete from public.push_subscriptions where endpoint = 'https://push.example.test/ua';

  -- ------------------------------------------------------------------
  -- 6. Limit 10 urządzeń na osobę w restauracji (najstarsze wypadają)
  -- ------------------------------------------------------------------
  for i in 1..12 loop
    perform public.staff_push_subscribe(A, 'https://push.example.test/dev/' || i, pg_temp.p256(10), pg_temp.authk(10));
    -- created_at = now() jest stałe w transakcji; rozsuwamy, żeby „najstarsze” było jednoznaczne
    update public.push_subscriptions set created_at = now() - make_interval(mins => 100 - i) where endpoint = 'https://push.example.test/dev/' || i;
  end loop;
  select count(*) into v_n from public.push_subscriptions where user_id = v_own_a and restaurant_id = v_a;
  perform pg_temp.ok(v_n = 10, 'max 10 urządzeń na osobę, jest ' || v_n);
  delete from public.push_subscriptions where user_id = v_own_a and restaurant_id = v_a and endpoint like '%/dev/%';
  perform public.staff_push_subscribe(A, ep1, pg_temp.p256(1), pg_temp.authk(1));

  -- ------------------------------------------------------------------
  -- 7. RPC serwera: tylko service_role; zawężone do restauracji
  -- ------------------------------------------------------------------
  execute 'set local role authenticated';
  perform pg_temp.ok(pg_temp.err(format('select public.push_targets(%L)', A)) like '%permission denied%', 'push_targets niedostępne dla obsługi');
  perform pg_temp.ok(pg_temp.err(format('select public.push_report(%L, %L::text[], %L::text[])', A, '{}', '{}')) like '%permission denied%', 'push_report niedostępne dla obsługi');
  execute 'reset role';
  execute 'set local role anon';
  perform pg_temp.ok(pg_temp.err(format('select public.push_targets(%L)', A)) like '%permission denied%', 'push_targets niedostępne dla anon');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_push_subscribe(%L, %L, %L, %L)', A, 'https://push.example.test/x', pg_temp.p256(1), pg_temp.authk(1))) like '%permission denied%', 'staff_push_subscribe niedostępne dla anon');
  execute 'reset role';

  execute 'set local role service_role';
  v_json := public.push_targets(A);
  execute 'reset role';
  perform pg_temp.ok(jsonb_array_length(v_json) = 1 and v_json->0->>'endpoint' = ep1, 'push_targets(A): tylko urządzenia A');
  perform pg_temp.ok(v_json->0->>'p256dh' = pg_temp.p256(1) and v_json->0->>'auth' = pg_temp.authk(1), 'push_targets oddaje klucze serwerowi');
  perform pg_temp.ok(jsonb_array_length(public.push_targets('nie-ma-takiej')) = 0, 'nieznany slug → pusta lista');

  -- raport: A zgłasza OK dla ep1 oraz „wygasły” ep3 (to urządzenie B) — B nie może stracić subskrypcji
  perform public.push_report(A, array[ep1], array[ep3]);
  perform pg_temp.ok((select last_ok_at from public.push_subscriptions where endpoint = ep1) is not null, 'push_report: last_ok_at ustawione');
  perform pg_temp.ok((select count(*) from public.push_subscriptions where endpoint = ep3) = 1, 'raport strony A nie kasuje urządzenia B');
  v_res := public.push_report(B, array[]::text[], array[ep3]);
  perform pg_temp.ok((v_res->>'removed')::int = 1 and (select count(*) from public.push_subscriptions where endpoint = ep3) = 0, 'push_report: 410 usuwa subskrypcję');
  perform pg_temp.ok(public.push_report('nie-ma-takiej', null, null)->>'error' = 'not_found', 'push_report: zły slug');

  -- ------------------------------------------------------------------
  -- 8. Kaskady: odebranie dostępu i usunięcie konta
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_stf_a);
  perform public.staff_push_subscribe(A, ep2, pg_temp.p256(2), pg_temp.authk(2));
  perform pg_temp.as_user(v_own_a);
  perform pg_temp.ok((select count(*) from public.push_subscriptions where restaurant_id = v_a) = 2, 'przed kaskadą: 2 urządzenia w A');
  delete from public.staff where user_id = v_stf_a and restaurant_id = v_a;
  perform pg_temp.ok((select count(*) from public.push_subscriptions where endpoint = ep2) = 0, 'odebranie dostępu kasuje subskrypcje tej osoby');
  perform pg_temp.ok((select count(*) from public.push_subscriptions where endpoint = ep1) = 1, 'subskrypcje innych osób zostają');
  delete from auth.users where id = v_own_a;
  perform pg_temp.ok((select count(*) from public.push_subscriptions where endpoint = ep1) = 0, 'usunięcie konta kasuje subskrypcje');

  perform set_config('request.jwt.claims', '', true);
  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
