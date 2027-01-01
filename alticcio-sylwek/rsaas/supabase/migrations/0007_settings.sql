-- =====================================================================
-- RSaaS — 0007: ustawienia w panelu + role obsługi (grudzień 2026)
--
--   · staff.role = 'owner' | 'staff'. Istniejące konta → owner (nikt nie traci dostępu),
--     nowe domyślnie 'staff'. Ustawienia i usuwanie gości: tylko owner.
--   · zakładka „Ustawienia”: godziny otwarcia, stoliki (dodanie, miejsca, „od ilu osób”, wyłączenie),
--     zasady rezerwacji, skrzynka na maile, przełącznik rezerwacji online (restaurants.active —
--     to pole już istnieje i widget gościa już go obsługuje: komunikat z telefonem w pl/en/de/uk).
--   · kontrola poprawności W BAZIE: maks. grupa online ≤ największy włączony stolik, zmiana godzin
--     / stolika nie może unieważnić przyszłych potwierdzonych rezerwacji (odmowa z listą rezerwacji),
--     wartości w rozsądnych zakresach.
--
-- Wszystkie zmiany idą przez funkcje `security definer` (tabele nadal bez zapisu z API).
-- Odmowa walidacji = { ok: false, error, message (po polsku), field? | conflicts? } — nic nie zapisane.
-- Brak roli owner = wyjątek 'owner_only' (SQLSTATE 42501). Obca restauracja = wyjątek 'forbidden'.
--
-- Uruchom po 0001–0006, w całości. Potem supabase/tests/settings_0007_test.sql
-- (i features_test.sql — jest dostosowany do ról).
-- =====================================================================


-- ---------------------------------------------------------------------
-- Role obsługi
-- Najpierw wszyscy istniejący = owner, dopiero potem domyślna wartość 'staff' dla nowych.
-- ---------------------------------------------------------------------
alter table public.staff
  add column role text not null default 'owner' check (role in ('owner', 'staff'));
alter table public.staff alter column role set default 'staff';

comment on column public.staff.role is
  'owner = ustawienia (godziny, stoliki, zasady), usuwanie gości, przełącznik rezerwacji online. staff = rezerwacje, goście (notatki), blokady. Nadaje agencja w SQL Editor (README).';


-- ---------------------------------------------------------------------
-- Pomocnicze
-- ---------------------------------------------------------------------

-- Owner TEJ restauracji? Rzuca forbidden (nie obsługa tej restauracji) albo owner_only (obsługa bez roli owner).
create or replace function private.require_owner(p_slug text)
returns public.restaurants
language plpgsql stable
set search_path = ''
as $$
declare
  x      public.restaurants;
  v_role text;
begin
  x := private.restaurant_by_slug(p_slug);
  if x.id is null or auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select st.role into v_role from public.staff st where st.user_id = auth.uid() and st.restaurant_id = x.id;
  if v_role is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_role <> 'owner' then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  return x;
end;
$$;

create or replace function private.is_owner(p_restaurant uuid)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1 from public.staff
    where user_id = auth.uid() and restaurant_id = p_restaurant and role = 'owner'
  );
$$;


