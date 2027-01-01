-- =====================================================================
-- RSaaS — 0008: powiadomienia push na telefon obsługi (grudzień 2026)
--
--   · public.push_subscriptions — jedna subskrypcja = jedno urządzenie jednej osoby z obsługi.
--     Endpoint (adres w usłudze push przeglądarki) jest unikalny. Klucze p256dh i auth (kolumna auth_secret) szyfrują treść
--     powiadomienia; są tajne tak jak endpoint (ten, kto je zna, może wysłać push na to urządzenie).
--   · Obsługa (owner i staff) włącza i wyłącza powiadomienia na własnym telefonie przez
--     staff_push_subscribe / staff_push_unsubscribe. Nikt nie widzi cudzych subskrypcji.
--   · Serwer strony (klucz secret, rola service_role) czyta listę urządzeń restauracji
--     (push_targets) i zgłasza wynik wysyłki (push_report: udane → last_ok_at, 404/410 → usunięcie).
--   · Usunięcie konta albo odebranie dostępu (wiersz w staff) kasuje subskrypcje: klucz obcy z on delete cascade.
--
-- Treść powiadomień nie zawiera danych gościa — to kontrakt serwera (rsaas/server/push-messages.js),
-- baza nic o gościach do push nie przekazuje.
-- Po kolei po 0007. Idempotentne.
-- =====================================================================

create table if not exists public.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null,
  user_id       uuid not null,
  endpoint      text not null unique,
  p256dh        text not null,
  auth_secret   text not null,
  user_agent    text,
  created_at    timestamptz not null default now(),
  last_ok_at    timestamptz,
  -- Odebranie dostępu (delete z staff) i usunięcie konta (staff → auth.users) kasują subskrypcje.
  constraint push_subscriptions_staff_fk foreign key (user_id, restaurant_id)
    references public.staff (user_id, restaurant_id) on delete cascade,
  constraint push_subscriptions_endpoint_check check (endpoint ~ '^https://[^\s]+$' and length(endpoint) <= 2048),
  -- p256dh: punkt P-256 (65 bajtów) w base64url = 87 znaków; auth_secret: 16 bajtów = 22 znaki.
  constraint push_subscriptions_p256dh_check check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  constraint push_subscriptions_auth_check check (auth_secret ~ '^[A-Za-z0-9_-]{22}$'),
  constraint push_subscriptions_ua_check check (user_agent is null or length(user_agent) <= 120)
);

create index if not exists push_subscriptions_restaurant_idx on public.push_subscriptions (restaurant_id);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id, restaurant_id);

comment on table public.push_subscriptions is
  'Urządzenia obsługi, które dostają powiadomienia push o nowej rezerwacji i zapytaniu. Klucze tajne: nie do API.';


-- ---------------------------------------------------------------------
-- Tabela: RLS. Użytkownik widzi i usuwa wyłącznie swoje wiersze w swojej restauracji (jest nadal w staff).
-- Zapis tylko przez funkcje. Kolumn p256dh i auth_secret przeglądarka w ogóle nie dostaje.
-- ---------------------------------------------------------------------
alter table public.push_subscriptions enable row level security;

revoke all on public.push_subscriptions from public, anon, authenticated;
grant select (id, restaurant_id, endpoint, user_agent, created_at, last_ok_at) on public.push_subscriptions to authenticated;
grant delete on public.push_subscriptions to authenticated;

drop policy if exists push_subscriptions_own_read on public.push_subscriptions;
create policy push_subscriptions_own_read on public.push_subscriptions
  for select to authenticated
  using (user_id = auth.uid() and public.is_staff(restaurant_id));

drop policy if exists push_subscriptions_own_delete on public.push_subscriptions;
create policy push_subscriptions_own_delete on public.push_subscriptions
  for delete to authenticated
  using (user_id = auth.uid() and public.is_staff(restaurant_id));


