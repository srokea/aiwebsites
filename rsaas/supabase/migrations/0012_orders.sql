-- =====================================================================
-- RSaaS — 0012: zamówienia jedzenia (odbiór i dowóz, płatność na miejscu)
--
--   · public.order_settings — włącznik (domyślnie WYŁĄCZONE), menu i reguły, jeden wiersz na restaurację,
--   · public.orders — zamówienia; ceny liczy wyłącznie baza z zapisanego menu,
--   · gość: get_order_config, get_order_by_token, cancel_order_by_token,
--   · serwer strony (service_role): create_order, claim_order_notice, claim_order_cancel, report_order_notice,
--   · panel: staff_orders, staff_set_order_status,
--   · porządki: private.purge_old_orders() (dane kasowane po retention_days).
--
-- Tabele bez polityk RLS i bez realtime: dostęp wyłącznie przez funkcje.
-- Kwoty w groszach. Token zamówienia: 64 znaki hex, w bazie tylko sha256.
-- Uruchom po 0011, w całości, PRZED pushem kodu, który tego używa. Można uruchomić drugi raz.
-- Potem supabase/tests/orders_0012_test.sql (i pozostałe testy) → „WSZYSTKIE TESTY OK”.
-- =====================================================================


-- ---------------------------------------------------------------------
-- Tabele
-- ---------------------------------------------------------------------
create table if not exists public.order_settings (
  restaurant_id        uuid primary key references public.restaurants (id) on delete cascade,
  enabled              boolean  not null default false,
  menu                 jsonb,
  pickup               boolean  not null default true,
  delivery             boolean  not null default false,
  delivery_min_total   int      check (delivery_min_total between 0 and 1000000),
  delivery_fee         int      check (delivery_fee between 0 and 100000),
  delivery_area        text     check (char_length(delivery_area) <= 300),
  prep_min             smallint not null default 30 check (prep_min between 5 and 180),
  delivery_min         smallint not null default 60 check (delivery_min between 10 and 240),
  pay_cash             boolean  not null default true,
  pay_card             boolean  not null default true,
  max_active_per_phone smallint not null default 2  check (max_active_per_phone between 1 and 20),
  max_per_hour         smallint not null default 30 check (max_per_hour between 1 and 1000),
  max_total            int      not null default 50000 check (max_total between 1 and 10000000),
  call_after_min       smallint not null default 10 check (call_after_min between 1 and 240),
  retention_days       smallint not null default 14 check (retention_days between 1 and 90),
  constraint order_settings_delivery_time_check check (delivery_min >= prep_min),
  constraint order_settings_delivery_price_check
    check (not delivery or (delivery_min_total is not null and delivery_fee is not null)),
  constraint order_settings_enabled_check
    check (not enabled or (menu is not null and (pickup or delivery) and (pay_cash or pay_card)))
);

comment on table public.order_settings is
  'Zamówienia jedzenia: jedyny włącznik to enabled (restaurants.active dotyczy tylko rezerwacji). Bez notify_email zamówienia są wyłączone.';

create table if not exists public.orders (
  id                uuid primary key default gen_random_uuid(),
  restaurant_id     uuid not null references public.restaurants (id) on delete cascade,
  request_id        uuid not null,
  day               date not null,
  number            int  not null check (number > 0),
  mode              text not null check (mode in ('pickup', 'delivery')),
  status            text not null default 'new'
                    check (status in ('new', 'accepted', 'ready', 'on_the_way', 'done', 'rejected', 'cancelled')),
  payment           text not null check (payment in ('cash', 'card')),
  wanted_at         timestamptz,
  eta_at            timestamptz,
  lines             jsonb not null,
  subtotal          int  not null check (subtotal >= 0),
  delivery_fee      int  not null check (delivery_fee >= 0),
  total             int  not null,
  guest_name        text not null check (char_length(guest_name) between 1 and 80),
  guest_phone       text not null check (guest_phone ~ '^\+[1-9][0-9]{7,14}$'),
  guest_email       text check (char_length(guest_email) <= 254),
  address           jsonb,
  comment           text check (char_length(comment) <= 300),
  ref               text check (char_length(ref) <= 30),
  token_hash        bytea not null unique,
  reject_reason     text check (char_length(reject_reason) <= 200),
  created_at        timestamptz not null default now(),
  accepted_at       timestamptz,
  finished_at       timestamptz,
  cancelled_at      timestamptz,
  changed_by        uuid,
  notice_claimed_at timestamptz,
  notice_sent_at    timestamptz,
  cancel_notice_at  timestamptz,
  unique (restaurant_id, request_id),
  unique (restaurant_id, day, number),
  constraint orders_total_check check (total = subtotal + delivery_fee),
  constraint orders_address_check check ((mode = 'delivery') = (address is not null))
);

create index if not exists orders_restaurant_created_idx on public.orders (restaurant_id, created_at);

comment on column public.orders.wanted_at is 'Na którą godzinę. Null = jak najszybciej.';
comment on column public.orders.lines is 'Zdjęcie pozycji z chwili zamówienia (nazwy i ceny), więc zmiana menu nie rusza starych zamówień.';

alter table public.order_settings enable row level security;
alter table public.orders         enable row level security;
revoke all on public.order_settings, public.orders from public, anon, authenticated;