-- Odmowa walidacji: wyjątek RS422 łapany w funkcjach publicznych i zamieniany na { ok: false, … }.
-- Wyjątek cofa też wszystko, co funkcja zdążyła zapisać (blok exception = podtransakcja).
create or replace function private.refuse(p_code text, p_message text, p_extra jsonb default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = 'RS422', message = p_message, hint = p_code, detail = coalesce(p_extra::text, '{}');
end;
$$;

create or replace function private.refusal_json(p_code text, p_message text, p_detail text)
returns jsonb
language sql immutable
set search_path = ''
as $$
  select jsonb_build_object('ok', false, 'error', p_code, 'message', p_message)
         || coalesce(p_detail::jsonb, '{}'::jsonb);
$$;


-- Liczba całkowita z JSON-a w zakresie. Brak klucza → null (pole bez zmian).
create or replace function private.arg_int(p jsonb, k text, lo int, hi int, p_label text)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v jsonb := p -> k;
begin
  if v is null then
    return null;
  end if;
  if jsonb_typeof(v) <> 'number' or v::text !~ '^-?[0-9]{1,9}$' then
    perform private.refuse('invalid', p_label || ' musi być liczbą całkowitą od ' || lo || ' do ' || hi || '.', jsonb_build_object('field', k));
  elsif (v::text)::int < lo or (v::text)::int > hi then
    perform private.refuse('invalid', p_label || ' musi być liczbą całkowitą od ' || lo || ' do ' || hi || '.', jsonb_build_object('field', k));
  end if;
  return (v::text)::int;
end;
$$;

create or replace function private.arg_bool(p jsonb, k text, p_label text)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v jsonb := p -> k;
begin
  if v is null then
    return null;
  end if;
  if jsonb_typeof(v) <> 'boolean' then
    perform private.refuse('invalid', p_label || ': wybierz „tak” albo „nie”.', jsonb_build_object('field', k));
  end if;
  return v::text::boolean;
end;
$$;

-- Tekst z JSON-a, po obcięciu spacji, najwyżej p_max znaków. Brak klucza → null.
create or replace function private.arg_text(p jsonb, k text, p_max int, p_label text)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v jsonb := p -> k;
  t text;
begin
  if v is null then
    return null;
  end if;
  if jsonb_typeof(v) <> 'string' then
    perform private.refuse('invalid', p_label || ' musi być tekstem.', jsonb_build_object('field', k));
  end if;
  t := btrim(v #>> '{}');
  if char_length(t) > p_max then
    perform private.refuse('invalid', p_label || ' jest za długi: najwyżej ' || p_max || ' znaków (jest ' || char_length(t) || ').', jsonb_build_object('field', k));
  end if;
  return t;
end;
$$;


-- „1 przyszłą rezerwację · 2 przyszłe rezerwacje · 5 przyszłych rezerwacji” (biernik, po „unieważniłaby”)
create or replace function private.pl_future_reservations(n int)
returns text
language sql immutable
set search_path = ''
as $$
  select n || case
    when n = 1 then ' przyszłą rezerwację'
    when n % 10 between 2 and 4 and n % 100 not between 12 and 14 then ' przyszłe rezerwacje'
    else ' przyszłych rezerwacji'
  end;
$$;

-- Jedna kolidująca rezerwacja (do listy w komunikacie i w odpowiedzi).
create or replace function private.conflict_json(r public.reservations, p_table_label text, p_tz text)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'id',          r.id,
    'date',        to_char(lower(r.period) at time zone p_tz, 'YYYY-MM-DD'),
    'time',        to_char(lower(r.period) at time zone p_tz, 'HH24:MI'),
    'party_size',  r.party_size,
    'guest_name',  r.guest_name,
    'table_label', p_table_label
  );
$$;

-- Odmowa z listą kolidujących rezerwacji: „12.12.2026 19:00 (4 os.)”. Lista w komunikacie: 8 pierwszych.
create or replace function private.refuse_conflicts(p_lead text, p_conflicts jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  n    int := jsonb_array_length(p_conflicts);
  v_list text;
begin
  select string_agg(to_char((c.item ->> 'date')::date, 'DD.MM.YYYY') || ' ' || (c.item ->> 'time')
                    || ' (' || (c.item ->> 'party_size') || ' os.)', '; ' order by c.ord)
    into v_list
    from jsonb_array_elements(p_conflicts) with ordinality as c(item, ord)
   where c.ord <= 8;
  perform private.refuse(
    'conflicts',
    p_lead || ' Ta zmiana unieważniłaby ' || private.pl_future_reservations(n) || ': ' || v_list
      || case when n > 8 then ' i ' || (n - 8) || ' kolejnych' else '' end
      || '. Najpierw przenieś je albo anuluj (zakładka „Rezerwacje”), potem zmień ustawienie.',
    jsonb_build_object('conflicts', p_conflicts)
  );
end;
$$;

-- Największy WŁĄCZONY stolik musi pomieścić maksymalną grupę online (inaczej gość zobaczy grupę,
-- dla której nigdy nie ma stolika).
create or replace function private.check_max_party(p_restaurant uuid, p_max_party int)
returns void
language plpgsql stable
set search_path = ''
as $$
declare
  v_max int;
begin
  select coalesce(max(t.seats), 0) into v_max
    from public.dining_tables t where t.restaurant_id = p_restaurant and t.active;
  if v_max = 0 then
    perform private.refuse('no_tables', 'Nie ma żadnego włączonego stolika. Włącz albo dodaj stolik. Na czas przerwy wyłącz rezerwacje online.', jsonb_build_object('field', 'tables'));
  elsif v_max < p_max_party then
    perform private.refuse('max_party_exceeds_tables',
      'Największy włączony stolik ma ' || v_max || ' miejsc, a maksymalna grupa online to ' || p_max_party
        || ' osób. Zmniejsz maksymalną grupę albo zostaw większy stolik.',
      jsonb_build_object('field', 'max_party'));
  end if;
end;
$$;

-- Okno otwarcia każdego otwartego dnia musi pomieścić najkrótszy czas przy stoliku
-- (inaczej gość nie zobaczy żadnej godziny).
create or replace function private.check_hours_fit_durations(p_hours jsonb, p_min_duration int)
returns void
language plpgsql
set search_path = ''
as $$
declare
  d    record;
  names constant text[] := array['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota', 'Niedziela'];
begin
  for d in select * from jsonb_to_recordset(p_hours) as h(weekday int, opens_min int, closes_min int)
            where h.closes_min - h.opens_min < p_min_duration
            order by h.weekday limit 1
  loop
    perform private.refuse('hours_too_short',
      names[d.weekday] || ': godziny otwarcia są krótsze niż najkrótszy czas przy stoliku (' || p_min_duration
        || ' min). Wydłuż godziny albo usuń najkrótszy czas przy stoliku.',
      jsonb_build_object('field', 'hours'));
  end loop;
end;
$$;


-- ---------------------------------------------------------------------
-- Stan ustawień dla panelu (godziny, stoliki z licznikiem przyszłych rezerwacji, zasady)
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
               'id', t.id, 'label', t.label, 'seats', t.seats, 'min_party', t.min_party, 'active', t.active,
               'upcoming', (select count(*) from public.reservations r
                             where r.table_id = t.id and r.status = 'confirmed' and lower(r.period) > now()))
             order by t.active desc, t.sort, t.id)
      from public.dining_tables t where t.restaurant_id = x.id
    ), '[]'::jsonb)
  )
  from public.restaurants x
  join public.settings s on s.restaurant_id = x.id
  where x.id = p_restaurant;
