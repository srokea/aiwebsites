-- =====================================================================
-- RSaaS — dodanie restauracji. Skopiuj, uzupełnij wartości oznaczone <…>, uruchom raz.
-- Plik idempotentny: ponowne uruchomienie aktualizuje dane, nie dubluje ich.
--
-- Przed uruchomieniem ustal z klientem (rsaas/README.md → „Nowa restauracja”):
--   stoliki (oznaczenie + miejsca + od ilu osób), maks. grupa online, godziny,
--   treść zasad (PL, i jeśli strona ma wersje językowe — EN/DE/UK), e-mail konta obsługi,
--   skrzynka na zapytania o grupy i poranny mail, czy chcą poranny mail i o której.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Restauracja. slug = to samo co RESTAURANT_SLUG w js/config.js i w zmiennych Cloudflare.
-- ---------------------------------------------------------------------
-- notify_email: skrzynka restauracji na zapytania o grupy i poranny mail (gość jej nie widzi).
-- null = formularz zapytań wyłączony (widget odsyła do telefonu), porannego maila nie ma.
-- TYMCZASOWO skrzynka testowa agencji (28.11). Do podmiany na adres od klienta.
insert into public.restaurants (slug, name, address, phone, notify_email) values
  ('alticcio', 'Alticcio', 'Hala Targowa, Plac Dominikański 1, 80-844 Gdańsk', '531 122 360', 'restauracjatestowo@gmail.com')
on conflict (slug) do update
  set name = excluded.name, address = excluded.address, phone = excluded.phone, notify_email = excluded.notify_email;


-- ---------------------------------------------------------------------
-- 2. Reguły rezerwacji
-- DO POTWIERDZENIA Z KLIENTEM: min. wyprzedzenie, horyzont, maks. grupa online,
-- limit aktywnych rezerwacji na numer, retencja danych, odwołanie z maila.
-- ---------------------------------------------------------------------
insert into public.settings (
  restaurant_id, timezone, slot_interval_min, durations_min, default_duration_min,
  max_party, booking_horizon_days, min_lead_min, max_active_per_phone, retention_days,
  guest_cancel_min_before, rules_text,
  noshow_grace_min, reminders, daily_digest, digest_hour, inquiries, guest_retention_months, rules_translations
)
select id, 'Europe/Warsaw', 30, '{90,120,150,180}', 120,
  8, 60, 60, 2, 30,
  120,
  -- PLACEHOLDER: treść zasad dośle klient. Poniżej wyłącznie reguły, które system faktycznie egzekwuje.
  E'Stolik rezerwujesz na wybrany czas: 1,5, 2, 2,5 albo 3 godziny.\n'
  || E'Online przyjmujemy rezerwacje dla grup do 8 osób, najpóźniej godzinę przed przyjściem i najwcześniej 60 dni naprzód.\n'
  || E'Na jeden numer telefonu możesz mieć jednocześnie dwie aktywne rezerwacje.\n'
  || E'Zmienić termin albo odwołać rezerwację możesz z linku w mailu, do 2 godzin przed wizytą. Później zadzwoń: 531 122 360.',
  -- „nie przyszedł” po 15 min · przypomnienie dzień przed · poranny mail (włączony) o 9:00 ·
  -- zapytania o grupy · historia gości 12 mies. Wszystkie domyślne: rsaas/FUNKCJE.md
  15, true, true, 9, true, 12,
  jsonb_build_object(
    'en', E'You book a table for the time you choose: 1.5, 2, 2.5 or 3 hours.\n'
       || E'Online we take bookings for up to 8 people, at least an hour ahead and up to 60 days ahead.\n'
       || E'One phone number can have two active bookings at a time.\n'
       || E'You can change or cancel using the link in your email, up to 2 hours before your visit. After that, call us: 531 122 360.',
    'de', E'Sie reservieren einen Tisch für die gewählte Dauer: 1,5, 2, 2,5 oder 3 Stunden.\n'
       || E'Online nehmen wir Reservierungen für bis zu 8 Personen an, mindestens eine Stunde und höchstens 60 Tage im Voraus.\n'
       || E'Pro Telefonnummer sind zwei aktive Reservierungen gleichzeitig möglich.\n'
       || E'Ändern oder stornieren können Sie über den Link in der E-Mail, bis 2 Stunden vor Ihrem Besuch. Danach rufen Sie bitte an: 531 122 360.',
    'uk', E'Ви бронюєте столик на обраний час: 1,5, 2, 2,5 або 3 години.\n'
       || E'Онлайн ми приймаємо бронювання для груп до 8 осіб, щонайменше за годину і не раніше ніж за 60 днів.\n'
       || E'На один номер телефону можна мати одночасно два активні бронювання.\n'
       || E'Змінити або скасувати бронювання можна за посиланням із листа, не пізніше ніж за 2 години до візиту. Пізніше зателефонуйте: 531 122 360.'
  )
