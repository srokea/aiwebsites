-- =====================================================================
-- DSaaS — SZTUCZNY TŁOK do pokazu panelu (np. na prezentacji u gabinetu).
-- Uruchom w Supabase → SQL Editor (całość, Run). Najpierw migracja 0001 i new_clinic.sql.
--
-- Co wgrywa (gabinet z v_slug, domyślnie perfect-smile):
--   • 30 próśb w obu lokalizacjach: wszystkie rodzaje wizyt i wszystkie statusy,
--     terminy od dziś − 14 do dziś + 14 dni,
--   • 15 pacjentów (powstali z umówionych próśb), część ze zgodami na przegląd i opinię,
--     z ostatnią wizytą sprzed 2–7 miesięcy albo sprzed kilku dni, jeden z wycofanymi zgodami.
--
-- Bezpieczne:
--   • ŻADEN mail nie wyjdzie: adresy @example.com (domena zarezerwowana), a wszystkie znaczniki
--     wysyłki (potwierdzenie, przypomnienie, opinia, przegląd) są ustawione na now(),
--     więc cron nie ma czego wysłać.
--   • Telefony +48 999 … (taki numer komórkowy nie istnieje).
--   • Wszystko rozpoznawalne po request_id 'de500000-…' i numerach +48999 → sprząta demo_perfect_smile_usun.sql.
--   • Drugi raz się nie wgra (najpierw usuń).
-- =====================================================================

do $$
declare
  v_slug   text := 'perfect-smile';
  v_cid    uuid;
  v_tz     text;
  v_today  date;
  v_l1     uuid;
  v_l2     uuid;
  v_loc    uuid;
  v_pids   uuid[] := '{}';
  v_pid    uuid;
  v_k      int := 0;
  v_n      int;
  v_st     text;
  v_name   text;
  v_phone  text;
  v_email  text;
  v_recall boolean;
  v_review boolean;
  v_off    int;
  v_appt   timestamptz;
  v_created timestamptz;
  v_sched  timestamptz;
  v_lv     timestamptz;

  kinds    text[] := array['przeglad', 'higienizacja', 'leczenie', 'ortodoncja', 'protetyka_implanty', 'dziecko'];
  statuses text[] := array['nowa', 'nowa', 'nowa', 'oddzwoniono', 'oddzwoniono', 'umowiona', 'umowiona', 'umowiona', 'umowiona',
                           'odbyta', 'odbyta', 'odbyta', 'odbyta', 'odbyta', 'nieumowiona'];
  times    text[] := array['rano', 'popoludnie', 'dowolna'];
  pat_name text[] := array['Anna K.', 'Piotr M.', 'Ewa S.', 'Tomasz W.', 'Karolina B.', 'Marek L.', 'Julia N.', 'Paweł Z.',
                           'Magda R.', 'Krzysztof G.', 'Ola P.', 'Michał D.', 'Natalia J.', 'Adam F.', 'Iga T.'];
  pat_mail text[] := array['anna.k', 'piotr.m', 'ewa.s', 'tomasz.w', 'karolina.b', 'marek.l', 'julia.n', 'pawel.z',
                           'magda.r', 'krzysztof.g', 'ola.p', 'michal.d', 'natalia.j', 'adam.f', 'iga.t'];
  pool     text[] := array['Marta W.', 'Rafał C.', 'Dorota H.', 'Szymon P.', 'Alicja R.', 'Jakub T.', 'Beata O.', 'Kamil S.',
                           'Weronika D.', 'Łukasz B.', 'Patrycja M.', 'Damian K.', 'Gosia L.', 'Filip N.', 'Zuzia A.'];