$$;


-- ---------------------------------------------------------------------
-- Panel na starcie: + rola (zakładka „Ustawienia” tylko dla owner)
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
      select jsonb_agg(jsonb_build_object('id', t.id, 'label', t.label, 'seats', t.seats) order by t.sort, t.id)
      from public.dining_tables t where t.restaurant_id = x.id and t.active
    ), '[]'::jsonb)
  );
end;
$$;


-- ---------------------------------------------------------------------
-- Usuwanie gościa: tylko owner. Reszta jak w 0004.
-- Obsługa spoza restauracji gościa dalej dostaje not_found (nie wiadomo, czy gość istnieje).
-- ---------------------------------------------------------------------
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

  delete from public.reservations r
   where r.restaurant_id = g.restaurant_id and r.guest_phone = g.phone
     and (r.status <> 'confirmed' or upper(r.period) <= now());

  delete from public.inquiries i
   where i.restaurant_id = g.restaurant_id and (i.guest_phone = g.phone or (g.email is not null and i.guest_email = g.email));

  delete from public.guests where id = g.id;
  return jsonb_build_object('ok', true);
end;
$$;


-- =====================================================================
-- Ustawienia (tylko owner)
-- =====================================================================

-- Aktualny stan do formularzy.
create or replace function public.staff_get_settings(p_slug text)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x public.restaurants;
begin
  x := private.require_owner(p_slug);
  return jsonb_build_object('ok', true) || private.settings_json(x.id);
end;
$$;