from public.restaurants where slug = 'alticcio'
on conflict (restaurant_id) do update set
  timezone = excluded.timezone, slot_interval_min = excluded.slot_interval_min,
  durations_min = excluded.durations_min, default_duration_min = excluded.default_duration_min,
  max_party = excluded.max_party, booking_horizon_days = excluded.booking_horizon_days,
  min_lead_min = excluded.min_lead_min, max_active_per_phone = excluded.max_active_per_phone,
  retention_days = excluded.retention_days, guest_cancel_min_before = excluded.guest_cancel_min_before,
  rules_text = excluded.rules_text,
  noshow_grace_min = excluded.noshow_grace_min, reminders = excluded.reminders,
  daily_digest = excluded.daily_digest, digest_hour = excluded.digest_hour,
  inquiries = excluded.inquiries, guest_retention_months = excluded.guest_retention_months,
  rules_translations = excluded.rules_translations;


-- ---------------------------------------------------------------------
-- 3. Godziny otwarcia (ISO: 1 = poniedziałek; minuty od północy; 24*60 = do północy)
-- ⚠️ Te same godziny są w index.html strony (tabela + JSON-LD). Zmieniaj oba miejsca.
-- ---------------------------------------------------------------------
insert into public.opening_hours (restaurant_id, weekday, opens_min, closes_min)
select x.id, d.weekday, d.opens_min, d.closes_min
from public.restaurants x
cross join (values
  (1, 12*60, 23*60),   -- pon 12:00–23:00
  (2, 12*60, 23*60),   -- wt
  (3, 12*60, 23*60),   -- śr
  (4, 12*60, 23*60),   -- czw
  (5, 12*60, 24*60),   -- pt  12:00–00:00
  (6, 12*60, 24*60),   -- sob 12:00–00:00
  (7, 12*60, 22*60)    -- nd  12:00–22:00
) as d (weekday, opens_min, closes_min)
where x.slug = 'alticcio'
on conflict (restaurant_id, weekday) do update
  set opens_min = excluded.opens_min, closes_min = excluded.closes_min;
-- Dzień zamknięty = brak wiersza. Usuń go, jeśli był:
-- delete from public.opening_hours where restaurant_id = (select id from public.restaurants where slug = 'alticcio') and weekday = 1;


-- ---------------------------------------------------------------------
-- 4. Stoliki
-- PLACEHOLDER — PRZYKŁADOWA SALA, NIE PRAWDZIWA. Do podmiany na listę od klienta.
-- Najmniejsza wolna, pasująca grupa dostaje stolik z najmniejszą liczbą miejsc;
-- min_party chroni duże stoły przed parami. Największy stolik musi mieć co najmniej
-- settings.max_party miejsc, inaczej największe grupy nigdy nie zobaczą wolnych godzin.
-- Stolika z rezerwacjami nie usuwaj — ustaw active = false.
-- ---------------------------------------------------------------------
insert into public.dining_tables (restaurant_id, label, seats, min_party, sort)
select x.id, t.label, t.seats, t.min_party, t.sort
from public.restaurants x
cross join (values
  ('1',  2, 1, 1),
  ('2',  2, 1, 2),
  ('3',  2, 1, 3),
  ('4',  2, 1, 4),
  ('5',  2, 1, 5),
  ('6',  2, 1, 6),
  ('7',  4, 2, 7),
  ('8',  4, 2, 8),
  ('9',  4, 2, 9),
  ('10', 4, 2, 10),
  ('11', 6, 3, 11),
  ('12', 6, 3, 12),
  ('13', 8, 5, 13)
) as t (label, seats, min_party, sort)
where x.slug = 'alticcio'
on conflict (restaurant_id, label) do update
  set seats = excluded.seats, min_party = excluded.min_party, sort = excluded.sort;


