-- =====================================================================
-- RSaaS — testy migracji 0009 (plan sali: pozycja, kształt, obrót stolików)
--   psql "$RSAAS_DB_URL" -v ON_ERROR_STOP=1 -f rsaas/supabase/tests/floor_plan_0009_test.sql
-- Jedna transakcja zakończona ROLLBACK, niczego nie zostawia. Wynik: „WSZYSTKIE TESTY OK” albo „FAIL: …”.
-- Dwie restauracje (A, B); w A: owner i staff; w B: owner. Próby obejścia: staff zapisuje układ, owner B zapisuje
-- stolik A (przez slug A i przez slug B), obcy zalogowany, niezalogowany, złe wartości, zapis częściowy.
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

insert into public.restaurants (slug, name, address, phone) values
  ('rsaas-test-a', 'Test A', 'ul. Testowa 1, Gdańsk', '500 000 001'),
  ('rsaas-test-b', 'Test B', 'ul. Testowa 2, Gdańsk', '500 000 002');

insert into public.settings (
  restaurant_id, timezone, slot_interval_min, durations_min, default_duration_min, max_party,
  booking_horizon_days, min_lead_min, max_active_per_phone, retention_days, guest_cancel_min_before, rules_text
)
select x.id, 'Europe/Warsaw', 30, '{90,120,150,180}', 120, 6, 60, 60, 5, 30, 120, ''
from public.restaurants x where x.slug in ('rsaas-test-a', 'rsaas-test-b');

insert into public.dining_tables (restaurant_id, label, seats, min_party, sort)
select id, 'a-2', 2, 1, 1 from public.restaurants where slug = 'rsaas-test-a'
union all
select id, 'a-6', 6, 3, 2 from public.restaurants where slug = 'rsaas-test-a'
union all
select id, 'b-2', 2, 1, 1 from public.restaurants where slug = 'rsaas-test-b';

do $$
declare
  A         constant text := 'rsaas-test-a';
  B         constant text := 'rsaas-test-b';
  v_a       uuid := (select id from public.restaurants where slug = 'rsaas-test-a');
  v_a2      smallint := (select id from public.dining_tables where label = 'a-2');
  v_a6      smallint := (select id from public.dining_tables where label = 'a-6');
  v_b2      smallint := (select id from public.dining_tables where label = 'b-2');
  v_own_a   uuid := gen_random_uuid();
  v_stf_a   uuid := gen_random_uuid();
  v_own_b   uuid := gen_random_uuid();
  v_out     uuid := gen_random_uuid();
  v_res     jsonb;
  v_b_before jsonb;
  v_a_before jsonb;
  v_t       public.dining_tables;
