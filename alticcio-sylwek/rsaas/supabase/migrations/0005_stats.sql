-- =====================================================================
-- RSaaS 0005 — statystyki: skąd przychodzą rezerwacje (Google, Instagram, telefon, z ulicy…).
--
-- Rezerwacje znikają po settings.retention_days (RODO), więc statystyki trzymamy osobno:
-- public.daily_stats = same liczby na dzień i kanał, BEZ danych osobowych. Zostają na stałe.
-- Liczby przelicza private.rollup_stats z rezerwacji, które jeszcze są w bazie:
--   • codziennie o 03:07 UTC (przed sprzątaniem o 03:17) dla wszystkich restauracji,
--   • przy każdym otwarciu zakładki „Statystyki” w panelu (więc dzisiejsze dane są aktualne).
-- Dzień liczy się po dacie WIZYTY (rezerwacja na sobotę = sobota), także przyszłe wizyty.
-- =====================================================================

create table public.daily_stats (
  restaurant_id uuid     not null references public.restaurants (id) on delete cascade,
  day           date     not null,
  source        text     not null check (source in ('online', 'phone', 'walk_in')),
  ref           text     not null default '' check (ref = '' or ref ~ '^[a-z0-9_-]{1,30}$'),
  bookings      int      not null default 0,   -- potwierdzone + „nie przyszedł” (bez odwołanych)
  guests        int      not null default 0,   -- suma osób w tych rezerwacjach
  no_shows      int      not null default 0,
  cancelled     int      not null default 0,
  primary key (restaurant_id, day, source, ref)
);
comment on table public.daily_stats is 'Liczniki rezerwacji na dzień i kanał. Bez danych osobowych — nie podlegają retencji.';

alter table public.daily_stats enable row level security;   -- brak polityk = dostęp tylko przez funkcje
revoke all on public.daily_stats from anon, authenticated;


-- Przelicza dni [p_from, p_to] jednej restauracji. Dni, z których rezerwacje mogły już zniknąć
-- (starsze niż retention_days), zostają nietknięte — inaczej skasowalibyśmy ich historię.
create or replace function private.rollup_stats(p_restaurant uuid, p_from date, p_to date)
returns void
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  s      public.settings;
  v_from date;
begin
  select * into s from public.settings where restaurant_id = p_restaurant;
  if not found then return; end if;
  v_from := greatest(p_from, (now() at time zone s.timezone)::date - s.retention_days + 1);
  if v_from > p_to then return; end if;

  delete from public.daily_stats
   where restaurant_id = p_restaurant and day between v_from and p_to;

  insert into public.daily_stats (restaurant_id, day, source, ref, bookings, guests, no_shows, cancelled)
  select r.restaurant_id,
         (lower(r.period) at time zone s.timezone)::date,
         r.source,
         case when r.source = 'online' then coalesce(r.ref, '') else '' end,
         count(*) filter (where r.status in ('confirmed', 'no_show')),
         coalesce(sum(r.party_size) filter (where r.status in ('confirmed', 'no_show')), 0),
         count(*) filter (where r.status = 'no_show'),
         count(*) filter (where r.status = 'cancelled')
    from public.reservations r
   where r.restaurant_id = p_restaurant
     and lower(r.period) >= v_from::timestamp at time zone s.timezone
     and lower(r.period) <  (p_to + 1)::timestamp at time zone s.timezone
   group by 1, 2, 3, 4;
end;
$$;

-- Noc: wszystkie restauracje, od najstarszego dnia, który jeszcze jest w bazie, do horyzontu rezerwacji.
create or replace function private.rollup_all_stats()
returns void
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  s public.settings;
begin
  for s in select * from public.settings loop
    perform private.rollup_stats(s.restaurant_id, date '2000-01-01',
                                 (now() at time zone s.timezone)::date + 400);
  end loop;
end;
$$;

revoke all on function private.rollup_stats(uuid, date, date) from public, anon, authenticated;
revoke all on function private.rollup_all_stats() from public, anon, authenticated;


-- Panel: liczby za okres [p_from, p_to] (daty wizyt, włącznie). Najwyżej 2 lata naraz.
create or replace function public.staff_stats(p_slug text, p_from date, p_to date)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x public.restaurants;
begin
  x := private.require_staff(p_slug);
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 731 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  perform private.rollup_stats(x.id, p_from, p_to);

  return jsonb_build_object(
    'ok', true,
    'from', p_from,
    'to', p_to,
    'channels', coalesce((
      select jsonb_agg(jsonb_build_object(
               'source', source, 'ref', ref,
               'bookings', bookings, 'guests', guests, 'no_shows', no_shows, 'cancelled', cancelled)
             order by bookings desc, guests desc)
        from (select source, ref,
                     sum(bookings)::int  as bookings,
                     sum(guests)::int    as guests,
                     sum(no_shows)::int  as no_shows,
                     sum(cancelled)::int as cancelled
                from public.daily_stats
               where restaurant_id = x.id and day between p_from and p_to
               group by source, ref) t
       where bookings > 0 or cancelled > 0), '[]'::jsonb),
    'oldest_day', (select min(day) from public.daily_stats where restaurant_id = x.id)
  );
end;
$$;

revoke all on function public.staff_stats(text, date, date) from public, anon, authenticated;
grant execute on function public.staff_stats(text, date, date) to authenticated;


-- Noc: liczniki przed sprzątaniem (03:17 UTC). Od razu też jedno przeliczenie wstecz.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('rsaas-rollup-stats', '7 3 * * *', 'select private.rollup_all_stats()');
  else
    raise notice 'pg_cron niedostępny — statystyki przeliczą się przy otwarciu zakładki w panelu.';
  end if;
end;
$$;

select private.rollup_all_stats();
