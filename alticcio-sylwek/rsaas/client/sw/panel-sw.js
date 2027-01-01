// RSaaS. Service worker panelu obsługi: WYŁĄCZNIE powiadomienia push i kliknięcie w nie.
// Celowo bez cache'owania i bez obsługi `fetch`: dane gości i rezerwacji nie trafiają do pamięci przeglądarki
// i nie ma trybu offline. Panel działa tylko online, jak dotąd.
//
// build.sh strony kopiuje ten plik do dist/panel/sw.js (zakres /panel/). Treść push ustala serwer
// (rsaas/server/push-messages.js): { title, body, url } — bez danych gościa.

const SCOPE = self.registration.scope; // np. https://alticcio.pl/panel/
const SCOPE_URL = new URL(SCOPE);

self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()); });

self.addEventListener('push', (event) => {
  // Przeglądarki (iOS zwłaszcza) wymagają pokazania powiadomienia po każdym pushu — także przy pustej lub zepsutej treści.
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = {}; }
  const title = typeof msg.title === 'string' && msg.title ? msg.title.slice(0, 120) : 'Panel rezerwacji';
  const body = typeof msg.body === 'string' ? msg.body.slice(0, 300) : 'Jest coś nowego w panelu.';
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: new URL('icon-192.png', SCOPE).href,
    data: { url: typeof msg.url === 'string' ? msg.url : SCOPE },
  }));
});

// Adres z powiadomienia musi leżeć w zakresie panelu (ta sama strona, /panel/…); inaczej otwieramy sam panel.
function safeTarget(raw) {
  try {
    const u = new URL(raw, SCOPE);
    if (u.origin === SCOPE_URL.origin && u.pathname.startsWith(SCOPE_URL.pathname)) return u;
  } catch { /* zły adres */ }
  return new URL(SCOPE);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = safeTarget(event.notification.data?.url);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((w) => w.url.startsWith(SCOPE));
    if (open) {
      // Otwarty panel: przełączamy zakładkę wiadomością (sama zmiana #hash nie przeładowuje widoku).
      await open.focus();
      const params = new URLSearchParams(target.hash.replace(/^#/, ''));
      open.postMessage({ type: 'rsaas-open', tab: params.get('widok') || 'dzien', date: params.get('dzien') || null });
    } else {
      await self.clients.openWindow(target.href);
    }
  })());
});
