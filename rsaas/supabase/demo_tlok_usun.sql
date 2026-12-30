-- RSaaS — usuwa SZTUCZNY TŁOK wgrany przez demo_tlok.sql i demo_tlok_dni.sql. Prawdziwych rezerwacji nie rusza.
-- Rozpoznaje demo po request_id 'de300000-…', numerach +48 999 … i blokadzie „Wigilia (demo)”.
-- Supabase → SQL Editor → Run.

begin;

delete from public.reservations r using public.restaurants x
 where x.id = r.restaurant_id and x.slug = 'alticcio' and r.request_id::text like 'de300000-%';

delete from public.inquiries q using public.restaurants x
 where x.id = q.restaurant_id and x.slug = 'alticcio' and q.request_id::text like 'de300000-%';

-- goście demo razem z historią wizyt (guest_visits kasuje się kaskadowo)
delete from public.guests g using public.restaurants x
 where x.id = g.restaurant_id and x.slug = 'alticcio' and g.phone like '+48999%';

delete from public.waitlist w using public.restaurants x
 where x.id = w.restaurant_id and x.slug = 'alticcio' and w.guest_phone like '+48999%';

delete from public.closures c using public.restaurants x
 where x.id = c.restaurant_id and x.slug = 'alticcio' and c.reason = 'Wigilia (demo)';

commit;

select 'Demo usunięte' as wynik;
