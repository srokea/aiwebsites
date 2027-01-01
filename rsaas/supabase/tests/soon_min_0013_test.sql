-- RSaaS — test migracji 0013 (soon_min). Jedna transakcja z ROLLBACK, niczego nie zostawia.
begin;

create function pg_temp.ok(p_cond boolean, p_msg text) returns void
language plpgsql as $$
begin
  if p_cond is distinct from true then raise exception 'FAIL: %', p_msg; end if;
end;
$$;

create function pg_temp.as_user(p_user uuid) returns void
language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
$$;

do $$
declare
  v_a uuid; v_b uuid; v_owner uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_err text; j jsonb; v text;
begin
  insert into public.restaurants (slug, name) values ('soon-test-a', 'A') returning id into v_a;
  insert into public.restaurants (slug, name) values ('soon-test-b', 'B') returning id into v_b;
  insert into public.settings (restaurant_id) values (v_a), (v_b);
  insert into auth.users (id, email) values (v_owner, 'soon-owner@example.com'), (v_staff, 'soon-staff@example.com');
  insert into public.staff (user_id, restaurant_id, role) values (v_owner, v_a, 'owner'), (v_staff, v_a, 'staff');

  perform pg_temp.as_user(v_owner);
  perform pg_temp.ok((public.staff_config('soon-test-a') -> 'settings' ->> 'soon_min')::int = 90, 'domyślnie 90');
  j := public.staff_update_settings('soon-test-a', '{"soon_min": 45}');
  perform pg_temp.ok((j ->> 'ok')::boolean and (j -> 'settings' ->> 'soon_min')::int = 45, 'zapis 45');
  perform pg_temp.ok((public.staff_config('soon-test-a') -> 'settings' ->> 'soon_min')::int = 45, 'panel czyta 45');
  perform pg_temp.ok((public.staff_update_settings('soon-test-a', '{"noshow_grace_min": 20}') -> 'settings' ->> 'soon_min')::int = 45, 'inna zmiana nie rusza soon_min');
  foreach v in array array['14', '241', '"60"', '30.5'] loop
    perform pg_temp.ok(not (public.staff_update_settings('soon-test-a', format('{"soon_min": %s}', v)::jsonb) ->> 'ok')::boolean, 'odmowa: ' || v);
  end loop;
  perform pg_temp.ok((select soon_min from public.settings where restaurant_id = v_a) = 45, 'złe wartości nic nie zmieniły');
  perform pg_temp.ok((select soon_min from public.settings where restaurant_id = v_b) = 90, 'druga restauracja nietknięta');
  begin perform public.staff_update_settings('soon-test-b', '{"soon_min": 30}'); v_err := null; exception when others then v_err := sqlerrm; end;
  perform pg_temp.ok(v_err is not null, 'cudza restauracja');
  perform pg_temp.as_user(v_staff);
  perform pg_temp.ok((public.staff_config('soon-test-a') -> 'settings' ->> 'soon_min')::int = 45, 'obsługa widzi');
  begin perform public.staff_update_settings('soon-test-a', '{"soon_min": 30}'); v_err := null; exception when others then v_err := sqlerrm; end;
  perform pg_temp.ok(v_err is not null, 'obsługa nie zmienia');
  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