-- ---------------------------------------------------------------------
-- Walidacja menu
-- ---------------------------------------------------------------------
-- Napis o długości w przedziale. Null (brak klucza) i inne typy → false.
create or replace function private.json_text(j jsonb, p_min int, p_max int)
returns boolean
language sql immutable
set search_path = ''
as $$
  select case when jsonb_typeof(j) = 'string' then char_length(j #>> '{}') between p_min and p_max else false end;
$$;

-- Jak wyżej, ale brak klucza albo null też jest w porządku.
create or replace function private.json_opt_text(j jsonb, p_max int)
returns boolean
language sql immutable
set search_path = ''
as $$
  select j is null or jsonb_typeof(j) = 'null' or private.json_text(j, 0, p_max);
$$;

create or replace function private.json_int(j jsonb, p_min int, p_max int)
returns boolean
language sql immutable
set search_path = ''
as $$
  select case when jsonb_typeof(j) = 'number'
              then (j #>> '{}')::numeric = trunc((j #>> '{}')::numeric) and (j #>> '{}')::numeric between p_min and p_max
              else false end;
$$;

create or replace function private.json_id(j jsonb)
returns boolean
language sql immutable
set search_path = ''
as $$
  select case when jsonb_typeof(j) = 'string' then (j #>> '{}') ~ '^[a-z0-9-]{1,60}$' else false end;
$$;

-- null = menu dobre, inaczej opis pierwszego problemu.
create or replace function private.menu_problem(p_menu jsonb)
returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v_groups  jsonb;
  v_cat     jsonb;
  v_item    jsonb;
  v_size    jsonb;
  v_group   jsonb;
  v_opt     jsonb;
  v_ref     jsonb;
  r         record;
  p         record;
  v_cats    text[] := '{}';
  v_items   text[] := '{}';
  v_options text[] := '{}';
  v_sizes   text[];
  v_refs    text[];
  v_id      text;
begin
  if p_menu is null then
    return null;
  end if;
  if jsonb_typeof(p_menu) <> 'object' then
    return 'menu: ma być obiektem';
  end if;
  if octet_length(p_menu::text) > 204800 then
    return 'menu: za duże (najwyżej 200 KB)';
  end if;
  if coalesce(jsonb_typeof(p_menu -> 'categories'), '') <> 'array' then
    return 'menu: categories ma być listą';
  end if;
  v_groups := coalesce(p_menu -> 'groups', '{}'::jsonb);
  if jsonb_typeof(v_groups) <> 'object' then
    return 'menu: groups ma być obiektem';
  end if;

  for r in select key, value from jsonb_each(v_groups) loop
    v_group := r.value;
    if r.key !~ '^[a-z0-9-]{1,60}$' then
      return 'grupa: złe id „' || left(r.key, 60) || '”';
    end if;
    if jsonb_typeof(v_group) <> 'object' then
      return 'grupa ' || r.key || ': ma być obiektem';
    end if;
    if not private.json_text(v_group -> 'name', 1, 120) then
      return 'grupa ' || r.key || ': zła nazwa';
    end if;
    if not private.json_int(v_group -> 'min', 0, 30) or not private.json_int(v_group -> 'max', 0, 30) then
      return 'grupa ' || r.key || ': min i max to liczby od 0 do 30';
    end if;
    if (v_group ->> 'min')::numeric > (v_group ->> 'max')::numeric then
      return 'grupa ' || r.key || ': min większe niż max';
    end if;
    if coalesce(jsonb_typeof(v_group -> 'options'), '') <> 'array' then
      return 'grupa ' || r.key || ': options ma być listą';
    end if;
    for v_opt in select value from jsonb_array_elements(v_group -> 'options') loop
      if jsonb_typeof(v_opt) <> 'object' or not private.json_id(v_opt -> 'id') then
        return 'grupa ' || r.key || ': opcja bez poprawnego id';
      end if;
      v_id := v_opt ->> 'id';
      if v_id = any (v_options) then
        return 'opcja ' || v_id || ': powtórzone id';
      end if;
      v_options := v_options || v_id;
      if not private.json_text(v_opt -> 'name', 1, 120) then
        return 'opcja ' || v_id || ': zła nazwa';
      end if;
      if v_opt ? 'off' and jsonb_typeof(v_opt -> 'off') <> 'boolean' then
        return 'opcja ' || v_id || ': off to true albo false';
      end if;
      if (v_opt ? 'price') = (v_opt ? 'prices') then
        return 'opcja ' || v_id || ': podaj dokładnie jedno z price / prices';
      end if;
      if v_opt ? 'price' then
        if not private.json_int(v_opt -> 'price', 0, 100000) then
          return 'opcja ' || v_id || ': zła cena';
        end if;
      else
        if jsonb_typeof(v_opt -> 'prices') <> 'object' or v_opt -> 'prices' = '{}'::jsonb then
          return 'opcja ' || v_id || ': prices ma być obiektem';
        end if;
        for p in select key, value from jsonb_each(v_opt -> 'prices') loop
          if p.key !~ '^[a-z0-9-]{1,60}$' or not private.json_int(p.value, 0, 100000) then
            return 'opcja ' || v_id || ': zła cena rozmiaru';
          end if;
        end loop;
      end if;
    end loop;
  end loop;

  for v_cat in select value from jsonb_array_elements(p_menu -> 'categories') loop
    if jsonb_typeof(v_cat) <> 'object' or not private.json_id(v_cat -> 'id') then
      return 'kategoria bez poprawnego id';
    end if;
    v_id := v_cat ->> 'id';
    if v_id = any (v_cats) then
      return 'kategoria ' || v_id || ': powtórzone id';
    end if;
    v_cats := v_cats || v_id;
    if not private.json_text(v_cat -> 'name', 1, 120) then
      return 'kategoria ' || v_id || ': zła nazwa';
    end if;
    if not private.json_opt_text(v_cat -> 'note', 500)
       or not private.json_opt_text(v_cat -> 'kind', 120)
       or not private.json_opt_text(v_cat -> 'short', 120) then
      return 'kategoria ' || v_id || ': note, kind i short to krótkie teksty';
    end if;
    if coalesce(jsonb_typeof(v_cat -> 'items'), '') <> 'array' then
      return 'kategoria ' || v_id || ': items ma być listą';
    end if;

    for v_item in select value from jsonb_array_elements(v_cat -> 'items') loop
      if jsonb_typeof(v_item) <> 'object' or not private.json_id(v_item -> 'id') then
        return 'kategoria ' || (v_cat ->> 'id') || ': pozycja bez poprawnego id';
      end if;
      v_id := v_item ->> 'id';
      if v_id = any (v_items) then
        return 'pozycja ' || v_id || ': powtórzone id';
      end if;
      v_items := v_items || v_id;
      if not private.json_text(v_item -> 'name', 1, 120) then
        return 'pozycja ' || v_id || ': zła nazwa';
      end if;
      if not private.json_opt_text(v_item -> 'desc', 500) then
        return 'pozycja ' || v_id || ': zły opis';
      end if;
      if (v_item ? 'off' and jsonb_typeof(v_item -> 'off') <> 'boolean')
         or (v_item ? 'dine' and jsonb_typeof(v_item -> 'dine') <> 'boolean') then
        return 'pozycja ' || v_id || ': off i dine to true albo false';
      end if;
      if (v_item ? 'price') = (v_item ? 'sizes') then
        return 'pozycja ' || v_id || ': podaj dokładnie jedno z price / sizes';
      end if;
      if v_item ? 'price' then
        if not private.json_int(v_item -> 'price', 1, 100000) then
          return 'pozycja ' || v_id || ': zła cena';
        end if;
      else
        if jsonb_typeof(v_item -> 'sizes') <> 'array' or v_item -> 'sizes' = '[]'::jsonb then
          return 'pozycja ' || v_id || ': sizes ma być niepustą listą';
        end if;
        v_sizes := '{}';
        for v_size in select value from jsonb_array_elements(v_item -> 'sizes') loop
          if jsonb_typeof(v_size) <> 'object' or not private.json_id(v_size -> 'id')
             or not private.json_text(v_size -> 'label', 1, 120)
             or not private.json_int(v_size -> 'price', 1, 100000) then
            return 'pozycja ' || v_id || ': zły rozmiar (id, label, price)';
          end if;
          if (v_size ->> 'id') = any (v_sizes) then
            return 'pozycja ' || v_id || ': powtórzony rozmiar';
          end if;
          v_sizes := v_sizes || (v_size ->> 'id');
        end loop;
      end if;
      if v_item ? 'groups' then
        if jsonb_typeof(v_item -> 'groups') <> 'array' then
          return 'pozycja ' || v_id || ': groups ma być listą';
        end if;
        v_refs := '{}';
        for v_ref in select value from jsonb_array_elements(v_item -> 'groups') loop
          if jsonb_typeof(v_ref) <> 'string' or not v_groups ? (v_ref #>> '{}') or (v_ref #>> '{}') = any (v_refs) then
            return 'pozycja ' || v_id || ': nieznana albo powtórzona grupa';
          end if;
          v_refs := v_refs || (v_ref #>> '{}');
        end loop;
      end if;
    end loop;
  end loop;

  return null;
end;
$$;

create or replace function private.check_order_menu()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_problem text := private.menu_problem(new.menu);
begin
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists order_settings_check_menu on public.order_settings;
create trigger order_settings_check_menu
  before insert or update of menu on public.order_settings
  for each row execute function private.check_order_menu();


-- ---------------------------------------------------------------------
-- Godziny (strefa z settings.timezone)
-- ---------------------------------------------------------------------
create or replace function private.order_blocked(p_restaurant uuid, p_at timestamptz)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (select 1 from public.closures c where c.restaurant_id = p_restaurant and c.period @> p_at);
$$;

-- Dzisiejsze otwarcie i zamknięcie (lokalny dzień p_now). Brak wiersza = zamknięte.
create or replace function private.order_day(p_restaurant uuid, p_now timestamptz)
returns table (day date, tz text, opens_at timestamptz, closes_at timestamptz)
language sql stable
set search_path = ''
as $$
  select l.d, s.timezone,
         (l.d::timestamp + make_interval(mins => h.opens_min)) at time zone s.timezone,
         (l.d::timestamp + make_interval(mins => h.closes_min)) at time zone s.timezone
  from public.settings s
  cross join lateral (select (p_now at time zone s.timezone)::date as d) l
  join public.opening_hours h on h.restaurant_id = s.restaurant_id and h.weekday = extract(isodow from l.d)
  where s.restaurant_id = p_restaurant;
$$;

-- Teraz w godzinach otwarcia i bez blokady.
create or replace function private.order_hours_now(p_restaurant uuid, p_now timestamptz)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (select 1 from private.order_day(p_restaurant, p_now) d
                  where p_now >= d.opens_at and p_now < d.closes_at)
     and not private.order_blocked(p_restaurant, p_now);
$$;

-- Czy można zamówić „jak najszybciej”.
create or replace function private.order_open(p_restaurant uuid, p_now timestamptz)
returns boolean
language sql stable
set search_path = ''
as $$
  select private.order_hours_now(p_restaurant, p_now)
     and exists (
       select 1
       from private.order_day(p_restaurant, p_now) d
       join public.order_settings o on o.restaurant_id = p_restaurant
       where p_now + make_interval(mins => o.prep_min) <= d.closes_at
         and not private.order_blocked(p_restaurant, p_now + make_interval(mins => o.prep_min)));
$$;

-- Pełne kwadranse na dziś: od teraz + p_lead do zamknięcia włącznie, najwyżej 23:45, bez blokad.
create or replace function private.order_times(p_restaurant uuid, p_lead int, p_now timestamptz)
returns text[]
language sql stable
set search_path = ''
as $$
  select coalesce(array_agg(q.label order by q.m), '{}'::text[])
  from private.order_day(p_restaurant, p_now) d
  cross join lateral (
    select g.m,
           lpad((g.m / 60)::text, 2, '0') || ':' || lpad((g.m % 60)::text, 2, '0') as label,
           (d.day::timestamp + make_interval(mins => g.m)) at time zone d.tz as at
    from generate_series(0, 1425, 15) as g (m)
  ) q
  where private.order_hours_now(p_restaurant, p_now)
    and q.at >= p_now + make_interval(mins => p_lead)
    and q.at <= d.closes_at
    -- godzina, której nie ma w dniu zmiany czasu, odpada
    and to_char(q.at at time zone d.tz, 'HH24:MI') = q.label
    and not private.order_blocked(p_restaurant, q.at);
$$;


-- ---------------------------------------------------------------------
-- Widoki zamówienia
-- ---------------------------------------------------------------------
create or replace function private.order_tz(p_restaurant uuid)
returns text
language sql stable
set search_path = ''
as $$
  select coalesce((select s.timezone from public.settings s where s.restaurant_id = p_restaurant), 'Europe/Warsaw');
$$;

-- ORDER_VIEW: bez danych gościa.
create or replace function private.order_view(o public.orders, p_now timestamptz)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'number',        o.number,
    'status',        o.status,
    'mode',          o.mode,
    'when',          coalesce(to_char(o.wanted_at at time zone z.tz, 'HH24:MI'), 'asap'),
    'eta',           to_char(o.eta_at at time zone z.tz, 'HH24:MI'),
    'lines',         coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', l.v -> 'name', 'size_label', l.v -> 'size_label', 'options', l.v -> 'options',
               'qty', l.v -> 'qty', 'note', l.v -> 'note', 'total', l.v -> 'total') order by l.n)
      from jsonb_array_elements(o.lines) with ordinality as l (v, n)
    ), '[]'::jsonb),
    'subtotal',      o.subtotal,
    'delivery_fee',  o.delivery_fee,
    'total',         o.total,
    'payment',       o.payment,
    'created_at',    o.created_at,
    'reject_reason', o.reject_reason,
    'cancellable',   o.status = 'new',
    'overdue',       o.status = 'new' and p_now >= o.created_at + make_interval(mins => coalesce(
                       (select s.call_after_min from public.order_settings s where s.restaurant_id = o.restaurant_id), 10))
  )
  from (select private.order_tz(o.restaurant_id) as tz) z;
