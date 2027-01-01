-- =====================================================================
-- RSaaS — 0004: rozbudowa (listopad 2026)
--
--   · status „nie przyszedł” (no_show) obok potwierdzonej i odwołanej,
--   · źródło rezerwacji: online / telefon / z ulicy (walk-in), skąd przyszedł gość (ref),
--   · język gościa (pl / en / de) — w nim wychodzą maile,
--   · blokady dni i godzin (święta, nagłe zamknięcie),
--   · zmiana terminu przez gościa z linku w mailu,
--   · baza gości z historią wizyt (usuwana po settings.guest_retention_months),
--   · zapytania o grupy ponad limit online i lokal na wyłączność,
--   · przypomnienie dzień przed i poranny mail z listą dnia (wysyła /api/cron strony).
--
-- Uruchom po 0001–0003, w całości. Potem supabase/tests/booking_test.sql
-- i supabase/tests/features_test.sql — oba muszą skończyć się „WSZYSTKIE TESTY OK”.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Restauracje i ustawienia
-- ---------------------------------------------------------------------
alter table public.restaurants
  add column notify_email text check (notify_email is null
    or (char_length(notify_email) <= 254 and notify_email ~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'));

comment on column public.restaurants.notify_email is
  'Skrzynka restauracji: zapytania o grupy i poranny mail z listą dnia. Gość jej nie widzi (nie ma jej w get_public_config).';

alter table public.settings
  add column noshow_grace_min       smallint not null default 15  check (noshow_grace_min between 0 and 120),
  add column reminders              boolean  not null default true,
  add column daily_digest           boolean  not null default true,
  add column digest_hour            smallint not null default 9   check (digest_hour between 5 and 14),
  add column digest_sent_on         date,
  add column inquiries              boolean  not null default true,
  add column guest_retention_months smallint not null default 24  check (guest_retention_months between 1 and 60),
  add column rules_translations     jsonb    not null default '{}'
    check (jsonb_typeof(rules_translations) = 'object' and octet_length(rules_translations::text) <= 8000);

comment on column public.settings.rules_translations is
  'Zasady rezerwacji w innych językach: {"en": "…", "de": "…", "uk": "…"}. Brak języka = widget pokazuje rules_text (po polsku).';

comment on column public.settings.noshow_grace_min is
  'Po tylu minutach od startu panel podświetla rezerwację i pokazuje „Nie przyszedł”. Nic nie dzieje się samo.';
comment on column public.settings.guest_retention_months is
  'Baza gości: profil i historia wizyt znikają po tylu miesiącach od ostatniej wizyty. RODO — patrz TODO.md.';


-- ---------------------------------------------------------------------
-- Baza gości. Gość = numer telefonu w danej restauracji (A i B nie dzielą gości).
-- Historia wizyt żyje dłużej niż rezerwacje (te znikają po retention_days),
-- dlatego wizyty mają własną, chudą tabelę: data, liczba osób, przyszedł / nie przyszedł.
-- ---------------------------------------------------------------------
create table public.guests (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  phone         text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  email         text check (email is null or char_length(email) <= 254),
  note          text check (note is null or char_length(note) <= 500),
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  unique (restaurant_id, phone),
  unique (restaurant_id, id)
);

comment on column public.guests.note is 'Notatka obsługi, np. „alergia na orzechy”. Bez danych o zdrowiu ponad to, co gość sam podał.';
comment on column public.guests.last_seen_at is 'Start najpóźniejszej rezerwacji. Od niego liczy się guest_retention_months.';

create table public.guest_visits (
  reservation_id uuid primary key,              -- bez klucza obcego: rezerwacja znika po retention_days, wizyta zostaje
  guest_id       uuid not null,
  restaurant_id  uuid not null,
  visit_at       timestamptz not null,
  party_size     smallint not null,
  outcome        text not null check (outcome in ('visit', 'no_show')),
  foreign key (restaurant_id, guest_id) references public.guests (restaurant_id, id) on delete cascade
);
create index guest_visits_guest_idx on public.guest_visits (guest_id, visit_at desc);


-- ---------------------------------------------------------------------
-- Rezerwacje: nowe kolumny
-- ---------------------------------------------------------------------
alter table public.reservations drop constraint reservations_status_check;
alter table public.reservations
  add constraint reservations_status_check check (status in ('confirmed', 'cancelled', 'no_show'));

alter table public.reservations alter column guest_phone drop not null;

alter table public.reservations
  add column source               text not null default 'online' check (source in ('online', 'phone', 'walk_in')),
  add column ref                  text check (ref is null or ref ~ '^[a-z0-9_-]{1,30}$'),
  add column lang                 text not null default 'pl' check (lang in ('pl', 'en', 'de', 'uk')),
  add column guest_id             uuid,
  add column created_by           uuid,
  add column revision             smallint not null default 0,
  add column no_show_at           timestamptz,
  add column arrived_at           timestamptz,   -- obsługa kliknęła „Przyszli” (zdejmuje podświetlenie „spóźnia się”)
  add column no_show_by           uuid,
  add column reminder_token_hash  bytea unique,
  add column reminder_sent_at     timestamptz,
  add column confirmation_sent_at timestamptz,
  add constraint reservations_phone_required check (guest_phone is not null or source = 'walk_in'),
  add constraint reservations_guest_fk foreign key (restaurant_id, guest_id)
    references public.guests (restaurant_id, id) on delete set null (guest_id);

comment on column public.reservations.status is
  'confirmed = stolik zajęty · cancelled = odwołana · no_show = nie przyszedł (stolik wolny od chwili oznaczenia).';
comment on column public.reservations.ref is 'Skąd przyszedł gość rezerwujący online, np. google, instagram (z ?ref= w linku).';
comment on column public.reservations.revision is 'Licznik zmian terminu przez gościa. SEQUENCE w pliku .ics, żeby kalendarz podmienił wydarzenie.';
comment on column public.reservations.reminder_token_hash is
  'Drugi token (z maila z przypomnieniem). Działa tak samo jak cancel_token_hash. Sam token nie jest przechowywany.';

create index reservations_guest_idx on public.reservations (guest_id) where guest_id is not null;
create index reservations_reminder_idx on public.reservations (restaurant_id, lower(period))
  where status = 'confirmed' and reminder_sent_at is null and guest_email is not null;


-- ---------------------------------------------------------------------
-- Blokady: okres, w którym restauracja nie przyjmuje rezerwacji online
-- (cały dzień, kilka dni albo kilka godzin). Istniejących rezerwacji nie ruszają —
-- panel pokazuje je, żeby obsługa mogła zadzwonić.
-- ---------------------------------------------------------------------
create table public.closures (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  period        tstzrange not null check (not isempty(period) and lower_inc(period) and not upper_inc(period)),
  reason        text not null default '' check (char_length(reason) <= 120),
  created_by    uuid,
  created_at    timestamptz not null default now(),
  check (upper(period) - lower(period) <= interval '366 days')
);
create index closures_restaurant_period_idx on public.closures using gist (restaurant_id, period);

comment on column public.closures.reason is 'Widzi tylko obsługa (np. „Wigilia”, „awaria kuchni”). Gość widzi po prostu brak godzin.';


-- ---------------------------------------------------------------------
-- Zapytania: grupa większa niż limit online albo lokal na wyłączność.
-- status: new = czeka na odpowiedź restauracji · handled = obsłużone.
-- ---------------------------------------------------------------------
create table public.inquiries (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  request_id    uuid not null unique,
  kind          text not null check (kind in ('group', 'exclusive')),
  event_date    date not null,
  event_time    text check (event_time is null or event_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  party_size    smallint not null check (party_size between 1 and 500),
  guest_name    text not null check (char_length(btrim(guest_name)) between 1 and 80),
  guest_phone   text not null check (guest_phone ~ '^\+[1-9][0-9]{7,14}$'),
  guest_email   text not null check (char_length(guest_email) <= 254),
  message       text check (message is null or char_length(message) <= 1000),
  lang          text not null default 'pl' check (lang in ('pl', 'en', 'de', 'uk')),
  status        text not null default 'new' check (status in ('new', 'handled')),
  handled_at    timestamptz,
  handled_by    uuid,
  created_at    timestamptz not null default now()
);
create index inquiries_restaurant_idx on public.inquiries (restaurant_id, status, event_date);


-- =====================================================================
-- Funkcje pomocnicze
-- =====================================================================

-- Rezerwacja po tokenie z maila: potwierdzenie albo przypomnienie.
create or replace function private.reservation_id_by_token(p_token text)
returns uuid
language sql stable
set search_path = ''
as $$
  select r.id from public.reservations r
  where private.token_hash(p_token) is not null
    and (r.cancel_token_hash = private.token_hash(p_token) or r.reminder_token_hash = private.token_hash(p_token))
  limit 1;
$$;

create or replace function private.new_token()
returns text
language sql volatile
set search_path = ''
as $$
  -- 64 znaki hex z dwóch losowych UUID (244 bity losowości), jak w create_reservation.
  select encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex');
$$;

create or replace function private.time_to_min(p_time text)
returns int
language sql immutable
set search_path = ''
as $$
  select case when p_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
              then split_part(p_time, ':', 1)::int * 60 + split_part(p_time, ':', 2)::int end;
$$;


-- Wolne stoliki; p_ignore = rezerwacja, która właśnie się przesuwa (jej własny stolik się nie liczy).
drop function private.free_tables(uuid, tstzrange, int);
create function private.free_tables(p_restaurant uuid, p_period tstzrange, p_party int, p_ignore uuid default null)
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
      select 1 from public.reservations r
      where r.table_id = t.id
        and r.status = 'confirmed'
        and r.period && p_period
        and r.id is distinct from p_ignore
    )
  order by t.seats, t.sort, t.id;
$$;


-- Reguły terminu online + blokady.
create or replace function private.slot_error(
  p_restaurant uuid, p_date date, p_start_min int, p_duration_min int, p_party int, p_now timestamptz
) returns text
language plpgsql stable
set search_path = ''
as $$
declare
  s        public.settings;
  oh       public.opening_hours;
  v_period tstzrange;
  v_today  date;
begin
  select * into s from public.settings where restaurant_id = p_restaurant;
  if not found then
    return 'not_configured';
  end if;

  if p_date is null or p_start_min is null or p_duration_min is null or p_party is null then
    return 'invalid';
  end if;
  if not (p_duration_min = any (s.durations_min)) then
    return 'invalid_duration';
  end if;
  if p_party < 1 or p_party > s.max_party then
    return 'invalid_party';
  end if;

  select * into oh from public.opening_hours
   where restaurant_id = p_restaurant and weekday = extract(isodow from p_date);
  if not found then
    return 'closed';
  end if;

  if p_start_min < oh.opens_min
     or (p_start_min - oh.opens_min) % s.slot_interval_min <> 0 then
    return 'outside_hours';
  end if;

  v_period := private.slot_period(p_date, p_start_min, p_duration_min, s.timezone);

  if upper(v_period) > (p_date::timestamp + make_interval(mins => oh.closes_min)) at time zone s.timezone then
    return 'outside_hours';
  end if;

  v_today := (p_now at time zone s.timezone)::date;
  if p_date > v_today + s.booking_horizon_days then
    return 'beyond_horizon';
  end if;

  if lower(v_period) < p_now + make_interval(mins => s.min_lead_min) then
    return 'too_soon';
  end if;

  if exists (select 1 from public.closures c where c.restaurant_id = p_restaurant and c.period && v_period) then
    return 'blocked';
  end if;

  return null;
end;
$$;


-- Dni w horyzoncie, w które blokada zasłania całe godziny otwarcia (kalendarz gościa je wyszarza).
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
    and exists (
      select 1 from public.closures c
      where c.restaurant_id = p_restaurant
        and c.period @> tstzrange(
              (g.d::date::timestamp + make_interval(mins => oh.opens_min)) at time zone s.timezone,
              (g.d::date::timestamp + make_interval(mins => oh.closes_min)) at time zone s.timezone, '[)')
    );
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
    'revision',     r.revision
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
    -- zmiana terminu ma ten sam termin co odwołanie
    'changeable',    r.status = 'confirmed'
                     and p_now < lower(r.period) - make_interval(mins => s.guest_cancel_min_before),
    'cancel_min_before', s.guest_cancel_min_before,
    'deadline_date', to_char((lower(r.period) - make_interval(mins => s.guest_cancel_min_before)) at time zone s.timezone, 'YYYY-MM-DD'),
    'deadline_time', to_char((lower(r.period) - make_interval(mins => s.guest_cancel_min_before)) at time zone s.timezone, 'HH24:MI')
  )
  from public.settings s where s.restaurant_id = r.restaurant_id;
$$;


-- Dane do maila: rezerwacja + restauracja + adres gościa + reguła odwołania.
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
    'cancellable',       (private.guest_view(r, now()) ->> 'cancellable')::boolean
  )
  from public.settings s where s.restaurant_id = r.restaurant_id;