-- ---------------------------------------------------------------------
-- public.staff_update_settings — zasady rezerwacji, skrzynka, przełącznik online.
-- p_patch: obiekt z samymi zmienianymi polami (nieznane pole = odmowa):
--   online_booking (bool) · notify_email (tekst albo null) · max_party 1–50 ·
--   durations_min [30–480, co 15, 1–8 wartości] · default_duration_min (jedna z durations_min) ·
--   min_lead_min 0–2880 · booking_horizon_days 1–365 · max_active_per_phone 1–20 ·
--   guest_cancel_min_before 0–2880 · noshow_grace_min 0–120 · reminders (bool) · daily_digest (bool) ·
--   digest_hour 5–14 · rules_text (≤ 1200 zn.) · rules_translations {en, de, uk} (≤ 1200 zn. każdy; pusty = brak)
-- Odpowiedź: { ok: true, restaurant, settings, hours, tables } albo { ok: false, error, message, field? }
-- ---------------------------------------------------------------------
create or replace function public.staff_update_settings(p_slug text, p_patch jsonb)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x         public.restaurants;
  s         public.settings;
  v_allowed constant text[] := array[
    'online_booking', 'notify_email', 'max_party', 'durations_min', 'default_duration_min', 'min_lead_min',
    'booking_horizon_days', 'max_active_per_phone', 'guest_cancel_min_before', 'noshow_grace_min',
    'reminders', 'daily_digest', 'digest_hour', 'rules_text', 'rules_translations'];
  v_key     text;
  v_online  boolean;
  v_email   text;
  v_maxp    int;
  v_durs    smallint[];
  v_def     int;
  v_lead    int;
  v_horizon int;
  v_phone   int;
  v_cancel  int;
  v_grace   int;
  v_rem     boolean;
  v_digest  boolean;
  v_hour    int;
  v_rules   text;
  v_trans   jsonb;
  v_arr     jsonb;
  v_el      jsonb;
  v_n       int;
  v_lang    text;
  v_ok      boolean;
  v_msg     text;
  v_code    text;
  v_detail  text;
