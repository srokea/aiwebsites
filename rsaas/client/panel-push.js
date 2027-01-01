// Panel obsługi: powiadomienia push na tym telefonie (przycisk włącz / wyłącz, stan per urządzenie).
// Wszystko, co z bazą lub serwerem, idzie przez `api` (panel-api.js). Tu tylko przeglądarka i ekran.
// Bez kluczy VAPID na serwerze (api.pushConfig → enabled: false) pasek w ogóle się nie pokazuje.
import { h } from './dom.js';

/** Co potrafi to urządzenie. Na iPhonie `PushManager` jest dopiero po dodaniu panelu do ekranu początkowego (iOS 16.4+). */
export function pushEnvironment(w = globalThis) {
  const nav = w.navigator ?? {};
  const ua = String(nav.userAgent ?? '');
  const ios = /iPad|iPhone|iPod/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const standalone = nav.standalone === true || Boolean(w.matchMedia?.('(display-mode: standalone)')?.matches);
  const push = Boolean(nav.serviceWorker && 'PushManager' in w && 'Notification' in w);
  return { ios, standalone, push };
}

export function urlBase64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const toB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Subskrypcja tego urządzenia (albo null), bez rejestrowania service workera na siłę. */
export async function currentSubscription() {
  try {
    if (!navigator.serviceWorker) return null;
    const reg = await navigator.serviceWorker.getRegistration('./');
    return (await reg?.pushManager?.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

function subscriptionFields(sub) {
  const json = sub.toJSON();
  return { endpoint: json.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth, userAgent: navigator.userAgent };
}

/**
 * Pasek „Powiadomienia”. Zwraca { node, dispose }. node jest ukryty, dopóki nie wiadomo, czy funkcja jest włączona i dostępna.
 */
export function mountPushBar(api) {
  const node = h('section', { class: 'pn-push', hidden: true, 'aria-label': 'Powiadomienia na telefon' });
  const env = pushEnvironment();
  let disposed = false;
  let publicKey = null;
  let demo = false;          // panel próbny: przyciski działają, ale nic nie włączają
  let reg = null;

  function show(children) {
    if (disposed) return;
    node.hidden = false;
    node.replaceChildren(...[].concat(children).filter(Boolean));
  }

  const status = (text) => h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite', text });

  function drawOff(message) {
    const btn = h('button', { type: 'button', class: 'pn-btn', text: 'Włącz powiadomienia na tym telefonie', onclick: () => enable(btn) });
    show([h('p', { class: 'pn-push-text', text: 'Dostawaj na telefon wiadomość o nowej rezerwacji i nowym zapytaniu.' }), btn, message ? status(message) : null]);
  }

  function drawOn(message) {
    const btn = h('button', { type: 'button', class: 'pn-link', text: 'Wyłącz', onclick: () => disable(btn) });
    show([h('p', { class: 'pn-push-text', text: 'Powiadomienia na tym telefonie: włączone.' }), btn, message ? status(message) : null]);
  }

  function drawBlocked() {
    show(h('p', { class: 'pn-push-text', text: 'Powiadomienia są zablokowane dla tej strony. Odblokuj je w ustawieniach przeglądarki albo telefonu, potem odśwież panel.' }));
  }

  function drawIos(oldIos) {
    show(h('details', { class: 'pn-push-ios' }, [
      h('summary', { text: 'Powiadomienia na iPhonie: jak włączyć' }),
      h('p', { text: oldIos
        ? 'Ta wersja iOS nie obsługuje powiadomień z aplikacji z ekranu początkowego. Potrzebny jest iOS 16.4 lub nowszy.'
        : 'W Safari stuknij „Udostępnij”, potem „Dodaj do ekranu początkowego”. Otwórz panel z nowej ikony na ekranie i włącz powiadomienia tutaj. Potrzebny jest iOS 16.4 lub nowszy.' }),
    ]));
  }

  async function ensureRegistration() {
    if (reg) return reg;
    reg = await navigator.serviceWorker.register(new URL('sw.js', location.href).href, { scope: new URL('./', location.href).pathname });
    await navigator.serviceWorker.ready;
    return reg;
  }

  async function enable(btn) {
    if (demo) { drawOn(); return; }
    btn.disabled = true;
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        if (permission === 'denied') drawBlocked(); else drawOff('Powiadomienia nie zostały włączone.');
        return;
      }
      const r = await ensureRegistration();
      const sub = (await r.pushManager.getSubscription())
        ?? await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) });
      const res = await api.pushSubscribe(subscriptionFields(sub));
      if (!res?.ok) {
        await sub.unsubscribe().catch(() => {});
        drawOff('Nie udało się włączyć powiadomień. Spróbuj ponownie.');
        return;
      }
      drawOn();
    } catch (err) {
      console.error('Panel: włączanie powiadomień', err);
      drawOff('Nie udało się włączyć powiadomień. Spróbuj ponownie.');
    }
  }

  async function disable(btn) {
    if (demo) { drawOff(); return; }
    btn.disabled = true;
    try {
      const sub = await currentSubscription();
      if (sub) {
        await api.pushUnsubscribe(sub.endpoint);
        await sub.unsubscribe();
      }
      drawOff();
    } catch (err) {
      console.error('Panel: wyłączanie powiadomień', err);
      drawOn('Nie udało się wyłączyć powiadomień. Spróbuj ponownie.');
    }
  }

  async function init() {
    const cfg = await api.pushConfig();
    if (!disposed && cfg?.demo) { demo = true; drawOff(); return; }
    if (disposed || !cfg?.enabled || !cfg.publicKey) return;   // funkcja wyłączona na serwerze: nic nie pokazujemy
    publicKey = cfg.publicKey;

    if (!env.push) {
      // iPhone poza trybem aplikacji nie ma PushManager. Inne przeglądarki bez push: bez komunikatu.
      if (env.ios) drawIos(env.standalone);
      return;
    }
    if (Notification.permission === 'denied') { drawBlocked(); return; }

    const sub = await currentSubscription();
    if (!sub || Notification.permission !== 'granted') { drawOff(); return; }

    // Subskrypcja z innym kluczem serwera (po zmianie pary VAPID) jest martwa — zaczynamy od nowa.
    const have = sub.options?.applicationServerKey ? toB64u(sub.options.applicationServerKey) : null;
    if (have && have !== publicKey) {
      await sub.unsubscribe().catch(() => {});
      drawOff();
      return;
    }
    reg = await navigator.serviceWorker.getRegistration('./');
    // Ciche odświeżenie w bazie: po wylogowaniu, po usunięciu subskrypcji przez serwer (410) albo po zmianie konta na tym telefonie.
    try {
      const res = await api.pushSubscribe(subscriptionFields(sub));
      if (res?.ok === false && res.error === 'invalid') { await sub.unsubscribe().catch(() => {}); drawOff(); return; }
    } catch (err) {
      console.error('Panel: odświeżenie subskrypcji', err);
    }
    drawOn();
  }

  init().catch((err) => console.error('Panel: powiadomienia', err));

  return { node, dispose: () => { disposed = true; } };
}
