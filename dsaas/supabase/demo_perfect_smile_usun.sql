-- DSaaS — usuwa SZTUCZNY TŁOK wgrany przez demo_perfect_smile.sql. Prawdziwych danych nie rusza.
-- Rozpoznaje demo po request_id 'de500000-…' i numerach +48 999 … gabinetu perfect-smile.
-- Supabase → SQL Editor → Run.

begin;

delete from public.appointment_requests r using public.clinics x
 where x.id = r.clinic_id and x.slug = 'perfect-smile' and r.request_id::text like 'de500000-%';

-- pacjenci demo razem z tokenami wypisu (mail_tokens kasuje się kaskadowo)
delete from public.patients p using public.clinics x
 where x.id = p.clinic_id and x.slug = 'perfect-smile' and p.phone like '+48999%';

commit;

select 'Demo usunięte' as wynik;
