-- =====================================================================
-- RSaaS — 0010: przebudowa panelu (rozmowa 30.12.2026)
--
--   · sale: dining_tables.room („Sala 1”, „Piętro”); panel przełącza je strzałkami,
--   · zajętość stolików w private.table_holds zamiast w samej rezerwacji. Dzięki temu:
--       – jedna rezerwacja może zająć kilka zsuniętych stolików (extra_table_ids),
--       – goście przesadzeni w trakcie wizyty zajmują nowy stolik dopiero od teraz (hold_from).
--     Podwójnej rezerwacji dalej pilnuje constraint, tylko na table_holds (przeniesiony z reservations),
--   · obsługa zmienia rezerwację (dzień, godzina, osoby, stolik), przywraca anulowaną, zaznacza
--     „goście wyszli”, „siedzą dłużej”, „spóźnią się”,
--   · mail do gościa, gdy obsługa zmieni, anuluje albo przywróci rezerwację (jednorazowy token jak przy potwierdzeniu),
--   · „Potwierdzam, będę” z maila z przypomnieniem,
--   · powiadomienie na telefon obsługi, gdy gość odwoła (claim_guest_cancel_push),
--   · lista oczekujących na dany dzień,
--   · baza gości: licznik spóźnień; bez e-maila i bez liczby osób w historii; 12 miesięcy zamiast 24.
--
-- Uruchom po 0009, w całości, PRZED pushem kodu, który tego używa. Można uruchomić drugi raz.
-- Potem supabase/tests/panel_0010_test.sql (i pozostałe testy) → „WSZYSTKIE TESTY OK”.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Kolumny
-- ---------------------------------------------------------------------
alter table public.dining_tables add column if not exists room text
  check (room is null or char_length(btrim(room)) between 1 and 40);
comment on column public.dining_tables.room is 'Nazwa sali albo piętra. Null = jedyna / pierwsza sala. Pozycja (pos_x, pos_y) jest liczona w obrębie sali.';

alter table public.reservations
  add column if not exists extra_table_ids    smallint[] not null default '{}' check (cardinality(extra_table_ids) <= 7),
  add column if not exists hold_from          timestamptz,
  add column if not exists left_at            timestamptz,
  add column if not exists planned_end        timestamptz,
  add column if not exists moved_from         text check (moved_from is null or char_length(moved_from) <= 200),
  add column if not exists staff_changed_at   timestamptz,
  add column if not exists staff_revision     smallint not null default 0,
  add column if not exists eta_min            smallint check (eta_min between 5 and 180),
  add column if not exists guest_confirmed_at timestamptz,
  add column if not exists notice_token_hash  bytea unique,
  add column if not exists notice_kind        text check (notice_kind in ('changed', 'cancelled', 'confirmed')),
  add column if not exists notice_sent_at     timestamptz,
  add column if not exists cancel_push_at     timestamptz;

comment on column public.reservations.extra_table_ids is 'Stoliki dostawione do table_id (duża grupa). Zajętość wszystkich: private.table_holds.';
comment on column public.reservations.hold_from is 'Od kiedy zajmują obecny stolik, gdy przesadzono ich w trakcie wizyty. Null = od początku rezerwacji.';
comment on column public.reservations.left_at is 'Obsługa kliknęła „Goście wyszli”: koniec period skrócony do tej chwili, a planned_end pamięta pierwotny.';
comment on column public.reservations.eta_min is 'Gość zadzwonił, że się spóźni: o tyle minut.';
comment on column public.reservations.notice_token_hash is
  'sha256 tokenu z maila o zmianie / anulowaniu / przywróceniu przez obsługę. Działa też jako link „zmień / odwołaj”.';

alter table public.guest_visits add column if not exists late_min smallint;
alter table public.guest_visits alter column party_size drop not null;
comment on column public.guest_visits.late_min is 'Ile minut po czasie obsługa kliknęła „Przyszli”. Null = nie kliknięto.';

create table if not exists public.waitlist (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  day           date not null,
  wanted_time   text check (wanted_time is null or wanted_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  party_size    smallint not null check (party_size between 1 and 50),
  guest_name    text not null check (char_length(btrim(guest_name)) between 1 and 80),
  guest_phone   text check (guest_phone is null or guest_phone ~ '^\+[1-9][0-9]{7,14}$'),
  note          text check (note is null or char_length(note) <= 200),
  created_by    uuid,
  created_at    timestamptz not null default now()
);
create index if not exists waitlist_day_idx on public.waitlist (restaurant_id, day);
comment on table public.waitlist is 'Kto czeka na stolik danego dnia. Kasowane dzień po tym dniu.';

alter table public.waitlist enable row level security;
revoke all on public.waitlist from public, anon, authenticated;
grant select on public.waitlist to authenticated;      -- tylko dla realtime panelu; RLS jak w inquiries
drop policy if exists waitlist_staff_read on public.waitlist;
create policy waitlist_staff_read on public.waitlist for select to authenticated using (public.is_staff(restaurant_id));


-- ---------------------------------------------------------------------
-- Zajętość stolików. Sedno systemu: dwa wpisy tego samego stolika nie mogą nachodzić na siebie.
-- Wpisy robi wyłącznie wyzwalacz z rezerwacji, w tej samej transakcji. Kolizja = exclusion_violation,
-- czyli dokładnie ten błąd, który funkcje rezerwujące już obsługują.
-- ---------------------------------------------------------------------
create table if not exists private.table_holds (
  reservation_id uuid      not null references public.reservations (id) on delete cascade,
  restaurant_id  uuid      not null,
  table_id       smallint  not null,
  period         tstzrange not null check (not isempty(period)),
  primary key (reservation_id, table_id),
  foreign key (restaurant_id, table_id) references public.dining_tables (restaurant_id, id),
  constraint table_holds_no_overlap exclude using gist (table_id with =, period with &&)
);
alter table private.table_holds enable row level security;
revoke all on private.table_holds from public, anon, authenticated;

create or replace function private.sync_holds()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.table_holds where reservation_id = new.id;
  if new.status = 'confirmed' then
    insert into private.table_holds (reservation_id, restaurant_id, table_id, period)
    select new.id, new.restaurant_id, x.id,
           tstzrange(case when new.hold_from > lower(new.period) and new.hold_from < upper(new.period)
                          then new.hold_from else lower(new.period) end, upper(new.period), '[)')
    from (select distinct unnest(new.table_id || new.extra_table_ids) as id) x
    order by x.id;
  end if;
  return null;
end;
$$;

drop trigger if exists reservations_sync_holds on public.reservations;
create trigger reservations_sync_holds
  after insert or update of status, period, table_id, extra_table_ids, hold_from on public.reservations
  for each row execute function private.sync_holds();

insert into private.table_holds (reservation_id, restaurant_id, table_id, period)
select r.id, r.restaurant_id, r.table_id, r.period from public.reservations r where r.status = 'confirmed'
on conflict (reservation_id, table_id) do nothing;

alter table public.reservations drop constraint if exists reservations_no_overlap;


-- ---------------------------------------------------------------------
-- Pomocnicze
-- ---------------------------------------------------------------------
create or replace function private.free_tables(p_restaurant uuid, p_period tstzrange, p_party int, p_ignore uuid default null)
returns setof public.dining_tables
language sql stable
set search_path = ''
as $$
  select t.*
  from public.dining_tables t
  where t.restaurant_id = p_restaurant
    and t.active
    and p_party between t.min_party and t.seats
    and not exists (
      select 1 from private.table_holds o
      where o.table_id = t.id and o.period && p_period and o.reservation_id is distinct from p_ignore
    )
  order by t.seats, t.sort, t.id;
$$;

-- „4” albo „4 + 5” (stolik główny pierwszy).
create or replace function private.table_label(r public.reservations)
returns text
language sql stable
set search_path = ''
as $$
  select string_agg(t.label, ' + ' order by (t.id <> r.table_id), t.sort, t.id)
  from public.dining_tables t where t.id = any (r.table_id || r.extra_table_ids);
$$;

create or replace function private.seats_sum(p_restaurant uuid, p_ids smallint[])
returns int
language sql stable
set search_path = ''
as $$
  -- null, gdy któryś stolik nie istnieje, jest wyłączony, obcy albo podany dwa razy
  select case when count(*) = cardinality(p_ids) then sum(t.seats)::int end
  from public.dining_tables t
  where t.restaurant_id = p_restaurant and t.active and t.id = any (p_ids);
$$;

create or replace function private.reservation_id_by_token(p_token text)
returns uuid
language sql stable
set search_path = ''
as $$
  select r.id from public.reservations r
  where private.token_hash(p_token) is not null
    and (r.cancel_token_hash = private.token_hash(p_token)
         or r.reminder_token_hash = private.token_hash(p_token)
         or r.notice_token_hash = private.token_hash(p_token))
  limit 1;
$$;

create or replace function private.reservation_json(r public.reservations)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id',           r.id,
    'date',         to_char(lower(r.period) at time zone s.timezone, 'YYYY-MM-DD'),
    'time',         to_char(lower(r.period) at time zone s.timezone, 'HH24:MI'),
    'end_time',     to_char(upper(r.period) at time zone s.timezone, 'HH24:MI'),
    'starts_at',    lower(r.period),
    'ends_at',      upper(r.period),
    'duration_min', (extract(epoch from upper(r.period) - lower(r.period)) / 60)::int,
    'party_size',   r.party_size,
    'guest_name',   r.guest_name,
    'lang',         r.lang,
    -- SEQUENCE w .ics: rośnie przy zmianie przez gościa i przez obsługę
    'revision',     r.revision + r.staff_revision
  )
  from public.settings s where s.restaurant_id = r.restaurant_id;
