-- 0002: uzupełnienie bazy, na której uruchomiono 0001 sprzed poprawek z 9.12.2026
-- (limity gabinetu w settings + kod błędu „busy” w create_request). Bezpieczne do ponownego uruchomienia.
-- Na nowej bazie 0001 już to zawiera; ta migracja niczego wtedy nie zmienia.

alter table public.settings
  add column if not exists max_requests_per_day smallint not null default 100 check (max_requests_per_day between 10 and 2000),
  add column if not exists max_open_per_email   smallint not null default 2   check (max_open_per_email between 1 and 10);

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
