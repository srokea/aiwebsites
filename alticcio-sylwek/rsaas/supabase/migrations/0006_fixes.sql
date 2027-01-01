-- =====================================================================
-- RSaaS — 0006: dwie drobne poprawki (kosmetyka z przeglądu bezpieczeństwa)
--   1. closed_dates: dzień zasłonięty SUMĄ blokad (sąsiednich lub nachodzących)
--      też jest wyszarzony w kalendarzu gościa, nie tylko jedną blokadą.
--   2. Odwołanie rezerwacji po jej zakończeniu cofa wliczoną już wizytę.
-- Tylko create or replace, bez zmian w tabelach. Uruchom po 0005 (SQL Editor).
-- =====================================================================

-- 1. Suma blokad tej restauracji (range_agg skleja sąsiadujące i nachodzące przedziały)
--    musi pokrywać godziny otwarcia dnia. Wymaga PostgreSQL 14+ (Supabase: 15+).
create or replace function private.closed_dates(p_restaurant uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(to_char(d, 'YYYY-MM-DD') order by d), '[]'::jsonb)
  from public.settings s
  cross join lateral generate_series(
    (now() at time zone s.timezone)::date,
    (now() at time zone s.timezone)::date + s.booking_horizon_days,
    interval '1 day') as g(d)
  join public.opening_hours oh on oh.restaurant_id = s.restaurant_id and oh.weekday = extract(isodow from g.d)
  where s.restaurant_id = p_restaurant
    and (
      select range_agg(c.period)
      from public.closures c
      where c.restaurant_id = p_restaurant
    ) @> tstzmultirange(tstzrange(
          (g.d::date::timestamp + make_interval(mins => oh.opens_min)) at time zone s.timezone,
          (g.d::date::timestamp + make_interval(mins => oh.closes_min)) at time zone s.timezone, '[)'));
$$;


-- 2. Rezerwacja potwierdzona → odwołana: kasujemy wpis „visit” z historii gościa
--    (licznik wizyt liczy się z guest_visits). Idempotentne: delete po raz drugi nic nie robi,
--    a record_visits i tak bierze tylko status 'confirmed'. Niestawienia (outcome 'no_show') bez zmian.
create or replace function private.track_no_show()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.guest_id is null then
    return null;
  end if;
  if new.status = 'no_show' and old.status is distinct from 'no_show' then
    insert into public.guest_visits (reservation_id, guest_id, restaurant_id, visit_at, party_size, outcome)
    values (new.id, new.guest_id, new.restaurant_id, lower(new.period), new.party_size, 'no_show')
    on conflict (reservation_id) do update set outcome = 'no_show';
  elsif old.status = 'no_show' and new.status <> 'no_show' then
    delete from public.guest_visits where reservation_id = new.id;
  elsif new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    delete from public.guest_visits where reservation_id = new.id and outcome = 'visit';
  end if;
  return null;
end;
$$;