-- ---------------------------------------------------------------------
-- 5. Konto obsługi. Najpierw: Authentication → Users → Add user (e-mail + hasło, Auto Confirm).
-- Jedna osoba może mieć kilka restauracji — wtedy po wierszu na każdą.
-- ---------------------------------------------------------------------
-- insert into public.staff (user_id, restaurant_id)
-- select u.id, x.id from auth.users u, public.restaurants x
-- where u.email = '<email-obslugi>' and x.slug = 'alticcio'
-- on conflict do nothing;


-- Kontrola: największy stolik ≥ max_party
do $$
declare v_ok boolean;
begin
  select max(t.seats) >= s.max_party into v_ok
  from public.restaurants x
  join public.settings s on s.restaurant_id = x.id
  join public.dining_tables t on t.restaurant_id = x.id and t.active
  where x.slug = 'alticcio'
  group by s.max_party;
  if v_ok is distinct from true then
    raise exception 'Największy aktywny stolik ma mniej miejsc niż max_party (albo brak stolików).';
  end if;
end;
$$;

commit;


-- ---------------------------------------------------------------------
-- Zamówienia jedzenia (odbiór i dowóz, płatność na miejscu). Wymaga migracji 0012.
-- CAŁA SEKCJA JEST W KOMENTARZU: domyślnie żadna restauracja nie przyjmuje zamówień.
-- Żeby użyć, skopiuj ją i usuń „-- ” z początku linii SQL (linie „-- --” zostają komentarzami).
--
-- ⚠️ NIE włączaj zamówień bez cennika POTWIERDZONEGO przez restaurację (ceny liczy baza z tego menu),
--    potwierdzonego dowozu (strefa, minimum, koszt) i listy z rsaas/TODO.md („Zamówienia jedzenia”).
-- Kwoty w groszach. Potrzebne są też: notify_email (bez niego zamówienia są wyłączone), sekcje 2 i 3
-- (strefa czasowa i godziny otwarcia).
-- Restauracja bez rezerwacji: ma restaurants.active = false, pomija sekcję 4 (stoliki) i kontrolę stolików
-- na końcu pliku (usuń ten blok „do $$”, inaczej przerwie całość).
-- ---------------------------------------------------------------------
-- -- tylko restauracja bez rezerwacji:
-- -- update public.restaurants set active = false where slug = '<slug>';
--
-- insert into public.order_settings (
--   restaurant_id, enabled, menu, pickup, delivery, delivery_min_total, delivery_fee, delivery_area,
--   prep_min, delivery_min, pay_cash, pay_card
-- )
-- select id, false, $menu$
-- {
--   "version": "<RRRR-MM-DD>",
--   "categories": [
--     { "id": "pizza", "name": "Pizza", "note": null, "items": [
--       { "id": "margherita", "name": "Margherita", "desc": "sos, mozzarella",
--         "sizes": [ { "id": "32", "label": "32 cm", "price": 3300 } ], "groups": ["dodatki"] }
--     ] }
--   ],
--   "groups": {
--     "dodatki": { "name": "Dodatki", "min": 0, "max": 8, "options": [ { "id": "ser", "name": "Ser", "prices": { "32": 800 } } ] }
--   }
-- }
-- $menu$::jsonb,
--   true, false, null, null, null,   -- -- odbiór, dowóz, minimum, koszt, strefa (dowóz wymaga minimum i kosztu)
--   30, 60, true, true               -- -- minuty do gotowości, minuty do drzwi, gotówka, karta
-- from public.restaurants where slug = '<slug>'
-- on conflict (restaurant_id) do update set
--   menu = excluded.menu, pickup = excluded.pickup, delivery = excluded.delivery,
--   delivery_min_total = excluded.delivery_min_total, delivery_fee = excluded.delivery_fee,
--   delivery_area = excluded.delivery_area, prep_min = excluded.prep_min, delivery_min = excluded.delivery_min,
--   pay_cash = excluded.pay_cash, pay_card = excluded.pay_card;
--
-- -- Włączenie zamówień to osobna linijka, dopiero po sprawdzeniu wszystkiego powyżej:
-- -- update public.order_settings set enabled = true where restaurant_id = (select id from public.restaurants where slug = '<slug>');