begin
  insert into auth.users (id) values (v_own_a), (v_stf_a), (v_own_b), (v_out);
  insert into public.staff (user_id, restaurant_id, role) values
    (v_own_a, v_a, 'owner'), (v_own_b, (select id from public.restaurants where slug = B), 'owner');
  insert into public.staff (user_id, restaurant_id, role) values (v_stf_a, v_a, 'staff');

  -- ------------------------------------------------------------------
  -- 1. Domyślne wartości i widoczność w staff_config
  -- ------------------------------------------------------------------
  select * into v_t from public.dining_tables where id = v_a2;
  perform pg_temp.ok(v_t.pos_x is null and v_t.pos_y is null and v_t.shape = 'square' and v_t.rotation = 0,
    'nowy stolik: bez pozycji, kwadrat, obrót 0');
  perform pg_temp.as_user(v_stf_a);
  perform pg_temp.ok((public.staff_config(A)->'tables'->0) ?& array['pos_x', 'pos_y', 'shape', 'rotation'],
    'staff_config zwraca pozycję, kształt i obrót stolików (także staff)');

  -- ------------------------------------------------------------------
  -- 2. Zapis przez ownera: jedno i wiele stolików, brak kluczy = bez zmiany
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_own_a);
  v_res := public.staff_set_table_layout(A, jsonb_build_array(
    jsonb_build_object('id', v_a2, 'x', 12.345, 'y', 80, 'shape', 'round', 'rotation', 45),
    jsonb_build_object('id', v_a6, 'x', 50, 'y', 50, 'shape', 'rect', 'rotation', 90)));
  perform pg_temp.ok((v_res->>'ok')::boolean, 'owner A zapisuje układ: ' || v_res::text);
  perform pg_temp.ok(jsonb_array_length(v_res->'tables') = 2, 'odpowiedź: stoliki restauracji A');
  select * into v_t from public.dining_tables where id = v_a2;
  perform pg_temp.ok(v_t.pos_x = 12.35 and v_t.pos_y = 80 and v_t.shape = 'round' and v_t.rotation = 45, 'a-2 zapisany (pozycja zaokrąglona do 0,01)');
  select * into v_t from public.dining_tables where id = v_a6;
  perform pg_temp.ok(v_t.pos_x = 50 and v_t.shape = 'rect' and v_t.rotation = 90, 'a-6 zapisany');

  v_res := public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'rotation', 135)));
  perform pg_temp.ok((v_res->>'ok')::boolean, 'sam obrót');
  select * into v_t from public.dining_tables where id = v_a2;
  perform pg_temp.ok(v_t.pos_x = 12.35 and v_t.shape = 'round' and v_t.rotation = 135, 'brak kluczy = reszta bez zmiany');

  v_res := public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', null, 'y', null)));
  perform pg_temp.ok((v_res->>'ok')::boolean, 'zdjęcie pozycji (null, null)');
  select * into v_t from public.dining_tables where id = v_a2;
  perform pg_temp.ok(v_t.pos_x is null and v_t.pos_y is null, 'stolik wrócił do „bez pozycji”');

  perform pg_temp.ok((public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', 0, 'y', 100)))->>'ok')::boolean,
    'brzegi 0 i 100 dozwolone');

  -- ------------------------------------------------------------------
  -- 3. Uprawnienia
  -- ------------------------------------------------------------------
  select jsonb_agg(to_jsonb(t) order by id) into v_b_before from public.dining_tables t where restaurant_id = (select id from public.restaurants where slug = B);
  select jsonb_agg(to_jsonb(t) order by id) into v_a_before from public.dining_tables t where restaurant_id = v_a;

  perform pg_temp.as_user(v_stf_a);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_set_table_layout(%L, %L::jsonb)', A, '[{"id": 1, "x": 1, "y": 1}]')) = 'owner_only',
    'staff (bez roli owner) nie zmienia układu → owner_only');

  perform pg_temp.as_user(v_own_b);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_set_table_layout(%L, %L::jsonb)', A, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', 1, 'y', 1))::text)) = 'forbidden',
    'owner B: układ restauracji A (slug A) → forbidden');
  perform pg_temp.ok(public.staff_set_table_layout(B, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', 1, 'y', 1)))->>'error' = 'not_found',
    'owner B: stolik A przez slug B → not_found');
  perform pg_temp.ok(public.staff_set_table_layout(B, jsonb_build_array(jsonb_build_object('id', v_b2, 'x', 1, 'y', 1), jsonb_build_object('id', v_a2, 'x', 2, 'y', 2)))->>'error' = 'not_found',
    'owner B: własny + cudzy stolik naraz → not_found');
  perform pg_temp.ok((select pos_x is null from public.dining_tables where id = v_b2), 'nic nie zapisano z odrzuconej paczki (także własny stolik B)');

  perform pg_temp.as_user(v_out);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_set_table_layout(%L, %L::jsonb)', A, '[{"id": 1, "x": 1, "y": 1}]')) = 'forbidden', 'obcy zalogowany → forbidden');
  perform pg_temp.as_user(null);
  perform pg_temp.ok(pg_temp.err(format('select public.staff_set_table_layout(%L, %L::jsonb)', A, '[{"id": 1, "x": 1, "y": 1}]')) = 'forbidden', 'niezalogowany → forbidden');
  perform pg_temp.ok(pg_temp.err(format('select public.staff_set_table_layout(%L, %L::jsonb)', 'nie-ma-takiej', '[]')) = 'forbidden', 'nieistniejąca restauracja → forbidden');

  -- ------------------------------------------------------------------
  -- 4. Złe wartości odrzucone, zapis wszystko albo nic
  -- ------------------------------------------------------------------
  perform pg_temp.as_user(v_own_a);
  perform pg_temp.ok(public.staff_set_table_layout(A, '[]'::jsonb)->>'error' = 'invalid', 'pusta lista');
  perform pg_temp.ok(public.staff_set_table_layout(A, '{}'::jsonb)->>'error' = 'invalid', 'nie lista');
  perform pg_temp.ok(public.staff_set_table_layout(A, null)->>'error' = 'invalid', 'null zamiast listy');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('x', 1, 'y', 1)))->>'error' = 'invalid', 'brak id');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', 'abc', 'x', 1, 'y', 1)))->>'error' = 'invalid', 'id nie jest liczbą');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2 + 0.5, 'x', 1, 'y', 1)))->>'error' = 'invalid', 'id ułamkowe');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', 1, 'y', 1), jsonb_build_object('id', v_a2, 'x', 2, 'y', 2)))->>'error' = 'invalid', 'ten sam stolik dwa razy');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', -0.1, 'y', 1)))->>'error' = 'invalid', 'x poniżej 0');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', 1, 'y', 100.1)))->>'error' = 'invalid', 'y powyżej 100');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', '5', 'y', 1)))->>'error' = 'invalid', 'x jako tekst');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', 5)))->>'error' = 'invalid', 'x bez y');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', null, 'y', 5)))->>'error' = 'invalid', 'x null, y liczba');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'shape', 'triangle')))->>'error' = 'invalid', 'zły kształt');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'shape', 5)))->>'error' = 'invalid', 'kształt nie jest tekstem');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'rotation', 360)))->>'error' = 'invalid', 'obrót 360');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'rotation', -45)))->>'error' = 'invalid', 'obrót ujemny');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'rotation', 22.5)))->>'error' = 'invalid', 'obrót ułamkowy');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'rotation', '45')))->>'error' = 'invalid', 'obrót jako tekst');
  perform pg_temp.ok(public.staff_set_table_layout(A, (select jsonb_agg(jsonb_build_object('id', 1)) from generate_series(1, 61)))->>'error' = 'invalid', 'więcej niż 60 pozycji');
  perform pg_temp.ok(public.staff_set_table_layout(A, jsonb_build_array(jsonb_build_object('id', v_a2, 'x', 7, 'y', 7), jsonb_build_object('id', v_a6, 'rotation', 999)))->>'error' = 'invalid', 'paczka z jednym złym → odrzucona w całości');
  perform pg_temp.ok((select jsonb_agg(to_jsonb(t) order by id) from public.dining_tables t where restaurant_id = v_a) = v_a_before, 'po odrzuconych próbach stoliki A bez zmian');
  perform pg_temp.ok((select jsonb_agg(to_jsonb(t) order by id) from public.dining_tables t where restaurant_id = (select id from public.restaurants where slug = B)) = v_b_before, 'stoliki B bez zmian');

  -- ------------------------------------------------------------------
  -- 5. Ograniczenia w tabeli (ostatnia linia obrony) i brak zapisu z API
  -- ------------------------------------------------------------------
  perform pg_temp.ok(pg_temp.err(format('update public.dining_tables set pos_y = null where id = %s', v_a6 )) like '%pos_both_or_none%', 'tabela: pos_y bez pos_x odrzucone');
  perform pg_temp.ok(pg_temp.err(format('update public.dining_tables set shape = ''oval'' where id = %s', v_a6)) like '%shape_check%', 'tabela: zły kształt odrzucony');
  perform pg_temp.ok(pg_temp.err(format('update public.dining_tables set rotation = 400 where id = %s', v_a6)) like '%rotation_check%', 'tabela: zły obrót odrzucony');
  perform pg_temp.ok(not has_function_privilege('anon', 'public.staff_set_table_layout(text, jsonb)', 'execute'), 'anon nie wykona staff_set_table_layout');
  perform pg_temp.ok(has_function_privilege('authenticated', 'public.staff_set_table_layout(text, jsonb)', 'execute'), 'authenticated może (rolę sprawdza funkcja)');
  perform pg_temp.ok(not has_table_privilege('authenticated', 'public.dining_tables', 'update'), 'authenticated nie pisze do dining_tables bezpośrednio');

  perform pg_temp.as_user(null);
  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
