-- =====================================================================
-- RSaaS: SZTUCZNY TŁOK OD DZIŚ DO WYBRANEGO DNIA (pokaz panelu 2.0, wymaga migracji 0010).
-- Zmień v_do i uruchom całość (rsaas/README.md, „Praca lokalna”).
--
-- Wieczory prawie pełne, w ciągu dnia luźniej. Dziś: goście, którzy już wyszli, którzy siedzą, spóźnieni,
-- „dzwonili, że się spóźnią”, przesadzeni; do tego łączone stoliki, odwołania i lista oczekujących.
--
-- Bezpieczne: bez adresów e-mail (nic nie wyjdzie do gości), numery +48 999… nie istnieją. Rezerwacji, które już są,
-- nie rusza: gdy stolik jest zajęty, bierze następną godzinę. Sprząta demo_tlok_usun.sql. Drugi raz się nie wgra.
-- Uwaga: poranny mail do restauracji policzy też te rezerwacje, a strona pokaże gościom mniej wolnych godzin.
-- =====================================================================

do $$
declare
  v_slug   constant text := 'alticcio';
  v_do     constant date := '2027-01-01';
  v_rid    uuid;
  v_tz     text;
  v_today  date;
  v_day    date;
  v_open   int;
  v_close  int;
  v_now    timestamptz := date_trunc('minute', now());
  v_start  timestamptz;
  v_end    timestamptz;
  v_seated timestamptz;
  v_t      int;
  v_dur    int;
  v_party  int;
  v_k      int;
  v_n      int := 0;
  v_late   int := 0;
  v_src    text;
  v_name   text;
  v_phone  text;
  v_used   int[];
  v_tab    record;
  v_grp    record;
  reg_name text[] := array['Magda Kowalczyk','Tomek Nowicki','Ola Wiśniewska','Piotr Zieliński','Kasia Lewandowska',
                           'Marek Dąbrowski','Ania Szymańska','Bartek Woźniak','Ewa Kamińska','Kuba Jankowski'];
  names    text[] := array['Agnieszka','Michał','Natalia','Paweł','Julia','Krzysztof','Zuzanna','Łukasz','Monika','Wojtek',
                           'Karolina','Adam','Marta','Grzegorz','Weronika','Kamil','Joanna','Rafał','Patrycja','Szymon',
                           'Dominika','Mateusz','Iza','Damian','Gosia','Filip','James','Sophie','Lukas','Олена'];
  lasts    text[] := array['K.','M.','W.','N.','Z.','S.','B.','L.','P.','G.','R.','J.'];
  comments text[] := array['Stolik przy oknie, jeśli się da','Urodziny, przyniesiemy tort','Będziemy z wózkiem','Rocznica',
                           'Może być na antresoli','Przyjdziemy z psem','Prosimy o krzesełko dla dziecka'];