begin
  x := private.require_owner(p_slug);
  perform pg_advisory_xact_lock(hashtextextended('settings:' || x.id::text, 0));

  begin
    if p_patch is null or jsonb_typeof(p_patch) <> 'object' or p_patch = '{}'::jsonb then
      perform private.refuse('invalid', 'Brak zmian do zapisania.');
    end if;
    for v_key in select jsonb_object_keys(p_patch) loop
      if v_key <> all (v_allowed) then
        perform private.refuse('unknown_field', 'Nieznane ustawienie: ' || left(v_key, 40) || '.', jsonb_build_object('field', left(v_key, 40)));
      end if;
    end loop;

    select * into s from public.settings where restaurant_id = x.id for update;

    v_online  := coalesce(private.arg_bool(p_patch, 'online_booking', 'Rezerwacje online'), x.active);
    v_maxp    := coalesce(private.arg_int(p_patch, 'max_party', 1, 50, 'Maksymalna grupa online'), s.max_party);
    v_def     := coalesce(private.arg_int(p_patch, 'default_duration_min', 30, 480, 'Domyślny czas przy stoliku'), s.default_duration_min);
    v_lead    := coalesce(private.arg_int(p_patch, 'min_lead_min', 0, 2880, 'Najpóźniej przed wizytą (minuty)'), s.min_lead_min);
    v_horizon := coalesce(private.arg_int(p_patch, 'booking_horizon_days', 1, 365, 'Jak daleko naprzód (dni)'), s.booking_horizon_days);
    v_phone   := coalesce(private.arg_int(p_patch, 'max_active_per_phone', 1, 20, 'Limit rezerwacji na numer'), s.max_active_per_phone);
    v_cancel  := coalesce(private.arg_int(p_patch, 'guest_cancel_min_before', 0, 2880, 'Termin odwołania z maila (minuty)'), s.guest_cancel_min_before);
    v_grace   := coalesce(private.arg_int(p_patch, 'noshow_grace_min', 0, 120, 'Próg „nie przyszedł” (minuty)'), s.noshow_grace_min);
    v_hour    := coalesce(private.arg_int(p_patch, 'digest_hour', 5, 14, 'Godzina porannego maila'), s.digest_hour);
    v_rem     := coalesce(private.arg_bool(p_patch, 'reminders', 'Przypomnienia dla gości'), s.reminders);
    v_digest  := coalesce(private.arg_bool(p_patch, 'daily_digest', 'Poranny mail'), s.daily_digest);

    -- skrzynka: tekst albo null (usunięcie)
    v_email := x.notify_email;
    if p_patch ? 'notify_email' then
      if jsonb_typeof(p_patch -> 'notify_email') = 'null' then
        v_email := null;
      else
        v_email := nullif(lower(private.arg_text(p_patch, 'notify_email', 254, 'Adres e-mail')), '');
        if v_email is not null and v_email !~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' then
          perform private.refuse('invalid', 'Adres e-mail wygląda na niepoprawny (np. biuro@restauracja.pl).', jsonb_build_object('field', 'notify_email'));
        end if;
      end if;
    end if;

    -- czasy przy stoliku
    v_durs := s.durations_min;
    if p_patch ? 'durations_min' then
      v_arr := p_patch -> 'durations_min';
      if jsonb_typeof(v_arr) <> 'array' then
        perform private.refuse('invalid', 'Podaj od 1 do 8 czasów przy stoliku.', jsonb_build_object('field', 'durations_min'));
      elsif jsonb_array_length(v_arr) not between 1 and 8 then
        perform private.refuse('invalid', 'Podaj od 1 do 8 czasów przy stoliku.', jsonb_build_object('field', 'durations_min'));
      end if;
      for v_el in select * from jsonb_array_elements(v_arr) loop
        v_ok := case
          when jsonb_typeof(v_el) <> 'number' then false
          when v_el::text !~ '^[0-9]{2,3}$' then false
          else (v_el::text)::int between 30 and 480 and (v_el::text)::int % 15 = 0
        end;
        if not v_ok then
          perform private.refuse('invalid', 'Czas przy stoliku to od 30 minut do 8 godzin, co 15 minut.', jsonb_build_object('field', 'durations_min'));
        end if;
      end loop;
      select array_agg(d order by d) into v_durs
        from (select distinct (e::text)::smallint as d from jsonb_array_elements(v_arr) e) q;
    end if;
    if not (v_def = any (v_durs)) then
      perform private.refuse('default_not_in_durations',
        'Domyślny czas przy stoliku musi być jednym z wybranych czasów.', jsonb_build_object('field', 'default_duration_min'));
    end if;

    -- treść zasad
    v_rules := coalesce(private.arg_text(p_patch, 'rules_text', 1200, 'Treść zasad (polska)'), s.rules_text);
    v_trans := s.rules_translations;
    if p_patch ? 'rules_translations' then
      if jsonb_typeof(p_patch -> 'rules_translations') <> 'object' then
        perform private.refuse('invalid', 'Tłumaczenia zasad mają złą postać.', jsonb_build_object('field', 'rules_translations'));
      end if;
      v_trans := '{}'::jsonb;
      for v_lang in select jsonb_object_keys(p_patch -> 'rules_translations') loop
        if v_lang <> all (array['en', 'de', 'uk']) then
          perform private.refuse('invalid', 'Tłumaczenia zasad: tylko angielski, niemiecki i ukraiński.', jsonb_build_object('field', 'rules_translations'));
        end if;
        v_msg := private.arg_text(p_patch -> 'rules_translations', v_lang, 1200, 'Treść zasad (' || v_lang || ')');
        if v_msg <> '' then
          v_trans := v_trans || jsonb_build_object(v_lang, v_msg);
        end if;
      end loop;
    end if;

    -- zależności między polami
    if p_patch ? 'max_party' then
      perform private.check_max_party(x.id, v_maxp);
    end if;
    if p_patch ? 'durations_min' then
      select jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens_min', h.opens_min, 'closes_min', h.closes_min))
        into v_arr from public.opening_hours h where h.restaurant_id = x.id;
      perform private.check_hours_fit_durations(coalesce(v_arr, '[]'::jsonb), (select min(d) from unnest(v_durs) d)::int);
    end if;

    update public.settings set
      max_party = v_maxp, durations_min = v_durs, default_duration_min = v_def, min_lead_min = v_lead,
      booking_horizon_days = v_horizon, max_active_per_phone = v_phone, guest_cancel_min_before = v_cancel,
      noshow_grace_min = v_grace, reminders = v_rem, daily_digest = v_digest, digest_hour = v_hour,
      rules_text = v_rules, rules_translations = v_trans
     where restaurant_id = x.id;
    update public.restaurants set active = v_online, notify_email = v_email where id = x.id;

    return jsonb_build_object('ok', true) || private.settings_json(x.id);
  exception
    when sqlstate 'RS422' then
      get stacked diagnostics v_msg = message_text, v_code = pg_exception_hint, v_detail = pg_exception_detail;
      return private.refusal_json(v_code, v_msg, v_detail);
  end;
