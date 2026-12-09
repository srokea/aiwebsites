-- =====================================================================
-- DSaaS — dodanie gabinetu. Uzupełnij wartości oznaczone DO UZUPEŁNIENIA, uruchom raz.
-- Plik idempotentny: ponowne uruchomienie nie dubluje danych i NIE nadpisuje ustawień (settings) ani adresu
-- recepcji; z gabinetu aktualizuje tylko nazwę, z lokalizacji nazwę, adres, telefon i kolejność.
-- Ustawienia zmieniasz w Table Editor albo zwykłym `update public.settings …`.
-- Dopóki w lokalizacjach zostaje tekst DO UZUPEŁNIENIA, skrypt przerywa się błędem
-- i niczego nie zapisuje.
--
-- Kody lokalizacji (code) muszą się zgadzać z LOCATIONS w js/config.js strony.
-- Ustaw adres recepcji w notify_email dopiero po rozmowie z gabinetem (mail o nowej prośbie
-- nie zawiera danych pacjenta, ale pokazuje, że ktoś się zgłosił).
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Wartości do uzupełnienia (jedyne miejsce, w którym je wpisujesz)
-- ---------------------------------------------------------------------
create temp table _loc (code text, name text, address text, phone text, sort smallint) on commit drop;
insert into _loc (code, name, address, phone, sort) values
  ('lok-1', 'ul. Nehrebeckiego 8', 'ul. Lucjana Nehrebeckiego 8, 97-400 Bełchatów', '727 535 444', 1),
  ('lok-2', 'ul. Budryka 2/1B', 'ul. Budryka 2/1B, 97-400 Bełchatów', '575 535 444', 2);

do $$
begin
  if exists (select 1 from _loc where name like '%DO UZUPEŁNIENIA%' or address like '%DO UZUPEŁNIENIA%') then
    raise exception 'Uzupełnij nazwy i adresy lokalizacji (zostało DO UZUPEŁNIENIA). Nic nie zapisano.';
  end if;
end;
$$;


-- ---------------------------------------------------------------------
-- 2. Gabinet. slug = to samo co CLINIC_SLUG w js/config.js i w zmiennych Cloudflare.
-- notify_email null = brak maila do recepcji i brak podsumowania miesiąca.
-- notify_email jest brane tylko przy pierwszym wstawieniu; później zmieniasz je ręcznie:
--   update public.clinics set notify_email = '…' where slug = 'perfect-smile';
-- ---------------------------------------------------------------------
insert into public.clinics (slug, name, notify_email) values
  ('perfect-smile', 'Perfect Smile', null)
on conflict (slug) do update
  set name = excluded.name;


-- ---------------------------------------------------------------------
-- 3. Ustawienia: wartości początkowe (z dsaas/SPEC.md; okresy retencji do potwierdzenia z prawnikiem).
-- Tylko przy pierwszym uruchomieniu — kolejne nic nie zmieniają (on conflict do nothing).
-- ---------------------------------------------------------------------
insert into public.settings (
  clinic_id, timezone, requests_enabled, reminders, review_requests, review_delay_min,
  recall, recall_months, monthly_summary, summary_hour,
  request_retention_days, patient_retention_months, visit_duration_min, max_open_per_phone, max_requests_per_hour,
  max_requests_per_day, max_open_per_email
)
select id, 'Europe/Warsaw', true, true, false, 120,  -- review_requests = false, dopóki nie ma /opinia/
       true, 6, true, 8,
       90, 12, 30, 2, 20,
       100, 2
from public.clinics where slug = 'perfect-smile'
on conflict (clinic_id) do nothing;


-- ---------------------------------------------------------------------
-- 4. Lokalizacje. Lokalizacji z prośbami nie usuwaj: ustaw active = false.
-- ---------------------------------------------------------------------
insert into public.locations (clinic_id, code, name, address, phone, sort)
select c.id, l.code, l.name, l.address, l.phone, l.sort
from public.clinics c cross join _loc l
where c.slug = 'perfect-smile'
on conflict (clinic_id, code) do update
  set name = excluded.name, address = excluded.address, phone = excluded.phone, sort = excluded.sort;


-- ---------------------------------------------------------------------
-- 5. Konto recepcji. Najpierw: Authentication → Users → Add user (e-mail + hasło ≥ 12 znaków,
-- Auto Confirm), jedno konto na osobę. Potem odkomentuj i uruchom:
-- ---------------------------------------------------------------------
-- insert into public.staff (user_id, clinic_id)
-- select u.id, c.id from auth.users u, public.clinics c
-- where u.email = '<email-recepcji>' and c.slug = 'perfect-smile'
-- on conflict do nothing;


-- Kontrola: gabinet ma co najmniej jedną aktywną lokalizację
do $$
begin
  if not exists (
    select 1 from public.locations l join public.clinics c on c.id = l.clinic_id
    where c.slug = 'perfect-smile' and l.active
  ) then
    raise exception 'Gabinet nie ma aktywnej lokalizacji.';
  end if;
end;
$$;

commit;
