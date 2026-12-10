-- =====================================================================
-- 0003: poprawki z review demo (uruchom po 0001 i 0002; bezpieczne do ponownego uruchomienia)
--
--   · appointment_requests.clinic_notified_at: czy recepcja dostała mail M1. Mail idzie w tle
--     (context.waitUntil), a cron ponawia M1 dla próśb „nowa” starszych niż 15 minut bez znacznika.
--   · appointment_requests.ip_hash: skrót (SHA-256 z solą) adresu IP, limit 5 próśb na godzinę
--     z jednego skrótu. Surowego adresu IP baza nie dostaje.
--   · create_request dostaje parametr p_ip_hash (stara 12-argumentowa wersja jest usuwana).
--   · upsert_patient i staff_schedule_request: poprawione w 0001 (ten sam kod, tu dla baz już uruchomionych).
--   · staff_resend_confirmation: „Wyślij potwierdzenie ponownie” (nowy token po stronie bazy).
--   · odczyt appointment_requests przez API (rola authenticated) bez confirm_token_hash, status_by
--     i kolumn technicznych.
--
-- KOLEJNOŚĆ WDROŻENIA: najpierw ta migracja, potem kod strony (nowy kod woła create_request z p_ip_hash).
-- UWAGA: nie uruchamiaj ponownie 0002 po 0003 (przywróciłaby starą wersję create_request).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Kolumny
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'appointment_requests' and column_name = 'clinic_notified_at') then
    alter table public.appointment_requests add column clinic_notified_at timestamptz;
    -- prośby sprzed tej migracji: recepcja już o nich wie
    update public.appointment_requests set clinic_notified_at = created_at where clinic_notified_at is null;
  end if;
end;
$$;

alter table public.appointment_requests
  add column if not exists ip_hash text check (ip_hash is null or ip_hash ~ '^[0-9a-f]{64}$');

comment on column public.appointment_requests.clinic_notified_at is
  'Kiedy poszedł mail M1 do recepcji (albo kiedy cron wziął go do ponowienia). Null = recepcja jeszcze nie dostała.';
comment on column public.appointment_requests.ip_hash is
  'SHA-256(sól + adres IP) z formularza. Tylko do limitu próśb na godzinę; surowego adresu nie przechowujemy.';

create index if not exists requests_ip_idx on public.appointment_requests (clinic_id, ip_hash, created_at)
  where ip_hash is not null;
create index if not exists requests_notify_idx on public.appointment_requests (created_at)
  where status = 'nowa' and clinic_notified_at is null;


-- ---------------------------------------------------------------------
-- Funkcje z 0001 (identyczne jak tam)
-- ---------------------------------------------------------------------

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

-- ---------------------------------------------------------------------
-- create_request: nowy parametr p_ip_hash. Stara wersja bez niego znika (inaczej wywołanie
-- z dwunastoma argumentami byłoby niejednoznaczne).
-- Błędy: not_found · disabled · invalid · limit (dane tej osoby) · busy (limit gabinetu albo źródła)
-- ---------------------------------------------------------------------
drop function if exists public.create_request(text, uuid, text, text, int[], text, text, text, text, boolean, boolean, text);

create or replace function public.create_request(
  p_slug text, p_request_id uuid, p_location text, p_kind text, p_days int[], p_time_of_day text,
  p_name text, p_phone text, p_email text, p_recall_consent boolean, p_review_consent boolean,
  p_consent_version text, p_ip_hash text default null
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
    and (not v_cons or (p_email is not null and p_consent_version ~ '^[0-9a-z.-]{1,20}$'))
    and (p_ip_hash is null or p_ip_hash ~ '^[0-9a-f]{64}$'),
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
  -- Limit na źródło: skrót adresu IP (sól po stronie serwera strony), nie sam adres.
  if p_ip_hash is not null and (select count(*) from public.appointment_requests
       where clinic_id = x.id and ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;
  if (select count(*) from public.appointment_requests
       where clinic_id = x.id and created_at > now() - interval '1 hour') >= s.max_requests_per_hour
     or (select count(*) from public.appointment_requests
          where clinic_id = x.id and created_at > now() - interval '24 hours') >= s.max_requests_per_day then
    return jsonb_build_object('ok', false, 'error', 'busy');
  end if;

  insert into public.appointment_requests (
    clinic_id, request_id, location_id, visit_kind, preferred_days, time_of_day,
    patient_name, patient_phone, patient_email, recall_consent, review_consent, consent_version, ip_hash)
  values (
    x.id, p_request_id, v_loc.id, p_kind, p_days::smallint[], p_time_of_day,
    p_name, p_phone, p_email, p_recall_consent, p_review_consent,
    case when v_cons then p_consent_version end, p_ip_hash)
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


-- ---------------------------------------------------------------------
-- Mail M1 do recepcji: znacznik i ponawianie (cron)
-- ---------------------------------------------------------------------

-- Mail M1 wyszedł (albo adres jest zarezerwowany) -> nie ponawiamy.
create or replace function public.mark_clinic_notified(p_slug text, p_id uuid)
returns void
language sql volatile
security definer
set search_path = ''
as $$
  update public.appointment_requests
     set clinic_notified_at = now()
   where id = p_id and clinic_id = (private.clinic_by_slug(p_slug)).id and clinic_notified_at is null;
$$;

-- Prośby „nowa” starsze niż 15 minut (i młodsze niż 3 dni), o których recepcja nie dostała maila.
-- Zwraca { ok, clinic, to, items: [{ id, location }] }; wzięte prośby dostają znacznik od razu.
create or replace function public.claim_clinic_notifications(p_slug text, p_limit int default 10)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x      public.clinics;
  r      public.appointment_requests;
  v_loc  public.locations;
  v_out  jsonb := '[]'::jsonb;
begin
  x := private.clinic_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if x.notify_email is null then
    return jsonb_build_object('ok', true, 'clinic', jsonb_build_object('name', x.name), 'to', null, 'items', v_out);
  end if;

  for r in
    select * from public.appointment_requests
    where clinic_id = x.id
      and status = 'nowa'
      and clinic_notified_at is null
      and created_at < now() - interval '15 minutes'
      and created_at > now() - interval '3 days'
    order by created_at
    limit least(greatest(coalesce(p_limit, 10), 1), 50)
    for update skip locked
  loop
    update public.appointment_requests set clinic_notified_at = now() where id = r.id;
    select * into v_loc from public.locations where id = r.location_id;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', r.id,
      'location', jsonb_build_object('name', v_loc.name, 'address', v_loc.address, 'phone', v_loc.phone)));
  end loop;

  return jsonb_build_object('ok', true, 'clinic', jsonb_build_object('name', x.name), 'to', x.notify_email, 'items', v_out);