$$;


-- Obsługa tej restauracji? Rzuca forbidden, gdy nie. Zwraca restaurację.
create or replace function private.require_staff(p_slug text)
returns public.restaurants
language plpgsql stable
set search_path = ''
as $$
declare
  x public.restaurants;
begin
  x := private.restaurant_by_slug(p_slug);
  if x.id is null or auth.uid() is null or not exists (
       select 1 from public.staff where user_id = auth.uid() and restaurant_id = x.id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return x;
end;
$$;


-- ---------------------------------------------------------------------
-- Baza gości: każda rezerwacja z telefonem dopisuje / odświeża gościa
-- ---------------------------------------------------------------------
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
  -- Zmiana tej samej rezerwacji (np. termin): tylko odświeżamy „ostatnio widziany”.
  -- Gość usunięty na prośbę (guest_id = null) NIE wraca do bazy z powodu zmiany terminu.
  if tg_op = 'UPDATE' and new.guest_phone is not distinct from old.guest_phone then
    new.guest_id := old.guest_id;
    if old.guest_id is not null then
      update public.guests set last_seen_at = greatest(last_seen_at, lower(new.period)) where id = old.guest_id;
    end if;
    return new;
  end if;
  -- Imię i e-mail profilu ustala pierwsza rezerwacja: ktoś, kto zna cudzy numer, nie podmieni danych stałego gościa.
  insert into public.guests as g (restaurant_id, phone, name, email, last_seen_at)
  values (new.restaurant_id, new.guest_phone, new.guest_name, new.guest_email, lower(new.period))
  on conflict (restaurant_id, phone) do update
    set email        = coalesce(g.email, excluded.email),
        last_seen_at = greatest(g.last_seen_at, excluded.last_seen_at)
  returning g.id into new.guest_id;
  return new;
end;
$$;

create trigger reservations_link_guest
  before insert or update of guest_phone, guest_name, guest_email, period on public.reservations
  for each row execute function private.link_guest();


-- „Nie przyszedł” trafia do historii od razu; cofnięcie go usuwa.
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
  end if;
  return null;
end;
$$;

create trigger reservations_track_no_show
  after update of status on public.reservations
  for each row execute function private.track_no_show();


-- Zakończone, potwierdzone rezerwacje → wizyty. pg_cron co godzinę + przed retencją.
create or replace function private.record_visits()
returns int
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  insert into public.guest_visits (reservation_id, guest_id, restaurant_id, visit_at, party_size, outcome)
  select r.id, r.guest_id, r.restaurant_id, lower(r.period), r.party_size, 'visit'
  from public.reservations r
  where r.status = 'confirmed' and r.guest_id is not null and upper(r.period) < now()
  on conflict (reservation_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;


-- Retencja: rezerwacje (retention_days), blokady i zapytania po terminie, goście po guest_retention_months.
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


-- =====================================================================
-- Gość (klucz publishable)
-- =====================================================================

create or replace function public.get_public_config(p_slug text)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x public.restaurants;
  s public.settings;
begin
  x := private.restaurant_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into s from public.settings where restaurant_id = x.id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  return jsonb_build_object(
    'ok', true,
    'restaurant', jsonb_build_object(
      'id', x.id, 'name', x.name, 'address', x.address, 'phone', x.phone, 'active', x.active
    ),
    'settings', jsonb_build_object(
      'durations_min',        s.durations_min,
      'default_duration_min', s.default_duration_min,
      'max_party',            s.max_party,
      'booking_horizon_days', s.booking_horizon_days,
      'max_active_per_phone', s.max_active_per_phone,
      'rules_text',           s.rules_text,
      'rules_translations',   s.rules_translations,
      'inquiries',            s.inquiries and x.notify_email is not null
    ),
    'hours', coalesce((
      select jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens_min', h.opens_min, 'closes_min', h.closes_min)
                       order by h.weekday)
      from public.opening_hours h where h.restaurant_id = x.id
    ), '[]'::jsonb),
    'closed_dates', private.closed_dates(x.id)
  );
end;
$$;


-- Rezerwacja online: + język i źródło (ref). Stara sygnatura znika, żeby nie było dwóch wersji.
drop function public.create_reservation(text, uuid, date, text, int, int, text, text, text, text);
create function public.create_reservation(
  p_slug       text,
  p_request_id uuid,
  p_date       date,
  p_time       text,
  p_party      int,
  p_duration   int,
  p_name       text,
  p_phone      text,
  p_email      text default null,
  p_comment    text default null,
  p_lang       text default 'pl',
  p_ref        text default null
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x         public.restaurants;
  s         public.settings;
  v_row     public.reservations;
  v_start   int;
  v_err     text;
  v_period  tstzrange;
  v_active  int;
  v_token   text;
  t         record;
begin
  if p_request_id is null then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  x := private.restaurant_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  select * into v_row from public.reservations where request_id = p_request_id;
  if found then
    if v_row.restaurant_id <> x.id then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
    return jsonb_build_object('ok', true, 'created', false,
      'reservation', private.reservation_json(v_row), 'restaurant', private.restaurant_json(x.id));
  end if;

  if not x.active then
    return jsonb_build_object('ok', false, 'error', 'closed_online');
  end if;

  select * into s from public.settings where restaurant_id = x.id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_configured');
  end if;

  v_start := private.time_to_min(p_time);
  if v_start is null then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  v_err := private.slot_error(x.id, p_date, v_start, p_duration, p_party, now());
  if v_err is not null then
    return jsonb_build_object('ok', false, 'error', v_err);
  end if;

  p_name    := nullif(btrim(p_name), '');
  p_phone   := btrim(p_phone);
  p_email   := nullif(lower(btrim(p_email)), '');
  p_comment := nullif(btrim(p_comment), '');
  p_lang    := coalesce(p_lang, 'pl');
  p_ref     := nullif(lower(btrim(p_ref)), '');

  if p_name is null or char_length(p_name) > 80
     or p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$'
     or p_email is null or char_length(p_email) > 254
     or p_email !~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'
     or (p_comment is not null and char_length(p_comment) > 500)
     or p_lang not in ('pl', 'en', 'de', 'uk')
     or (p_ref is not null and p_ref !~ '^[a-z0-9_-]{1,30}$')
  then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('reservation-phone:' || x.id::text || ':' || p_phone, 0));
  select count(*) into v_active
  from public.reservations
  where restaurant_id = x.id and guest_phone = p_phone and status = 'confirmed' and upper(period) > now();
  if v_active >= s.max_active_per_phone then
    return jsonb_build_object('ok', false, 'error', 'limit');
  end if;

  v_period := private.slot_period(p_date, v_start, p_duration, s.timezone);
  v_token := private.new_token();

  for t in select * from private.free_tables(x.id, v_period, p_party)
  loop
    begin
      insert into public.reservations
        (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, guest_email, comment,
         cancel_token_hash, lang, ref, source, confirmation_sent_at)
      values
        (x.id, p_request_id, t.id, v_period, p_party, p_name, p_phone, p_email, p_comment,
         private.token_hash(v_token), p_lang, p_ref, 'online', now())
      returning * into v_row;

      return jsonb_build_object(
        'ok', true,
        'created', true,
        'reservation', private.reservation_json(v_row),
        'restaurant', private.restaurant_json(x.id),
        'cancel_token', v_token,
        'cancel_min_before', s.guest_cancel_min_before,
        'cancellable', (private.guest_view(v_row, now()) ->> 'cancellable')::boolean
      );
    exception
      when exclusion_violation then
        null;
      when unique_violation then
        select * into v_row from public.reservations where request_id = p_request_id and restaurant_id = x.id;
        if not found then
          raise;
        end if;
        return jsonb_build_object('ok', true, 'created', false,
          'reservation', private.reservation_json(v_row), 'restaurant', private.restaurant_json(x.id));
    end;
  end loop;

  return jsonb_build_object('ok', false, 'error', 'slot_taken');
end;
$$;


create or replace function public.reservation_by_token(p_token text)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  r public.reservations;
begin
  select * into r from public.reservations where id = private.reservation_id_by_token(p_token);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'reservation', private.guest_view(r, now()));
