-- =====================================================================
-- RSaaS — 0015: rezerwacje w tej samej chwili (przegląd 1.01.2027)
-- Wymaga: 0014. Danych nie rusza. Można uruchomić drugi raz. Uruchom PRZED pushem kodu (api.js podaje p_slug).
--
-- Podwójnej rezerwacji baza pilnowała i wcześniej. Naprawiane jest to, co działo się obok:
--   · kilka osób naraz na ten sam termin: Postgres zrywał zapisy („deadlock detected”), gość dostawał błąd
--     serwera mimo wolnych stolików. Teraz zapisy jednej restauracji idą po kolei (private.lock_room),
--   · dwa kliknięcia „Zapisz” w panelu: drugie dostawało błąd, choć rezerwacja się zapisała,
--   · blokada, zmiana godzin albo wyłączenie stolika w chwili, gdy gość zapisuje rezerwację: rezerwacja
--     wchodziła, a właściciel jej nie widział na liście do obdzwonienia,
--   · gość, który już siedzi, nie odwoła ani nie przesunie rezerwacji linkiem z maila,
--   · zmiana terminu działa tylko na stronie restauracji, której dotyczy token (p_slug).
--
-- Kolejność blokad (żeby same się nie zakleszczyły): wiersz rezerwacji → lock_room → telefon / ustawienia / stolik / gość.
-- =====================================================================

create or replace function private.lock_room(p_restaurant uuid)
returns void
language sql volatile
set search_path = ''
as $$
  select pg_advisory_xact_lock(hashtextextended('room:' || p_restaurant::text, 0));
$$;

-- Każdy zapis, który rusza zajętość stolików. Nazwa z „a_”: wyzwalacze idą alfabetycznie, blokada musi być przed link_guest.
create or replace function private.guard_room()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids smallint[] := new.table_id || new.extra_table_ids;
begin
  perform private.lock_room(new.restaurant_id);
  if new.status = 'confirmed' and (tg_op = 'INSERT' or v_ids is distinct from old.table_id || old.extra_table_ids) then
    -- czeka na właściciela, który właśnie zmienia ten stolik
    perform 1 from public.dining_tables where id = any (v_ids) order by id for key share;
    if exists (select 1 from public.dining_tables where id = any (v_ids) and not active) then
      raise exception 'table inactive' using errcode = 'exclusion_violation';   -- funkcje traktują to jak „zajęty”
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists reservations_a_guard_room on public.reservations;
create trigger reservations_a_guard_room
  before insert or update of status, period, table_id, extra_table_ids, hold_from on public.reservations
  for each row execute function private.guard_room();

-- Blokada czeka na trwające zapisy, więc lista „do obdzwonienia” jest pełna.
create or replace function private.guard_closure()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.lock_room(new.restaurant_id);
  return new;
end;
$$;

drop trigger if exists closures_guard_room on public.closures;
create trigger closures_guard_room before insert on public.closures
  for each row execute function private.guard_closure();


-- Jak w 0010; gość, który już przyszedł, nie zmienia ani nie odwołuje z linku.
create or replace function private.guest_view(r public.reservations, p_now timestamptz)
returns jsonb
language sql stable
set search_path = ''
as $$
  select private.reservation_json(r) || jsonb_build_object(
    'status',        r.status,
    'is_past',       lower(r.period) <= p_now,
    'cancellable',   r.status = 'confirmed' and r.arrived_at is null
                     and p_now < lower(r.period) - make_interval(mins => s.guest_cancel_min_before),
    'changeable',    r.status = 'confirmed' and r.arrived_at is null
                     and p_now < lower(r.period) - make_interval(mins => s.guest_cancel_min_before),
    'attendance_confirmed', r.guest_confirmed_at is not null,
    'cancel_min_before', s.guest_cancel_min_before,
    'deadline_date', to_char((lower(r.period) - make_interval(mins => s.guest_cancel_min_before)) at time zone s.timezone, 'YYYY-MM-DD'),
    'deadline_time', to_char((lower(r.period) - make_interval(mins => s.guest_cancel_min_before)) at time zone s.timezone, 'HH24:MI')
  )
  from public.settings s where s.restaurant_id = r.restaurant_id;
$$;


-- Jak w 0004 + lock_room i ustawienia „for share”.
create or replace function public.create_reservation(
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

  perform private.lock_room(x.id);
  select * into v_row from public.reservations where request_id = p_request_id;
  if found then
    if v_row.restaurant_id <> x.id then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end if;
    return jsonb_build_object('ok', true, 'created', false,
      'reservation', private.reservation_json(v_row), 'restaurant', private.restaurant_json(x.id));
  end if;

  if not (select active from public.restaurants where id = x.id) then
    return jsonb_build_object('ok', false, 'error', 'closed_online');
  end if;

  -- for share: właściciel zmieniający godziny czeka, aż skończymy, i zobaczy tę rezerwację (i odwrotnie)
  select * into s from public.settings where restaurant_id = x.id for share;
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


-- Jak w 0010 + lock_room przed sprawdzeniem powtórki.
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
  -- przed sprawdzeniem powtórki: drugie kliknięcie „Zapisz” zobaczy rezerwację z pierwszego
  perform private.lock_room(x.id);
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


-- Jak w 0010 + lock_room, ustawienia „for share” i p_slug. Wartość domyślna: stary kod strony działa dalej.
drop function if exists public.change_reservation_by_token(text, date, text, int, int);
create or replace function public.change_reservation_by_token(
  p_token text, p_date date, p_time text, p_party int, p_duration int, p_slug text default null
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
     and (p_slug is null or restaurant_id = (private.restaurant_by_slug(p_slug)).id)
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

  perform private.lock_room(r.restaurant_id);
  select * into s from public.settings where restaurant_id = r.restaurant_id for share;
  v_err := private.slot_error(r.restaurant_id, p_date, v_start, p_duration, p_party, now());
  if v_err is not null then
    return jsonb_build_object('ok', false, 'error', v_err);
  end if;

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


revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.change_reservation_by_token(text, date, text, int, int, text) from public, anon, authenticated;
grant execute on function public.change_reservation_by_token(text, date, text, int, int, text) to service_role;

notify pgrst, 'reload schema';
