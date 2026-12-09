// Publiczna konfiguracja DSaaS dla tej strony. Te wartości są jawne z założenia:
// klucz publishable ma dostęp tylko do tego, na co pozwalają RLS i granty z
// dsaas/supabase/migrations/0001_init.sql (formularz nie czyta bazy wcale). Sekretów tu NIE wpisujemy —
// te żyją w zmiennych środowiskowych Cloudflare Pages (patrz dsaas/README.md).
//
// Wspólny kod (dsaas/client/, w dist/js/dsaas/) importuje ten plik jako '../config.js'.
// Strona główna importuje go jako './js/config.js'.
//
// Slug gabinetu w bazie DSaaS. Musi być równy CLINIC_SLUG w zmiennych Cloudflare Pages.
export const CLINIC_SLUG = 'perfect-smile';

export const SUPABASE_URL = 'https://nvsizkzinpewrzywtsiu.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Z1Ut60Z1aJIoh3SRZ8IjMg_f3BFhk_m';

// Klucz witryny widgetu Turnstile „Perfect Smile” (prawdziwy, publiczny z założenia; sekret jest tylko w Cloudflare).
// Hostnames widgetu: domena strony (po podpięciu domeny usunąć <projekt>.pages.dev). Na localhost widget
// kończy błędem 110200 — do prób lokalnych można tymczasowo wpisać testowy klucz 1x00000000000000000000AA.
export const TURNSTILE_SITE_KEY = '0x4AAAAAAGYZUvamJpuSYOwr';

// Kody muszą być równe `locations.code` w bazie (dsaas/supabase/new_clinic.sql).
export const LOCATIONS = [
  { code: 'lok-1', name: 'ul. Nehrebeckiego 8', phone: '727 535 444', phoneHref: 'tel:+48727535444' },
  { code: 'lok-2', name: 'ul. Budryka 2/1B', phone: '575 535 444', phoneHref: 'tel:+48575535444' },
];

// Zgoda na prośbę o opinię: wyłączona, dopóki nie ma strony /opinia/ z linkami do obu wizytówek Google.
export const REVIEW_CONSENT = false;