end;
$$;


create or replace function public.cancel_reservation_by_token(p_token text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r public.reservations;
begin
  select * into r from public.reservations
   where id = private.reservation_id_by_token(p_token)
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status <> 'confirmed' then
    return jsonb_build_object('ok', false, 'error', 'already_cancelled');
  end if;
  if not (private.guest_view(r, now()) ->> 'cancellable')::boolean then
    return jsonb_build_object('ok', false, 'error', 'too_late');
  end if;

  update public.reservations
     set status = 'cancelled', cancelled_at = now(), cancelled_by = null, cancelled_via = 'guest'
   where id = r.id
  returning * into r;

  return jsonb_build_object('ok', true, 'reservation', private.guest_view(r, now()));
end;
$$;


-- get_available_slots jak w 0002, ale czas i grupa sprawdzone PRZED pętlą: dowolne p_duration
-- (np. -2 000 000 000) dawało setki milionów obrotów pętli na koszt bazy.
create or replace function public.get_available_slots(
  p_slug text, p_date date, p_party int, p_duration int
) returns table (start_time text)
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x  public.restaurants;
  s  public.settings;
  oh public.opening_hours;
  m  int;
begin
  x := private.restaurant_by_slug(p_slug);
  if x.id is null or not x.active then
    return;
  end if;
  select * into s from public.settings where restaurant_id = x.id;
  select * into oh from public.opening_hours where restaurant_id = x.id and weekday = extract(isodow from p_date);
  if s is null or oh is null or p_party is null or p_duration is null
     or not (p_duration = any (s.durations_min)) or p_party < 1 or p_party > s.max_party then
    return;
  end if;

  for m in select generate_series(oh.opens_min::int, oh.closes_min::int - p_duration, s.slot_interval_min::int)
  loop
    if private.slot_error(x.id, p_date, m, p_duration, p_party, now()) is null
       and exists (select 1 from private.free_tables(x.id, private.slot_period(p_date, m, p_duration, s.timezone), p_party))
    then
      start_time := lpad((m / 60)::text, 2, '0') || ':' || lpad((m % 60)::text, 2, '0');
      return next;
    end if;
  end loop;
end;
$$;


-- Wolne godziny przy zmianie terminu: jak get_available_slots, ale własny stolik gościa się nie liczy.
create or replace function public.available_slots_for_change(
  p_token text, p_date date, p_party int, p_duration int
) returns table (start_time text)
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  r  public.reservations;
  s  public.settings;
  oh public.opening_hours;
  m  int;
begin
  select * into r from public.reservations where id = private.reservation_id_by_token(p_token);
  if not found or not (private.guest_view(r, now()) ->> 'changeable')::boolean
     or not (select active from public.restaurants where id = r.restaurant_id) then
    return;
  end if;
  select * into s from public.settings where restaurant_id = r.restaurant_id;
  select * into oh from public.opening_hours where restaurant_id = r.restaurant_id and weekday = extract(isodow from p_date);
  if oh is null or p_party is null or p_duration is null
     or not (p_duration = any (s.durations_min)) or p_party < 1 or p_party > s.max_party then
    return;
  end if;

  for m in select generate_series(oh.opens_min::int, oh.closes_min::int - p_duration, s.slot_interval_min::int)
  loop
    if private.slot_error(r.restaurant_id, p_date, m, p_duration, p_party, now()) is null
       and exists (select 1 from private.free_tables(r.restaurant_id, private.slot_period(p_date, m, p_duration, s.timezone), p_party, r.id))
    then
      start_time := lpad((m / 60)::text, 2, '0') || ':' || lpad((m % 60)::text, 2, '0');
      return next;
    end if;
  end loop;
end;
$$;


-- ---------------------------------------------------------------------
-- public.change_reservation_by_token — gość przesuwa termin. Woła WYŁĄCZNIE /api/change
-- (service_role), bo po zmianie wychodzi mail z nowym terminem i plikiem .ics.
-- Te same reguły co rezerwacja online; ta sama rezerwacja i ten sam link w mailu.
-- Najwyżej 5 zmian na rezerwację: każda zmiana to mail, więc bez limitu dałoby się nimi zasypać skrzynkę.
-- Błędy: not_found · too_late · too_many_changes · unchanged · slot_taken · reguły slot_error
-- ---------------------------------------------------------------------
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
         set table_id = t.id, period = v_period, party_size = p_party,
             revision = revision + 1, reminder_sent_at = null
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


-- ---------------------------------------------------------------------
-- public.create_inquiry — zapytanie o grupę / lokal na wyłączność. Woła WYŁĄCZNIE /api/inquiry.
-- Błędy: invalid · not_found · disabled · limit · too_small
-- ---------------------------------------------------------------------
create or replace function public.create_inquiry(
  p_slug text, p_request_id uuid, p_kind text, p_date date, p_time text, p_party int,
  p_name text, p_phone text, p_email text, p_message text default null, p_lang text default 'pl'
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x       public.restaurants;
  s       public.settings;
  v_row   public.inquiries;
  v_today date;
  v_open  int;
begin
  x := private.restaurant_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into s from public.settings where restaurant_id = x.id;
  if not found or not s.inquiries or x.notify_email is null then
    return jsonb_build_object('ok', false, 'error', 'disabled');
  end if;

  select * into v_row from public.inquiries where request_id = p_request_id;
  if found then
    if v_row.restaurant_id <> x.id then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
    return jsonb_build_object('ok', true, 'created', false);
  end if;

  v_today   := (now() at time zone s.timezone)::date;
  p_name    := nullif(btrim(p_name), '');
  p_phone   := btrim(p_phone);
  p_email   := nullif(lower(btrim(p_email)), '');
  p_message := nullif(btrim(p_message), '');
  p_time    := nullif(btrim(p_time), '');
  p_lang    := coalesce(p_lang, 'pl');

  if p_request_id is null or p_kind is null or p_kind not in ('group', 'exclusive')
     or p_date is null or p_date < v_today or p_date > v_today + 730
     or (p_time is not null and private.time_to_min(p_time) is null)
     or p_party is null or p_party < 1 or p_party > 500
     or p_name is null or char_length(p_name) > 80
     or p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$'
     or p_email is null or char_length(p_email) > 254
     or p_email !~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'
     or (p_message is not null and char_length(p_message) > 1000)
     or p_lang not in ('pl', 'en', 'de', 'uk')
  then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  if p_kind = 'group' and p_party <= s.max_party then
    return jsonb_build_object('ok', false, 'error', 'too_small');
  end if;

  -- Chroni skrzynki: najwyżej 3 nieobsłużone zapytania z jednego numeru albo adresu
  -- i 20 nowych zapytań na godzinę na restaurację (każde to dwa maile).
  perform pg_advisory_xact_lock(hashtextextended('inquiry:' || x.id::text, 0));
  select count(*) into v_open from public.inquiries
   where restaurant_id = x.id and status = 'new' and (guest_phone = p_phone or guest_email = p_email);
  if v_open >= 3
     or (select count(*) from public.inquiries where restaurant_id = x.id and created_at > now() - interval '1 hour') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'limit');
  end if;

  insert into public.inquiries
    (restaurant_id, request_id, kind, event_date, event_time, party_size, guest_name, guest_phone, guest_email, message, lang)
  values
    (x.id, p_request_id, p_kind, p_date, p_time, p_party, p_name, p_phone, p_email, p_message, p_lang)
  returning * into v_row;

  return jsonb_build_object(
    'ok', true, 'created', true,
    'inquiry', jsonb_build_object(
      'id', v_row.id, 'kind', v_row.kind, 'date', to_char(v_row.event_date, 'YYYY-MM-DD'), 'time', v_row.event_time,
      'party_size', v_row.party_size, 'guest_name', v_row.guest_name, 'guest_phone', v_row.guest_phone,
      'guest_email', v_row.guest_email, 'message', v_row.message, 'lang', v_row.lang),
    'restaurant', private.restaurant_json(x.id),
    'notify_email', x.notify_email
  );
exception
  when unique_violation then
    return jsonb_build_object('ok', true, 'created', false);
end;
$$;


-- =====================================================================
-- Panel obsługi (zalogowany; każda funkcja sprawdza restaurację)
-- =====================================================================

-- Na start panelu: reguły, stoliki, blokady w najbliższym czasie.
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
      select jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label, 'seats', t.seats) order by t.sort, t.id)
      from public.dining_tables t where t.restaurant_id = x.id and t.active
    ), '[]'::jsonb)
  );