end;
$$;


-- ---------------------------------------------------------------------
-- public.staff_set_opening_hours — godziny otwarcia wszystkich 7 dni naraz.
-- p_hours: [{weekday: 1..7, opens_min, closes_min} | {weekday, closed: true}] — dokładnie 7 różnych dni.
-- Minuty od północy; closes_min = 1440 oznacza północ.
-- Zmiana nie może unieważnić przyszłej potwierdzonej rezerwacji: rezerwacja, która mieściła się
-- w dotychczasowych godzinach swojego dnia, a w nowych się nie mieści, blokuje zapis.
-- (Rezerwacje telefoniczne poza godzinami, które już były „poza”, nie blokują.)
-- ---------------------------------------------------------------------
create or replace function public.staff_set_opening_hours(p_slug text, p_hours jsonb)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x       public.restaurants;
  s       public.settings;
  names   constant text[] := array['Poniedziałek', 'Wtorek', 'Środa', 'Czwartek', 'Piątek', 'Sobota', 'Niedziela'];
  e       jsonb;
  v_seen  int[] := '{}';
  v_new   jsonb := '[]'::jsonb;
  wd      int;
  op      int;
  cl      int;
  v_conf  jsonb;
  v_msg   text;
  v_code  text;
  v_detail text;
begin
  x := private.require_owner(p_slug);
  perform pg_advisory_xact_lock(hashtextextended('settings:' || x.id::text, 0));

  begin
    select * into s from public.settings where restaurant_id = x.id for update;

    if p_hours is null then
      perform private.refuse('invalid', 'Podaj godziny dla wszystkich 7 dni tygodnia (albo „zamknięte”).', jsonb_build_object('field', 'hours'));
    elsif jsonb_typeof(p_hours) <> 'array' then
      perform private.refuse('invalid', 'Podaj godziny dla wszystkich 7 dni tygodnia (albo „zamknięte”).', jsonb_build_object('field', 'hours'));
    elsif jsonb_array_length(p_hours) <> 7 then
      perform private.refuse('invalid', 'Podaj godziny dla wszystkich 7 dni tygodnia (albo „zamknięte”).', jsonb_build_object('field', 'hours'));
    end if;

    for e in select * from jsonb_array_elements(p_hours) loop
      if jsonb_typeof(e) is distinct from 'object'
         or jsonb_typeof(e -> 'weekday') is distinct from 'number'
         or coalesce((e ->> 'weekday') !~ '^[1-7]$', true) then
        perform private.refuse('invalid', 'Godziny mają złą postać (dzień tygodnia 1–7).', jsonb_build_object('field', 'hours'));
      end if;
      wd := (e ->> 'weekday')::int;
      if wd = any (v_seen) then
        perform private.refuse('invalid', 'Ten sam dzień tygodnia podany dwa razy.', jsonb_build_object('field', 'hours'));
      end if;
      v_seen := v_seen || wd;

      if e -> 'closed' = 'true'::jsonb then
        continue;
      end if;
      if jsonb_typeof(e -> 'opens_min') is distinct from 'number' or coalesce((e ->> 'opens_min') !~ '^[0-9]{1,4}$', true)
         or jsonb_typeof(e -> 'closes_min') is distinct from 'number' or coalesce((e ->> 'closes_min') !~ '^[0-9]{1,4}$', true) then
        perform private.refuse('invalid', names[wd] || ': podaj godzinę otwarcia i zamknięcia albo zaznacz „zamknięte”.', jsonb_build_object('field', 'hours'));
      end if;
      op := (e ->> 'opens_min')::int;
      cl := (e ->> 'closes_min')::int;
      if op > 1439 or cl < 1 or cl > 1440 then
        perform private.refuse('invalid', names[wd] || ': godziny muszą mieścić się między 00:00 a 24:00.', jsonb_build_object('field', 'hours'));
      end if;
      if cl <= op then
        perform private.refuse('invalid', names[wd] || ': zamknięcie musi być później niż otwarcie.', jsonb_build_object('field', 'hours'));
      end if;
      v_new := v_new || jsonb_build_array(jsonb_build_object('weekday', wd, 'opens_min', op, 'closes_min', cl));
    end loop;

    perform private.check_hours_fit_durations(v_new, (select min(d) from unnest(s.durations_min) d)::int);

    -- przyszłe potwierdzone rezerwacje, które mieściły się w starych godzinach, a w nowych się nie mieszczą
    select coalesce(jsonb_agg(private.conflict_json(r, t.label, s.timezone) order by lower(r.period)), '[]'::jsonb)
      into v_conf
      from public.reservations r
      join public.dining_tables t on t.id = r.table_id
      cross join lateral (select
          extract(isodow from lower(r.period) at time zone s.timezone)::int as wd,
          (extract(epoch from (lower(r.period) at time zone s.timezone) - date_trunc('day', lower(r.period) at time zone s.timezone)) / 60)::int as st,
          (extract(epoch from (upper(r.period) at time zone s.timezone) - date_trunc('day', lower(r.period) at time zone s.timezone)) / 60)::int as en
        ) m
     where r.restaurant_id = x.id and r.status = 'confirmed' and lower(r.period) > now()
       and exists (select 1 from public.opening_hours o
                    where o.restaurant_id = x.id and o.weekday = m.wd and m.st >= o.opens_min and m.en <= o.closes_min)
       and not exists (select 1 from jsonb_to_recordset(v_new) as n(weekday int, opens_min int, closes_min int)
                        where n.weekday = m.wd and m.st >= n.opens_min and m.en <= n.closes_min);
    if jsonb_array_length(v_conf) > 0 then
      perform private.refuse_conflicts('Nie zapisano godzin otwarcia.', v_conf);
    end if;

    delete from public.opening_hours where restaurant_id = x.id;
    insert into public.opening_hours (restaurant_id, weekday, opens_min, closes_min)
    select x.id, n.weekday, n.opens_min, n.closes_min
      from jsonb_to_recordset(v_new) as n(weekday int, opens_min int, closes_min int);

    return jsonb_build_object('ok', true) || private.settings_json(x.id);
  exception
    when sqlstate 'RS422' then
      get stacked diagnostics v_msg = message_text, v_code = pg_exception_hint, v_detail = pg_exception_detail;
      return private.refusal_json(v_code, v_msg, v_detail);
  end;
