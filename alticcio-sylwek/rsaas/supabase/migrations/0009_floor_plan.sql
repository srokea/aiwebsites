-- =====================================================================
-- RSaaS — 0009: plan sali z góry (grudzień 2026)
--
--   · public.dining_tables dostaje pozycję na planie (pos_x, pos_y — procent szerokości i wysokości sali, 0–100),
--     kształt (round / square / rect) i obrót (0–359 stopni). Brak pozycji (null) = panel układa stolik sam w siatce.
--   · public.staff_set_table_layout(slug, układ) — zapis pozycji, kształtu i obrotu wielu stolików naraz (jedna transakcja:
--     albo wszystkie zmiany, albo żadna). Tak jak reszta stolików: tylko owner tej restauracji.
--   · public.staff_config zwraca nowe pola stolików (panel rysuje z nich plan).
-- Po kolei po 0008. Idempotentne.
-- =====================================================================

alter table public.dining_tables add column if not exists pos_x    numeric(5, 2) check (pos_x between 0 and 100);
alter table public.dining_tables add column if not exists pos_y    numeric(5, 2) check (pos_y between 0 and 100);
alter table public.dining_tables add column if not exists shape    text not null default 'square' check (shape in ('round', 'square', 'rect'));
alter table public.dining_tables add column if not exists rotation smallint not null default 0 check (rotation between 0 and 359);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'dining_tables_pos_both_or_none' and conrelid = 'public.dining_tables'::regclass) then
    alter table public.dining_tables
      add constraint dining_tables_pos_both_or_none check ((pos_x is null) = (pos_y is null));
  end if;
end;
$$;

comment on column public.dining_tables.pos_x is 'Środek stolika na planie sali: % szerokości (0–100). Null = bez pozycji, panel układa w siatce.';
comment on column public.dining_tables.pos_y is 'Środek stolika na planie sali: % wysokości (0–100). Null razem z pos_x.';
comment on column public.dining_tables.shape is 'Kształt na planie: round | square | rect.';
comment on column public.dining_tables.rotation is 'Obrót na planie w stopniach, 0–359 (panel daje co 45).';


-- ---------------------------------------------------------------------
-- Zapis układu. p_layout = [{ "id": 3, "x": 12.5, "y": 40, "shape": "round", "rotation": 45 }, …]
--   · id: stolik tej restauracji (cudzy albo nieistniejący = not_found, nic nie zapisujemy),
--   · x i y: podane razem (liczby 0–100 albo oba null = „bez pozycji”); brak obu kluczy = bez zmiany pozycji,
--   · shape, rotation: brak klucza = bez zmiany.
-- Odpowiedź: { ok: true, tables: [{ id, pos_x, pos_y, shape, rotation }] } albo { ok: false, error, message }.
-- ---------------------------------------------------------------------
create or replace function public.staff_set_table_layout(p_slug text, p_layout jsonb)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x        public.restaurants;
  e        jsonb;
  v_ids    int[] := '{}';
  v_id     int;
  v_n      numeric;
  v_xx     numeric;
  v_yy     numeric;
  v_shape  text;
  v_rot    int;
  v_msg    text;
  v_code   text;
  v_detail text;