end;
$$;


-- Lista dnia: + źródło, „nie przyszedł”, licznik wizyt i niestawień gościa.
drop function public.staff_reservations(text, date);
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
  arrived_at      timestamptz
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
           t.label,
           t.seats,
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
           r.arrived_at
    from public.reservations r
    join public.dining_tables t on t.id = r.table_id
    left join public.guests g on g.id = r.guest_id
    where r.restaurant_id = x.id
      and lower(r.period) >= v_from and lower(r.period) < v_to
    order by lower(r.period), t.sort, t.label;
end;
$$;


-- ---------------------------------------------------------------------
-- public.staff_create_reservation — rezerwacja telefoniczna albo gość z ulicy.
-- Bez limitów gościa (wyprzedzenie, horyzont, limit na numer, siatka godzin, blokady):
-- obsługa wie, co robi. Ta sama blokada podwójnej rezerwacji (constraint) co online.
--   walk_in: start = teraz, p_date/p_time ignorowane, telefon i imię opcjonalne.
--   p_table_id: konkretny stolik; bez niego system dobiera jak online, a gdy nic nie pasuje —
--               dowolny wolny stolik z wystarczającą liczbą miejsc.
-- Odpowiedź: { ok, created, reservation, cancel_token? }  — token tylko, gdy podano e-mail
-- (panel woła wtedy /api/confirm-mail, które wysyła potwierdzenie).
-- Błędy: invalid · no_table · table_taken
-- ---------------------------------------------------------------------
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
  p_lang       text default 'pl'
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
  then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  v_period := tstzrange(v_start, v_start + make_interval(mins => p_duration), '[)');
  v_token  := case when p_email is not null then private.new_token() end;

  for t in
    select q.id from (
      -- 1) wskazany stolik
      select dt.id, 0 as pass, 0 as seats, 0 as sort
      from public.dining_tables dt
      where p_table_id is not null and dt.id = p_table_id and dt.restaurant_id = x.id and dt.active and dt.seats >= p_party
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
        (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, guest_email, comment,
         cancel_token_hash, lang, source, created_by)
      values
        (x.id, p_request_id, t.id, v_period, p_party, p_name, p_phone, p_email, p_comment,
         private.token_hash(v_token), p_lang, p_source, auth.uid())
      returning * into v_row;

      return jsonb_build_object('ok', true, 'created', true, 'reservation', private.reservation_json(v_row))
        || case when v_token is not null then jsonb_build_object('cancel_token', v_token) else '{}'::jsonb end;
    exception
      when exclusion_violation then
        null;
    end;
  end loop;

  if p_table_id is not null then
    if not exists (select 1 from public.dining_tables where id = p_table_id and restaurant_id = x.id and active and seats >= p_party) then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
    return jsonb_build_object('ok', false, 'error', 'table_taken');
  end if;
  return jsonb_build_object('ok', false, 'error', 'no_table');
