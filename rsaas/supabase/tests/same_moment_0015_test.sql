-- RSaaS — test 0015: gość, który już siedzi, i token z innej restauracji. Nic nie zostawia (rollback).
begin;
do $$
declare
  a uuid; b uuid; v_tok text; r jsonb; d date; v_start timestamptz := date_trunc('minute', now()) + interval '40 minutes';
begin
  insert into public.restaurants (slug, name) values ('t15-a', 'A') returning id into a;
  insert into public.restaurants (slug, name) values ('t15-b', 'B') returning id into b;
  insert into public.settings (restaurant_id, guest_cancel_min_before, min_lead_min) values (a, 0, 0), (b, 0, 0);
  insert into public.opening_hours (restaurant_id, weekday, opens_min, closes_min) select x, w, 0, 1440 from unnest(array[a, b]) x, generate_series(1, 7) w;
  insert into public.dining_tables (restaurant_id, label, seats) values (a, '1', 8), (b, '1', 8);
  d := (now() at time zone 'Europe/Warsaw')::date + 7;

  r := public.create_reservation('t15-b', gen_random_uuid(), d, '18:00', 2, 120, 'Gość B', '+48600111222', 'b@example.com');
  assert (r->>'ok')::boolean, r::text;
  v_tok := r->>'cancel_token';
  assert public.change_reservation_by_token(v_tok, d, '19:00', 2, 120, 't15-a')->>'error' = 'not_found', 'strona A nie rusza rezerwacji B';
  assert (public.change_reservation_by_token(v_tok, d, '19:00', 2, 120, 't15-b')->>'ok')::boolean, 'strona B zmienia swoją';
  assert (public.change_reservation_by_token(v_tok, d, '20:00', 2, 120)->>'ok')::boolean, 'stary kod bez p_slug działa';

  r := public.create_reservation('t15-a', gen_random_uuid(), d, '18:00', 2, 120, 'Gość A', '+48600111333', 'a@example.com');
  v_tok := r->>'cancel_token';
  update public.reservations set period = tstzrange(v_start, v_start + interval '2 hours', '[)'), arrived_at = now() where restaurant_id = a;
  assert public.cancel_reservation_by_token(v_tok)->>'error' = 'too_late', 'siedzący gość nie odwoła z linku';
  assert public.change_reservation_by_token(v_tok, d, '19:00', 2, 120, 't15-a')->>'error' = 'too_late', 'siedzący gość nie przesunie';
  update public.reservations set arrived_at = null where restaurant_id = a;
  assert (public.cancel_reservation_by_token(v_tok)->>'ok')::boolean, 'przed przyjściem odwoła';

  assert not has_function_privilege('anon', 'public.change_reservation_by_token(text, date, text, int, int, text)', 'execute'), 'anon bez zmiany terminu';
  raise notice 'WSZYSTKIE TESTY OK';
end;
$$;
rollback;
