-- RSaaS — test migracji 0014 (soon_min zmienia też obsługa). Jedna transakcja z ROLLBACK, niczego nie zostawia.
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
  v_a uuid; v_b uuid; v_owner uuid := gen_random_uuid(); v_staff uuid := gen_random_uuid(); v_err text; v int;
begin
  insert into public.restaurants (slug, name) values ('soon-test-a', 'A') returning id into v_a;
  insert into public.restaurants (slug, name) values ('soon-test-b', 'B') returning id into v_b;
  insert into public.settings (restaurant_id) values (v_a), (v_b);
  insert into auth.users (id, email) values (v_owner, 'soon-owner@example.com'), (v_staff, 'soon-staff@example.com');
  insert into public.staff (user_id, restaurant_id, role) values (v_owner, v_a, 'owner'), (v_staff, v_a, 'staff');

  perform pg_temp.as_user(v_staff);
  perform pg_temp.ok((public.staff_set_soon_min('soon-test-a', 60) ->> 'ok')::boolean, 'obsługa zapisuje');
  perform pg_temp.ok((public.staff_config('soon-test-a') -> 'settings' ->> 'soon_min')::int = 60, 'panel czyta 60');
  foreach v in array array[14, 241, null] loop
    perform pg_temp.ok(not (public.staff_set_soon_min('soon-test-a', v) ->> 'ok')::boolean, 'odmowa: ' || coalesce(v::text, 'null'));
  end loop;
  perform pg_temp.ok((select soon_min from public.settings where restaurant_id = v_a) = 60, 'złe wartości nic nie zmieniły');
  begin perform public.staff_set_soon_min('soon-test-b', 30); v_err := null; exception when others then v_err := sqlerrm; end;
  perform pg_temp.ok(v_err = 'forbidden', 'cudza restauracja');
  perform pg_temp.ok((select soon_min from public.settings where restaurant_id = v_b) = 90, 'druga restauracja nietknięta');
  begin perform public.staff_update_settings('soon-test-a', '{"max_party": 4}'); v_err := null; exception when others then v_err := sqlerrm; end;
  perform pg_temp.ok(v_err = 'owner_only', 'reszta ustawień nadal tylko dla właściciela');
  perform pg_temp.as_user(v_owner);
  perform pg_temp.ok((public.staff_set_soon_min('soon-test-a', 75) ->> 'ok')::boolean, 'właściciel też');
  perform pg_temp.ok(not has_function_privilege('anon', 'public.staff_set_soon_min(text, int)', 'execute'), 'gość bez dostępu');
  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;

rollback;