end;
$$;


-- „Nie przyszedł”: dopiero noshow_grace_min po starcie. Stolik od razu wolny.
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
  if r.arrived_at is not null then
    return jsonb_build_object('ok', false, 'error', 'arrived');
  end if;
  select * into s from public.settings where restaurant_id = r.restaurant_id;
  if now() < lower(r.period) + make_interval(mins => s.noshow_grace_min) then
    return jsonb_build_object('ok', false, 'error', 'too_early');
  end if;
  update public.reservations
     set status = 'no_show', no_show_at = now(), no_show_by = auth.uid()
   where id = r.id;
  return jsonb_build_object('ok', true);
end;
$$;


-- „Przyszli” (p_arrived = true) albo cofnięcie (false). Najwcześniej godzinę przed startem rezerwacji.
create or replace function public.staff_mark_arrived(p_id uuid, p_arrived boolean default true)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r public.reservations;
begin
  select * into r from public.reservations where id = p_id and public.is_staff(restaurant_id) for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status <> 'confirmed' then
    return jsonb_build_object('ok', false, 'error', 'not_confirmed');
  end if;
  if p_arrived and now() < lower(r.period) - interval '1 hour' then
    return jsonb_build_object('ok', false, 'error', 'too_early');
  end if;
  update public.reservations
     set arrived_at = case when p_arrived then now() end
   where id = r.id;
  return jsonb_build_object('ok', true);
end;
$$;


-- Pomyłka: cofnięcie „nie przyszedł”. Nie przejdzie, jeśli stolik zdążył zająć ktoś inny.
create or replace function public.staff_undo_no_show(p_id uuid)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r public.reservations;
begin
  select * into r from public.reservations where id = p_id and public.is_staff(restaurant_id) for update;
  if not found or r.status <> 'no_show' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  begin
    update public.reservations
       set status = 'confirmed', no_show_at = null, no_show_by = null
     where id = r.id;
  exception when exclusion_violation then
    return jsonb_build_object('ok', false, 'error', 'table_taken');
  end;
  return jsonb_build_object('ok', true);