$$;

create or replace function private.guest_view(r public.reservations, p_now timestamptz)
returns jsonb
language sql stable
set search_path = ''
as $$
  select private.reservation_json(r) || jsonb_build_object(
    'status',        r.status,
    'is_past',       lower(r.period) <= p_now,
    'cancellable',   r.status = 'confirmed'
                     and p_now < lower(r.period) - make_interval(mins => s.guest_cancel_min_before),
    'changeable',    r.status = 'confirmed'
                     and p_now < lower(r.period) - make_interval(mins => s.guest_cancel_min_before),
    'attendance_confirmed', r.guest_confirmed_at is not null,
    'cancel_min_before', s.guest_cancel_min_before,
    'deadline_date', to_char((lower(r.period) - make_interval(mins => s.guest_cancel_min_before)) at time zone s.timezone, 'YYYY-MM-DD'),
    'deadline_time', to_char((lower(r.period) - make_interval(mins => s.guest_cancel_min_before)) at time zone s.timezone, 'HH24:MI')
  )
  from public.settings s where s.restaurant_id = r.restaurant_id;
$$;

create or replace function private.mail_payload(r public.reservations)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'reservation',       private.reservation_json(r),
    'restaurant',        private.restaurant_json(r.restaurant_id),
    'to',                r.guest_email,
    'lang',              r.lang,
    'cancel_min_before', s.guest_cancel_min_before,
    'cancellable',       (private.guest_view(r, now()) ->> 'cancellable')::boolean,
    'confirmable',       r.guest_confirmed_at is null      -- „Potwierdzam, będę” w przypomnieniu
  )
  from public.settings s where s.restaurant_id = r.restaurant_id;
$$;


-- ---------------------------------------------------------------------
-- Baza gości: imię, numer, notatka i liczniki. Bez e-maila (jest przy rezerwacji, znika z nią po 30 dniach).
-- ---------------------------------------------------------------------
alter table public.settings alter column guest_retention_months set default 12;
update public.settings set guest_retention_months = 12 where guest_retention_months = 24;
update public.guests set email = null where email is not null;
update public.guest_visits set party_size = null where party_size is not null;

create or replace function private.link_guest()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.guest_phone is null then
    new.guest_id := null;
    return new;
  end if;
  -- Zmiana tej samej rezerwacji: tylko „ostatnio widziany”. Gość usunięty na prośbę nie wraca do bazy.
  if tg_op = 'UPDATE' and new.guest_phone is not distinct from old.guest_phone then
    new.guest_id := old.guest_id;
    if old.guest_id is not null then
      update public.guests set last_seen_at = greatest(last_seen_at, lower(new.period)) where id = old.guest_id;
    end if;
    return new;
  end if;
  -- Imię profilu ustala pierwsza rezerwacja: ktoś, kto zna cudzy numer, nie podmieni danych stałego gościa.
  insert into public.guests as g (restaurant_id, phone, name, last_seen_at)
  values (new.restaurant_id, new.guest_phone, new.guest_name, lower(new.period))
  on conflict (restaurant_id, phone) do update
    set last_seen_at = greatest(g.last_seen_at, excluded.last_seen_at)
  returning g.id into new.guest_id;
  return new;
end;
$$;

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
    insert into public.guest_visits (reservation_id, guest_id, restaurant_id, visit_at, outcome)
    values (new.id, new.guest_id, new.restaurant_id, lower(new.period), 'no_show')
    on conflict (reservation_id) do update set outcome = 'no_show', late_min = null;
  elsif old.status = 'no_show' and new.status <> 'no_show' then
    delete from public.guest_visits where reservation_id = new.id;
  elsif new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    delete from public.guest_visits where reservation_id = new.id and outcome = 'visit';
  end if;
  return null;
end;
$$;

create or replace function private.record_visits()
returns int
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  insert into public.guest_visits (reservation_id, guest_id, restaurant_id, visit_at, outcome, late_min)
  select r.id, r.guest_id, r.restaurant_id, lower(r.period), 'visit',
         case when r.arrived_at is not null and r.source <> 'walk_in'
              then least(600, greatest(0, floor(extract(epoch from r.arrived_at - lower(r.period)) / 60)))::smallint end
  from public.reservations r
  where r.status = 'confirmed' and r.guest_id is not null and upper(r.period) < now()
  on conflict (reservation_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Spóźnienie = „Przyszli” kliknięte później niż czas oczekiwania z ustawień (noshow_grace_min).
create or replace function private.guest_lates(p_guest uuid, p_except uuid default null)
returns int
language sql stable
set search_path = ''
as $$
  select count(*)::int
  from public.guest_visits v join public.settings s on s.restaurant_id = v.restaurant_id
  where v.guest_id = p_guest and v.outcome = 'visit' and v.late_min > s.noshow_grace_min
    and v.reservation_id is distinct from p_except;
$$;

create or replace function private.guest_json(g public.guests)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', g.id, 'name', g.name, 'phone', g.phone, 'note', g.note,
    'created_at', g.created_at, 'last_seen_at', g.last_seen_at,
    'visits',   (select count(*) from public.guest_visits v where v.guest_id = g.id and v.outcome = 'visit'),
    'no_shows', (select count(*) from public.guest_visits v where v.guest_id = g.id and v.outcome = 'no_show'),
    'lates',    private.guest_lates(g.id)
  );