$$;

-- ORDER_FULL: dla panelu i maila do restauracji.
create or replace function private.order_full(o public.orders, p_now timestamptz)
returns jsonb
language sql stable
set search_path = ''
as $$
  select private.order_view(o, p_now) || jsonb_build_object(
    'id',          o.id,
    'day',         to_char(o.day, 'YYYY-MM-DD'),
    'guest_name',  o.guest_name,
    'guest_phone', o.guest_phone,
    'guest_email', o.guest_email,
    'address',     o.address,
    'comment',     o.comment,
    'ref',         o.ref,
    'accepted_at', o.accepted_at
  );
$$;


-- ---------------------------------------------------------------------
-- Konfiguracja dla strony
-- ---------------------------------------------------------------------
create or replace function private.order_config_at(p_now timestamptz, p_slug text)
returns jsonb
language plpgsql stable
set search_path = ''
as $$
declare
  x public.restaurants;
  o public.order_settings;
begin
  x := private.restaurant_by_slug(p_slug);
  if x.id is null or not exists (select 1 from public.settings where restaurant_id = x.id) then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into o from public.order_settings where restaurant_id = x.id;

  if not coalesce(o.enabled, false) or x.notify_email is null then
    return jsonb_build_object('ok', true, 'enabled', false, 'menu', null, 'pickup', false,
      'delivery', jsonb_build_object('enabled', false, 'min_total', null, 'fee', null, 'area', null, 'times', '[]'::jsonb),
      'payments', '[]'::jsonb, 'open', false, 'times', '[]'::jsonb, 'prep_min', null, 'delivery_min', null);
  end if;

  return jsonb_build_object(
    'ok', true,
    'enabled', true,
    'menu', o.menu,
    'pickup', o.pickup,
    'delivery', jsonb_build_object(
      'enabled',   o.delivery,
      'min_total', case when o.delivery then o.delivery_min_total end,
      'fee',       case when o.delivery then o.delivery_fee end,
      'area',      case when o.delivery then o.delivery_area end,
      'times',     to_jsonb(case when o.delivery then private.order_times(x.id, o.delivery_min, p_now) else '{}'::text[] end)
    ),
    'payments', to_jsonb(array_remove(array[case when o.pay_cash then 'cash' end, case when o.pay_card then 'card' end], null)),
    'open', private.order_open(x.id, p_now),
    'times', to_jsonb(case when o.pickup then private.order_times(x.id, o.prep_min, p_now) else '{}'::text[] end),
    'prep_min', o.prep_min,
    'delivery_min', o.delivery_min
  );