end;
$$;


-- ---------------------------------------------------------------------
-- Blokady
-- p_start/p_end puste → całe dni od p_from do p_to (włącznie).
-- p_start/p_end podane → godziny jednego dnia p_from; p_end ≤ p_start = do tej godziny następnego dnia.
-- Odpowiedź: { ok, closure, affected: [rezerwacje w tym czasie — do obdzwonienia] }
-- ---------------------------------------------------------------------
create or replace function public.staff_create_closure(
  p_slug text, p_from date, p_to date default null, p_start text default null, p_end text default null, p_reason text default ''
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x        public.restaurants;
  s        public.settings;
  v_period tstzrange;
  v_s      int;
  v_e      int;
  v_row    public.closures;
begin
  x := private.require_staff(p_slug);
  select * into s from public.settings where restaurant_id = x.id;
  p_reason := coalesce(btrim(p_reason), '');

  if p_from is null or char_length(p_reason) > 120 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  if nullif(p_start, '') is null and nullif(p_end, '') is null then
    p_to := coalesce(p_to, p_from);
    if p_to < p_from or p_to > p_from + 365 then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
    v_period := tstzrange(p_from::timestamp at time zone s.timezone, (p_to + 1)::timestamp at time zone s.timezone, '[)');
  else
    v_s := private.time_to_min(p_start);
    v_e := case when p_end = '24:00' then 1440 else private.time_to_min(p_end) end;
    if v_s is null or v_e is null then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
    if v_e <= v_s then
      v_e := v_e + 1440;
    end if;
    v_period := tstzrange(
      (p_from::timestamp + make_interval(mins => v_s)) at time zone s.timezone,
      (p_from::timestamp + make_interval(mins => v_e)) at time zone s.timezone, '[)');
  end if;

  if upper(v_period) <= now() then
    return jsonb_build_object('ok', false, 'error', 'in_past');
  end if;

  insert into public.closures (restaurant_id, period, reason, created_by)
  values (x.id, v_period, p_reason, auth.uid())
  returning * into v_row;

  -- przy blokadzie widget od razu odświeża ten dzień
  begin
    perform realtime.send(jsonb_build_object('date', to_char(lower(v_period) at time zone s.timezone, 'YYYY-MM-DD')),
                          'changed', 'availability:' || x.slug, false);
  exception when others then
    raise warning 'availability broadcast failed: %', sqlerrm;
  end;

  return jsonb_build_object(
    'ok', true,
    'closure', private.closure_json(v_row, s.timezone),
    'affected', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id,
               'date', to_char(lower(r.period) at time zone s.timezone, 'YYYY-MM-DD'),
               'time', to_char(lower(r.period) at time zone s.timezone, 'HH24:MI'),
               'party_size', r.party_size, 'guest_name', r.guest_name, 'guest_phone', r.guest_phone)
             order by lower(r.period))
      from public.reservations r
      where r.restaurant_id = x.id and r.status = 'confirmed' and r.period && v_period
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function private.closure_json(c public.closures, p_tz text)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id',         c.id,
    'from_date',  to_char(lower(c.period) at time zone p_tz, 'YYYY-MM-DD'),
    'from_time',  to_char(lower(c.period) at time zone p_tz, 'HH24:MI'),
    'to_date',    to_char(upper(c.period) at time zone p_tz, 'YYYY-MM-DD'),
    'to_time',    to_char(upper(c.period) at time zone p_tz, 'HH24:MI'),
    'reason',     c.reason
  );
$$;

-- Blokady od dziś (albo obejmujące wskazany dzień, gdy podany).
create or replace function public.staff_closures(p_slug text, p_date date default null)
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
  return coalesce((
    select jsonb_agg(private.closure_json(c, s.timezone) order by lower(c.period))
    from public.closures c
    where c.restaurant_id = x.id
      and case when p_date is null
               then upper(c.period) > now()
               else c.period && tstzrange(p_date::timestamp at time zone s.timezone, (p_date + 1)::timestamp at time zone s.timezone, '[)')
          end
  ), '[]'::jsonb);
end;
$$;

create or replace function public.staff_delete_closure(p_id uuid)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  delete from public.closures c
   where c.id = p_id and public.is_staff(c.restaurant_id)
  returning c.id into v_id;
  if v_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;


-- ---------------------------------------------------------------------
-- Baza gości w panelu
-- ---------------------------------------------------------------------
create or replace function private.guest_json(g public.guests)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', g.id, 'name', g.name, 'phone', g.phone, 'email', g.email, 'note', g.note,
    'created_at', g.created_at, 'last_seen_at', g.last_seen_at,
    'visits',   (select count(*) from public.guest_visits v where v.guest_id = g.id and v.outcome = 'visit'),
    'no_shows', (select count(*) from public.guest_visits v where v.guest_id = g.id and v.outcome = 'no_show')
  );
$$;

-- Szukanie po imieniu albo fragmencie numeru. Pusty tekst → ostatnio widziani.
create or replace function public.staff_guests(p_slug text, p_query text default '')
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x       public.restaurants;
  v_q     text := btrim(coalesce(p_query, ''));
  v_digits text := regexp_replace(coalesce(p_query, ''), '[^0-9]', '', 'g');
begin
  x := private.require_staff(p_slug);
  if char_length(v_q) > 80 then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(private.guest_json(g) order by g.last_seen_at desc)
    from (
      select * from public.guests g
      where g.restaurant_id = x.id
        and (v_q = ''
             or g.name ilike '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%'
             or (char_length(v_digits) >= 3 and g.phone like '%' || v_digits || '%'))
      order by g.last_seen_at desc
      limit 50
    ) g
  ), '[]'::jsonb);
end;
$$;

-- Jeden gość z historią wizyt.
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
      select v.visit_at as at, jsonb_build_object(
               'date', to_char(v.visit_at at time zone v_tz, 'YYYY-MM-DD'),
               'time', to_char(v.visit_at at time zone v_tz, 'HH24:MI'),
               'party_size', v.party_size, 'outcome', v.outcome) as item
      from public.guest_visits v where v.guest_id = g.id
      union all
      -- przyszłe i dzisiejsze, jeszcze niezaliczone
      select lower(r.period), jsonb_build_object(
               'date', to_char(lower(r.period) at time zone v_tz, 'YYYY-MM-DD'),
               'time', to_char(lower(r.period) at time zone v_tz, 'HH24:MI'),
               'party_size', r.party_size,
               'outcome', case r.status when 'cancelled' then 'cancelled' else 'upcoming' end)
      from public.reservations r
      where r.guest_id = g.id and r.status in ('confirmed', 'cancelled')
        and not exists (select 1 from public.guest_visits v where v.reservation_id = r.id)
      limit 200
    ) h
  ), '[]'::jsonb));
