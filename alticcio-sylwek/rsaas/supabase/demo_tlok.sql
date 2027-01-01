-- =====================================================================
-- RSaaS — SZTUCZNY TŁOK do pokazu panelu (np. na prezentacji u klienta).
-- Uruchom w Supabase → SQL Editor (całość, Run). Najpierw musi być migracja 0004.
--
-- Co wgrywa (restauracja z v_slug, domyślnie alticcio):
--   • rezerwacje online na 14 dni (dziś + 13), w piątki i soboty najwięcej, wieczorem gęściej,
--   • część „telefonicznych”, część z Google / Instagrama, kilka po angielsku/niemiecku/ukraińsku,
--   • kilka odwołanych,
--   • dziś (jeśli skrypt uruchomisz między 13:00 a 21:59): goście, którzy już siedzą („Są na miejscu”),
--     jeden „spóźnia się” (żółty, przyciski „Przyszli” / „Nie przyszedł”), jeden właśnie wchodzi i dwóch „z ulicy”,
--   • stałych gości z historią wizyt i niestawień + notatki,
--   • 3 zapytania o grupę / lokal na wyłączność,
--   • blokadę 24.12 (Wigilia).
--
-- Bezpieczne:
--   • ŻADEN mail nie wychodzi: adresy @example.com (domena, która nie istnieje),
--     a przypomnienia i potwierdzenia są oznaczone jako już wysłane.
--   • Telefony +48 999 … (taki numer komórkowy nie istnieje).
--   • Wszystko rozpoznawalne po request_id 'de300000-…' i numerach +48999 → sprząta demo_tlok_usun.sql.
--   • Drugi raz się nie wgra (najpierw usuń).
-- =====================================================================

do $$
declare
  v_slug   text := 'alticcio';
  v_rid    uuid;
  v_tz     text;
  v_today  date;
  v_durs   smallint[];
  v_res    jsonb;
  v_ok     int := 0;
  v_try    int := 0;
  v_day    date;
  v_n      int;
  v_time   text;
  v_party  int;
  v_dur    int;
  v_phone  text;
  v_name   text;
  v_lang   text;
  v_ref    text;
  v_note   text;
  v_k      int;
  v_start  timestamptz;
  v_tab    record;
  v_done   boolean;
  v_guest  uuid;
  v_hour   int;

  -- stali goście: ten sam numer → historia wizyt w panelu
  reg_phone text[] := array['+48999000001','+48999000002','+48999000003','+48999000004','+48999000005',
                            '+48999000006','+48999000007','+48999000008','+48999000009','+48999000010'];
  reg_name  text[] := array['Magda Kowalczyk','Tomek Nowicki','Ola Wiśniewska','Piotr Zieliński','Kasia Lewandowska',
                            'Marek Dąbrowski','Ania Szymańska','Bartek Woźniak','Ewa Kamińska','Kuba Jankowski'];
  pl_names  text[] := array['Agnieszka','Michał','Natalia','Paweł','Julia','Krzysztof','Zuzanna','Łukasz','Monika',
                            'Wojtek','Karolina','Adam','Marta','Grzegorz','Weronika','Kamil','Joanna','Rafał',
                            'Patrycja','Szymon','Dominika','Mateusz','Iza','Damian','Gosia','Filip'];
  pl_last   text[] := array['K.','M.','W.','N.','Z.','S.','B.','L.','P.','G.','R.','J.'];
  en_names  text[] := array['James','Emma','Oliver','Sophie','Liam','Charlotte'];
  de_names  text[] := array['Hans','Anna','Lukas','Lena','Felix','Mia'];
  uk_names  text[] := array['Олена','Тарас','Ірина','Андрій','Оксана','Дмитро'];
  comments  text[] := array['Stolik przy oknie, jeśli się da','Urodziny — przyniesiemy tort','Będziemy z wózkiem',
                            'Rocznica 🙂','Może być na antresoli','Przyjdziemy z psem','Spóźnimy się ok. 10 min'];
