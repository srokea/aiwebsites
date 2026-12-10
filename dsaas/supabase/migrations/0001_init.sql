-- =====================================================================
-- DSaaS — system próśb o termin dla gabinetów stomatologicznych
-- 0001: schemat, funkcje, uprawnienia, realtime, retencja
--
-- Powstał na wzorcu RSaaS (rsaas/supabase/migrations/0001-0004), z wymiarem „gabinet”
-- (clinic). Osobny projekt Supabase (UE). Uruchom raz, w całości, potem
-- supabase/tests/dsaas_test.sql (musi skończyć się „WSZYSTKIE TESTY OK”)
-- i new_clinic.sql dla każdego gabinetu. Specyfikacja: dsaas/SPEC.md.
--
-- Zasady:
--   · minimum danych o zdrowiu: brak tabeli wizyt i brak kolumn na wolny tekst,
--   · pacjent powstaje dopiero przy statusie „umówiona”,
--   · pacjent z internetu nie dotyka tabel wcale (formularz idzie przez serwer strony,
--     rola service_role), rola anon nie ma żadnych uprawnień,
--   · każda funkcja security definer ma `set search_path = ''` i pełne nazwy.
-- =====================================================================

create schema if not exists extensions;

-- Funkcje pomocnicze, których nie wystawiamy przez API (PostgREST widzi tylko `public`).
create schema if not exists private;


