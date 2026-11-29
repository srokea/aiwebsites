// DSaaS. Strona wypisu /wypis/#token: jeden przycisk i POST /api/unsubscribe
// (nie GET, bo skanery linków w skrzynkach otwierają adresy same). Token tylko z location.hash.
// Teksty bezosobowo. Klasy: dr-unsub (kontener), dr-unsub-title, dr-unsub-text, dr-submit (przycisk), dr-status.

import { h } from '../../rsaas/client/dom.js';
import { postJson } from './request.js';

const TOKEN_RE = /^[0-9a-f]{64}$/;

/** „#abc…” → token albo null, gdy kształt jest zły. */
export function tokenFromHash(hash) {
  const raw = typeof hash === 'string' ? hash.replace(/^#/, '') : '';
  return TOKEN_RE.test(raw) ? raw : null;
}

export function mountUnsubscribe(root) {
  const token = tokenFromHash(location.hash);
  const title = h('h1', { class: 'dr-unsub-title', tabindex: '-1', text: 'Wypisanie z przypomnień' });
  const status = h('p', { class: 'dr-status', role: 'status', 'aria-live': 'polite' });

  if (!token) {
    root.replaceChildren(h('div', { class: 'dr-unsub' }, [
      title,
      h('p', { class: 'dr-unsub-text', text: 'Link jest niepełny. Proszę otworzyć go ponownie z wiadomości e-mail, w całości.' }),
    ]));
    return;
  }

  const button = h('button', { type: 'button', class: 'dr-submit', text: 'Wypisz mnie' });
  let busy = false;

  button.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    button.setAttribute('aria-disabled', 'true');
    status.classList.remove('is-alert');
    status.textContent = 'Wypisywanie…';
    const res = await postJson('/api/unsubscribe', { token });
    busy = false;
    button.removeAttribute('aria-disabled');

    if (res?.ok) {
      const intro = res.already ? 'Adres jest już wypisany.' : 'Adres został wypisany.';
      const verb = res.already ? 'są wysyłane' : 'będą już wysyłane';
      root.replaceChildren(h('div', { class: 'dr-unsub' }, [
        title,
        h('p', { class: 'dr-unsub-text', role: 'status', text: `${intro} Przypomnienia o przeglądzie ani prośby o opinię nie ${verb}. Wiadomości o umówionych wizytach nadal przychodzą.` }),
      ]));
      title.focus();
      return;
    }
    status.classList.add('is-alert');
    status.textContent = {
      not_found: 'Link jest nieaktualny albo wygasł. Wypisu można dokonać telefonicznie w gabinecie.',
      invalid: 'Link jest niepełny. Proszę otworzyć go ponownie z wiadomości e-mail.',
      network: 'Brak połączenia. Proszę spróbować ponownie.',
    }[res?.error] ?? 'Coś poszło nie tak po naszej stronie. Proszę spróbować ponownie za chwilę.';
  });

  root.replaceChildren(h('div', { class: 'dr-unsub' }, [
    title,
    h('p', { class: 'dr-unsub-text', text: 'Przycisk poniżej wypisze ten adres z przypomnień o przeglądzie i próśb o opinię. Wiadomości o umówionych wizytach nadal będą przychodzić.' }),
    button,
    status,
  ]));
}