begin
  x := private.require_owner(p_slug);
  perform pg_advisory_xact_lock(hashtextextended('settings:' || x.id::text, 0));

  begin
    if p_layout is null or jsonb_typeof(p_layout) <> 'array' or jsonb_array_length(p_layout) not between 1 and 60 then
      perform private.refuse('invalid', 'Układ sali: lista od 1 do 60 stolików.', jsonb_build_object('field', 'layout'));
    end if;

    -- 1. walidacja całości, zanim cokolwiek zapiszemy
    for e in select * from jsonb_array_elements(p_layout) loop
      if jsonb_typeof(e) <> 'object' or jsonb_typeof(e->'id') is distinct from 'number' then
        perform private.refuse('invalid', 'Układ sali: każdy stolik ma mieć numer (id).', jsonb_build_object('field', 'layout'));
      end if;
      v_n := (e->>'id')::numeric;
      if v_n <> trunc(v_n) or v_n not between 1 and 32767 then
        perform private.refuse('invalid', 'Układ sali: zły numer stolika.', jsonb_build_object('field', 'layout'));
      end if;
      v_id := v_n::int;
      if v_id = any (v_ids) then
        perform private.refuse('invalid', 'Układ sali: ten sam stolik podany dwa razy.', jsonb_build_object('field', 'layout'));
      end if;
      v_ids := v_ids || v_id;
      if not exists (select 1 from public.dining_tables t where t.id = v_id and t.restaurant_id = x.id) then
        perform private.refuse('not_found', 'Nie ma takiego stolika.', jsonb_build_object('field', 'layout'));
      end if;

      if (e ? 'x') or (e ? 'y') then
        if not ((e ? 'x') and (e ? 'y')) then
          perform private.refuse('invalid', 'Pozycja stolika: podaj poziomo i pionowo albo żadnej.', jsonb_build_object('field', 'layout'));
        end if;
        if jsonb_typeof(e->'x') = 'null' and jsonb_typeof(e->'y') = 'null' then
          null;  -- bez pozycji
        elsif jsonb_typeof(e->'x') = 'number' and jsonb_typeof(e->'y') = 'number'
              and (e->>'x')::numeric between 0 and 100 and (e->>'y')::numeric between 0 and 100 then
          null;
        else
          perform private.refuse('invalid', 'Pozycja stolika: liczby od 0 do 100 (procent sali).', jsonb_build_object('field', 'layout'));
        end if;
      end if;

      if e ? 'shape' and (jsonb_typeof(e->'shape') <> 'string' or (e->>'shape') not in ('round', 'square', 'rect')) then
        perform private.refuse('invalid', 'Kształt stolika: okrągły, kwadratowy albo prostokątny.', jsonb_build_object('field', 'layout'));
      end if;

      if e ? 'rotation' then
        if jsonb_typeof(e->'rotation') <> 'number' then
          perform private.refuse('invalid', 'Obrót stolika: liczba od 0 do 359 stopni.', jsonb_build_object('field', 'layout'));
        end if;
        v_n := (e->>'rotation')::numeric;
        if v_n <> trunc(v_n) or v_n not between 0 and 359 then
          perform private.refuse('invalid', 'Obrót stolika: liczba całkowita od 0 do 359 stopni.', jsonb_build_object('field', 'layout'));
        end if;
      end if;
    end loop;

    -- 2. zapis
    for e in select * from jsonb_array_elements(p_layout) loop
      v_id := (e->>'id')::int;
      if e ? 'x' then
        v_xx := case when jsonb_typeof(e->'x') = 'null' then null else round((e->>'x')::numeric, 2) end;
        v_yy := case when jsonb_typeof(e->'y') = 'null' then null else round((e->>'y')::numeric, 2) end;
        update public.dining_tables set pos_x = v_xx, pos_y = v_yy where id = v_id and restaurant_id = x.id;
      end if;
      if e ? 'shape' then
        v_shape := e->>'shape';
        update public.dining_tables set shape = v_shape where id = v_id and restaurant_id = x.id;
      end if;
      if e ? 'rotation' then
        v_rot := (e->>'rotation')::int;
        update public.dining_tables set rotation = v_rot where id = v_id and restaurant_id = x.id;
      end if;
    end loop;

    return jsonb_build_object('ok', true, 'tables', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'pos_x', t.pos_x, 'pos_y', t.pos_y, 'shape', t.shape, 'rotation', t.rotation)
                       order by t.sort, t.id)
      from public.dining_tables t where t.restaurant_id = x.id
    ), '[]'::jsonb));
  exception
    when sqlstate 'RS422' then
      get stacked diagnostics v_msg = message_text, v_code = pg_exception_hint, v_detail = pg_exception_detail;
      return private.refusal_json(v_code, v_msg, v_detail);
  end;
end;
$$;


-- ---------------------------------------------------------------------
-- Panel na starcie: jak w 0007 + pozycja, kształt i obrót stolików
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
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'label', t.label, 'seats', t.seats,
               'pos_x', t.pos_x, 'pos_y', t.pos_y, 'shape', t.shape, 'rotation', t.rotation) order by t.sort, t.id)
      from public.dining_tables t where t.restaurant_id = x.id and t.active
    ), '[]'::jsonb)
  );
end;
$$;


-- =====================================================================
-- Uprawnienia (jak w 0007)
-- =====================================================================
revoke all on function public.staff_set_table_layout(text, jsonb) from public, anon, authenticated;
revoke all on function public.staff_config(text) from public, anon, authenticated;

grant execute on function public.staff_set_table_layout(text, jsonb) to authenticated;
grant execute on function public.staff_config(text) to authenticated;