-- ---------------------------------------------------------------------
-- staff_push_subscribe — włączenie powiadomień na tym urządzeniu (też ponowna synchronizacja przy starcie panelu).
-- Ten sam endpoint na tym samym telefonie, ale po zalogowaniu innej osoby, przechodzi na nowego użytkownika
-- tylko wtedy, gdy zgadzają się klucze (zna je tylko to urządzenie); w innym razie `conflict`.
-- Na osobę i restaurację max 10 urządzeń (najstarsze wypadają).
-- Błędy: invalid · conflict. Brak dostępu → wyjątek forbidden (jak reszta funkcji panelu).
-- ---------------------------------------------------------------------
create or replace function public.staff_push_subscribe(
  p_slug text, p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x      public.restaurants;
  v_ua   text;
  v_old  public.push_subscriptions;
begin
  x := private.require_staff(p_slug);

  if p_endpoint is null or p_endpoint !~ '^https://[^\s]+$' or length(p_endpoint) > 2048
     or p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{87}$'
     or p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{22}$' then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  -- User-Agent tylko orientacyjnie (żeby odróżnić telefony); bez znaków sterujących, do 120 znaków.
  v_ua := nullif(left(regexp_replace(coalesce(p_user_agent, ''), '[\x00-\x1f\x7f]', '', 'g'), 120), '');

  select * into v_old from public.push_subscriptions where endpoint = p_endpoint for update;
  if found then
    if v_old.user_id <> auth.uid() or v_old.restaurant_id <> x.id then
      if v_old.p256dh <> p_p256dh or v_old.auth_secret <> p_auth then
        return jsonb_build_object('ok', false, 'error', 'conflict');
      end if;
    end if;
    update public.push_subscriptions
       set user_id = auth.uid(), restaurant_id = x.id, user_agent = v_ua
     where id = v_old.id;
  else
    insert into public.push_subscriptions (restaurant_id, user_id, endpoint, p256dh, auth_secret, user_agent)
    values (x.id, auth.uid(), p_endpoint, p_p256dh, p_auth, v_ua);
  end if;

  delete from public.push_subscriptions
  where id in (
    select id from public.push_subscriptions
    where user_id = auth.uid() and restaurant_id = x.id
    order by created_at desc, id
    offset 10
  );

  return jsonb_build_object('ok', true);
end;
$$;


-- ---------------------------------------------------------------------
-- staff_push_unsubscribe — wyłączenie na tym urządzeniu. Kasuje tylko własny wiersz; cudzy endpoint = nic się nie dzieje.
-- ---------------------------------------------------------------------
create or replace function public.staff_push_unsubscribe(p_slug text, p_endpoint text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x public.restaurants;
begin
  x := private.require_staff(p_slug);
  delete from public.push_subscriptions
  where endpoint = p_endpoint and user_id = auth.uid() and restaurant_id = x.id;
  return jsonb_build_object('ok', true);
end;
$$;


-- ---------------------------------------------------------------------
-- push_targets — urządzenia restauracji do wysyłki. TYLKO serwer strony (service_role).
-- ---------------------------------------------------------------------
create or replace function public.push_targets(p_slug text)
returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', p.endpoint, 'p256dh', p.p256dh, 'auth', p.auth_secret) order by p.created_at), '[]'::jsonb)
  from public.push_subscriptions p
  join public.restaurants x on x.id = p.restaurant_id
  where x.slug = p_slug;
$$;


-- ---------------------------------------------------------------------
-- push_report — wynik wysyłki: udane endpointy dostają last_ok_at, wygasłe (404/410) znikają.
-- Obie listy zawężone do restauracji ze sluga, więc strona A nie ruszy urządzeń B.
-- ---------------------------------------------------------------------
create or replace function public.push_report(p_slug text, p_ok text[], p_gone text[])
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_id      uuid;
  v_removed int := 0;
begin
  select x.id into v_id from public.restaurants x where x.slug = p_slug;
  if v_id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  update public.push_subscriptions set last_ok_at = now()
  where restaurant_id = v_id and endpoint = any (coalesce(p_ok, '{}'));

  delete from public.push_subscriptions
  where restaurant_id = v_id and endpoint = any (coalesce(p_gone, '{}'));
  get diagnostics v_removed = row_count;

  return jsonb_build_object('ok', true, 'removed', v_removed);
end;
$$;


-- =====================================================================
-- Uprawnienia
-- =====================================================================
revoke all on all functions in schema private from public, anon, authenticated;

revoke all on function public.staff_push_subscribe(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.staff_push_unsubscribe(text, text) from public, anon, authenticated;
revoke all on function public.push_targets(text) from public, anon, authenticated;
revoke all on function public.push_report(text, text[], text[]) from public, anon, authenticated;

grant execute on function public.staff_push_subscribe(text, text, text, text, text) to authenticated;
grant execute on function public.staff_push_unsubscribe(text, text) to authenticated;
grant execute on function public.push_targets(text) to service_role;
grant execute on function public.push_report(text, text[], text[]) to service_role;