$$;

-- Jeden gość: liczniki + rezerwacje, które jeszcze są w bazie (nadchodzące i z ostatnich 30 dni).
create or replace function public.staff_guest(p_guest uuid)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  g    public.guests;
  v_tz text;
begin
  select * into g from public.guests where id = p_guest;
  if not found or not public.is_staff(g.restaurant_id) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select timezone into v_tz from public.settings where restaurant_id = g.restaurant_id;
  return jsonb_build_object('ok', true, 'guest', private.guest_json(g), 'history', coalesce((
    select jsonb_agg(h.item order by h.at desc) from (
      select lower(r.period) as at, jsonb_build_object(
               'date', to_char(lower(r.period) at time zone v_tz, 'YYYY-MM-DD'),
               'time', to_char(lower(r.period) at time zone v_tz, 'HH24:MI'),
               'party_size', r.party_size,
               'outcome', case when r.status in ('cancelled', 'no_show') then r.status
                               when upper(r.period) < now() then 'visit' else 'upcoming' end) as item
      from public.reservations r
      where r.guest_id = g.id
      order by lower(r.period) desc
      limit 50
    ) h
  ), '[]'::jsonb));
end;
$$;

create or replace function public.staff_delete_guest(p_guest uuid)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  g public.guests;
begin
  select * into g from public.guests where id = p_guest and public.is_staff(restaurant_id) for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if not private.is_owner(g.restaurant_id) then
    return jsonb_build_object('ok', false, 'error', 'owner_only',
      'message', 'Gości może usuwać tylko właściciel restauracji.');
  end if;

  -- Zapytania: po numerze albo po adresie z rezerwacji tego numeru (profil e-maila już nie trzyma).
  delete from public.inquiries i
   where i.restaurant_id = g.restaurant_id
     and (i.guest_phone = g.phone or i.guest_email in (
       select r.guest_email from public.reservations r
       where r.restaurant_id = g.restaurant_id and r.guest_phone = g.phone and r.guest_email is not null));
  delete from public.waitlist w where w.restaurant_id = g.restaurant_id and w.guest_phone = g.phone;
  delete from public.reservations r
   where r.restaurant_id = g.restaurant_id and r.guest_phone = g.phone
     and (r.status <> 'confirmed' or upper(r.period) <= now());

  delete from public.guests where id = g.id;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function private.purge_old_reservations()
returns int
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  perform private.record_visits();

  delete from public.reservations r
  using public.settings s
  where s.restaurant_id = r.restaurant_id
    and upper(r.period) < now() - make_interval(days => s.retention_days);
  get diagnostics v_count = row_count;

  delete from public.closures c
  using public.settings s
  where s.restaurant_id = c.restaurant_id
    and upper(c.period) < now() - make_interval(days => s.retention_days);

  delete from public.inquiries i
  using public.settings s
  where s.restaurant_id = i.restaurant_id
    and greatest(i.event_date, (i.created_at at time zone s.timezone)::date)
        < (now() at time zone s.timezone)::date - s.retention_days;

  -- lista oczekujących nie jest potrzebna, gdy dzień minął
  delete from public.waitlist w
  using public.settings s
  where s.restaurant_id = w.restaurant_id and w.day < (now() at time zone s.timezone)::date;

  delete from public.guest_visits v
  using public.settings s
  where s.restaurant_id = v.restaurant_id
    and v.visit_at < now() - make_interval(months => s.guest_retention_months);

  delete from public.guests g
  using public.settings s
  where s.restaurant_id = g.restaurant_id
    and g.last_seen_at < now() - make_interval(months => s.guest_retention_months)
    and not exists (select 1 from public.reservations r where r.guest_id = g.id);

  return v_count;
end;
$$;


-- ---------------------------------------------------------------------
-- Gość z linku w mailu
-- ---------------------------------------------------------------------

-- Jak w 0004; do tego po zmianie terminu znikają zsunięte stoliki, przesadzenie, spóźnienie i „będę”.
create or replace function public.change_reservation_by_token(
  p_token text, p_date date, p_time text, p_party int, p_duration int
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r        public.reservations;
  s        public.settings;
  v_start  int;
  v_err    text;
  v_period tstzrange;
  t        record;
begin
  select * into r from public.reservations
   where id = private.reservation_id_by_token(p_token)
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if not (private.guest_view(r, now()) ->> 'changeable')::boolean then
    return jsonb_build_object('ok', false, 'error', 'too_late');
  end if;
  if not (select active from public.restaurants where id = r.restaurant_id) then
    return jsonb_build_object('ok', false, 'error', 'closed_online');
  end if;
  if r.revision >= 5 then
    return jsonb_build_object('ok', false, 'error', 'too_many_changes');
  end if;

  v_start := private.time_to_min(p_time);
  if v_start is null then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  v_err := private.slot_error(r.restaurant_id, p_date, v_start, p_duration, p_party, now());
  if v_err is not null then
    return jsonb_build_object('ok', false, 'error', v_err);
  end if;

  select * into s from public.settings where restaurant_id = r.restaurant_id;
  v_period := private.slot_period(p_date, v_start, p_duration, s.timezone);

  if v_period = r.period and p_party = r.party_size then
    return jsonb_build_object('ok', false, 'error', 'unchanged');
  end if;

  for t in select * from private.free_tables(r.restaurant_id, v_period, p_party, r.id)
  loop
    begin
      update public.reservations
         set table_id = t.id, extra_table_ids = '{}', hold_from = null, period = v_period, party_size = p_party,
             revision = revision + 1, reminder_sent_at = null, guest_confirmed_at = null, eta_min = null, moved_from = null
       where id = r.id
      returning * into r;
      return jsonb_build_object('ok', true) || private.mail_payload(r);
    exception
      when exclusion_violation then
        null;
    end;
  end loop;

  return jsonb_build_object('ok', false, 'error', 'slot_taken');
end;
$$;

-- „Potwierdzam, będę”. Do godziny rezerwacji, także gdy na zmiany online jest już za późno.
create or replace function public.confirm_attendance_by_token(p_token text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r public.reservations;
begin
  select * into r from public.reservations where id = private.reservation_id_by_token(p_token) for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status <> 'confirmed' or lower(r.period) <= now() then
    return jsonb_build_object('ok', false, 'error', 'too_late');
  end if;
  if r.guest_confirmed_at is null then
    update public.reservations set guest_confirmed_at = now() where id = r.id returning * into r;
  end if;
  return jsonb_build_object('ok', true, 'reservation', private.guest_view(r, now()));
end;
$$;


-- ---------------------------------------------------------------------
-- Panel: konfiguracja i lista dnia
-- ---------------------------------------------------------------------
create or replace function public.staff_config(p_slug text)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x public.restaurants;
  s public.settings;
begin
  x := private.require_staff(p_slug);
  select * into s from public.settings where restaurant_id = x.id;
  return jsonb_build_object(
    'version', 10,       -- panel włącza funkcje z tej migracji dopiero, gdy ją widzi
    'role', (select st.role from public.staff st where st.user_id = auth.uid() and st.restaurant_id = x.id),
    'restaurant', jsonb_build_object('name', x.name, 'active', x.active, 'notify_email', x.notify_email),
    'settings', jsonb_build_object(
      'timezone',             s.timezone,
      'durations_min',        s.durations_min,
      'default_duration_min', s.default_duration_min,
      'max_party',            s.max_party,
      'noshow_grace_min',     s.noshow_grace_min,
      'guest_retention_months', s.guest_retention_months
    ),
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'label', t.label, 'seats', t.seats, 'room', t.room,
               'pos_x', t.pos_x, 'pos_y', t.pos_y, 'shape', t.shape, 'rotation', t.rotation) order by t.sort, t.id)
      from public.dining_tables t where t.restaurant_id = x.id and t.active
    ), '[]'::jsonb)
  );