begin
  select c.id, s.timezone into v_cid, v_tz
  from public.clinics c join public.settings s on s.clinic_id = c.id
  where c.slug = v_slug;
  if v_cid is null then raise exception 'Nie ma gabinetu „%” (albo brak ustawień). Najpierw new_clinic.sql.', v_slug; end if;
  select id into v_l1 from public.locations where clinic_id = v_cid and code = 'lok-1';
  select id into v_l2 from public.locations where clinic_id = v_cid and code = 'lok-2';
  if v_l1 is null or v_l2 is null then raise exception 'Brakuje lokalizacji lok-1 / lok-2.'; end if;
  if exists (select 1 from public.appointment_requests where clinic_id = v_cid and request_id::text like 'de500000-%')
     or exists (select 1 from public.patients where clinic_id = v_cid and phone like '+48999%') then
    raise exception 'Demo jest już wgrane. Najpierw uruchom demo_perfect_smile_usun.sql.';
  end if;
  v_today := (now() at time zone v_tz)::date;

  -- ------------------------------------------------------------------
  -- 1. Pacjenci (15)
  -- ------------------------------------------------------------------
  for j in 1..15 loop
    v_recall := j % 3 = 0 and j <> 6;
    v_review := j % 2 = 0 and j <> 6;
    v_lv := now() - make_interval(months => 2 + j % 6);
    insert into public.patients (
      clinic_id, phone, name, email,
      recall_consent_at, recall_consent_version, review_consent_at, review_consent_version,
      consent_withdrawn_at, last_visit_at, last_location_id, last_activity_at,
      recall_sent_at, review_requested_at)
    values (
      v_cid, '+48999' || lpad(j::text, 6, '0'), pat_name[j], pat_mail[j] || '@example.com',
      case when v_recall then v_lv - interval '3 days' end, case when v_recall then '2026-11-v1' end,
      case when v_review then v_lv - interval '3 days' end, case when v_review then '2026-11-v1' end,
      case when j = 6 then now() - interval '10 days' end,
      v_lv, case when j % 2 = 1 then v_l1 else v_l2 end, now(),
      case when v_recall then now() end, case when v_review then now() end)
    returning id into v_pid;
    v_pids := v_pids || v_pid;
  end loop;

  -- ------------------------------------------------------------------
  -- 2. Prośby (30). Umówione i odbyte należą do pacjentów, reszta to zgłoszenia bez pacjenta.
  -- ------------------------------------------------------------------
  for i in 1..30 loop
    v_st  := statuses[1 + (i - 1) % 15];
    v_loc := case when i % 2 = 1 then v_l1 else v_l2 end;
    v_off := 1 + i % 14;
    v_pid := null;
    v_appt := null;
    v_sched := null;

    if v_st in ('umowiona', 'odbyta') then
      v_n := v_k % 15 + 1;
      v_k := v_k + 1;
      v_pid := v_pids[v_n];
      v_name := pat_name[v_n];
      v_phone := '+48999' || lpad(v_n::text, 6, '0');
      v_email := pat_mail[v_n] || '@example.com';
      v_recall := v_n % 3 = 0;
      v_review := v_n % 2 = 0;
      v_appt := ((case when v_st = 'umowiona' then v_today + v_off else v_today - v_off end)::timestamp
                  + make_interval(hours => 9 + i % 8, mins => (i % 2) * 30)) at time zone v_tz;
      v_created := case when v_st = 'umowiona' then now() - interval '3 days' else v_appt - interval '3 days' end;
      v_sched := v_created + interval '1 day';
    else
      v_name := pool[1 + i % 15];
      v_phone := '+48999100' || lpad(i::text, 3, '0');
      v_email := case when i % 4 = 0 then null else 'zgl' || i || '@example.com' end;
      v_recall := i % 5 = 0 and v_email is not null;
      v_review := false;
      v_created := case v_st
        when 'nowa' then now() - make_interval(hours => i)
        when 'oddzwoniono' then now() - interval '1 day' - make_interval(hours => i)
        else now() - interval '5 days' end;
    end if;

    insert into public.appointment_requests (
      clinic_id, request_id, location_id, visit_kind, preferred_days, time_of_day,
      patient_name, patient_phone, patient_email, recall_consent, review_consent, consent_version,
      status, status_changed_at, appointment_at, appointment_min, appointment_location_id,
      patient_id, scheduled_at, confirmation_sent_at, reminder_sent_at, done_at, review_sent_at, created_at)
    values (
      v_cid, ('de500000-0000-4000-8000-' || lpad(to_hex(i), 12, '0'))::uuid, v_loc, kinds[1 + (i - 1) % 6],
      case i % 4 when 0 then '{}'::smallint[] when 1 then '{1,3}'::smallint[] when 2 then '{2,4,5}'::smallint[] else '{6}'::smallint[] end,
      times[1 + i % 3],
      v_name, v_phone, v_email, v_recall, v_review, case when v_recall or v_review then '2026-11-v1' end,
      v_st,
      case v_st
        when 'nowa' then v_created
        when 'oddzwoniono' then v_created + interval '1 hour'
        when 'umowiona' then v_sched
        when 'odbyta' then v_appt + interval '30 minutes'
        else now() - interval '2 days' end,
      v_appt, case when v_appt is not null then 30 end, case when v_appt is not null then v_loc end,
      v_pid, v_sched,
      -- wszystkie znaczniki wysyłki = now(): cron nic nie wyśle
      case when v_appt is not null then now() end,
      case when v_appt is not null then now() end,
      case when v_st = 'odbyta' then v_appt + interval '30 minutes' end,
      case when v_st = 'odbyta' then now() end,
      v_created);
  end loop;

  -- pacjenci z odbytą wizytą mają ostatnią wizytę z tej prośby
  update public.patients p
     set last_visit_at = m.appt_at, last_location_id = m.loc
    from (
      select distinct on (a.patient_id) a.patient_id, a.appointment_at as appt_at, a.appointment_location_id as loc
        from public.appointment_requests a
       where a.clinic_id = v_cid and a.request_id::text like 'de500000-%' and a.status = 'odbyta'
       order by a.patient_id, a.appointment_at desc) m
   where p.id = m.patient_id;

  raise notice 'Demo wgrane: 30 próśb, 15 pacjentów.';
end;
$$;
