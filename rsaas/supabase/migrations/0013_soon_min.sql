-- =====================================================================
-- RSaaS — migracja 0013: ile minut przed rezerwacją stolik robi się żółty (ustawia restauracja)
-- Panel pokazuje to ustawienie dopiero, gdy baza oddaje `soon_min`. Nie zależy od 0012. Można uruchomić drugi raz.
-- Trzy funkcje są przepisane w całości (0010, 0007), jedyna zmiana to `soon_min`.
-- =====================================================================

begin;

alter table public.settings add column if not exists soon_min smallint not null default 90;
alter table public.settings drop constraint if exists settings_soon_min_check;
alter table public.settings add constraint settings_soon_min_check check (soon_min between 15 and 240);
comment on column public.settings.soon_min is 'Ile minut przed rezerwacją stolik w panelu czeka już na tych gości (żółty).';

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
      'soon_min',             s.soon_min,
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
      'soon_min',                s.soon_min,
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
    'booking_horizon_days', 'max_active_per_phone', 'guest_cancel_min_before', 'noshow_grace_min', 'soon_min',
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
  v_soon    int;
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
    v_soon    := coalesce(private.arg_int(p_patch, 'soon_min', 15, 240, 'Ile minut przed rezerwacją stolik czeka'), s.soon_min);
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
      noshow_grace_min = v_grace, soon_min = v_soon, reminders = v_rem, daily_digest = v_digest, digest_hour = v_hour,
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

commit;