end;
$$;

drop function if exists public.staff_reservations(text, date);
create function public.staff_reservations(p_slug text, p_date date)
returns table (
  id              uuid,
  start_time      text,
  end_time        text,
  starts_at       timestamptz,
  party_size      smallint,
  table_label     text,
  table_seats     smallint,
  guest_name      text,
  guest_phone     text,
  guest_email     text,
  comment         text,
  status          text,
  cancelled_via   text,
  source          text,
  ref             text,
  lang            text,
  revision        smallint,
  created_at      timestamptz,
  guest_id        uuid,
  guest_visits    int,
  guest_no_shows  int,
  guest_note      text,
  arrived_at      timestamptz,
  ends_at         timestamptz,
  table_ids       smallint[],
  guest_lates     int,
  left_at         timestamptz,
  moved_from      text,
  staff_changed_at timestamptz,
  eta_min         smallint,
  guest_confirmed_at timestamptz
)
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x      public.restaurants;
  v_tz   text;
  v_from timestamptz;
  v_to   timestamptz;
begin
  x := private.require_staff(p_slug);

  select s.timezone into v_tz from public.settings s where s.restaurant_id = x.id;
  v_from := p_date::timestamp at time zone v_tz;
  v_to   := (p_date + 1)::timestamp at time zone v_tz;

  return query
    select r.id,
           to_char(lower(r.period) at time zone v_tz, 'HH24:MI'),
           to_char(upper(r.period) at time zone v_tz, 'HH24:MI'),
           lower(r.period),
           r.party_size,
           private.table_label(r),
           (select sum(dt.seats)::smallint from public.dining_tables dt where dt.id = any (r.table_id || r.extra_table_ids)),
           r.guest_name,
           r.guest_phone,
           r.guest_email,
           r.comment,
           r.status,
           r.cancelled_via,
           r.source,
           r.ref,
           r.lang,
           r.revision,
           r.created_at,
           r.guest_id,
           coalesce((select count(*)::int from public.guest_visits v where v.guest_id = r.guest_id and v.outcome = 'visit' and v.reservation_id <> r.id), 0),
           coalesce((select count(*)::int from public.guest_visits v where v.guest_id = r.guest_id and v.outcome = 'no_show'), 0),
           g.note,
           r.arrived_at,
           upper(r.period),
           r.table_id || r.extra_table_ids,
           case when r.guest_id is null then 0 else private.guest_lates(r.guest_id, r.id) end,
           r.left_at,
           r.moved_from,
           r.staff_changed_at,
           r.eta_min,
           r.guest_confirmed_at
    from public.reservations r
    join public.dining_tables t on t.id = r.table_id
    left join public.guests g on g.id = r.guest_id
    where r.restaurant_id = x.id
      and lower(r.period) >= v_from and lower(r.period) < v_to
    order by lower(r.period), t.sort, t.label;
end;
$$;


-- ---------------------------------------------------------------------
-- Panel: dodawanie (jak w 0004 + p_extra_table_ids = stoliki dostawione do p_table_id)
-- Błędy: invalid · no_table · table_taken
-- ---------------------------------------------------------------------
drop function if exists public.staff_create_reservation(text, uuid, text, date, text, int, int, text, text, text, text, smallint, text);
create or replace function public.staff_create_reservation(
  p_slug       text,
  p_request_id uuid,
  p_source     text,
  p_date       date,
  p_time       text,
  p_party      int,
  p_duration   int,
  p_name       text,
  p_phone      text default null,
  p_email      text default null,
  p_comment    text default null,
  p_table_id   smallint default null,
  p_lang       text default 'pl',
  p_extra_table_ids smallint[] default null
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x        public.restaurants;
  s        public.settings;
  v_row    public.reservations;
  v_period tstzrange;
  v_start  timestamptz;
  v_token  text;
  v_extra  smallint[] := case when p_table_id is null then '{}' else coalesce(p_extra_table_ids, '{}') end;
  t        record;
begin
  x := private.require_staff(p_slug);
  select * into s from public.settings where restaurant_id = x.id;

  if p_request_id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  select * into v_row from public.reservations where request_id = p_request_id;
  if found then
    if v_row.restaurant_id <> x.id then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
    return jsonb_build_object('ok', true, 'created', false, 'reservation', private.reservation_json(v_row));
  end if;

  p_name    := nullif(btrim(p_name), '');
  p_phone   := nullif(btrim(p_phone), '');
  p_email   := nullif(lower(btrim(p_email)), '');
  p_comment := nullif(btrim(p_comment), '');
  p_lang    := coalesce(p_lang, 'pl');

  if p_source = 'walk_in' then
    p_name  := coalesce(p_name, 'Gość z ulicy');
    v_start := date_trunc('minute', now());
  elsif p_source = 'phone' then
    if p_date is null or private.time_to_min(p_time) is null then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
    v_start := (p_date::timestamp + make_interval(mins => private.time_to_min(p_time))) at time zone s.timezone;
    if v_start < now() - interval '12 hours' or v_start > now() + interval '366 days' then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
  else
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  if p_party is null or p_party < 1 or p_party > 50
     or p_duration is null or p_duration < 15 or p_duration > 480
     or p_name is null or char_length(p_name) > 80
     or (p_source = 'phone' and p_phone is null)
     or (p_phone is not null and p_phone !~ '^\+[1-9][0-9]{7,14}$')
     or (p_email is not null and (char_length(p_email) > 254 or p_email !~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'))
     or (p_comment is not null and char_length(p_comment) > 500)
     or p_lang not in ('pl', 'en', 'de', 'uk')
     or cardinality(v_extra) > 7
     or (p_table_id is not null and coalesce(private.seats_sum(x.id, p_table_id || v_extra), 0) < p_party)
  then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  v_period := tstzrange(v_start, v_start + make_interval(mins => p_duration), '[)');
  v_token  := case when p_email is not null then private.new_token() end;

  for t in
    select q.id from (
      -- 1) wskazany stolik (z dostawionymi)
      select p_table_id as id, 0 as pass, 0 as seats, 0 as sort where p_table_id is not null
      union all
      -- 2) dobór jak online
      select f.id, 1, f.seats, f.sort from private.free_tables(x.id, v_period, p_party) f
      where p_table_id is null
      union all
      -- 3) dowolny stolik z miejscem (np. para przy szóstce, gdy wszystko inne zajęte)
      select dt.id, 2, dt.seats, dt.sort
      from public.dining_tables dt
      where p_table_id is null and dt.restaurant_id = x.id and dt.active and dt.seats >= p_party
    ) q
    order by q.pass, q.seats, q.sort, q.id
  loop
    begin
      insert into public.reservations
        (restaurant_id, request_id, table_id, extra_table_ids, period, party_size, guest_name, guest_phone, guest_email, comment,
         cancel_token_hash, lang, source, created_by)
      values
        (x.id, p_request_id, t.id, v_extra, v_period, p_party, p_name, p_phone, p_email, p_comment,
         private.token_hash(v_token), p_lang, p_source, auth.uid())
      returning * into v_row;

      return jsonb_build_object('ok', true, 'created', true,
          'reservation', private.reservation_json(v_row) || jsonb_build_object('table_label', private.table_label(v_row)))
        || case when v_token is not null then jsonb_build_object('cancel_token', v_token) else '{}'::jsonb end;
    exception
      when exclusion_violation then
        null;
    end;
  end loop;

  return jsonb_build_object('ok', false, 'error', case when p_table_id is null then 'no_table' else 'table_taken' end);