end;
$$;

create or replace function public.staff_update_guest_note(p_guest uuid, p_note text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_note is not null and char_length(btrim(p_note)) > 500 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  update public.guests g set note = nullif(btrim(p_note), '')
   where g.id = p_guest and public.is_staff(g.restaurant_id)
  returning g.id into v_id;
  if v_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Prawo do usunięcia (RODO art. 17): profil, historia, zapytania oraz zakończone i odwołane
-- rezerwacje tego numeru znikają od razu (nie czekają na retencję).
-- Przyszłe, potwierdzone rezerwacje zostają (są potrzebne do obsługi wizyty) i znikną z retencją;
-- zmiana ich terminu nie odtwarza profilu (patrz link_guest).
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

  -- Zakończone i odwołane rezerwacje tego numeru nie są już do niczego potrzebne — znikają od razu.
  delete from public.reservations r
   where r.restaurant_id = g.restaurant_id and r.guest_phone = g.phone
     and (r.status <> 'confirmed' or upper(r.period) <= now());

  delete from public.inquiries i
   where i.restaurant_id = g.restaurant_id and (i.guest_phone = g.phone or (g.email is not null and i.guest_email = g.email));

  delete from public.guests where id = g.id;
  return jsonb_build_object('ok', true);
end;
$$;


-- ---------------------------------------------------------------------
-- Zapytania w panelu
-- ---------------------------------------------------------------------
create or replace function public.staff_inquiries(p_slug text)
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
    select jsonb_agg(jsonb_build_object(
             'id', i.id, 'kind', i.kind, 'date', to_char(i.event_date, 'YYYY-MM-DD'), 'time', i.event_time,
             'party_size', i.party_size, 'guest_name', i.guest_name, 'guest_phone', i.guest_phone,
             'guest_email', i.guest_email, 'message', i.message, 'lang', i.lang, 'status', i.status,
             'created_at', i.created_at, 'handled_at', i.handled_at)
           order by (i.status = 'new') desc, i.event_date, i.created_at)
    from public.inquiries i where i.restaurant_id = x.id
  ), '[]'::jsonb);
end;
$$;

