// Panel, zakładka „Powiadomienia”: poranny mail z rezerwacjami na dziś (włącz / wyłącz), tylko dla właściciela.
// To samo ustawienie co w „Restauracja” → „Maile” (settings.daily_digest); tam zmienia się też adres i godzinę.
import { h } from './dom.js';
import { settingsErrorMessage } from './settings-validate.js';

/**
 * @param {object} api  panel-api (getSettings, updateSettings)
 * @param {{ onSettings: () => void }} opts  przejście do ustawień restauracji
 * @returns {HTMLElement}
 */
export function digestBar(api, { onSettings }) {
  const text = h('p', { class: 'pn-push-text', text: 'Wczytuję…' });
  const actions = h('div', { class: 'pn-actions' });
  const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
  const node = h('section', { class: 'pn-push', 'aria-label': 'Brief dnia na maila' }, [text, actions, status]);

  function draw({ restaurant, settings }) {
    const email = restaurant.notify_email;
    if (!email) {
      text.textContent = 'Żeby dostawać brief dnia, wpisz najpierw adres e-mail restauracji.';
      actions.replaceChildren(h('button', { type: 'button', class: 'pn-btn', text: 'Wpisz adres', onclick: onSettings }));
      return;
    }
    const on = settings.daily_digest;
    const hour = `${String(settings.digest_hour).padStart(2, '0')}:00`;
    text.textContent = on
      ? `Brief dnia na maila: włączony. Codziennie po ${hour} na ${email}.`
      : `Brief dnia na maila: wyłączony. Po włączeniu lista rezerwacji na dziś przyjdzie codziennie po ${hour} na ${email}.`;
    const toggle = h('button', { type: 'button', class: 'pn-btn', text: on ? 'Wyłącz brief' : 'Włącz brief', onclick: () => save(toggle, !on) });
    actions.replaceChildren(toggle, h('button', { type: 'button', class: 'pn-link', text: 'Zmień adres lub godzinę', onclick: onSettings }));
  }

  async function save(button, on) {
    button.disabled = true;
    status.textContent = '';
    try {
      const res = await api.updateSettings({ daily_digest: on });
      if (res?.ok) {
        draw(res);
        actions.querySelector('button').focus();
        status.textContent = on ? 'Włączono.' : 'Wyłączono.';
        return;
      }
      status.textContent = settingsErrorMessage(res);
    } catch (err) {
      console.error('Panel: brief dnia', err);
      status.textContent = settingsErrorMessage(err);
    }
    button.disabled = false;
  }

  (async () => {
    try {
      const res = await api.getSettings();
      if (!res?.ok) throw new Error('settings');
      draw(res);
    } catch (err) {
      console.error('Panel: brief dnia', err);
      text.textContent = 'Nie udało się wczytać ustawień briefu dnia. Kliknij „Odśwież” u góry.';
    }
  })();

  return node;
}