end;
$$;


-- ---------------------------------------------------------------------
-- Panel: zmiana rezerwacji przez obsługę (dzień, godzina, osoby, czas, stoliki).
--   p_table_ids: null = zostaje obecny stolik, a gdy nie pasuje — dobór jak online (siedzących nikt nie przesadza sam: no_table);
--                podane = dokładnie te (pierwszy to stolik główny).
--   p_seen_*: termin i liczba osób, które obsługa widziała, otwierając formularz. Inne niż teraz = ktoś w międzyczasie
--             zmienił rezerwację (np. gość z maila) → stale, żeby formularz tej zmiany nie cofnął.
--   Goście już siedzą, a zmienia się tylko stolik → nowy zajęty od teraz (wcześniej mógł siedzieć tam ktoś inny).
--   p_notify: mail do gościa; tylko gdy zmienił się termin, czas albo liczba osób (o stoliku gość nie wie).
-- Odpowiedź: { ok, reservation, table_label, notice_token? } — token panel oddaje /api/staff-mail.
-- Błędy: not_found · not_confirmed · stale · arrived · invalid · no_table · table_taken
-- ---------------------------------------------------------------------
create or replace function public.staff_update_reservation(
  p_id uuid, p_date date, p_time text, p_party int, p_duration int,
  p_table_ids smallint[] default null, p_notify boolean default false,
  p_seen_start timestamptz default null, p_seen_end timestamptz default null, p_seen_party int default null
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r           public.reservations;
  s           public.settings;
  v_old       smallint[];
  v_start     timestamptz;
  v_end       timestamptz;
  v_moved     boolean;       -- inny początek
  v_seated    boolean;
  v_term      boolean;       -- coś, o czym gość powinien wiedzieć
  v_from      timestamptz;
  v_label     text;
  v_token     text;
  t           record;
begin
  select * into r from public.reservations where id = p_id and public.is_staff(restaurant_id) for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status <> 'confirmed' or r.left_at is not null then
    return jsonb_build_object('ok', false, 'error', 'not_confirmed');
  end if;
  if lower(r.period) <> p_seen_start or upper(r.period) <> p_seen_end or r.party_size <> p_seen_party then
    return jsonb_build_object('ok', false, 'error', 'stale');
  end if;
  v_seated := r.arrived_at is not null or r.source = 'walk_in';
  select * into s from public.settings where restaurant_id = r.restaurant_id;

  if p_date is null or private.time_to_min(p_time) is null
     or p_party is null or p_party < 1 or p_party > 50
     or p_duration is null or p_duration < 15 or p_duration > 480 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  v_start := (p_date::timestamp + make_interval(mins => private.time_to_min(p_time))) at time zone s.timezone;
  v_moved := v_start <> date_trunc('minute', lower(r.period));
  if not v_moved then
    v_start := lower(r.period);
  elsif v_seated then
    return jsonb_build_object('ok', false, 'error', 'arrived');       -- siedzą: można zmienić stolik i czas, nie początek
  elsif v_start < now() - interval '12 hours' or v_start > now() + interval '366 days' then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  v_end  := v_start + make_interval(mins => p_duration);
  if v_end <= now() then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  v_term := v_moved or p_party <> r.party_size or v_end <> upper(r.period);
  v_old  := r.table_id || r.extra_table_ids;
  v_label := private.table_label(r);

  if p_table_ids is not null and (cardinality(p_table_ids) not between 1 and 8
       or coalesce(private.seats_sum(r.restaurant_id, p_table_ids), 0) < p_party) then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  for t in
    select q.ids from (
      select coalesce(p_table_ids, v_old) as ids, 0 as pass, 0 as seats, 0 as sort
      where p_table_ids is not null or coalesce(private.seats_sum(r.restaurant_id, v_old), 0) >= p_party
      union all
      select array[f.id], 1, f.seats, f.sort
      from private.free_tables(r.restaurant_id, tstzrange(v_start, v_end, '[)'), p_party, r.id) f where p_table_ids is null and not v_seated
      union all
      select array[dt.id], 2, dt.seats, dt.sort
      from public.dining_tables dt
      where p_table_ids is null and not v_seated and dt.restaurant_id = r.restaurant_id and dt.active and dt.seats >= p_party
    ) q
    order by q.pass, q.seats, q.sort, q.ids
  loop
    v_from := case
      when v_moved then null
      when t.ids @> v_old and t.ids <@ v_old then r.hold_from
      when now() > v_start then date_trunc('minute', now())
    end;
    begin
      update public.reservations
         set table_id = t.ids[1], extra_table_ids = t.ids[2:], hold_from = v_from,
             period = tstzrange(v_start, v_end, '[)'), party_size = p_party,
             moved_from = case when v_moved then null
                               when t.ids @> v_old and t.ids <@ v_old then moved_from else v_label end,
             staff_changed_at = case when v_term then now() else staff_changed_at end,
             staff_revision = staff_revision + v_term::int,
             reminder_sent_at = case when v_moved then null else reminder_sent_at end,
             guest_confirmed_at = case when v_moved then null else guest_confirmed_at end,
             eta_min = case when v_moved then null else eta_min end
       where id = r.id
      returning * into r;

      if p_notify and v_term and r.guest_email is not null and lower(r.period) > now() then
        v_token := private.new_token();
        update public.reservations
           set notice_token_hash = private.token_hash(v_token), notice_kind = 'changed', notice_sent_at = null
         where id = r.id returning * into r;
      end if;
      return jsonb_build_object('ok', true, 'reservation', private.reservation_json(r), 'table_label', private.table_label(r))
        || case when v_token is not null then jsonb_build_object('notice_token', v_token) else '{}'::jsonb end;
    exception
      when exclusion_violation then
        null;
    end;
  end loop;

  return jsonb_build_object('ok', false, 'error', case when p_table_ids is null then 'no_table' else 'table_taken' end);
end;
$$;


-- Anulowanie z panelu z mailem do gościa (p_notify). Stare cancel_reservation zostaje dla starszego panelu.
create or replace function public.staff_cancel_reservation(p_id uuid, p_notify boolean default false)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r       public.reservations;
  v_token text;
begin
  select * into r from public.reservations where id = p_id and public.is_staff(restaurant_id) for update;
  if not found or r.status <> 'confirmed' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if p_notify and r.guest_email is not null and lower(r.period) > now() then
    v_token := private.new_token();
  end if;
  update public.reservations
     set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancelled_via = 'staff',
         notice_token_hash = coalesce(private.token_hash(v_token), notice_token_hash),
         notice_kind    = case when v_token is not null then 'cancelled' else notice_kind end,
         notice_sent_at = case when v_token is not null then null else notice_sent_at end
   where id = r.id;
  return jsonb_build_object('ok', true)
    || case when v_token is not null then jsonb_build_object('notice_token', v_token) else '{}'::jsonb end;
end;
$$;


-- „Przywróć” anulowaną. Mail tylko do gościa, który wie o anulowaniu (sam odwołał albo dostał od nas maila).
-- Błędy: not_found · too_late · table_taken
create or replace function public.staff_restore_reservation(p_id uuid)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r       public.reservations;
  v_token text;
begin
  select * into r from public.reservations where id = p_id and public.is_staff(restaurant_id) for update;
  if not found or r.status <> 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if upper(r.period) <= now() then
    return jsonb_build_object('ok', false, 'error', 'too_late');
  end if;
  if private.seats_sum(r.restaurant_id, r.table_id || r.extra_table_ids) is null then
    return jsonb_build_object('ok', false, 'error', 'table_taken');   -- stolik w międzyczasie wyłączony
  end if;
  if r.guest_email is not null and lower(r.period) > now()
     and (r.cancelled_via = 'guest' or (r.notice_kind = 'cancelled' and r.notice_sent_at is not null)) then
    v_token := private.new_token();
  end if;
  begin
    update public.reservations
       set status = 'confirmed', cancelled_at = null, cancelled_by = null, cancelled_via = null, cancel_push_at = null,
           staff_revision = staff_revision + 1,
           notice_token_hash = coalesce(private.token_hash(v_token), notice_token_hash),
           notice_kind    = case when v_token is not null then 'confirmed' else notice_kind end,
           notice_sent_at = case when v_token is not null then null else notice_sent_at end
     where id = r.id;
  exception when exclusion_violation then
    return jsonb_build_object('ok', false, 'error', 'table_taken');
  end;
  return jsonb_build_object('ok', true)
    || case when v_token is not null then jsonb_build_object('notice_token', v_token) else '{}'::jsonb end;
end;
$$;


-- „Goście wyszli” (true): stolik wolny od tej minuty, także online. false = cofnięcie, o ile nikt go nie zajął.
create or replace function public.staff_mark_left(p_id uuid, p_left boolean default true)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r     public.reservations;
  v_now timestamptz := date_trunc('minute', now());
begin
  select * into r from public.reservations where id = p_id and public.is_staff(restaurant_id) for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status <> 'confirmed' or p_left is null or p_left = (r.left_at is not null) then
    return jsonb_build_object('ok', false, 'error', 'not_confirmed');
  end if;

  if p_left then
    if now() < lower(r.period) then
      return jsonb_build_object('ok', false, 'error', 'too_early');
    end if;
    update public.reservations
       set left_at = now(), planned_end = upper(period),
           -- najkrócej minuta od zajęcia stolika; po czasie koniec zostaje, jaki był
           period = tstzrange(lower(period),
                              least(upper(period), greatest(v_now, coalesce(hold_from, lower(period)) + interval '1 minute')), '[)')
     where id = r.id;
    return jsonb_build_object('ok', true);
  end if;

  begin
    update public.reservations
       set left_at = null, planned_end = null, period = tstzrange(lower(period), coalesce(planned_end, upper(period)), '[)')
     where id = r.id;
  exception when exclusion_violation then
    return jsonb_build_object('ok', false, 'error', 'table_taken');
  end;
  return jsonb_build_object('ok', true);
end;
$$;


-- „Siedzą dłużej”: koniec przesuwa się o p_minutes (gdy czas już minął: od teraz).
-- Błąd table_taken podaje next_time = kiedy przy tym stoliku zaczyna następna rezerwacja.
create or replace function public.staff_extend(p_id uuid, p_minutes int default 30)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r      public.reservations;
  v_tz   text;
  v_end  timestamptz;
  v_next timestamptz;
begin
  select * into r from public.reservations where id = p_id and public.is_staff(restaurant_id) for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status <> 'confirmed' or r.left_at is not null then
    return jsonb_build_object('ok', false, 'error', 'not_confirmed');
  end if;
  if p_minutes is null or p_minutes not between 5 and 240 or now() < lower(r.period) or now() > upper(r.period) + interval '3 hours' then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  v_end := greatest(upper(r.period), date_trunc('minute', now())) + make_interval(mins => p_minutes);
  if v_end - lower(r.period) > interval '16 hours' then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  select timezone into v_tz from public.settings where restaurant_id = r.restaurant_id;
  begin
    update public.reservations set period = tstzrange(lower(period), v_end, '[)') where id = r.id;
  exception when exclusion_violation then
    select min(lower(o.period)) into v_next from private.table_holds o
     where o.table_id = any (r.table_id || r.extra_table_ids) and o.reservation_id <> r.id
       and o.period && tstzrange(upper(r.period), v_end, '[)');
    return jsonb_build_object('ok', false, 'error', 'table_taken', 'next_time', to_char(v_next at time zone v_tz, 'HH24:MI'));
  end;
  -- wizyta mogła już trafić do historii jako zakończona; nic nie szkodzi, liczy się raz
  return jsonb_build_object('ok', true, 'end_time', to_char(v_end at time zone v_tz, 'HH24:MI'));
end;
$$;


-- „Spóźnią się o …” (null = cofnięcie). „Nie przyszedł” czeka wtedy o tyle dłużej.
create or replace function public.staff_set_eta(p_id uuid, p_minutes int default null)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_minutes is not null and p_minutes not between 5 and 180 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  update public.reservations r set eta_min = p_minutes
   where r.id = p_id and public.is_staff(r.restaurant_id) and r.status = 'confirmed' and r.arrived_at is null
  returning r.id into v_id;
  if v_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_confirmed');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.staff_mark_no_show(p_id uuid)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r public.reservations;
  s public.settings;
begin
  select * into r from public.reservations where id = p_id and public.is_staff(restaurant_id) for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status <> 'confirmed' then
    return jsonb_build_object('ok', false, 'error', 'not_confirmed');
  end if;
  if r.arrived_at is not null or r.left_at is not null then
    return jsonb_build_object('ok', false, 'error', 'arrived');
  end if;
  select * into s from public.settings where restaurant_id = r.restaurant_id;
  if now() < lower(r.period) + make_interval(mins => s.noshow_grace_min + coalesce(r.eta_min, 0)) then
    return jsonb_build_object('ok', false, 'error', 'too_early');
  end if;
  update public.reservations
     set status = 'no_show', no_show_at = now(), no_show_by = auth.uid()
   where id = r.id;
  return jsonb_build_object('ok', true);
end;
$$;


-- ---------------------------------------------------------------------
-- Lista oczekujących
-- ---------------------------------------------------------------------
create or replace function public.staff_waitlist(p_slug text, p_date date)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x public.restaurants;
begin
  x := private.require_staff(p_slug);
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', w.id, 'time', w.wanted_time, 'party_size', w.party_size,
             'guest_name', w.guest_name, 'guest_phone', w.guest_phone, 'note', w.note, 'created_at', w.created_at)
           order by w.created_at)
    from public.waitlist w where w.restaurant_id = x.id and w.day = p_date
  ), '[]'::jsonb);