end;
$$;


-- ---------------------------------------------------------------------
-- Stoliki. Bez usuwania (stolik mógł mieć rezerwacje): wyłączony nie przyjmuje nowych rezerwacji.
-- ---------------------------------------------------------------------
create or replace function public.staff_add_table(p_slug text, p_label text, p_seats int, p_min_party int default 1)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x        public.restaurants;
  v_label  text := btrim(coalesce(p_label, ''));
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
    if exists (select 1 from public.dining_tables where restaurant_id = x.id and lower(label) = lower(v_label)) then
      perform private.refuse('label_taken', 'Stolik „' || v_label || '” już jest na liście (także wyłączony). Wybierz inne oznaczenie.', jsonb_build_object('field', 'label'));
    end if;
    if (select count(*) from public.dining_tables where restaurant_id = x.id) >= 60 then
      perform private.refuse('too_many_tables', 'Można mieć najwyżej 60 stolików.', jsonb_build_object('field', 'tables'));
    end if;

    insert into public.dining_tables (restaurant_id, label, seats, min_party, sort)
    values (x.id, v_label, p_seats, p_min_party,
            coalesce((select max(sort) from public.dining_tables where restaurant_id = x.id), 0) + 1);

    return jsonb_build_object('ok', true) || private.settings_json(x.id);
  exception
    when sqlstate 'RS422' then
      get stacked diagnostics v_msg = message_text, v_code = pg_exception_hint, v_detail = pg_exception_detail;
      return private.refusal_json(v_code, v_msg, v_detail);
  end;