-- ---------------------------------------------------------------------
-- Gabinety
-- slug to identyfikator, który strona ma w zmiennej CLINIC_SLUG (np. 'perfect-smile').
-- ---------------------------------------------------------------------
create table public.clinics (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 40),
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  notify_email  text check (notify_email is null
                  or (char_length(notify_email) <= 254 and notify_email ~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$')),
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

comment on column public.clinics.notify_email is
  'Skrzynka recepcji: mail o nowej prośbie (bez danych pacjenta) i podsumowanie miesiąca (same liczby).';


-- ---------------------------------------------------------------------
-- Lokalizacje gabinetu. Kody (code) muszą się zgadzać z LOCATIONS w js/config.js strony.
-- ---------------------------------------------------------------------
create table public.locations (
  id         uuid primary key default gen_random_uuid(),
  clinic_id  uuid not null references public.clinics (id) on delete cascade,
  code       text not null check (code ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(code) <= 20),
  name       text not null check (char_length(btrim(name)) between 1 and 80),
  address    text not null default '' check (char_length(address) <= 200),
  phone      text not null default '' check (char_length(phone) <= 30),
  sort       smallint not null default 0,
  active     boolean not null default true,
  unique (clinic_id, code),
  unique (clinic_id, id)
);


-- ---------------------------------------------------------------------
-- Ustawienia: jeden wiersz na gabinet
-- ---------------------------------------------------------------------
create table public.settings (
  clinic_id                uuid primary key references public.clinics (id) on delete cascade,
  timezone                 text     not null default 'Europe/Warsaw',
  requests_enabled         boolean  not null default true,
  reminders                boolean  not null default true,
  review_requests          boolean  not null default true,
  review_delay_min         smallint not null default 120 check (review_delay_min between 60 and 1440),
  recall                   boolean  not null default true,
  recall_months            smallint not null default 6   check (recall_months between 3 and 24),
  monthly_summary          boolean  not null default true,
  summary_hour             smallint not null default 8   check (summary_hour between 6 and 14),
  summary_sent_for         date,
  request_retention_days   smallint not null default 90  check (request_retention_days between 30 and 365),
  patient_retention_months smallint not null default 12  check (patient_retention_months between 6 and 36),
  visit_duration_min       smallint not null default 30  check (visit_duration_min between 15 and 240),
  max_open_per_phone       smallint not null default 2   check (max_open_per_phone between 1 and 10),
  max_requests_per_hour    smallint not null default 20  check (max_requests_per_hour between 5 and 200),
  max_requests_per_day     smallint not null default 100 check (max_requests_per_day between 10 and 2000),
  max_open_per_email       smallint not null default 2   check (max_open_per_email between 1 and 10)
);

comment on table public.settings is
  'Reguły gabinetu, jeden wiersz na gabinet. Retencja: patrz private.purge_old_data().';


-- ---------------------------------------------------------------------
-- Obsługa: kto ma dostęp do panelu którego gabinetu (konto na osobę)
-- ---------------------------------------------------------------------
create table public.staff (
  user_id     uuid not null references auth.users (id) on delete cascade,
  clinic_id   uuid not null references public.clinics (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, clinic_id)
);

create index staff_clinic_idx on public.staff (clinic_id);


-- ---------------------------------------------------------------------
-- Pacjenci. Powstają dopiero, gdy prośba dostaje status „umówiona”.
-- Nie ma historii wizyt: tylko ostatnia wizyta i jej lokalizacja.
-- ---------------------------------------------------------------------
create table public.patients (
  id                      uuid primary key default gen_random_uuid(),
  clinic_id               uuid not null references public.clinics (id) on delete cascade,
  phone                   text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  name                    text not null check (char_length(btrim(name)) between 1 and 80),
  email                   text check (email is null
                            or (char_length(email) <= 254 and email ~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$')),
  recall_consent_at       timestamptz,
  recall_consent_version  text check (recall_consent_version is null or recall_consent_version ~ '^[0-9a-z.-]{1,20}$'),
  review_consent_at       timestamptz,
  review_consent_version  text check (review_consent_version is null or review_consent_version ~ '^[0-9a-z.-]{1,20}$'),
  consent_withdrawn_at    timestamptz,
  last_visit_at           timestamptz,
  last_location_id        uuid,
  last_activity_at        timestamptz not null default now(),
  recall_sent_at          timestamptz,
  review_requested_at     timestamptz,
  created_at              timestamptz not null default now(),
  unique (clinic_id, phone),
  unique (clinic_id, id),
  constraint patients_last_location_fk foreign key (clinic_id, last_location_id)
    references public.locations (clinic_id, id) on delete set null (last_location_id),
  constraint patients_recall_consent_pair check ((recall_consent_at is null) = (recall_consent_version is null)),
  constraint patients_review_consent_pair check ((review_consent_at is null) = (review_consent_version is null)),
  constraint patients_consent_needs_email check ((recall_consent_at is null and review_consent_at is null) or email is not null)
);


-- ---------------------------------------------------------------------
-- Prośby o termin. Rodzaj wizyty (visit_kind) żyje tylko tu (retencja 90 dni)
-- i nigdy nie trafia do maila ani pliku .ics.
-- ---------------------------------------------------------------------
create table public.appointment_requests (
  id                        uuid primary key default gen_random_uuid(),
  clinic_id                 uuid not null references public.clinics (id) on delete cascade,
  request_id                uuid not null unique,
  location_id               uuid not null,
  visit_kind                text not null check (visit_kind in ('przeglad', 'higienizacja', 'leczenie', 'ortodoncja', 'protetyka_implanty', 'dziecko')),
  preferred_days            smallint[] not null default '{}'
                            check (cardinality(preferred_days) <= 6 and 1 <= all (preferred_days) and 6 >= all (preferred_days)),
  time_of_day               text not null default 'dowolna' check (time_of_day in ('rano', 'popoludnie', 'dowolna')),
  patient_name              text not null check (char_length(btrim(patient_name)) between 1 and 80),
  patient_phone             text not null check (patient_phone ~ '^\+[1-9][0-9]{7,14}$'),
  patient_email             text check (patient_email is null
                              or (char_length(patient_email) <= 254 and patient_email ~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$')),
  recall_consent            boolean not null default false,
  review_consent            boolean not null default false,
  consent_version           text check (consent_version is null or consent_version ~ '^[0-9a-z.-]{1,20}$'),
  status                    text not null default 'nowa' check (status in ('nowa', 'oddzwoniono', 'umowiona', 'odbyta', 'nieumowiona')),
  status_changed_at         timestamptz not null default now(),
  status_by                 uuid,
  appointment_at            timestamptz,
  appointment_min           smallint check (appointment_min is null or appointment_min between 15 and 240),
  appointment_location_id   uuid,
  revision                  smallint not null default 0,
  patient_id                uuid,
  scheduled_at              timestamptz,
  confirm_token_hash        bytea unique,
  confirmation_sent_at      timestamptz,
  reminder_sent_at          timestamptz,
  done_at                   timestamptz,
  review_sent_at            timestamptz,
  created_at                timestamptz not null default now(),
  constraint requests_location_fk foreign key (clinic_id, location_id)
    references public.locations (clinic_id, id),
  constraint requests_appointment_location_fk foreign key (clinic_id, appointment_location_id)
    references public.locations (clinic_id, id),
  constraint requests_patient_fk foreign key (clinic_id, patient_id)
    references public.patients (clinic_id, id) on delete set null (patient_id),
  constraint requests_appointment_required check (
    status not in ('umowiona', 'odbyta')
    or (appointment_at is not null and appointment_min is not null and appointment_location_id is not null)),
  constraint requests_done_required check (status <> 'odbyta' or done_at is not null),
  constraint requests_consent_needs_email check (
    not (recall_consent or review_consent) or (patient_email is not null and consent_version is not null))
);

comment on column public.appointment_requests.review_consent is
  'Osobna zgoda (niezaznaczona domyślnie) na jedną prośbę o opinię w Google po wizycie.';
comment on column public.appointment_requests.confirm_token_hash is
  'sha256(token) potwierdzenia terminu. Token zna tylko obsługa, która umówiła wizytę; samego tokenu baza nie przechowuje.';

create index requests_status_idx on public.appointment_requests (clinic_id, status, created_at);
create index requests_phone_idx on public.appointment_requests (clinic_id, patient_phone);
create index requests_patient_idx on public.appointment_requests (patient_id) where patient_id is not null;
create index requests_reminder_idx on public.appointment_requests (clinic_id, appointment_at)
  where status = 'umowiona' and reminder_sent_at is null and patient_email is not null;


-- ---------------------------------------------------------------------
-- Tokeny wypisu (przypomnienie o przeglądzie, prośba o opinię). W bazie tylko skrót.
-- ---------------------------------------------------------------------
create table public.mail_tokens (
  token_hash  bytea primary key,
  clinic_id   uuid not null,
  patient_id  uuid not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default (now() + interval '13 months'),
  constraint mail_tokens_patient_fk foreign key (clinic_id, patient_id)
    references public.patients (clinic_id, id) on delete cascade
);

create index mail_tokens_patient_idx on public.mail_tokens (clinic_id, patient_id);


-- =====================================================================
-- FUNKCJE: private
-- =====================================================================

create or replace function private.clinic_by_slug(p_slug text)
returns public.clinics
language sql stable
set search_path = ''
as $$
  select c.* from public.clinics c where c.slug = p_slug;
$$;

-- 64 znaki hex -> sha256; cokolwiek innego -> null (nie pasuje do żadnego tokenu).
create or replace function private.token_hash(p_token text)
returns bytea
language sql immutable
set search_path = ''
as $$
  select case when p_token ~ '^[0-9a-f]{64}$' then sha256(convert_to(p_token, 'UTF8')) end;
$$;

create or replace function private.new_token()
returns text
language sql volatile
set search_path = ''
as $$
  -- 64 znaki hex z dwóch losowych UUID (244 bity losowości).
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

-- Obsługa tego gabinetu? Rzuca forbidden, gdy nie. Zwraca gabinet.
create or replace function private.require_staff(p_slug text)
returns public.clinics
language plpgsql stable
set search_path = ''
as $$
declare
  x public.clinics;
begin
  x := private.clinic_by_slug(p_slug);
  if x.id is null or auth.uid() is null or not exists (
       select 1 from public.staff where user_id = auth.uid() and clinic_id = x.id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return x;
end;
$$;

-- Prośba w formie dla panelu i maili.
create or replace function private.request_json(r public.appointment_requests)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id,
    'created_at', r.created_at,
    'status', r.status,
    'status_changed_at', r.status_changed_at,
    'location', (select jsonb_build_object('code', l.code, 'name', l.name)
                   from public.locations l where l.id = r.location_id),
    'kind', r.visit_kind,
    'days', to_jsonb(r.preferred_days),
    'time_of_day', r.time_of_day,
    'name', r.patient_name,
    'phone', r.patient_phone,
    'email', r.patient_email,
    'recall_consent', r.recall_consent,
    'review_consent', r.review_consent,
    'appointment', case
      when r.status in ('umowiona', 'odbyta') and r.appointment_at is not null then (
        select jsonb_build_object(
          'date', to_char(r.appointment_at at time zone s.timezone, 'YYYY-MM-DD'),
          'time', to_char(r.appointment_at at time zone s.timezone, 'HH24:MI'),
          'end_time', to_char((r.appointment_at + make_interval(mins => r.appointment_min)) at time zone s.timezone, 'HH24:MI'),
          'starts_at', r.appointment_at,
          'ends_at', r.appointment_at + make_interval(mins => r.appointment_min),
          'duration', r.appointment_min,
          'location', jsonb_build_object('code', al.code, 'name', al.name, 'address', al.address, 'phone', al.phone))
        from public.settings s, public.locations al
        where s.clinic_id = r.clinic_id and al.id = r.appointment_location_id)
      end,
    'revision', r.revision,
    'confirmation_sent_at', r.confirmation_sent_at,
    'reminder_sent_at', r.reminder_sent_at,
    'done_at', r.done_at,
    'review_sent_at', r.review_sent_at,
    'patient_id', r.patient_id
  );
$$;

-- Pacjent z prośby (wołane przy „umówiona”). Wstawia po (gabinet, telefon).
-- Zgoda z prośby zapisuje się z datą prośby i wersją treści; istniejąca zgoda nigdy
-- nie jest cicho wycofywana. Zgoda wycofana PO dacie prośby nie wraca (np. przy zmianie terminu).
create or replace function private.upsert_patient(r public.appointment_requests)
returns uuid
language plpgsql volatile
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.patients as p (
    clinic_id, phone, name, email,
    recall_consent_at, recall_consent_version, review_consent_at, review_consent_version,
    last_activity_at)
  values (
    r.clinic_id, r.patient_phone, r.patient_name, r.patient_email,
    case when r.recall_consent then r.created_at end,
    case when r.recall_consent then r.consent_version end,
    case when r.review_consent then r.created_at end,
    case when r.review_consent then r.consent_version end,
    now())
  on conflict (clinic_id, phone) do update set
    -- Imię i adres już zapisane przy pacjencie zostają: obca prośba z cudzym numerem nie podmieni
    -- adresu, na który idą przypomnienia i prośby o opinię. Puste pole uzupełniamy.
    name  = coalesce(nullif(btrim(p.name), ''), excluded.name),
    email = coalesce(nullif(p.email, ''), excluded.email),
    recall_consent_at = case
      when r.recall_consent and (p.consent_withdrawn_at is null or p.consent_withdrawn_at < r.created_at)
        then r.created_at else p.recall_consent_at end,
    recall_consent_version = case
      when r.recall_consent and (p.consent_withdrawn_at is null or p.consent_withdrawn_at < r.created_at)
        then r.consent_version else p.recall_consent_version end,
    review_consent_at = case
      when r.review_consent and (p.consent_withdrawn_at is null or p.consent_withdrawn_at < r.created_at)
        then r.created_at else p.review_consent_at end,
    review_consent_version = case
      when r.review_consent and (p.consent_withdrawn_at is null or p.consent_withdrawn_at < r.created_at)
        then r.consent_version else p.review_consent_version end,
    consent_withdrawn_at = case
      when (r.recall_consent or r.review_consent) and (p.consent_withdrawn_at is null or p.consent_withdrawn_at < r.created_at)
        then null else p.consent_withdrawn_at end,
    last_activity_at = now()
  returning p.id into v_id;
  return v_id;
end;
$$;

-- Retencja (pg_cron, codziennie). Okresy: dsaas/SPEC.md S4 (do potwierdzenia z prawnikiem).
create or replace function private.purge_old_data()
returns void
language plpgsql volatile
set search_path = ''
as $$
begin
  -- prośby zamknięte (odbyta, nieumówiona), porzucone (nowa, oddzwoniona) i umówione bez wyniku
  delete from public.appointment_requests r
  using public.settings s
  where s.clinic_id = r.clinic_id
    and (
      (r.status in ('odbyta', 'nieumowiona')
        and r.status_changed_at < now() - make_interval(days => s.request_retention_days))
      or (r.status in ('nowa', 'oddzwoniono')
        and r.created_at < now() - make_interval(days => s.request_retention_days))
      or (r.status = 'umowiona'
        and r.appointment_at < now() - make_interval(days => s.request_retention_days))
    );

  -- pacjenci bez żadnej prośby: bez zgody po patient_retention_months,
  -- ze zgodą na przegląd po greatest(patient_retention_months, recall_months + 6)
  delete from public.patients p
  using public.settings s
  where s.clinic_id = p.clinic_id
    and p.last_activity_at < now() - make_interval(months =>
          case when p.recall_consent_at is not null
               then greatest(s.patient_retention_months::int, s.recall_months::int + 6)
               else s.patient_retention_months::int end)
    and not exists (
      select 1 from public.appointment_requests r
      where r.clinic_id = p.clinic_id and (r.patient_id = p.id or r.patient_phone = p.phone));

  delete from public.mail_tokens where expires_at < now();
end;
$$;


-- =====================================================================
-- FUNKCJE: public, obsługa (rola authenticated; każda sprawdza gabinet)
-- =====================================================================

create or replace function public.is_staff(p_clinic uuid)
returns boolean
language sql stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.staff
    where user_id = auth.uid() and clinic_id = p_clinic
  );
$$;

-- Gabinety, do których zalogowany ma dostęp. Panel sprawdza, czy jest wśród nich jego slug.
create or replace function public.my_clinics()
returns table (id uuid, slug text, name text)
language sql stable
security definer
set search_path = ''
as $$
  select c.id, c.slug, c.name
  from public.staff st
  join public.clinics c on c.id = st.clinic_id
  where st.user_id = auth.uid()
  order by c.name;
$$;

create or replace function public.staff_config(p_slug text)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x public.clinics;
  s public.settings;
begin
  x := private.require_staff(p_slug);
  select * into s from public.settings where clinic_id = x.id;
  return jsonb_build_object(
    'clinic', jsonb_build_object('name', x.name, 'slug', x.slug),
    'locations', coalesce((
      select jsonb_agg(jsonb_build_object('code', l.code, 'name', l.name, 'address', l.address, 'phone', l.phone)
                       order by l.sort, l.code)
      from public.locations l where l.clinic_id = x.id and l.active), '[]'::jsonb),
    'settings', jsonb_build_object(
      'visit_duration_min', s.visit_duration_min,
      'recall_months', s.recall_months,
      'recall', s.recall,
      'review_requests', s.review_requests)
  );
end;
$$;

-- Lista próśb: nowe (od najstarszej), oddzwonione, umówione wg terminu, na końcu zamknięte (maks. 200).
create or replace function public.staff_requests(p_slug text)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x public.clinics;
begin
  x := private.require_staff(p_slug);
  return coalesce((
    select jsonb_agg(private.request_json(r) order by
             case r.status when 'nowa' then 0 when 'oddzwoniono' then 1 when 'umowiona' then 2 else 3 end,
             case r.status when 'umowiona' then r.appointment_at else r.created_at end asc,
             r.status_changed_at desc)
    from public.appointment_requests r
    where r.clinic_id = x.id
      and (r.status in ('nowa', 'oddzwoniono', 'umowiona')
           or r.id in (
             select c.id from public.appointment_requests c
             where c.clinic_id = x.id and c.status in ('odbyta', 'nieumowiona')
             order by c.status_changed_at desc
             limit 200))
  ), '[]'::jsonb);
end;
$$;

-- Zmiana statusu. Dozwolone przejścia:
--   nowa -> oddzwoniono · nowa/oddzwoniono/umowiona -> nieumowiona · oddzwoniono/nieumowiona -> nowa
--   umowiona -> odbyta (najwcześniej godzinę przed terminem)
--   odbyta -> umowiona (tylko gdy nie poszła jeszcze prośba o opinię)
-- Błędy: not_found · invalid · invalid_transition
create or replace function public.staff_set_request_status(p_id uuid, p_status text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r          public.appointment_requests;
  v_last     timestamptz;
  v_last_loc uuid;
begin
  select q.* into r from public.appointment_requests q
   where q.id = p_id and public.is_staff(q.clinic_id)
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if p_status is null or p_status not in ('nowa', 'oddzwoniono', 'umowiona', 'odbyta', 'nieumowiona') then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  if not coalesce(
       (r.status = 'nowa' and p_status = 'oddzwoniono')
    or (r.status in ('nowa', 'oddzwoniono', 'umowiona') and p_status = 'nieumowiona')
    or (r.status = 'umowiona' and p_status = 'odbyta' and r.appointment_at <= now() + interval '1 hour')
    or (r.status in ('oddzwoniono', 'nieumowiona') and p_status = 'nowa')
    or (r.status = 'odbyta' and p_status = 'umowiona' and r.review_sent_at is null),
    false) then
    return jsonb_build_object('ok', false, 'error', 'invalid_transition');
  end if;

  if p_status = 'odbyta' then
    update public.appointment_requests
       set status = 'odbyta', done_at = now(), status_changed_at = now(), status_by = auth.uid()
     where id = r.id;
    if r.patient_id is not null then
      update public.patients
         set last_location_id = case when last_visit_at is null or r.appointment_at >= last_visit_at
                                     then r.appointment_location_id else last_location_id end,
             last_visit_at = greatest(last_visit_at, r.appointment_at),
             last_activity_at = now()
       where id = r.patient_id;
    end if;

  elsif p_status = 'umowiona' then
    update public.appointment_requests
       set status = 'umowiona', done_at = null, status_changed_at = now(), status_by = auth.uid()
     where id = r.id;
    if r.patient_id is not null then
      select a.appointment_at, a.appointment_location_id into v_last, v_last_loc
        from public.appointment_requests a
       where a.patient_id = r.patient_id and a.status = 'odbyta' and a.id <> r.id
       order by a.appointment_at desc
       limit 1;
      update public.patients
         set last_visit_at = v_last, last_location_id = v_last_loc
       where id = r.patient_id;
    end if;

  elsif p_status = 'nieumowiona' then
    update public.appointment_requests
       set status = 'nieumowiona', appointment_at = null, appointment_min = null,
           appointment_location_id = null, scheduled_at = null, confirm_token_hash = null,
           status_changed_at = now(), status_by = auth.uid()
     where id = r.id;

  else
    update public.appointment_requests
       set status = p_status, status_changed_at = now(), status_by = auth.uid()
     where id = r.id;
  end if;

  select * into r from public.appointment_requests where id = r.id;
  return jsonb_build_object('ok', true, 'request', private.request_json(r));
end;
$$;

-- Umówienie terminu (albo zmiana). Dopiero tu powstaje pacjent.
-- Błędy: not_found · invalid_transition · invalid
-- Zwraca { ok, request, confirm_token } — token tylko, gdy prośba ma e-mail (potwierdzenie: /api/confirm).
create or replace function public.staff_schedule_request(
  p_id uuid, p_date date, p_time text, p_location text, p_duration int
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r         public.appointment_requests;
  s         public.settings;
  v_today   date;
  v_min     int;
  v_at      timestamptz;
  v_loc     uuid;
  v_pid     uuid;
  v_token   text;
  v_changed boolean;
  v_reset   boolean;
begin
  select q.* into r from public.appointment_requests q
   where q.id = p_id and public.is_staff(q.clinic_id)
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status not in ('nowa', 'oddzwoniono', 'umowiona', 'nieumowiona') then
    return jsonb_build_object('ok', false, 'error', 'invalid_transition');
  end if;

  select * into s from public.settings where clinic_id = r.clinic_id;
  v_today := (now() at time zone s.timezone)::date;
  v_min   := private.time_to_min(p_time);

  if p_date is null or p_date < v_today or p_date > v_today + 365
     or v_min is null
     or p_duration is null or p_duration < 15 or p_duration > 240
     or p_location is null then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  v_at := (p_date::timestamp + make_interval(mins => v_min)) at time zone s.timezone;
  if v_at <= now() then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  select l.id into v_loc from public.locations l
   where l.clinic_id = r.clinic_id and l.code = p_location and l.active;
  if v_loc is null then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  v_changed := r.status = 'umowiona'
    and (r.appointment_at is distinct from v_at
         or r.appointment_location_id is distinct from v_loc
         or r.appointment_min is distinct from p_duration::smallint);

  -- Nowy token i zerowanie znaczników wysyłki tylko, gdy termin się zmienił albo prośba nie ma jeszcze
  -- tokenu (pierwsze umówienie, powrót z „nieumówiona”). Zapis tego samego terminu niczego nie resetuje.
  v_reset := v_changed or r.confirm_token_hash is null;

  v_pid := private.upsert_patient(r);
  if v_reset and r.patient_email is not null then
    v_token := private.new_token();
  end if;

  update public.appointment_requests
     set status = 'umowiona',
         appointment_at = v_at,
         appointment_min = p_duration,
         appointment_location_id = v_loc,
         revision = case when v_changed then least(revision + 1, 32000) else revision end,
         reminder_sent_at = case when v_reset then null else reminder_sent_at end,
         confirmation_sent_at = case when v_reset then null else confirmation_sent_at end,
         scheduled_at = case when v_reset then now() else scheduled_at end,
         done_at = null,
         patient_id = v_pid,
         confirm_token_hash = case when v_reset then private.token_hash(v_token) else confirm_token_hash end,
         status_changed_at = now(),
         status_by = auth.uid()
   where id = r.id
  returning * into r;

  return jsonb_build_object('ok', true, 'request', private.request_json(r), 'confirm_token', v_token);
end;
$$;

create or replace function public.staff_delete_request(p_id uuid)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  delete from public.appointment_requests q
   where q.id = p_id and public.is_staff(q.clinic_id);
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Szukanie pacjentów po fragmencie imienia albo cyfrach telefonu (maks. 100). Bez rodzaju wizyty.
create or replace function public.staff_patients(p_slug text, p_query text default '')
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x        public.clinics;
  v_q      text;
  v_digits text;
begin
  x := private.require_staff(p_slug);
  v_q := lower(left(btrim(coalesce(p_query, '')), 80));
  v_digits := regexp_replace(v_q, '\D', '', 'g');

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', p.id,
             'name', p.name,
             'phone', p.phone,
             'email', p.email,
             'recall_consent_at', p.recall_consent_at,
             'review_consent_at', p.review_consent_at,
             'consent_withdrawn_at', p.consent_withdrawn_at,
             'last_visit_at', p.last_visit_at,
             'last_location_name', (select l.name from public.locations l where l.id = p.last_location_id))
           order by p.last_activity_at desc)
    from (
      select * from public.patients t
      where t.clinic_id = x.id
        and (v_q = ''
             or position(v_q in lower(t.name)) > 0
             or (char_length(v_digits) >= 3 and position(v_digits in regexp_replace(t.phone, '\D', '', 'g')) > 0))
      order by t.last_activity_at desc
      limit 100
    ) p
  ), '[]'::jsonb);
end;
$$;

-- Wycofanie zgód z panelu (np. na prośbę pacjenta przez telefon).
create or replace function public.staff_withdraw_consent(p_patient uuid)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_n int;
begin
  update public.patients
     set recall_consent_at = null, recall_consent_version = null,
         review_consent_at = null, review_consent_version = null,
         consent_withdrawn_at = now()
   where id = p_patient and public.is_staff(clinic_id);
  get diagnostics v_n = row_count;
  if v_n = 0 then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Usunięcie pacjenta razem z jego prośbami (po telefonie). Tokeny wypisu kasują się kaskadowo.
create or replace function public.staff_delete_patient(p_patient uuid)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  p public.patients;
begin
  select t.* into p from public.patients t
   where t.id = p_patient and public.is_staff(t.clinic_id)
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  delete from public.appointment_requests where clinic_id = p.clinic_id and patient_phone = p.phone;
  delete from public.patients where id = p.id;
  return jsonb_build_object('ok', true);
end;
$$;


-- =====================================================================
-- FUNKCJE: public, serwer strony (WYŁĄCZNIE service_role)
-- =====================================================================

-- Prośba z formularza. Woła WYŁĄCZNIE /api/request (po Turnstile). Slug z env serwera, nigdy z żądania.
-- Błędy: not_found · disabled · invalid · limit (dane tej osoby: numer, e-mail) · busy (limit całego gabinetu: godzina, doba)
create or replace function public.create_request(
  p_slug text, p_request_id uuid, p_location text, p_kind text, p_days int[], p_time_of_day text,
  p_name text, p_phone text, p_email text, p_recall_consent boolean, p_review_consent boolean,
  p_consent_version text
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x       public.clinics;
  s       public.settings;
  v_row   public.appointment_requests;
  v_loc   public.locations;
  v_valid boolean;
  v_cons  boolean;
  v_open  int;
begin
  x := private.clinic_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into s from public.settings where clinic_id = x.id;
  if not found or not x.active or not s.requests_enabled then
    return jsonb_build_object('ok', false, 'error', 'disabled');
  end if;

  -- Idempotencja: ten sam request_id = ta sama prośba (powtórka po błędzie sieci).
  select * into v_row from public.appointment_requests where request_id = p_request_id;
  if found then
    if v_row.clinic_id <> x.id then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
    return jsonb_build_object('ok', true, 'created', false);
  end if;

  p_days           := coalesce(p_days, '{}'::int[]);
  p_time_of_day    := coalesce(p_time_of_day, 'dowolna');
  p_name           := nullif(btrim(p_name), '');
  p_phone          := btrim(p_phone);
  p_email          := nullif(lower(btrim(p_email)), '');
  p_recall_consent := coalesce(p_recall_consent, false);
  p_review_consent := coalesce(p_review_consent, false);
  v_cons           := p_recall_consent or p_review_consent;

  v_valid := coalesce(
        p_request_id is not null
    and p_location ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(p_location) <= 20
    and p_kind in ('przeglad', 'higienizacja', 'leczenie', 'ortodoncja', 'protetyka_implanty', 'dziecko')
    and p_time_of_day in ('rano', 'popoludnie', 'dowolna')
    and cardinality(p_days) <= 6
    and array_position(p_days, null) is null
    and 1 <= all (p_days) and 6 >= all (p_days)
    and (select count(distinct d) from unnest(p_days) as d) = cardinality(p_days)
    and p_name is not null and char_length(p_name) <= 80
    and p_phone ~ '^\+[1-9][0-9]{7,14}$'
    and (p_email is null
         or (char_length(p_email) <= 254 and p_email ~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'))
    and (not v_cons or (p_email is not null and p_consent_version ~ '^[0-9a-z.-]{1,20}$')),
    false);
  if not v_valid then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  select * into v_loc from public.locations
   where clinic_id = x.id and code = p_location and active;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  -- Limity chronią skrzynki i recepcję: otwarte prośby z jednego numeru i adresu,
  -- prośby na godzinę i na dobę. Pod blokadą, żeby równoległe żądania nie przeszły razem.
  perform pg_advisory_xact_lock(hashtextextended('dsaas-request:' || x.id::text, 0));
  select count(*) into v_open from public.appointment_requests
   where clinic_id = x.id and status in ('nowa', 'oddzwoniono') and patient_phone = p_phone;
  if v_open >= s.max_open_per_phone then
    return jsonb_build_object('ok', false, 'error', 'limit');
  end if;
  if p_email is not null then
    select count(*) into v_open from public.appointment_requests
     where clinic_id = x.id and status in ('nowa', 'oddzwoniono') and patient_email = p_email;
    if v_open >= s.max_open_per_email then
      return jsonb_build_object('ok', false, 'error', 'limit');
    end if;
  end if;
  if (select count(*) from public.appointment_requests
       where clinic_id = x.id and created_at > now() - interval '1 hour') >= s.max_requests_per_hour
     or (select count(*) from public.appointment_requests
          where clinic_id = x.id and created_at > now() - interval '24 hours') >= s.max_requests_per_day then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;

  insert into public.appointment_requests (
    clinic_id, request_id, location_id, visit_kind, preferred_days, time_of_day,
    patient_name, patient_phone, patient_email, recall_consent, review_consent, consent_version)
  values (
    x.id, p_request_id, v_loc.id, p_kind, p_days::smallint[], p_time_of_day,
    p_name, p_phone, p_email, p_recall_consent, p_review_consent,
    case when v_cons then p_consent_version end)
  returning * into v_row;

  return jsonb_build_object(
    'ok', true, 'created', true,
    'request', private.request_json(v_row),
    'clinic', jsonb_build_object('name', x.name),
    'location', jsonb_build_object('name', v_loc.name, 'address', v_loc.address, 'phone', v_loc.phone),
    'notify_email', x.notify_email
  );
exception
  when unique_violation then
    return jsonb_build_object('ok', true, 'created', false);
end;
$$;


-- Potwierdzenie terminu umówionego w panelu. Token zna tylko obsługa, która go umówiła.
-- Jeden mail na token: drugie wywołanie -> already_sent.
create or replace function public.claim_confirmation(p_slug text, p_token text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x public.clinics;
  r public.appointment_requests;
begin
  x := private.clinic_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into r from public.appointment_requests
   where clinic_id = x.id and confirm_token_hash = private.token_hash(p_token)
   for update;
  if not found or r.status <> 'umowiona' or r.patient_email is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.confirmation_sent_at is not null then
    return jsonb_build_object('ok', false, 'error', 'already_sent');
  end if;
  update public.appointment_requests set confirmation_sent_at = now() where id = r.id returning * into r;
  return jsonb_build_object(
    'ok', true, 'to', r.patient_email, 'name', r.patient_name,
    'clinic', jsonb_build_object('name', x.name),
    'request', private.request_json(r));
end;
$$;

-- Mail z potwierdzeniem nie wyszedł -> można spróbować jeszcze raz.
create or replace function public.release_confirmation(p_slug text, p_token text)
returns void
language sql volatile
security definer
set search_path = ''
as $$
  update public.appointment_requests
     set confirmation_sent_at = null
   where clinic_id = (private.clinic_by_slug(p_slug)).id
     and confirm_token_hash = private.token_hash(p_token);
$$;


-- Przypomnienia o wizycie: termin za 3-30 godz., umówiony co najmniej dobę wcześniej,
-- wysyłka tylko między 9:00 a 21:00 czasu gabinetu. Zwraca { ok, clinic, items: [{ id, to, name, request }] }.
create or replace function public.claim_reminders(p_slug text, p_limit int default 10)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x      public.clinics;
  s      public.settings;
  r      public.appointment_requests;
  v_row  public.appointment_requests;
  v_out  jsonb := '[]'::jsonb;
  v_hour int;
begin
  x := private.clinic_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into s from public.settings where clinic_id = x.id;
  v_hour := extract(hour from now() at time zone s.timezone);
  if not s.reminders or v_hour < 9 or v_hour >= 21 then
    return jsonb_build_object('ok', true, 'clinic', jsonb_build_object('name', x.name), 'items', v_out);
  end if;

  for r in
    select * from public.appointment_requests
    where clinic_id = x.id
      and status = 'umowiona'
      and patient_email is not null
      and reminder_sent_at is null
      and appointment_at between now() + interval '3 hours' and now() + interval '30 hours'
      and appointment_at - scheduled_at >= interval '24 hours'
    order by appointment_at
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
    for update skip locked
  loop
    update public.appointment_requests set reminder_sent_at = now() where id = r.id returning * into v_row;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', v_row.id, 'to', v_row.patient_email, 'name', v_row.patient_name,
      'request', private.request_json(v_row)));
  end loop;

  return jsonb_build_object('ok', true, 'clinic', jsonb_build_object('name', x.name), 'items', v_out);
end;
$$;

-- Mail nie wyszedł -> przypomnienie wraca do kolejki.
create or replace function public.release_reminder(p_slug text, p_id uuid)
returns void
language sql volatile
security definer
set search_path = ''
as $$
  update public.appointment_requests
     set reminder_sent_at = null
   where id = p_id and clinic_id = (private.clinic_by_slug(p_slug)).id;
$$;


-- Prośba o opinię (jedna na pacjenta na 365 dni), tylko za aktywną zgodą, 9:00-20:00,
-- po review_delay_min od wizyty i najpóźniej 3 dni po niej.
-- Zwraca { ok, clinic, items: [{ id, to, name, token }] } (token = link wypisu).
create or replace function public.claim_review_requests(p_slug text, p_limit int default 10)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x      public.clinics;
  s      public.settings;
  r      public.appointment_requests;
  v_out  jsonb := '[]'::jsonb;
  v_hour int;
  v_tok  text;
begin
  x := private.clinic_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into s from public.settings where clinic_id = x.id;
  v_hour := extract(hour from now() at time zone s.timezone);
  if not s.review_requests or v_hour < 9 or v_hour >= 20 then
    return jsonb_build_object('ok', true, 'clinic', jsonb_build_object('name', x.name), 'items', v_out);
  end if;

  for r in
    select a.* from public.appointment_requests a
    join public.patients p on p.id = a.patient_id and p.clinic_id = a.clinic_id
    where a.clinic_id = x.id
      and a.status = 'odbyta'
      and a.review_consent
      and a.patient_email is not null
      and a.review_sent_at is null
      and a.done_at between now() - interval '3 days' and now() - make_interval(mins => s.review_delay_min)
      and p.review_consent_at is not null
      and (p.review_requested_at is null or p.review_requested_at < now() - interval '365 days')
    order by a.done_at
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
    for update of a skip locked
  loop
    -- dwie wizyty tego samego pacjenta w jednej partii: opinia raz
    if exists (select 1 from public.patients
                where id = r.patient_id and review_requested_at is not null
                  and review_requested_at >= now() - interval '365 days') then
      continue;
    end if;
    v_tok := private.new_token();
    insert into public.mail_tokens (token_hash, clinic_id, patient_id)
    values (private.token_hash(v_tok), r.clinic_id, r.patient_id);
    update public.appointment_requests set review_sent_at = now() where id = r.id;
    update public.patients set review_requested_at = now() where id = r.patient_id;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', r.id, 'to', r.patient_email, 'name', r.patient_name, 'token', v_tok));
  end loop;

  return jsonb_build_object('ok', true, 'clinic', jsonb_build_object('name', x.name), 'items', v_out);
end;
$$;

-- Mail nie wyszedł -> prośba o opinię wraca do kolejki (zeruje oba znaczniki).
create or replace function public.release_review_request(p_slug text, p_id uuid)
returns void
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_clinic  uuid := (private.clinic_by_slug(p_slug)).id;
  v_patient uuid;
begin
  update public.appointment_requests
     set review_sent_at = null
   where id = p_id and clinic_id = v_clinic
  returning patient_id into v_patient;
  if v_patient is not null then
    update public.patients set review_requested_at = null where id = v_patient and clinic_id = v_clinic;
  end if;
end;
$$;


-- Przypomnienie o przeglądzie: pacjent ze zgodą i e-mailem, ostatnia wizyta od recall_months
-- do recall_months + 3 miesięcy temu, bez przyszłej umówionej wizyty, 9:00-19:00.
-- Zwraca { ok, clinic, items: [{ patient_id, to, name, months, location: { name, phone }, token }] }.
create or replace function public.claim_recalls(p_slug text, p_limit int default 10)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x      public.clinics;
  s      public.settings;
  pt     public.patients;
  v_out  jsonb := '[]'::jsonb;
  v_hour int;
  v_tok  text;
  v_loc  jsonb;
begin
  x := private.clinic_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into s from public.settings where clinic_id = x.id;
  v_hour := extract(hour from now() at time zone s.timezone);
  if not s.recall or v_hour < 9 or v_hour >= 19 then
    return jsonb_build_object('ok', true, 'clinic', jsonb_build_object('name', x.name), 'items', v_out);
  end if;

  for pt in
    select p.* from public.patients p
    where p.clinic_id = x.id
      and p.recall_consent_at is not null
      and p.email is not null
      and p.last_visit_at is not null
      and p.last_visit_at <= now() - make_interval(months => s.recall_months)
      and p.last_visit_at > now() - make_interval(months => s.recall_months + 3)
      and (p.recall_sent_at is null or p.recall_sent_at < p.last_visit_at)
      and not exists (
        select 1 from public.appointment_requests a
        where a.patient_id = p.id and a.status = 'umowiona' and a.appointment_at > now())
    order by p.last_visit_at
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
    for update skip locked
  loop
    select jsonb_build_object('name', l.name, 'phone', l.phone) into v_loc
      from public.locations l
     where l.clinic_id = x.id and l.active
     order by coalesce(l.id = pt.last_location_id, false) desc, l.sort
     limit 1;
    v_tok := private.new_token();
    insert into public.mail_tokens (token_hash, clinic_id, patient_id)
    values (private.token_hash(v_tok), pt.clinic_id, pt.id);
    update public.patients set recall_sent_at = now() where id = pt.id;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'patient_id', pt.id, 'to', pt.email, 'name', pt.name, 'months', s.recall_months,
      'location', v_loc, 'token', v_tok));
  end loop;

  return jsonb_build_object('ok', true, 'clinic', jsonb_build_object('name', x.name), 'items', v_out);
end;
$$;

-- Mail nie wyszedł -> przypomnienie o przeglądzie wraca do kolejki.
create or replace function public.release_recall(p_slug text, p_patient uuid)
returns void
language sql volatile
security definer
set search_path = ''
as $$
  update public.patients
     set recall_sent_at = null
   where id = p_patient and clinic_id = (private.clinic_by_slug(p_slug)).id;
$$;


-- Podsumowanie poprzedniego miesiąca dla recepcji. TYLKO liczby, zero danych pacjentów.
-- Raz na miesiąc, od summary_hour. Zwraca { ok, due: false } albo pełne podsumowanie.
create or replace function public.claim_summary(p_slug text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x       public.clinics;
  s       public.settings;
  v_this  date;
  v_prev  date;
  v_from  timestamptz;
  v_to    timestamptz;
  v_req   int;
  v_sch   int;
  v_done  int;
  v_not   int;
  v_open  int;
  v_by    jsonb;
  v_mails jsonb;
begin
  x := private.clinic_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into s from public.settings where clinic_id = x.id for update;

  v_this := date_trunc('month', now() at time zone s.timezone)::date;
  v_prev := (v_this - interval '1 month')::date;

  if not s.monthly_summary or x.notify_email is null
     or extract(hour from now() at time zone s.timezone) < s.summary_hour
     or s.summary_sent_for is not distinct from v_prev then
    return jsonb_build_object('ok', true, 'due', false);
  end if;

  update public.settings set summary_sent_for = v_prev where clinic_id = x.id;
  v_from := v_prev::timestamp at time zone s.timezone;
  v_to   := v_this::timestamp at time zone s.timezone;

  select count(*),
         count(*) filter (where status in ('umowiona', 'odbyta')),
         count(*) filter (where status = 'odbyta'),
         count(*) filter (where status = 'nieumowiona'),
         count(*) filter (where status in ('nowa', 'oddzwoniono'))
    into v_req, v_sch, v_done, v_not, v_open
    from public.appointment_requests
   where clinic_id = x.id and created_at >= v_from and created_at < v_to;

  select coalesce(jsonb_agg(jsonb_build_object(
           'name', l.name, 'requests', c.n, 'scheduled', c.sch, 'done', c.dn) order by l.sort, l.code), '[]'::jsonb)
    into v_by
    from public.locations l
    cross join lateral (
      select count(*) as n,
             count(*) filter (where a.status in ('umowiona', 'odbyta')) as sch,
             count(*) filter (where a.status = 'odbyta') as dn
        from public.appointment_requests a
       where a.clinic_id = x.id and a.location_id = l.id
         and a.created_at >= v_from and a.created_at < v_to) c
   where l.clinic_id = x.id;

  v_mails := jsonb_build_object(
    'confirmations', (select count(*) from public.appointment_requests
                       where clinic_id = x.id and confirmation_sent_at >= v_from and confirmation_sent_at < v_to),
    'reminders',     (select count(*) from public.appointment_requests
                       where clinic_id = x.id and reminder_sent_at >= v_from and reminder_sent_at < v_to),
    'reviews',       (select count(*) from public.appointment_requests
                       where clinic_id = x.id and review_sent_at >= v_from and review_sent_at < v_to),
    'recalls',       (select count(*) from public.patients
                       where clinic_id = x.id and recall_sent_at >= v_from and recall_sent_at < v_to));

  return jsonb_build_object(
    'ok', true, 'due', true,
    'to', x.notify_email,
    'month', to_char(v_prev, 'YYYY-MM'),
    'clinic', jsonb_build_object('name', x.name),
    'totals', jsonb_build_object(
      'requests', v_req, 'scheduled', v_sch, 'done', v_done, 'not_scheduled', v_not, 'open', v_open),
    'by_location', v_by,
    'mails', v_mails,
    'consents_active', (select count(*) from public.patients
                         where clinic_id = x.id and (recall_consent_at is not null or review_consent_at is not null)),
    'unsubscribed', (select count(*) from public.patients
                      where clinic_id = x.id and consent_withdrawn_at is not null)
  );
end;
$$;

-- Mail z podsumowaniem nie wyszedł -> następne wywołanie spróbuje ponownie.
create or replace function public.release_summary(p_slug text)
returns void
language sql volatile
security definer
set search_path = ''
as $$
  update public.settings set summary_sent_for = null
   where clinic_id = (private.clinic_by_slug(p_slug)).id;
$$;


-- Wypis z linku w mailu (strona /wypis/ -> POST /api/unsubscribe). Zeruje obie zgody.
-- Tokenu nie kasuje: drugie kliknięcie -> { ok, already: true }. Zły token -> not_found.
create or replace function public.unsubscribe(p_slug text, p_token text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x public.clinics;
  p public.patients;
begin
  x := private.clinic_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select pt.* into p
    from public.mail_tokens t
    join public.patients pt on pt.id = t.patient_id and pt.clinic_id = t.clinic_id
   where t.token_hash = private.token_hash(p_token)
     and t.clinic_id = x.id
     and t.expires_at > now()
   for update of pt;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if p.recall_consent_at is null and p.review_consent_at is null then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  update public.patients
     set recall_consent_at = null, recall_consent_version = null,
         review_consent_at = null, review_consent_version = null,
         consent_withdrawn_at = now()
   where id = p.id;
  return jsonb_build_object('ok', true);
end;
$$;


-- =====================================================================
-- UPRAWNIENIA, RLS, REALTIME, RETENCJA
-- Supabase domyślnie nadaje rolom anon/authenticated prawa do nowych tabel i funkcji
-- w `public`. Tu je odbieramy i nadajemy tylko to, co potrzebne. Rola anon nie dostaje niczego:
-- formularz idzie przez serwer strony (service_role), lokalizacje są w js/config.js strony.
-- =====================================================================

alter table public.clinics               enable row level security;
alter table public.locations             enable row level security;
alter table public.settings              enable row level security;
alter table public.staff                 enable row level security;
alter table public.patients              enable row level security;
alter table public.appointment_requests  enable row level security;
alter table public.mail_tokens           enable row level security;

revoke all on public.clinics, public.locations, public.settings, public.staff,
              public.patients, public.appointment_requests, public.mail_tokens
  from public, anon, authenticated;

-- Odczyt prośb tylko dla obsługi danego gabinetu. Potrzebny, bo Realtime (postgres_changes)
-- sprawdza RLS subskrybenta. Zapis wyłącznie przez funkcje security definer.
grant select on public.appointment_requests to authenticated;
create policy requests_staff_read on public.appointment_requests
  for select to authenticated
  using (public.is_staff(clinic_id));

-- Pozostałe tabele: brak jakiegokolwiek bezpośredniego dostępu z API.


-- Zbiorczy revoke PO ostatniej funkcji (nowa funkcja poniżej tej linii wymaga własnego revoke).
revoke all on all functions in schema public  from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;

-- Obsługa (zalogowana; każda funkcja sama sprawdza gabinet):
grant execute on function public.is_staff(uuid)                                       to authenticated;
grant execute on function public.my_clinics()                                         to authenticated;
grant execute on function public.staff_config(text)                                   to authenticated;
grant execute on function public.staff_requests(text)                                 to authenticated;
grant execute on function public.staff_set_request_status(uuid, text)                 to authenticated;
grant execute on function public.staff_schedule_request(uuid, date, text, text, int)  to authenticated;
grant execute on function public.staff_delete_request(uuid)                           to authenticated;
grant execute on function public.staff_patients(text, text)                           to authenticated;
grant execute on function public.staff_withdraw_consent(uuid)                         to authenticated;
grant execute on function public.staff_delete_patient(uuid)                           to authenticated;

-- Tylko funkcje Cloudflare Pages (/api/*; klucz secret = rola service_role):
grant execute on function public.create_request(text, uuid, text, text, int[], text, text, text, text, boolean, boolean, text)
  to service_role;
grant execute on function public.claim_confirmation(text, text)       to service_role;
grant execute on function public.release_confirmation(text, text)     to service_role;
grant execute on function public.claim_reminders(text, int)           to service_role;
grant execute on function public.release_reminder(text, uuid)         to service_role;
grant execute on function public.claim_review_requests(text, int)     to service_role;
grant execute on function public.release_review_request(text, uuid)  to service_role;
grant execute on function public.claim_recalls(text, int)             to service_role;
grant execute on function public.release_recall(text, uuid)           to service_role;
grant execute on function public.claim_summary(text)                  to service_role;
grant execute on function public.release_summary(text)                to service_role;
grant execute on function public.unsubscribe(text, text)              to service_role;


-- ---------------------------------------------------------------------
-- Realtime dla panelu: zmiany w prośbach (filtrowane przez RLS powyżej)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.appointment_requests;
  else
    raise notice 'Brak publikacji supabase_realtime, pomijam (środowisko inne niż Supabase).';
  end if;
end;
$$;


-- ---------------------------------------------------------------------
-- Retencja: codziennie o 03:27 UTC (okresy: dsaas/SPEC.md S4)
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule(
      'dsaas-purge',
      '27 3 * * *',
      'select private.purge_old_data()'
    );
  else
    raise notice 'pg_cron niedostępny. Retencję trzeba uruchamiać ręcznie: select private.purge_old_data();';
  end if;
end;
$$;