end;
$$;

create or replace function public.staff_waitlist_add(
  p_slug text, p_date date, p_time text, p_party int, p_name text, p_phone text default null, p_note text default null
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x       public.restaurants;
  v_today date;
  v_id    uuid;
begin
  x := private.require_staff(p_slug);
  select (now() at time zone timezone)::date into v_today from public.settings where restaurant_id = x.id;
  p_name  := nullif(btrim(p_name), '');
  p_phone := nullif(btrim(p_phone), '');
  p_note  := nullif(btrim(p_note), '');
  p_time  := nullif(btrim(p_time), '');
  if p_date is null or p_date < v_today or p_date > v_today + 366
     or (p_time is not null and private.time_to_min(p_time) is null)
     or p_party is null or p_party not between 1 and 50
     or p_name is null or char_length(p_name) > 80
     or (p_phone is not null and p_phone !~ '^\+[1-9][0-9]{7,14}$')
     or (p_note is not null and char_length(p_note) > 200) then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if (select count(*) from public.waitlist where restaurant_id = x.id and day = p_date) >= 50 then
    return jsonb_build_object('ok', false, 'error', 'limit');
  end if;
  insert into public.waitlist (restaurant_id, day, wanted_time, party_size, guest_name, guest_phone, note, created_by)
  values (x.id, p_date, p_time, p_party, p_name, p_phone, p_note, auth.uid())
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.staff_waitlist_remove(p_id uuid)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  delete from public.waitlist w where w.id = p_id and public.is_staff(w.restaurant_id) returning w.id into v_id;
  if v_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;


-- ---------------------------------------------------------------------
-- Tylko serwer strony (service_role): mail o zmianie / anulowaniu / przywróceniu i push o odwołaniu
-- ---------------------------------------------------------------------
create or replace function public.claim_notice_mail(p_slug text, p_token text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r public.reservations;
begin
  select * into r from public.reservations
   where notice_token_hash = private.token_hash(p_token)
     and restaurant_id = (private.restaurant_by_slug(p_slug)).id
   for update;
  if not found or r.guest_email is null or r.notice_kind is null
     or (r.notice_kind = 'cancelled') <> (r.status = 'cancelled') or r.status = 'no_show' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.notice_sent_at is not null then
    return jsonb_build_object('ok', false, 'error', 'already_sent');
  end if;
  update public.reservations set notice_sent_at = now() where id = r.id returning * into r;
  return jsonb_build_object('ok', true, 'kind', r.notice_kind) || private.mail_payload(r);
end;
$$;

create or replace function public.release_notice_mail(p_slug text, p_token text)
returns void
language sql volatile
security definer
set search_path = ''
as $$
  update public.reservations set notice_sent_at = null
   where notice_token_hash = private.token_hash(p_token)
     and restaurant_id = (private.restaurant_by_slug(p_slug)).id;
$$;

-- Gość odwołał z linku → jedno powiadomienie do obsługi. Drugie wywołanie albo stare odwołanie: { ok: false }.
create or replace function public.claim_guest_cancel_push(p_slug text, p_token text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r public.reservations;
begin
  update public.reservations set cancel_push_at = now()
   where id = private.reservation_id_by_token(p_token)
     and restaurant_id = (private.restaurant_by_slug(p_slug)).id
     and status = 'cancelled' and cancelled_via = 'guest'
     and cancel_push_at is null and cancelled_at > now() - interval '1 hour'
  returning * into r;
  if r.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'reservation', private.reservation_json(r));
end;
$$;

-- Poranny mail jak w 0004 + zsunięte stoliki i licznik spóźnień.
create or replace function public.claim_digest(p_slug text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x       public.restaurants;
  s       public.settings;
  v_today date;
  v_from  timestamptz;
  v_to    timestamptz;
begin
  x := private.restaurant_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into s from public.settings where restaurant_id = x.id for update;
  v_today := (now() at time zone s.timezone)::date;

  if not s.daily_digest or x.notify_email is null
     or extract(hour from now() at time zone s.timezone) < s.digest_hour
     or s.digest_sent_on is not distinct from v_today then
    return jsonb_build_object('ok', true, 'due', false);
  end if;

  update public.settings set digest_sent_on = v_today where restaurant_id = x.id;
  v_from := v_today::timestamp at time zone s.timezone;
  v_to   := (v_today + 1)::timestamp at time zone s.timezone;

  return jsonb_build_object(
    'ok', true, 'due', true,
    'to', x.notify_email,
    'date', to_char(v_today, 'YYYY-MM-DD'),
    'restaurant', private.restaurant_json(x.id),
    'reservations', coalesce((
      select jsonb_agg(jsonb_build_object(
               'time', to_char(lower(r.period) at time zone s.timezone, 'HH24:MI'),
               'end_time', to_char(upper(r.period) at time zone s.timezone, 'HH24:MI'),
               'party_size', r.party_size, 'table_label', private.table_label(r), 'guest_name', r.guest_name,
               'guest_phone', r.guest_phone, 'comment', r.comment, 'source', r.source,
               'confirmed', r.guest_confirmed_at is not null,
               'lates', case when r.guest_id is null then 0 else private.guest_lates(r.guest_id) end,
               'no_shows', (select count(*) from public.guest_visits v where v.guest_id = r.guest_id and v.outcome = 'no_show'))
             order by lower(r.period), t.sort)
      from public.reservations r
      join public.dining_tables t on t.id = r.table_id
      where r.restaurant_id = x.id and r.status = 'confirmed'
        and lower(r.period) >= v_from and lower(r.period) < v_to
    ), '[]'::jsonb),
    'closures', coalesce((
      select jsonb_agg(private.closure_json(c, s.timezone) order by lower(c.period))
      from public.closures c
      where c.restaurant_id = x.id and c.period && tstzrange(v_from, v_to, '[)')
    ), '[]'::jsonb),
    'new_inquiries', (select count(*) from public.inquiries i where i.restaurant_id = x.id and i.status = 'new')
  );
end;
$$;


-- ---------------------------------------------------------------------
-- Ustawienia: sala przy stoliku; zsunięte stoliki liczą się przy wyłączaniu i zmniejszaniu stolika
-- ---------------------------------------------------------------------
create or replace function private.settings_json(p_restaurant uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'restaurant', jsonb_build_object(
      'name', x.name, 'phone', x.phone, 'online_booking', x.active, 'notify_email', x.notify_email),
    'settings', jsonb_build_object(
      'max_party',               s.max_party,
      'durations_min',           s.durations_min,
      'default_duration_min',    s.default_duration_min,
      'min_lead_min',            s.min_lead_min,
      'booking_horizon_days',    s.booking_horizon_days,
      'max_active_per_phone',    s.max_active_per_phone,
      'guest_cancel_min_before', s.guest_cancel_min_before,
      'noshow_grace_min',        s.noshow_grace_min,
      'reminders',               s.reminders,
      'daily_digest',            s.daily_digest,
      'digest_hour',             s.digest_hour,
      'rules_text',              s.rules_text,
      'rules_translations',      s.rules_translations
    ),
    'hours', coalesce((
      select jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens_min', h.opens_min, 'closes_min', h.closes_min)
                       order by h.weekday)
      from public.opening_hours h where h.restaurant_id = x.id
    ), '[]'::jsonb),
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'label', t.label, 'seats', t.seats, 'min_party', t.min_party, 'active', t.active, 'room', t.room,
               'upcoming', (select count(*) from public.reservations r
                             where r.restaurant_id = x.id and (r.table_id = t.id or t.id = any (r.extra_table_ids))
                               and r.status = 'confirmed' and lower(r.period) > now()))
             order by t.active desc, t.sort, t.id)
      from public.dining_tables t where t.restaurant_id = x.id
    ), '[]'::jsonb)
  )
  from public.restaurants x
  join public.settings s on s.restaurant_id = x.id
  where x.id = p_restaurant;