end;
$$;


-- Zmiana miejsc, „od ilu osób” i włączenia stolika (null = bez zmiany).
-- Odmowa, gdy zmiana unieważniłaby przyszłą potwierdzoną rezerwację przy tym stoliku:
--   · wyłączenie: każda przyszła rezerwacja przy stoliku,
--   · mniej miejsc / wyższe „od ilu osób”: rezerwacja, która mieściła się w starych limitach, a w nowych nie.
-- Po zmianie największy włączony stolik nadal musi pomieścić maks. grupę online.
create or replace function public.staff_update_table(
  p_slug text, p_table_id smallint, p_seats int default null, p_min_party int default null, p_active boolean default null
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
  v_conf   jsonb;
  v_msg    text;
  v_code   text;
  v_detail text;
begin
  x := private.require_owner(p_slug);
  perform pg_advisory_xact_lock(hashtextextended('settings:' || x.id::text, 0));

  begin
    select * into s from public.settings where restaurant_id = x.id;
    -- stolik musi należeć do TEJ restauracji; blokada wiersza czeka na rezerwację, która właśnie się zapisuje
    select * into t from public.dining_tables where id = p_table_id and restaurant_id = x.id for update;
    if not found then
      perform private.refuse('not_found', 'Nie ma takiego stolika.');
    end if;

    v_seats  := coalesce(p_seats, t.seats);
    v_min    := coalesce(p_min_party, t.min_party);
    v_active := coalesce(p_active, t.active);
    if v_seats not between 1 and 30 then
      perform private.refuse('invalid', 'Liczba miejsc przy stoliku: od 1 do 30.', jsonb_build_object('field', 'seats'));
    end if;
    if v_min not between 1 and v_seats then
      perform private.refuse('invalid', '„Od ilu osób” musi być liczbą od 1 do liczby miejsc przy stoliku.', jsonb_build_object('field', 'min_party'));
    end if;

    if t.active then
      select coalesce(jsonb_agg(private.conflict_json(r, t.label, s.timezone) order by lower(r.period)), '[]'::jsonb)
        into v_conf
        from public.reservations r
       where r.table_id = t.id and r.status = 'confirmed' and lower(r.period) > now()
         and (not v_active
              or (r.party_size between t.min_party and t.seats and r.party_size not between v_min and v_seats));
      if jsonb_array_length(v_conf) > 0 then
        perform private.refuse_conflicts(
          case when v_active then 'Nie zapisano zmian stolika „' || t.label || '”.'
               else 'Nie wyłączono stolika „' || t.label || '”.' end,
          v_conf);
      end if;
    end if;

    update public.dining_tables set seats = v_seats, min_party = v_min, active = v_active where id = t.id;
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

revoke all on function public.staff_config(text) from public, anon, authenticated;
revoke all on function public.staff_delete_guest(uuid) from public, anon, authenticated;
revoke all on function public.staff_get_settings(text) from public, anon, authenticated;
revoke all on function public.staff_update_settings(text, jsonb) from public, anon, authenticated;
revoke all on function public.staff_set_opening_hours(text, jsonb) from public, anon, authenticated;
revoke all on function public.staff_add_table(text, text, int, int) from public, anon, authenticated;
revoke all on function public.staff_update_table(text, smallint, int, int, boolean) from public, anon, authenticated;

-- Obsługa (zalogowana). Rolę owner każda z funkcji sprawdza sama.
grant execute on function public.staff_config(text) to authenticated;
grant execute on function public.staff_delete_guest(uuid) to authenticated;
grant execute on function public.staff_get_settings(text) to authenticated;
grant execute on function public.staff_update_settings(text, jsonb) to authenticated;
grant execute on function public.staff_set_opening_hours(text, jsonb) to authenticated;
grant execute on function public.staff_add_table(text, text, int, int) to authenticated;
grant execute on function public.staff_update_table(text, smallint, int, int, boolean) to authenticated;