end;
$$;

create or replace function public.get_order_config(p_slug text)
returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select private.order_config_at(now(), p_slug);
$$;


-- ---------------------------------------------------------------------
-- Składanie zamówienia
-- Błędy: invalid · not_found · not_configured · disabled · closed · limit ·
--        unavailable (+item) · min_total (+min_total) · price_changed (+total)
-- ---------------------------------------------------------------------

-- Wycena pozycji z zapisanego menu. Cokolwiek o cenie z żądania jest ignorowane.
-- → { ok:true, line } | { ok:false, error [, item] }
create or replace function private.price_line(p_menu jsonb, p_line jsonb)
returns jsonb
language plpgsql immutable
set search_path = ''
as $$
declare
  c_bad     constant jsonb := jsonb_build_object('ok', false, 'error', 'invalid');
  v_gone    jsonb;
  v_item_id text;
  v_item    jsonb;
  v_size    jsonb;
  v_size_id text;
  v_unit    int;
  v_qty     int;
  v_note    text;
  v_chosen  text[];
  v_left    text[];
  v_names   jsonb := '[]'::jsonb;
  v_gid     text;
  v_group   jsonb;
  v_opt     jsonb;
  v_price   jsonb;
  v_count   int;
begin
  if coalesce(jsonb_typeof(p_line), '') <> 'object'
     or not private.json_id(p_line -> 'item')
     or not private.json_int(p_line -> 'qty', 1, 20)
     or not private.json_opt_text(p_line -> 'size', 60)
     or not private.json_opt_text(p_line -> 'note', 1000)
     or coalesce(jsonb_typeof(p_line -> 'options'), 'null') not in ('array', 'null') then
    return c_bad;
  end if;
  v_item_id := p_line ->> 'item';
  v_gone    := jsonb_build_object('ok', false, 'error', 'unavailable', 'item', v_item_id);
  v_qty     := (p_line ->> 'qty')::numeric::int;
  v_size_id := p_line ->> 'size';
  v_note    := nullif(btrim(p_line ->> 'note'), '');
  if char_length(v_note) > 140 then
    return c_bad;
  end if;

  v_chosen := '{}';
  if jsonb_typeof(p_line -> 'options') = 'array' then
    if jsonb_array_length(p_line -> 'options') > 30
       or exists (select 1 from jsonb_array_elements(p_line -> 'options') e where not private.json_id(e.value)) then
      return c_bad;
    end if;
    select coalesce(array_agg(e.value), '{}') into v_chosen from jsonb_array_elements_text(p_line -> 'options') e;
  end if;
  if cardinality(v_chosen) <> (select count(distinct u) from unnest(v_chosen) u) then
    return c_bad;
  end if;

  select i.value into v_item
    from jsonb_array_elements(p_menu -> 'categories') c,
         jsonb_array_elements(c.value -> 'items') i
   where i.value ->> 'id' = v_item_id;
  if v_item is null
     or coalesce((v_item ->> 'off')::boolean, false)
     or coalesce((v_item ->> 'dine')::boolean, false) then
    return v_gone;
  end if;

  if v_item ? 'sizes' then
    if v_size_id is null then
      return c_bad;
    end if;
    select s.value into v_size from jsonb_array_elements(v_item -> 'sizes') s where s.value ->> 'id' = v_size_id;
    if v_size is null then
      return v_gone;
    end if;
    v_unit := (v_size ->> 'price')::numeric::int;
  else
    if v_size_id is not null then
      return c_bad;
    end if;
    v_unit := (v_item ->> 'price')::numeric::int;
  end if;

  v_left := v_chosen;
  for v_gid in select e.value from jsonb_array_elements_text(coalesce(v_item -> 'groups', '[]'::jsonb)) e loop
    v_group := p_menu -> 'groups' -> v_gid;
    v_count := 0;
    for v_opt in select e.value from jsonb_array_elements(v_group -> 'options') e loop
      continue when not ((v_opt ->> 'id') = any (v_chosen));
      v_price := case when v_opt ? 'prices' then v_opt -> 'prices' -> v_size_id else v_opt -> 'price' end;
      if coalesce((v_opt ->> 'off')::boolean, false) or v_price is null then
        return v_gone;
      end if;
      v_left  := array_remove(v_left, v_opt ->> 'id');
      v_count := v_count + 1;
      v_unit  := v_unit + (v_price #>> '{}')::numeric::int;
      v_names := v_names || (v_opt -> 'name');
    end loop;
    if v_count < (v_group ->> 'min')::numeric or v_count > (v_group ->> 'max')::numeric then
      return c_bad;
    end if;
  end loop;

  if cardinality(v_left) > 0 then
    -- opcja spoza grup tej pozycji = złe żądanie; opcja, której nie ma już w menu = niedostępne
    if exists (
      select 1 from unnest(v_left) u
      where not exists (
        select 1 from jsonb_each(coalesce(p_menu -> 'groups', '{}'::jsonb)) g,
                      jsonb_array_elements(g.value -> 'options') e
        where e.value ->> 'id' = u)
    ) then
      return v_gone;
    end if;
    return c_bad;
  end if;

  return jsonb_build_object('ok', true, 'line', jsonb_build_object(
    'id', v_item_id, 'name', v_item -> 'name',
    'size', v_size_id, 'size_label', v_size -> 'label',
    'option_ids', to_jsonb(v_chosen), 'options', v_names,
    'qty', v_qty, 'note', v_note, 'unit', v_unit, 'total', v_unit * v_qty));
end;
$$;

-- Ta sama próba wysłana drugi raz. Null = nie ma takiego zamówienia.
create or replace function private.order_replay(
  p_now timestamptz, p_restaurant uuid, p_request_id uuid, p_token text, p_phone text
) returns jsonb
language plpgsql volatile
set search_path = ''
as $$
declare
  r public.orders;
begin
  select * into r from public.orders where restaurant_id = p_restaurant and request_id = p_request_id for update;
  if not found then
    return null;
  end if;
  if r.guest_phone is distinct from p_phone then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;
  if r.token_hash <> private.token_hash(p_token) then
    begin
      update public.orders set token_hash = private.token_hash(p_token) where id = r.id;
    exception when unique_violation then
      return jsonb_build_object('ok', false, 'error', 'invalid');
    end;
  end if;
  return jsonb_build_object('ok', true, 'created', false,
    'order', private.order_view(r, p_now), 'restaurant', private.restaurant_json(p_restaurant));
end;
$$;

create or replace function private.create_order_at(
  p_now timestamptz, p_slug text, p_request_id uuid, p_token text, p_order jsonb
) returns jsonb
language plpgsql volatile
set search_path = ''
as $$
declare
  c_invalid constant jsonb := jsonb_build_object('ok', false, 'error', 'invalid');
  c_closed  constant jsonb := jsonb_build_object('ok', false, 'error', 'closed');
  c_limit   constant jsonb := jsonb_build_object('ok', false, 'error', 'limit');
  x         public.restaurants;
  s         public.settings;
  o         public.order_settings;
  v_row     public.orders;
  v_res     jsonb;
  v_mode    text;
  v_when    text;
  v_payment text;
  v_name    text;
  v_phone   text;
  v_email   text;
  v_comment text;
  v_ref     text;
  v_address jsonb;
  v_day     date;
  v_lead    int;
  v_wanted  timestamptz;
  v_line    jsonb;
  v_lines   jsonb := '[]'::jsonb;
  v_sub     int := 0;
  v_fee     int := 0;
  v_total   int;
  v_number  int;
begin
  -- 1. Restauracja, token, request_id
  x := private.restaurant_by_slug(p_slug);
  if x.id is null then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  select * into s from public.settings where restaurant_id = x.id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_configured');
  end if;
  if p_request_id is null or private.token_hash(p_token) is null or coalesce(jsonb_typeof(p_order), '') <> 'object' then
    return c_invalid;
  end if;

  -- 2. Powtórka
  v_phone := btrim(p_order ->> 'phone');
  v_res := private.order_replay(p_now, x.id, p_request_id, p_token, v_phone);
  if v_res is not null then
    return v_res;
  end if;

  -- 3. Włącznik, tryb, płatność
  v_mode    := p_order ->> 'mode';
  v_payment := p_order ->> 'payment';
  if v_mode is null or v_mode not in ('pickup', 'delivery') then
    return c_invalid;
  end if;
  select * into o from public.order_settings where restaurant_id = x.id;
  if not found or not o.enabled or x.notify_email is null
     or not (case v_mode when 'pickup' then o.pickup else o.delivery end) then
    return jsonb_build_object('ok', false, 'error', 'disabled');
  end if;
  if v_payment is null or v_payment not in ('cash', 'card')
     or not (case v_payment when 'cash' then o.pay_cash else o.pay_card end) then
    return c_invalid;
  end if;

  -- 4. Dane (sprawdzane także w serwerze)
  if not private.json_text(p_order -> 'name', 1, 1000)
     or not private.json_text(p_order -> 'phone', 1, 30)
     or not private.json_opt_text(p_order -> 'email', 1000)
     or not private.json_opt_text(p_order -> 'comment', 2000)
     or not private.json_opt_text(p_order -> 'ref', 30)
     or not private.json_text(p_order -> 'when', 1, 5)
     or not private.json_int(p_order -> 'expected_total', 0, 2147483647)
     or coalesce(jsonb_typeof(p_order -> 'lines'), '') <> 'array' then
    return c_invalid;
  end if;
  v_name    := nullif(btrim(p_order ->> 'name'), '');
  v_email   := nullif(lower(btrim(p_order ->> 'email')), '');
  v_comment := nullif(btrim(p_order ->> 'comment'), '');
  v_ref     := p_order ->> 'ref';
  v_when    := p_order ->> 'when';
  if v_name is null or char_length(v_name) > 80
     or v_phone !~ '^\+[1-9][0-9]{7,14}$'
     or (v_email is not null and (char_length(v_email) > 254
         or v_email !~ '^[a-z0-9._%+''-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$'))
     or char_length(v_comment) > 300
     or (v_ref is not null and v_ref !~ '^[a-z0-9_-]{1,30}$')
     or (v_when <> 'asap' and private.time_to_min(v_when) is null)
     or jsonb_array_length(p_order -> 'lines') not between 1 and 30 then
    return c_invalid;
  end if;

  if v_mode = 'delivery' then
    v_res := p_order -> 'address';
    if coalesce(jsonb_typeof(v_res), '') <> 'object'
       or not private.json_text(v_res -> 'street', 1, 1000)
       or not private.json_text(v_res -> 'city', 1, 1000)
       or not private.json_opt_text(v_res -> 'flat', 1000)
       or not private.json_opt_text(v_res -> 'note', 2000) then
      return c_invalid;
    end if;
    v_address := jsonb_build_object(
      'street', nullif(btrim(v_res ->> 'street'), ''),
      'flat',   nullif(btrim(v_res ->> 'flat'), ''),
      'city',   nullif(btrim(v_res ->> 'city'), ''),
      'note',   nullif(btrim(v_res ->> 'note'), ''));
    if v_address ->> 'street' is null or char_length(v_address ->> 'street') > 120
       or v_address ->> 'city' is null or char_length(v_address ->> 'city') > 60
       or char_length(v_address ->> 'flat') > 20
       or char_length(v_address ->> 'note') > 200 then
      return c_invalid;
    end if;
  end if;

  -- 5. Godzina
  v_day := (p_now at time zone s.timezone)::date;
  if v_when = 'asap' then
    if not private.order_open(x.id, p_now) then
      return c_closed;
    end if;
  else
    v_lead := case v_mode when 'pickup' then o.prep_min else o.delivery_min end;
    -- 10 minut zapasu na wypełnianie formularza (tylko w obrębie tego samego dnia)
    if not private.order_hours_now(x.id, p_now)
       or not (v_when = any (private.order_times(x.id, v_lead, p_now))
               or (((p_now - interval '10 minutes') at time zone s.timezone)::date = v_day
                   and v_when = any (private.order_times(x.id, v_lead, p_now - interval '10 minutes')))) then
      return c_closed;
    end if;
    v_wanted := (v_day::timestamp + make_interval(mins => private.time_to_min(v_when))) at time zone s.timezone;
  end if;

  -- 6. Pozycje
  for v_line in select e.value from jsonb_array_elements(p_order -> 'lines') with ordinality e order by e.ordinality loop
    v_res := private.price_line(o.menu, v_line);
    if not (v_res ->> 'ok')::boolean then
      return v_res;
    end if;
    v_lines := v_lines || jsonb_build_array(v_res -> 'line');
    v_sub   := v_sub + (v_res -> 'line' ->> 'total')::int;
  end loop;

  -- 7. Sumy
  if v_mode = 'delivery' then
    if v_sub < o.delivery_min_total then
      return jsonb_build_object('ok', false, 'error', 'min_total', 'min_total', o.delivery_min_total);
    end if;
    v_fee := o.delivery_fee;
  end if;
  v_total := v_sub + v_fee;
  if v_total <> (p_order ->> 'expected_total')::numeric then
    return jsonb_build_object('ok', false, 'error', 'price_changed', 'total', v_total);
  end if;
  if v_total > o.max_total then
    return c_limit;
  end if;

  -- 8. Blokada na restaurację: limity i numeracja bez wyścigów
  perform pg_advisory_xact_lock(hashtextextended('orders:' || x.id::text, 0));
  v_res := private.order_replay(p_now, x.id, p_request_id, p_token, v_phone);
  if v_res is not null then
    return v_res;
  end if;

  if (select count(*) from public.orders r
       where r.restaurant_id = x.id and r.created_at > p_now - interval '3 hours'
         and r.status in ('new', 'accepted', 'ready', 'on_the_way')
         and (r.guest_phone = v_phone or r.guest_email = v_email)) >= o.max_active_per_phone
     or (select count(*) from public.orders r
          where r.restaurant_id = x.id and r.created_at > p_now - interval '1 hour') >= o.max_per_hour then
    return c_limit;
  end if;

  select coalesce(max(r.number), 0) + 1 into v_number from public.orders r where r.restaurant_id = x.id and r.day = v_day;

  begin
    insert into public.orders
      (restaurant_id, request_id, day, number, mode, payment, wanted_at, lines, subtotal, delivery_fee, total,
       guest_name, guest_phone, guest_email, address, comment, ref, token_hash, created_at)
    values
      (x.id, p_request_id, v_day, v_number, v_mode, v_payment, v_wanted, v_lines, v_sub, v_fee, v_total,
       v_name, v_phone, v_email, v_address, v_comment, v_ref, private.token_hash(p_token), p_now)
    returning * into v_row;
  exception when unique_violation then
    return c_invalid;   -- token użyty już przy innym zamówieniu
  end;

  return jsonb_build_object('ok', true, 'created', true,
    'order', private.order_view(v_row, p_now), 'restaurant', private.restaurant_json(x.id));
end;
$$;

create or replace function public.create_order(p_slug text, p_request_id uuid, p_token text, p_order jsonb)
returns jsonb
language sql volatile
security definer
set search_path = ''
as $$
  select private.create_order_at(now(), p_slug, p_request_id, p_token, p_order);
$$;


-- ---------------------------------------------------------------------
-- Gość z linkiem
-- ---------------------------------------------------------------------
create or replace function public.get_order_by_token(p_token text)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  r public.orders;
begin
  select * into r from public.orders where token_hash = private.token_hash(p_token);
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'order', private.order_view(r, now()),
    'restaurant', private.restaurant_json(r.restaurant_id));