$$;

drop function if exists public.staff_add_table(text, text, int, int);
create or replace function public.staff_add_table(p_slug text, p_label text, p_seats int, p_min_party int default 1, p_room text default null)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x        public.restaurants;
  v_label  text := btrim(coalesce(p_label, ''));
  v_room   text := nullif(btrim(coalesce(p_room, '')), '');
  v_msg    text;
  v_code   text;
  v_detail text;
begin
  x := private.require_owner(p_slug);
  perform pg_advisory_xact_lock(hashtextextended('settings:' || x.id::text, 0));

  begin
    if char_length(v_label) not between 1 and 20 then
      perform private.refuse('invalid', 'Oznaczenie stolika: od 1 do 20 znaków (np. „5” albo „okno 2”).', jsonb_build_object('field', 'label'));
    end if;
    if p_seats is null or p_seats not between 1 and 30 then
      perform private.refuse('invalid', 'Liczba miejsc przy stoliku: od 1 do 30.', jsonb_build_object('field', 'seats'));
    end if;
    p_min_party := coalesce(p_min_party, 1);
    if p_min_party not between 1 and p_seats then
      perform private.refuse('invalid', '„Od ilu osób” musi być liczbą od 1 do liczby miejsc przy stoliku.', jsonb_build_object('field', 'min_party'));
    end if;
    if char_length(v_room) > 40 then
      perform private.refuse('invalid', 'Nazwa sali: najwyżej 40 znaków.', jsonb_build_object('field', 'room'));
    end if;
    if exists (select 1 from public.dining_tables where restaurant_id = x.id and lower(label) = lower(v_label)) then
      perform private.refuse('label_taken', 'Stolik „' || v_label || '” już jest na liście (także wyłączony). Wybierz inne oznaczenie.', jsonb_build_object('field', 'label'));
    end if;
    if (select count(*) from public.dining_tables where restaurant_id = x.id) >= 60 then
      perform private.refuse('too_many_tables', 'Można mieć najwyżej 60 stolików.', jsonb_build_object('field', 'tables'));
    end if;

    insert into public.dining_tables (restaurant_id, label, seats, min_party, room, sort)
    values (x.id, v_label, p_seats, p_min_party, v_room,
            coalesce((select max(sort) from public.dining_tables where restaurant_id = x.id), 0) + 1);

    return jsonb_build_object('ok', true) || private.settings_json(x.id);
  exception
    when sqlstate 'RS422' then
      get stacked diagnostics v_msg = message_text, v_code = pg_exception_hint, v_detail = pg_exception_detail;
      return private.refusal_json(v_code, v_msg, v_detail);
  end;
