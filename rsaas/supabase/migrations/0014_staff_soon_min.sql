-- =====================================================================
-- RSaaS — migracja 0014: próg żółtego stolika (soon_min) zmienia też obsługa, nie tylko właściciel
-- Osobna, wąska funkcja: reszta ustawień zostaje za require_owner w staff_update_settings.
-- Wymaga 0013, nie zależy od 0012. Można uruchomić drugi raz.
-- =====================================================================

begin;

create or replace function public.staff_set_soon_min(p_slug text, p_minutes int)
returns jsonb
language plpgsql volatile
security definer
set search_path = ''
as $$
declare
  x public.restaurants;
begin
  x := private.require_staff(p_slug);
  if p_minutes is null or p_minutes not between 15 and 240 then
    return jsonb_build_object('ok', false, 'error', 'invalid',
      'message', 'Ile minut przed rezerwacją: od 15 do 240.', 'field', 'soon_min');
  end if;
  update public.settings set soon_min = p_minutes where restaurant_id = x.id;
  return jsonb_build_object('ok', true, 'settings', jsonb_build_object('soon_min', p_minutes));
end;
$$;

revoke all on function public.staff_set_soon_min(text, int) from public, anon, authenticated;
grant execute on function public.staff_set_soon_min(text, int) to authenticated;

commit;