end;
$$;

-- Tylko „new”. Drugie anulowanie tego samego zamówienia też jest ok.
create or replace function public.cancel_order_by_token(p_token text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r public.orders;
begin
  select * into r from public.orders where token_hash = private.token_hash(p_token) for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status = 'new' then
    update public.orders set status = 'cancelled', cancelled_at = now() where id = r.id returning * into r;
  elsif r.status <> 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'too_late');
  end if;
  return jsonb_build_object('ok', true, 'order', private.order_view(r, now()),
    'restaurant', private.restaurant_json(r.restaurant_id));
end;
$$;


-- ---------------------------------------------------------------------
-- Powiadomienia (wyłącznie serwer strony)
-- ---------------------------------------------------------------------
create or replace function public.claim_order_notice(p_slug text, p_token text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x public.restaurants;
  r public.orders;
begin
  x := private.restaurant_by_slug(p_slug);
  select * into r from public.orders
   where token_hash = private.token_hash(p_token) and restaurant_id = x.id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status <> 'new' or r.notice_sent_at is not null
     or (r.notice_claimed_at is not null and r.notice_claimed_at > now() - interval '1 minute') then
    return jsonb_build_object('ok', false, 'error', 'already_sent');
  end if;
  update public.orders set notice_claimed_at = now() where id = r.id returning * into r;
  return jsonb_build_object('ok', true, 'order', private.order_full(r, now()),
    'restaurant', private.restaurant_json(x.id), 'notify_email', x.notify_email);
end;
$$;

create or replace function public.claim_order_cancel(p_slug text, p_token text)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x         public.restaurants;
  r         public.orders;
  v_claimed boolean := false;
begin
  x := private.restaurant_by_slug(p_slug);
  select * into r from public.orders
   where token_hash = private.token_hash(p_token) and restaurant_id = x.id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if r.status = 'new' then
    update public.orders set status = 'cancelled', cancelled_at = now() where id = r.id returning * into r;
  elsif r.status <> 'cancelled' then
    return jsonb_build_object('ok', false, 'error', 'too_late');
  end if;
  if r.cancel_notice_at is null then
    update public.orders set cancel_notice_at = now() where id = r.id returning * into r;
    v_claimed := true;
  end if;
  return jsonb_build_object('ok', true, 'claimed', v_claimed, 'order', private.order_view(r, now()),
    'restaurant', private.restaurant_json(x.id), 'notify_email', x.notify_email);
end;
$$;

-- p_sent = false zwalnia blokadę, żeby dało się wysłać ponownie.
create or replace function public.report_order_notice(p_slug text, p_token text, p_kind text, p_sent boolean)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x public.restaurants;
begin
  x := private.restaurant_by_slug(p_slug);
  if p_kind = 'new' then
    update public.orders
       set notice_sent_at    = case when p_sent then now() end,
           notice_claimed_at = case when p_sent then notice_claimed_at end
     where token_hash = private.token_hash(p_token) and restaurant_id = x.id and notice_sent_at is null;
  elsif p_kind = 'cancelled' and p_sent is false then
    update public.orders set cancel_notice_at = null
     where token_hash = private.token_hash(p_token) and restaurant_id = x.id;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;


-- ---------------------------------------------------------------------
-- Panel obsługi
-- ---------------------------------------------------------------------
create or replace function public.staff_orders(p_slug text, p_date date default null)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  x     public.restaurants;
  v_day date;
begin
  x := private.require_staff(p_slug);
  v_day := coalesce(p_date, (now() at time zone private.order_tz(x.id))::date);
  return coalesce((
    select jsonb_agg(private.order_full(r, now()) order by r.number desc)
    from public.orders r
    where r.restaurant_id = x.id and r.day = v_day
  ), '[]'::jsonb);
end;
$$;

-- Błędy: invalid · not_found (także cudze zamówienie) · conflict (+status)
create or replace function public.staff_set_order_status(
  p_id uuid, p_status text, p_eta_min int default null, p_reason text default null
) returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  r      public.orders;
  o      public.order_settings;
  v_eta  timestamptz;
begin
  if auth.uid() is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  p_reason := nullif(btrim(p_reason), '');
  if p_status is null or p_status not in ('accepted', 'rejected', 'ready', 'on_the_way', 'done')
     or p_eta_min not between 5 and 240
     or char_length(p_reason) > 200 then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  select * into r from public.orders q
   where q.id = p_id
     and exists (select 1 from public.staff st where st.user_id = auth.uid() and st.restaurant_id = q.restaurant_id)
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;

  if r.status = p_status then
    if p_status = 'accepted' and p_eta_min is not null then
      update public.orders set eta_at = now() + make_interval(mins => p_eta_min), changed_by = auth.uid()
       where id = r.id returning * into r;
    end if;
    return jsonb_build_object('ok', true, 'order', private.order_full(r, now()));
  end if;

  if not (case r.status
           when 'new'        then p_status in ('accepted', 'rejected')
           when 'accepted'   then p_status in ('ready', 'done', 'rejected') or (p_status = 'on_the_way' and r.mode = 'delivery')
           when 'ready'      then p_status = 'done' or (p_status = 'on_the_way' and r.mode = 'delivery')
           when 'on_the_way' then p_status = 'done'
           else false
         end) then
    return jsonb_build_object('ok', false, 'error', 'conflict', 'status', r.status);
  end if;

  v_eta := r.eta_at;
  if p_status = 'accepted' then
    select * into o from public.order_settings where restaurant_id = r.restaurant_id;
    v_eta := case
      when p_eta_min is not null then now() + make_interval(mins => p_eta_min)
      else coalesce(r.wanted_at, now() + make_interval(mins =>
             coalesce(case r.mode when 'delivery' then o.delivery_min else o.prep_min end, 30)))
    end;
  end if;

  update public.orders
     set status        = p_status,
         eta_at        = v_eta,
         accepted_at   = case when p_status = 'accepted' then now() else accepted_at end,
         finished_at   = case when p_status in ('done', 'rejected') then now() else finished_at end,
         reject_reason = case when p_status = 'rejected' then p_reason else reject_reason end,
         changed_by    = auth.uid()
   where id = r.id
  returning * into r;

  return jsonb_build_object('ok', true, 'order', private.order_full(r, now()));
end;
$$;


-- ---------------------------------------------------------------------
-- Porządki: zamknięcie wczorajszych i kasowanie po retention_days (RODO)
-- ---------------------------------------------------------------------
create or replace function private.purge_old_orders()
returns int
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  update public.orders r
     set status        = case when r.status = 'new' then 'rejected' else 'done' end,
         reject_reason = case when r.status = 'new' then 'Restauracja nie potwierdziła zamówienia' else r.reject_reason end,
         finished_at   = now()
   where r.status in ('new', 'accepted', 'ready', 'on_the_way')
     and r.day < (now() at time zone private.order_tz(r.restaurant_id))::date;

  delete from public.orders r
   where r.created_at < now() - make_interval(days => coalesce(
           (select o.retention_days from public.order_settings o where o.restaurant_id = r.restaurant_id), 14));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('rsaas-purge-orders', '23 3 * * *', 'select private.purge_old_orders()');
  else
    raise notice 'pg_cron niedostępny — porządki w zamówieniach tylko ręcznie: select private.purge_old_orders();';
  end if;
end;
$$;


-- ---------------------------------------------------------------------
-- Uprawnienia
-- ---------------------------------------------------------------------
revoke all on all functions in schema private from public, anon, authenticated;

do $$
declare
  f text;
begin
  -- gość (klucz publishable)
  foreach f in array array[
    'get_order_config(text)', 'get_order_by_token(text)', 'cancel_order_by_token(text)'
  ] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;

  -- tylko funkcje Cloudflare Pages strony (klucz secret)
  foreach f in array array[
    'create_order(text, uuid, text, jsonb)', 'claim_order_notice(text, text)', 'claim_order_cancel(text, text)',
    'report_order_notice(text, text, text, boolean)'
  ] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to service_role';
  end loop;

  -- obsługa (zalogowana; każda funkcja sama sprawdza restaurację)
  foreach f in array array[
    'staff_orders(text, date)', 'staff_set_order_status(uuid, text, int, text)'
  ] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end;
$$;

notify pgrst, 'reload schema';