begin
  select r.id, s.timezone into v_rid, v_tz
  from public.restaurants r join public.settings s on s.restaurant_id = r.id where r.slug = v_slug;
  if v_rid is null then raise exception 'Nie ma restauracji „%”.', v_slug; end if;
  if exists (select 1 from public.reservations where restaurant_id = v_rid and request_id::text like 'de300000-0000-4000-b000-%') then
    raise exception 'Ten tłok jest już wgrany. Najpierw uruchom demo_tlok_usun.sql.';
  end if;
  v_today := (now() at time zone v_tz)::date;
  if v_do < v_today or v_do > v_today + 31 then raise exception 'v_do: od dziś do 31 dni naprzód.'; end if;

  -- ── 1. Duże grupy przy złączonych stolikach (najpierw, póki jest miejsce) ──
  for v_grp in
    select * from (values (0, '19:00', 11, array[12]::smallint[], 12, 'Karolina B.', 'Urodziny, 12 osób przy jednym stole'),
                          (1, '20:00', 11, array[12]::smallint[], 11, 'Marcin W.', 'Sylwester ze znajomymi'),
                          (2, '14:00', 8,  array[9]::smallint[],   8, 'Rodzina Malinowskich', 'Obiad noworoczny')) g(d, godz, tab, extra, ile, kto, uwaga)
  loop
    continue when v_today + v_grp.d > v_do;
    v_start := (v_today + v_grp.d + v_grp.godz::time) at time zone v_tz;
    continue when v_start < v_now;
    v_n := v_n + 1;
    begin
      insert into public.reservations (restaurant_id, request_id, table_id, extra_table_ids, period, party_size, guest_name, guest_phone,
                                       comment, source, lang, reminder_sent_at, confirmation_sent_at, created_at)
      values (v_rid, ('de300000-0000-4000-b000-' || lpad(to_hex(v_n), 12, '0'))::uuid, v_grp.tab, v_grp.extra,
              tstzrange(v_start, v_start + interval '150 minutes', '[)'), v_grp.ile, v_grp.kto, '+48999' || (500000 + v_n),
              v_grp.uwaga, 'phone', 'pl', now(), now(), now() - interval '4 days');
    exception when exclusion_violation or foreign_key_violation then null;
    end;
  end loop;

  -- ── 2. Każdy stolik, każdy dzień: jedna rezerwacja za drugą ──
  for v_day in select generate_series(v_today, v_do, interval '1 day')::date loop
    select min(opens_min), max(closes_min) into v_open, v_close from public.opening_hours
     where restaurant_id = v_rid and weekday = extract(isodow from v_day)::int;
    continue when v_open is null;
    v_used := '{}';

    for v_tab in select id, seats, min_party from public.dining_tables where restaurant_id = v_rid and active order by random() loop
      v_t := v_open + 30 * floor(random() * 4)::int;
      while v_t + 90 <= v_close loop
        if random() > (case when v_t >= 1020 then 0.85 else 0.5 end) then
          v_t := v_t + 30;
          continue;
        end if;
        v_dur   := least(case when v_tab.seats > 4 or random() < 0.45 then 120 else 90 end, v_close - v_t);
        v_start := (v_day::timestamp + make_interval(mins => v_t)) at time zone v_tz;
        v_end   := v_start + make_interval(mins => v_dur);
        v_party := greatest(v_tab.min_party, v_tab.seats - (case when random() < 0.3 then 1 else 0 end));
        v_n     := v_n + 1;

        -- z ulicy tylko ci, którzy już przyszli
        v_src := case when v_start <= v_now and random() < 0.2 then 'walk_in' when random() < 0.35 then 'phone' else 'online' end;
        v_k   := 1 + floor(random() * 10)::int;
        if v_src = 'walk_in' then
          v_name := 'Gość z ulicy'; v_phone := null;
        elsif random() < 0.25 and not (v_k = any (v_used)) then      -- stały gość, najwyżej raz dziennie
          v_name := reg_name[v_k]; v_phone := '+48999' || lpad(v_k::text, 6, '0');
        else
          v_k := null;
          v_name := names[1 + floor(random() * 30)::int] || ' ' || lasts[1 + floor(random() * 12)::int];
          v_phone := '+48999' || (500000 + v_n);
        end if;

        -- dziś: dwóch spóźnionych, reszta z tych, co się zaczęły, siedzi albo już wyszła
        v_seated := null;
        if v_start <= v_now then
          if v_src <> 'walk_in' and v_end > v_now and v_now - v_start between interval '5 minutes' and interval '35 minutes' and v_late < 2 then
            v_late := v_late + 1;
          else
            v_seated := least(v_now, v_start + make_interval(mins => case when v_src = 'walk_in' then 0 else floor(random() * 14)::int end));
          end if;
        end if;

        begin
          insert into public.reservations (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, comment,
                                           source, ref, lang, reminder_sent_at, confirmation_sent_at, arrived_at, left_at, planned_end,
                                           guest_confirmed_at, created_at)
          values (v_rid, ('de300000-0000-4000-b000-' || lpad(to_hex(v_n), 12, '0'))::uuid, v_tab.id, tstzrange(v_start, v_end, '[)'),
                  v_party, v_name, v_phone,
                  case when v_src <> 'walk_in' and random() < 0.15 then comments[1 + floor(random() * 7)::int] end,
                  v_src, case when v_src = 'online' and random() < 0.2 then 'google' end, 'pl', now(), now(),
                  v_seated, case when v_end <= v_now then v_end end, case when v_end <= v_now then v_end end,
                  case when v_src = 'online' and v_start > v_now and v_day <= v_today + 1 and random() < 0.4 then now() - interval '1 hour' end,
                  case when v_src = 'walk_in' then v_start
                       else least(v_now, v_start) - make_interval(hours => 2 + floor(random() * 150)::int) end);
          if v_k is not null and v_src <> 'walk_in' then v_used := v_used || v_k; end if;
          v_t := v_t + v_dur + (case when random() < 0.25 then 30 else 0 end);
        exception when exclusion_violation then
          v_t := v_t + 30;    -- stolik zajęty (np. prawdziwą rezerwacją)
        end;
      end loop;
    end loop;

    -- dwóch odwołało (stolik wolny, wpis zostaje w historii dnia)
    update public.reservations set status = 'cancelled', cancelled_at = now() - interval '40 minutes', cancelled_via = 'guest'
     where id in (select id from public.reservations where restaurant_id = v_rid and request_id::text like 'de300000-0000-4000-b000-%'
                   and extra_table_ids = '{}' and lower(period) > greatest(v_now, v_day::timestamp at time zone v_tz)
                   and lower(period) < (v_day + 1)::timestamp at time zone v_tz order by random() limit 2);
  end loop;

  -- ── 3. Dziś: ktoś dzwonił, że się spóźni, ktoś przesadzony, ktoś nie przyszedł ──
  update public.reservations set eta_min = 20
   where id = (select id from public.reservations where restaurant_id = v_rid and request_id::text like 'de300000-0000-4000-b000-%'
                and status = 'confirmed' and arrived_at is null and lower(period) > v_now order by lower(period), id limit 1);
  update public.reservations set moved_from = case when table_id = 4 then '7' else '4' end
   where id = (select id from public.reservations where restaurant_id = v_rid and request_id::text like 'de300000-0000-4000-b000-%'
                and status = 'confirmed' and arrived_at is null and eta_min is null and extra_table_ids = '{}' and lower(period) > v_now
                order by lower(period), id limit 1);
  update public.reservations set status = 'no_show', no_show_at = lower(period) + interval '30 minutes', arrived_at = null, left_at = null, planned_end = null
   where id = (select id from public.reservations where restaurant_id = v_rid and request_id::text like 'de300000-0000-4000-b000-%'
                and status = 'confirmed' and source <> 'walk_in' and upper(period) <= v_now order by random() limit 1);

  -- ── 4. Oczekujący ──
  insert into public.waitlist (restaurant_id, day, wanted_time, party_size, guest_name, guest_phone, note)
  select v_rid, v_today + w.d, w.godz, w.ile, w.kto, w.tel, w.uwaga
  from (values (0, '19:30', 2, 'Hubert P.', '+48999400001', 'Może być też 20:30'),
               (0, '20:00', 4, 'Daria M.',  '+48999400002', null),
               (1, '21:00', 2, 'Alicja T.', '+48999400003', 'Sylwester, każda godzina po 20'),
               (1, '19:00', 6, 'Igor W.',   '+48999400004', null)) w(d, godz, ile, kto, tel, uwaga)
  where v_today + w.d <= v_do;
end
$$;

select (lower(r.period) at time zone 'Europe/Warsaw')::date as dzien,
       count(*) filter (where r.status = 'confirmed') as rezerwacje,
       sum(r.party_size) filter (where r.status = 'confirmed') as osoby,
       count(*) filter (where r.left_at is not null) as wyszli,
       count(*) filter (where r.status = 'confirmed' and r.arrived_at is not null and r.left_at is null) as siedza,
       count(*) filter (where r.status = 'confirmed' and r.arrived_at is null and lower(r.period) < now()) as spoznieni,
       count(*) filter (where r.status = 'cancelled') as odwolane,
       count(*) filter (where r.status = 'no_show') as nie_przyszli,
       count(*) filter (where cardinality(r.extra_table_ids) > 0) as laczone
from public.reservations r
where r.request_id::text like 'de300000-0000-4000-b000-%'
group by 1 order by 1;
