-- =====================================================================
-- RSaaS — 0011: powrót do poprzedniego stolika kasuje ślad „przeniesieni z X na Y”
-- Wymaga: 0010_panel.sql. Zmienia tylko funkcję staff_update_reservation, danych nie rusza.
-- Sygnatura i uprawnienia (authenticated) zostają, więc działa i ze starszym panelem. Można uruchomić drugi raz.
-- =====================================================================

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
  v_next      public.reservations;   -- ta sama rezerwacja przy nowych stolikach, tylko do nazwy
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
    v_next := r;
    v_next.table_id := t.ids[1];
    v_next.extra_table_ids := t.ids[2:];
    begin
      update public.reservations
         set table_id = t.ids[1], extra_table_ids = t.ids[2:], hold_from = v_from,
             period = tstzrange(v_start, v_end, '[)'), party_size = p_party,
             moved_from = case when v_moved then null
                               when t.ids @> v_old and t.ids <@ v_old then moved_from
                               when private.table_label(v_next) = moved_from then null     -- wrócili tam, skąd przyszli
                               else v_label end,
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