begin
  select r.id, s.timezone, s.durations_min into v_rid, v_tz, v_durs
  from public.restaurants r join public.settings s on s.restaurant_id = r.id
  where r.slug = v_slug;
  if v_rid is null then raise exception 'Nie ma restauracji „%” (albo brak ustawień).', v_slug; end if;
  if exists (select 1 from public.reservations where restaurant_id = v_rid and request_id::text like 'de300000-%') then
    raise exception 'Demo jest już wgrane. Najpierw uruchom demo_tlok_usun.sql.';
  end if;
  v_today := (now() at time zone v_tz)::date;

  -- ------------------------------------------------------------------
  -- 1. Rezerwacje online na 14 dni (przez zwykłą funkcję — te same zasady co na stronie)
  -- ------------------------------------------------------------------
  for d in 0..13 loop
    v_day := v_today + d;
    v_n := case extract(isodow from v_day)::int when 5 then 45 when 6 then 50 when 7 then 30 else 22 end;
    if d > 6 then v_n := v_n / 2; end if;   -- drugi tydzień luźniej, jak w życiu

    for a in 1..v_n loop
      v_try := v_try + 1;
      -- 70% wieczorem (18:00–21:00), reszta w dzień (12:00–17:30)
      v_time := to_char(time '12:00' + make_interval(mins =>
                  case when random() < 0.7 then 360 + floor(random() * 7)::int * 30
                       else floor(random() * 12)::int * 30 end), 'HH24:MI');
      v_party := (array[2,2,2,2,2,3,3,4,4,4,5,6,6,1,8,2])[1 + floor(random() * 16)::int];
      v_dur   := v_durs[1 + floor(random() * array_length(v_durs, 1))::int];
      v_ref   := case when random() < 0.12 then 'google' when random() < 0.08 then 'instagram' else null end;
      v_lang  := 'pl';

      if random() < 0.22 then
        v_k := 1 + floor(random() * 10)::int;
        v_phone := reg_phone[v_k];
        v_name  := reg_name[v_k];
      else
        v_phone := '+48999' || lpad((100000 + v_try)::text, 6, '0');
        case
          when random() < 0.06 then v_lang := 'en'; v_name := en_names[1 + floor(random() * 6)::int];
          when random() < 0.06 then v_lang := 'de'; v_name := de_names[1 + floor(random() * 6)::int];
          when random() < 0.05 then v_lang := 'uk'; v_name := uk_names[1 + floor(random() * 6)::int];
          else v_name := pl_names[1 + floor(random() * 26)::int] || ' ' || pl_last[1 + floor(random() * 12)::int];
        end case;
      end if;

      v_res := public.create_reservation(
        v_slug,
        ('de300000-0000-4000-8000-' || lpad(to_hex(v_try), 12, '0'))::uuid,
        v_day, v_time, v_party, v_dur, v_name, v_phone,
        'demo' || v_try || '@example.com',
        case when random() < 0.15 then comments[1 + floor(random() * 7)::int] end,
        v_lang, v_ref);
      if (v_res->>'ok')::boolean then v_ok := v_ok + 1; end if;
    end loop;
  end loop;

  -- żadnych maili do demo (potwierdzenia i przypomnienia „już wysłane”)
  update public.reservations
     set reminder_sent_at = now(), confirmation_sent_at = now()
   where restaurant_id = v_rid and request_id::text like 'de300000-%';

  -- ok. 20% „telefonicznych” (bez linku z Google) i kilka odwołanych
  update public.reservations set source = 'phone', ref = null
   where restaurant_id = v_rid and request_id::text like 'de300000-%' and lang = 'pl' and random() < 0.2;
  update public.reservations set status = 'cancelled', cancelled_at = now(), cancelled_via = 'guest'
   where restaurant_id = v_rid and request_id::text like 'de300000-%' and status = 'confirmed' and random() < 0.05;

  -- ------------------------------------------------------------------
  -- 2. Dziś: goście przy stolikach, jeden spóźniony, dwóch „z ulicy”
  --    (tylko gdy lokal jest teraz otwarty — w nocy pomijamy)
  -- ------------------------------------------------------------------
  v_hour := extract(hour from now() at time zone v_tz)::int;
  if v_hour between 13 and 21 then
    for i in 1..7 loop
      v_start := date_trunc('minute', now()) - make_interval(mins => (array[20, 35, 50, 70, 25, 40, 10])[i]);
      v_party := (array[2, 4, 2, 3, 2, 1, 2])[i];
      v_done := false;
      for v_tab in
        select id from public.dining_tables
         where restaurant_id = v_rid and active and seats >= v_party and min_party <= v_party
         order by seats, sort
      loop
        begin
          insert into public.reservations
            (restaurant_id, request_id, table_id, period, party_size, guest_name, guest_phone, guest_email,
             comment, source, lang, reminder_sent_at, confirmation_sent_at, arrived_at)
          values
            (v_rid, ('de300000-0000-4000-a000-' || lpad(to_hex(i), 12, '0'))::uuid, v_tab.id,
             tstzrange(v_start, v_start + interval '2 hours', '[)'), v_party,
             (array['Robert S.', 'Gość z ulicy', 'Daria M.', 'Hubert P.', 'Gość z ulicy', 'Alicja T.', 'Igor W.'])[i],
             case when i in (2, 5) then null else '+48999' || lpad((300000 + i)::text, 6, '0') end,
             case when i in (2, 5) then null else 'demo-dzis' || i || '@example.com' end,
             null,
             case when i in (2, 5) then 'walk_in' when i = 4 then 'phone' else 'online' end,
             'pl', now(), now(),
             -- 1: spóźnia się (żółty) · 7: zaczęło się 10 min temu (przycisk „Przyszli”) · 3, 4, 6: już siedzą
             case when i in (3, 4, 6) then v_start + interval '5 minutes' end);
          v_done := true;
          exit;
        exception when exclusion_violation then
          null;   -- stolik zajęty, próbuj następny
        end;
      end loop;
    end loop;
  end if;

  -- ------------------------------------------------------------------
  -- 3. Stali goście: historia wizyt z ostatniego roku, kilka niestawień, notatki
  -- ------------------------------------------------------------------
  for v_k in 1..10 loop
    insert into public.guests (restaurant_id, phone, name, email)
    values (v_rid, reg_phone[v_k], reg_name[v_k], 'staly' || v_k || '@example.com')
    on conflict (restaurant_id, phone) do nothing;
    select id into v_guest from public.guests where restaurant_id = v_rid and phone = reg_phone[v_k];

    for j in 1..(2 + floor(random() * 7)::int) loop
      insert into public.guest_visits (reservation_id, guest_id, restaurant_id, visit_at, party_size, outcome)
      values (gen_random_uuid(), v_guest, v_rid,
              now() - make_interval(days => 7 + floor(random() * 330)::int),
              (array[2, 2, 3, 4, 2, 6])[1 + floor(random() * 6)::int],
              case when v_k in (4, 9) and j <= 2 then 'no_show'      -- dwóch „problematycznych”
                   when random() < 0.05 then 'no_show' else 'visit' end);
    end loop;

    v_note := (array['Lubi stolik przy oknie', null, 'Zawsze pyta o wino naturalne', 'Dwa razy nie przyszedł bez uprzedzenia',
                     null, 'Stały gość w piątki', null, null, 'Rezerwuje dla firmy, faktura na NIP', null])[v_k];
    if v_note is not null then
      update public.guests set note = v_note where id = v_guest;
    end if;
  end loop;

  -- ------------------------------------------------------------------
  -- 4. Zapytania o większą grupę / lokal na wyłączność (zakładka „Zapytania”)
  -- ------------------------------------------------------------------
  insert into public.inquiries
    (restaurant_id, request_id, kind, event_date, event_time, party_size, guest_name, guest_phone, guest_email, message, lang, status, handled_at, created_at)
  values
    (v_rid, 'de300000-0000-4000-9000-000000000001', 'group', v_today + 9, '19:00', 14, 'Karolina B.', '+48999200001',
     'demo-zapytanie1@example.com', '30. urodziny, chcielibyśmy wspólny stół i kilka butelek wina.', 'pl', 'new', null, now() - interval '3 hours'),
    (v_rid, 'de300000-0000-4000-9000-000000000002', 'exclusive', v_today + 21, '18:00', 45, 'Marcin W.', '+48999200002',
     'demo-zapytanie2@example.com', 'Wigilia firmowa, ok. 45 osób, menu degustacyjne.', 'pl', 'new', null, now() - interval '1 day'),
    (v_rid, 'de300000-0000-4000-9000-000000000003', 'group', v_today + 4, '20:00', 12, 'Sophie L.', '+48999200003',
     'demo-zapytanie3@example.com', 'Team dinner for 12, one vegetarian.', 'en', 'handled', now() - interval '5 hours', now() - interval '2 days');

  -- ------------------------------------------------------------------
  -- 5. Blokada: Wigilia (zakładka „Blokady”, dzień wyszarzony w kalendarzu na stronie)
  -- ------------------------------------------------------------------
  insert into public.closures (restaurant_id, period, reason)
  select v_rid,
         tstzrange((make_date(y, 12, 24)::timestamp) at time zone v_tz, (make_date(y, 12, 25)::timestamp) at time zone v_tz, '[)'),
         'Wigilia (demo)'
  from (select extract(year from v_today)::int + case when v_today > make_date(extract(year from v_today)::int, 12, 24) then 1 else 0 end as y) yy;

  raise notice 'Demo wgrane: % z % prób rezerwacji online (reszta odpadła, bo stolik był już zajęty — tak ma być).', v_ok, v_try;
end
$$;

-- Podsumowanie (pokaże się jako wynik w SQL Editor)
select
  (select count(*) from public.reservations r join public.restaurants x on x.id = r.restaurant_id
    where x.slug = 'alticcio' and r.request_id::text like 'de300000-%' and r.status = 'confirmed') as rezerwacje_potwierdzone,
  (select count(*) from public.reservations r join public.restaurants x on x.id = r.restaurant_id
    where x.slug = 'alticcio' and r.request_id::text like 'de300000-%' and r.status = 'cancelled') as odwolane,
  (select count(*) from public.guests g join public.restaurants x on x.id = g.restaurant_id
    where x.slug = 'alticcio' and g.phone like '+48999%') as goscie_demo,
  (select count(*) from public.inquiries q join public.restaurants x on x.id = q.restaurant_id
    where x.slug = 'alticcio' and q.request_id::text like 'de300000-%') as zapytania;