end;
$$;

-- Mail nie wyszedł -> prośba wraca do kolejki.
create or replace function public.release_clinic_notification(p_slug text, p_id uuid)
returns void
language sql volatile
security definer
set search_path = ''
as $$
  update public.appointment_requests
     set clinic_notified_at = null
   where id = p_id and clinic_id = (private.clinic_by_slug(p_slug)).id;
$$;


-- ---------------------------------------------------------------------
-- „Wyślij potwierdzenie ponownie”: nowy token, znacznik wysyłki wyzerowany.
-- Tylko dla umówionej prośby z adresem e-mail. Zwraca { ok, request, confirm_token }.
-- Błędy: not_found · invalid_transition (nie umówiona albo brak e-maila)
-- ---------------------------------------------------------------------
create or replace function public.staff_resend_confirmation(p_id uuid)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r       public.appointment_requests;
  v_token text;
begin
  select q.* into r from public.appointment_requests q
   where q.id = p_id and public.is_staff(q.clinic_id)
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status <> 'umowiona' or r.patient_email is null then
    return jsonb_build_object('ok', false, 'error', 'invalid_transition');
  end if;

  v_token := private.new_token();
  update public.appointment_requests
     set confirm_token_hash = private.token_hash(v_token),
         confirmation_sent_at = null
   where id = r.id
  returning * into r;

  return jsonb_build_object('ok', true, 'request', private.request_json(r), 'confirm_token', v_token);
end;
$$;


-- ---------------------------------------------------------------------
-- Uprawnienia. Nowe funkcje dostają domyślnie execute dla anon/authenticated, więc revoke jawnie.
-- (Zbiorczego revoke z 0001 nie powtarzamy: zabrałby też granty z 0001.)
-- ---------------------------------------------------------------------
revoke all on function public.create_request(text, uuid, text, text, int[], text, text, text, text, boolean, boolean, text, text)
  from public, anon, authenticated;
revoke all on function public.mark_clinic_notified(text, uuid)          from public, anon, authenticated;
revoke all on function public.claim_clinic_notifications(text, int)     from public, anon, authenticated;
revoke all on function public.release_clinic_notification(text, uuid)   from public, anon, authenticated;
revoke all on function public.staff_resend_confirmation(uuid)           from public, anon, authenticated;

grant execute on function public.create_request(text, uuid, text, text, int[], text, text, text, text, boolean, boolean, text, text)
  to service_role;
grant execute on function public.mark_clinic_notified(text, uuid)        to service_role;
grant execute on function public.claim_clinic_notifications(text, int)   to service_role;
grant execute on function public.release_clinic_notification(text, uuid) to service_role;
grant execute on function public.staff_resend_confirmation(uuid)         to authenticated;

-- Odczyt prośb przez API (panel nie czyta tabeli wprost, ale Realtime sprawdza RLS subskrybenta):
-- tylko kolumny potrzebne obsłudze. Bez skrótu tokenu potwierdzenia, status_by, ip_hash i znacznika M1.
revoke select on public.appointment_requests from authenticated;
grant select (
  id, clinic_id, request_id, location_id, visit_kind, preferred_days, time_of_day,
  patient_name, patient_phone, patient_email, recall_consent, review_consent, consent_version,
  status, status_changed_at, appointment_at, appointment_min, appointment_location_id, revision,
  patient_id, scheduled_at, confirmation_sent_at, reminder_sent_at, done_at, review_sent_at, created_at
) on public.appointment_requests to authenticated;