create or replace function public.staff_set_inquiry_status(p_id uuid, p_status text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_status not in ('new', 'handled') then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  update public.inquiries i
     set status = p_status,
         handled_at = case when p_status = 'handled' then now() end,
         handled_by = case when p_status = 'handled' then auth.uid() end
   where i.id = p_id and public.is_staff(i.restaurant_id)
  returning i.id into v_id;
  if v_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;


-- =====================================================================
-- Maile w tle (WYŁĄCZNIE service_role: /api/confirm-mail i /api/cron strony)
-- =====================================================================

-- Potwierdzenie rezerwacji dodanej w panelu z e-mailem. Token zna tylko obsługa, która ją dodała.
-- Jeden mail na rezerwację: drugie wywołanie → already_sent.
create or replace function public.claim_confirmation_mail(p_slug text, p_token text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r public.reservations;
begin
  select * into r from public.reservations
   where id = private.reservation_id_by_token(p_token)
     and restaurant_id = (private.restaurant_by_slug(p_slug)).id
   for update;
  if not found or r.guest_email is null or r.status <> 'confirmed' then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.confirmation_sent_at is not null then
    return jsonb_build_object('ok', false, 'error', 'already_sent');
  end if;
  update public.reservations set confirmation_sent_at = now() where id = r.id returning * into r;
  return jsonb_build_object('ok', true) || private.mail_payload(r);
end;
$$;


-- Mail z potwierdzeniem (panel) nie wyszedł → można spróbować jeszcze raz.
create or replace function public.release_confirmation_mail(p_slug text, p_token text)
returns void
language sql volatile
security definer
set search_path = ''
as $$
  update public.reservations
     set confirmation_sent_at = null
   where id = private.reservation_id_by_token(p_token)
     and restaurant_id = (private.restaurant_by_slug(p_slug)).id;
$$;


-- Przypomnienia „jutro u nas”: start za 3–30 godz., rezerwacja zrobiona co najmniej dobę przed,
-- wysyłka tylko między 9:00 a 21:00 czasu restauracji. Każde przypomnienie dostaje nowy token
-- (reminder_token_hash) — stary link z potwierdzenia dalej działa.
create or replace function public.claim_reminders(p_slug text, p_limit int default 50)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x       public.restaurants;
  s       public.settings;
  r       public.reservations;
  v_row   public.reservations;
  v_token text;
  v_out   jsonb := '[]'::jsonb;
  v_hour  int;
begin
  x := private.restaurant_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into s from public.settings where restaurant_id = x.id;
  v_hour := extract(hour from now() at time zone s.timezone);
  if not s.reminders or v_hour < 9 or v_hour >= 21 then
    return jsonb_build_object('ok', true, 'items', v_out);
  end if;

  for r in
    select * from public.reservations
    where restaurant_id = x.id
      and status = 'confirmed'
      and guest_email is not null
      and reminder_sent_at is null
      and lower(period) between now() + interval '3 hours' and now() + interval '30 hours'
      and lower(period) - created_at >= interval '24 hours'
    order by lower(period)
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
    for update skip locked
  loop
    v_token := private.new_token();
    update public.reservations
       set reminder_sent_at = now(), reminder_token_hash = private.token_hash(v_token)
     where id = r.id
    returning * into v_row;
    v_out := v_out || jsonb_build_array(private.mail_payload(v_row) || jsonb_build_object('token', v_token));
  end loop;

  return jsonb_build_object('ok', true, 'items', v_out);
end;
$$;

-- Mail nie wyszedł → przypomnienie wraca do kolejki (następna próba za godzinę).
create or replace function public.release_reminder(p_slug text, p_id uuid)
returns void
language sql volatile
security definer
set search_path = ''
as $$
  update public.reservations
     set reminder_sent_at = null
   where id = p_id and restaurant_id = (private.restaurant_by_slug(p_slug)).id;
$$;


-- Poranny mail: raz dziennie, od digest_hour. Zwraca listę dnia albo { due: false }.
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
               'party_size', r.party_size, 'table_label', t.label, 'guest_name', r.guest_name,
               'guest_phone', r.guest_phone, 'comment', r.comment, 'source', r.source,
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

-- Mail poranny nie wyszedł → można spróbować ponownie przy następnym wywołaniu.
create or replace function public.release_digest(p_slug text)
returns void
language sql volatile
security definer
set search_path = ''
as $$
  update public.settings set digest_sent_on = null
   where restaurant_id = (private.restaurant_by_slug(p_slug)).id;
$$;


-- =====================================================================
-- Uprawnienia, RLS, realtime, harmonogram
-- =====================================================================
alter table public.guests       enable row level security;
alter table public.guest_visits enable row level security;
alter table public.closures     enable row level security;
alter table public.inquiries    enable row level security;

revoke all on public.guests, public.guest_visits, public.closures, public.inquiries
  from public, anon, authenticated;

-- Zapytania: odczyt dla obsługi tylko po to, żeby realtime panelu widział nowe (RLS jak w reservations).
grant select on public.inquiries to authenticated;
create policy inquiries_staff_read on public.inquiries
  for select to authenticated
  using (public.is_staff(restaurant_id));

revoke all on all functions in schema private from public, anon, authenticated;

revoke all on function public.get_public_config(text) from public, anon, authenticated;
revoke all on function public.create_reservation(text, uuid, date, text, int, int, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.reservation_by_token(text) from public, anon, authenticated;
revoke all on function public.cancel_reservation_by_token(text) from public, anon, authenticated;
revoke all on function public.available_slots_for_change(text, date, int, int) from public, anon, authenticated;
revoke all on function public.change_reservation_by_token(text, date, text, int, int) from public, anon, authenticated;
revoke all on function public.create_inquiry(text, uuid, text, date, text, int, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.staff_config(text) from public, anon, authenticated;
revoke all on function public.staff_reservations(text, date) from public, anon, authenticated;
revoke all on function public.staff_create_reservation(text, uuid, text, date, text, int, int, text, text, text, text, smallint, text) from public, anon, authenticated;
revoke all on function public.staff_mark_no_show(uuid) from public, anon, authenticated;
revoke all on function public.staff_undo_no_show(uuid) from public, anon, authenticated;
revoke all on function public.staff_mark_arrived(uuid, boolean) from public, anon, authenticated;
revoke all on function public.staff_create_closure(text, date, date, text, text, text) from public, anon, authenticated;
revoke all on function public.staff_closures(text, date) from public, anon, authenticated;
revoke all on function public.staff_delete_closure(uuid) from public, anon, authenticated;
revoke all on function public.staff_guests(text, text) from public, anon, authenticated;
revoke all on function public.staff_guest(uuid) from public, anon, authenticated;
revoke all on function public.staff_update_guest_note(uuid, text) from public, anon, authenticated;
revoke all on function public.staff_delete_guest(uuid) from public, anon, authenticated;
revoke all on function public.staff_inquiries(text) from public, anon, authenticated;
revoke all on function public.staff_set_inquiry_status(uuid, text) from public, anon, authenticated;
revoke all on function public.claim_confirmation_mail(text, text) from public, anon, authenticated;
revoke all on function public.claim_reminders(text, int) from public, anon, authenticated;
revoke all on function public.release_reminder(text, uuid) from public, anon, authenticated;
revoke all on function public.claim_digest(text) from public, anon, authenticated;
revoke all on function public.release_digest(text) from public, anon, authenticated;
revoke all on function public.release_confirmation_mail(text, text) from public, anon, authenticated;
revoke all on function public.get_available_slots(text, date, int, int) from public, anon, authenticated;
grant execute on function public.get_available_slots(text, date, int, int) to anon, authenticated;

-- Gość (klucz publishable). Token z maila jest jedynym „hasłem”.
grant execute on function public.get_public_config(text) to anon, authenticated;
grant execute on function public.reservation_by_token(text) to anon, authenticated;
grant execute on function public.cancel_reservation_by_token(text) to anon, authenticated;
grant execute on function public.available_slots_for_change(text, date, int, int) to anon, authenticated;

-- Obsługa:
grant execute on function public.staff_config(text) to authenticated;
grant execute on function public.staff_reservations(text, date) to authenticated;
grant execute on function public.staff_create_reservation(text, uuid, text, date, text, int, int, text, text, text, text, smallint, text) to authenticated;
grant execute on function public.staff_mark_no_show(uuid) to authenticated;
grant execute on function public.staff_undo_no_show(uuid) to authenticated;
grant execute on function public.staff_mark_arrived(uuid, boolean) to authenticated;
grant execute on function public.staff_create_closure(text, date, date, text, text, text) to authenticated;
grant execute on function public.staff_closures(text, date) to authenticated;
grant execute on function public.staff_delete_closure(uuid) to authenticated;
grant execute on function public.staff_guests(text, text) to authenticated;
grant execute on function public.staff_guest(uuid) to authenticated;
grant execute on function public.staff_update_guest_note(uuid, text) to authenticated;
grant execute on function public.staff_delete_guest(uuid) to authenticated;
grant execute on function public.staff_inquiries(text) to authenticated;
grant execute on function public.staff_set_inquiry_status(uuid, text) to authenticated;

-- Tylko funkcje Cloudflare Pages strony (klucz secret = service_role):
grant execute on function public.create_reservation(text, uuid, date, text, int, int, text, text, text, text, text, text) to service_role;
grant execute on function public.change_reservation_by_token(text, date, text, int, int) to service_role;
grant execute on function public.create_inquiry(text, uuid, text, date, text, int, text, text, text, text, text) to service_role;
grant execute on function public.claim_confirmation_mail(text, text) to service_role;
grant execute on function public.claim_reminders(text, int) to service_role;
grant execute on function public.release_reminder(text, uuid) to service_role;
grant execute on function public.claim_digest(text) to service_role;
grant execute on function public.release_digest(text) to service_role;
grant execute on function public.release_confirmation_mail(text, text) to service_role;

-- Kanał dostępności: przy zmianie terminu odświeżamy też dzień, z którego rezerwacja zniknęła.
create or replace function private.broadcast_availability()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tz    text;
  v_slug  text;
  v_dates text[];
  v_d     text;
begin
  select s.timezone, x.slug into v_tz, v_slug
  from public.settings s join public.restaurants x on x.id = s.restaurant_id
  where s.restaurant_id = new.restaurant_id;
  v_dates := array[to_char(lower(new.period) at time zone v_tz, 'YYYY-MM-DD')];
  if tg_op = 'UPDATE' and to_char(lower(old.period) at time zone v_tz, 'YYYY-MM-DD') <> v_dates[1] then
    v_dates := v_dates || to_char(lower(old.period) at time zone v_tz, 'YYYY-MM-DD');
  end if;
  foreach v_d in array v_dates loop
    begin
      perform realtime.send(jsonb_build_object('date', v_d), 'changed', 'availability:' || v_slug, false);
    exception when others then
      raise warning 'availability broadcast failed: %', sqlerrm;
    end;
  end loop;
  return null;
end;
$$;
revoke all on function private.broadcast_availability() from public, anon, authenticated;

-- Realtime panelu: nowe zapytania.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.inquiries;
  end if;
end;
$$;

-- Wizyty co godzinę (licznik w panelu nie czeka do nocy). Retencja jak dotąd o 03:17 UTC.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('rsaas-record-visits', '5 * * * *', 'select private.record_visits()');
  else
    raise notice 'pg_cron niedostępny — wizyty zapisze dopiero ręczne: select private.record_visits();';
  end if;
end;
$$;