end;
$$;

-- p_room: null = bez zmiany, '' = bez nazwy sali. Zmiana sali kasuje pozycję (była liczona w starej sali).
drop function if exists public.staff_update_table(text, smallint, int, int, boolean);
create or replace function public.staff_update_table(
  p_slug text, p_table_id smallint, p_seats int default null, p_min_party int default null, p_active boolean default null,
  p_room text default null
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x        public.restaurants;
  s        public.settings;
  t        public.dining_tables;
  v_seats  int;
  v_min    int;
  v_active boolean;
  v_room   text;
  v_conf   jsonb;
  v_msg    text;
  v_code   text;
  v_detail text;
begin
  x := private.require_owner(p_slug);
  perform pg_advisory_xact_lock(hashtextextended('settings:' || x.id::text, 0));

  begin
    select * into s from public.settings where restaurant_id = x.id;
    select * into t from public.dining_tables where id = p_table_id and restaurant_id = x.id for update;
    if not found then
      perform private.refuse('not_found', 'Nie ma takiego stolika.');
    end if;

    v_seats  := coalesce(p_seats, t.seats);
    v_min    := coalesce(p_min_party, t.min_party);
    v_active := coalesce(p_active, t.active);
    v_room   := case when p_room is null then t.room else nullif(btrim(p_room), '') end;
    if v_seats not between 1 and 30 then
      perform private.refuse('invalid', 'Liczba miejsc przy stoliku: od 1 do 30.', jsonb_build_object('field', 'seats'));
    end if;
    if v_min not between 1 and v_seats then
      perform private.refuse('invalid', '„Od ilu osób” musi być liczbą od 1 do liczby miejsc przy stoliku.', jsonb_build_object('field', 'min_party'));
    end if;
    if char_length(v_room) > 40 then
      perform private.refuse('invalid', 'Nazwa sali: najwyżej 40 znaków.', jsonb_build_object('field', 'room'));
    end if;

    if t.active then
      select coalesce(jsonb_agg(private.conflict_json(r, t.label, s.timezone) order by lower(r.period)), '[]'::jsonb)
        into v_conf
        from public.reservations r
       where r.restaurant_id = x.id and (r.table_id = t.id or t.id = any (r.extra_table_ids))
         and r.status = 'confirmed' and lower(r.period) > now()
         and (not v_active
              or (cardinality(r.extra_table_ids) = 0
                  and r.party_size between t.min_party and t.seats and r.party_size not between v_min and v_seats)
              or (cardinality(r.extra_table_ids) > 0
                  and r.party_size > private.seats_sum(x.id, r.table_id || r.extra_table_ids) - t.seats + v_seats));
      if jsonb_array_length(v_conf) > 0 then
        perform private.refuse_conflicts(
          case when v_active then 'Nie zapisano zmian stolika „' || t.label || '”.'
               else 'Nie wyłączono stolika „' || t.label || '”.' end,
          v_conf);
      end if;
    end if;

    update public.dining_tables
       set seats = v_seats, min_party = v_min, active = v_active, room = v_room,
           pos_x = case when v_room is distinct from t.room then null else pos_x end,
           pos_y = case when v_room is distinct from t.room then null else pos_y end
     where id = t.id;
    perform private.check_max_party(x.id, s.max_party);

    return jsonb_build_object('ok', true) || private.settings_json(x.id);
  exception
    when sqlstate 'RS422' then
      get stacked diagnostics v_msg = message_text, v_code = pg_exception_hint, v_detail = pg_exception_detail;
      return private.refusal_json(v_code, v_msg, v_detail);
  end;
end;
$$;


-- =====================================================================
-- Uprawnienia
-- =====================================================================
revoke all on all functions in schema private from public, anon, authenticated;

do $$
declare
  f text;
begin
  -- obsługa (zalogowana; każda funkcja sama sprawdza restaurację)
  foreach f in array array[
    'staff_config(text)', 'staff_reservations(text, date)', 'staff_guest(uuid)', 'staff_delete_guest(uuid)',
    'staff_create_reservation(text, uuid, text, date, text, int, int, text, text, text, text, smallint, text, smallint[])',
    'staff_update_reservation(uuid, date, text, int, int, smallint[], boolean, timestamptz, timestamptz, int)',
    'staff_cancel_reservation(uuid, boolean)', 'staff_restore_reservation(uuid)', 'staff_mark_left(uuid, boolean)',
    'staff_extend(uuid, int)', 'staff_set_eta(uuid, int)', 'staff_mark_no_show(uuid)',
    'staff_waitlist(text, date)', 'staff_waitlist_add(text, date, text, int, text, text, text)', 'staff_waitlist_remove(uuid)',
    'staff_add_table(text, text, int, int, text)', 'staff_update_table(text, smallint, int, int, boolean, text)'
  ] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;

  -- tylko funkcje Cloudflare Pages strony (klucz secret)
  foreach f in array array[
    'change_reservation_by_token(text, date, text, int, int)', 'claim_digest(text)',
    'claim_notice_mail(text, text)', 'release_notice_mail(text, text)', 'claim_guest_cancel_push(text, text)'
  ] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to service_role';
  end loop;
end;
$$;

-- gość z linkiem z maila
revoke all on function public.confirm_attendance_by_token(text) from public, anon, authenticated;
grant execute on function public.confirm_attendance_by_token(text) to anon, authenticated;

-- Realtime panelu: lista oczekujących.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'waitlist') then
    alter publication supabase_realtime add table public.waitlist;
  end if;
end;
$$;

notify pgrst, 'reload schema';
