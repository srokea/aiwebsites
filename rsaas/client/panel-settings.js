// Zakładka „Ustawienia” panelu (tylko właściciel): rezerwacje online, godziny otwarcia, stoliki, zasady i maile.
// Panel jest tylko po polsku. Walidacja w settings-validate.js to wygoda — ostatnie słowo ma baza
// (migracja 0007): odmawia z gotowym komunikatem, który pokazujemy w całości.
import { h } from './dom.js';
import { formatDuration } from './format.js';
import {
  hoursToRows, validateHours, validateRules, validateTable, settingsErrorMessage, minutesToHoursText,
  toInputTime, closeFromInput, COMMON_DURATIONS, LIMITS,
} from './settings-validate.js';

/** 1 miejsce · 2–4 miejsca · 5 miejsc · 12–14 miejsc · 22 miejsca */
function formatSeats(n) {
  if (n === 1) return '1 miejsce';
  const last = n % 10;
  const lastTwo = n % 100;
  return `${n} ${last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? 'miejsca' : 'miejsc'}`;
}

/**
 * Przycisk zapisu, który sam mówi, co się dzieje: „Zapisz…” → „Zapisuję…” → „✓ Zapisano” → „Zapisz…”.
 * Napisy leżą na sobie (CSS .pn-save), więc przycisk nie zmienia szerokości.
 */
function saveButton(label) {
  const tick = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  tick.setAttribute('viewBox', '0 0 24 24');
  tick.setAttribute('class', 'pn-save-tick');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M5 12.5l4.5 4.5L19 7.5');
  path.setAttribute('pathLength', '1');
  tick.append(path);
  const button = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary pn-save', 'aria-label': label }, [
    h('span', { class: 'pn-save-idle', 'aria-hidden': 'true', text: label }),
    h('span', { class: 'pn-save-busy', 'aria-hidden': 'true', text: 'Zapisuję…' }),
    h('span', { class: 'pn-save-done', 'aria-hidden': 'true' }, [tick, 'Zapisano']),
  ]);
  let timer = null;
  const set = (name) => {
    clearTimeout(timer);
    button.classList.toggle('is-busy', name === 'busy');
    button.classList.toggle('is-done', name === 'done');
    if (name === 'done') timer = setTimeout(() => set('idle'), 2600);
  };
  return { button, set };
}

/**
 * @param {{ body: HTMLElement, setHash: Function }} ctx
 * @param {object} api  panel-api (getSettings, updateSettings, setOpeningHours, addTable, updateTable)
 * @param {{ onSaved?: () => void }} [opts]  wołane po każdym udanym zapisie (panel odświeża swoją konfigurację)
 */
export function settingsView({ body, setHash }, api, { onSaved } = {}) {
  setHash({ widok: 'ustawienia' });
  let state = null;
  let editingTable = null;      // id stolika w trybie edycji

  const loadStatus = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite', text: 'Wczytuję…' });
  const onlineBox = h('section', { class: 'pn-set', 'aria-labelledby': 'pn-set-online' });
  const hoursBox = h('section', { class: 'pn-set', 'aria-labelledby': 'pn-set-hours' });
  const tablesBox = h('section', { class: 'pn-set', 'aria-labelledby': 'pn-set-tables' });
  const rulesBox = h('section', { class: 'pn-set', 'aria-labelledby': 'pn-set-rules' });

  body.replaceChildren(
    h('h1', { class: 'pn-section-title', text: 'Ustawienia restauracji' }),
    h('p', { class: 'pn-hint', text: 'Widzi i zmienia je tylko właściciel. Zmiany działają od razu u gości. Baza nie pozwoli zapisać zmiany, która unieważniłaby rezerwację na przyszłość - pokaże, które rezerwacje trzeba najpierw przenieść albo anulować.' }),
    loadStatus, onlineBox, hoursBox, tablesBox, rulesBox,
  );

  // ——— Wspólne ———

  function section(id, title, hint, children) {
    return [
      h('h2', { class: 'pn-set-title', id, text: title }),
      hint ? h('p', { class: 'pn-hint', text: hint }) : null,
      ...[].concat(children),
    ].filter(Boolean);
  }

  /** Komunikat o błędzie: odmowa bazy (np. kolizja z rezerwacjami) w żółtej ramce, reszta jako zwykły tekst. */
  function showFailure(target, res) {
    const message = settingsErrorMessage(res);
    if (res?.ok === false && res.error === 'conflicts') {
      target.className = 'pn-closure is-warn';
    } else {
      target.className = 'pn-status';
    }
    target.textContent = message;
  }

  async function call(fn, target, button) {
    target.className = 'pn-status';
    target.textContent = '';
    if (button) button.disabled = true;
    let res;
    try {
      res = await fn();
    } catch (err) {
      console.error('Panel: ustawienia', err);
      showFailure(target, err);
      if (button) button.disabled = false;
      return null;
    }
    if (button) button.disabled = false;
    if (!res?.ok) { showFailure(target, res); return null; }
    return res;
  }

  function apply(res, parts) {
    state = res;
    if (parts.includes('online')) renderOnline();
    if (parts.includes('hours')) renderHours();
    if (parts.includes('tables')) renderTables();
    if (parts.includes('rules')) renderRules();
    onSaved?.();
  }

  // ——— Rezerwacje online: jeden przełącznik ———

  function renderOnline() {
    const on = state.restaurant.online_booking;
    const result = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const button = h('button', {
      type: 'button', class: on ? 'pn-btn pn-btn-danger' : 'pn-btn pn-btn-primary',
      text: on ? 'Wyłącz rezerwacje online' : 'Włącz rezerwacje online',
    });
    button.addEventListener('click', async () => {
      if (on && !window.confirm('Wyłączyć rezerwacje online?\n\nGość zobaczy komunikat z numerem telefonu. Rezerwacje, które już są, zostają, a Ty dalej dodajesz rezerwacje telefoniczne.')) return;
      const res = await call(() => api.updateSettings({ online_booking: !on }), result, button);
      if (res) apply(res, ['online']);
    });
    onlineBox.replaceChildren(...section('pn-set-online', 'Rezerwacje online',
      'Na remont, zamkniętą imprezę albo awarię. Do krótkiej przerwy (kilka godzin, dzień) lepsza jest zakładka „Blokady”.',
      [
        h('p', { class: 'pn-online' }, [
          h('span', { class: `pn-badge ${on ? 'pn-badge-muted' : 'pn-badge-warn'}`, text: on ? 'Włączone' : 'Wyłączone' }),
          ' ',
          on
            ? 'Goście rezerwują stoliki przez stronę.'
            : `Goście widzą: „Rezerwacje online są chwilowo wyłączone. Zadzwoń…” i numer ${state.restaurant.phone || 'restauracji'}.`,
        ]),
        h('div', { class: 'pn-actions' }, button),
        result,
      ]));
  }

  // ——— Godziny otwarcia ———

  function renderHours() {
    const rows = hoursToRows(state.hours);
    const refs = rows.map((row) => {
      const closed = h('input', { type: 'checkbox', class: 'pn-check-box', ...(row.closed ? { checked: true } : {}), 'aria-label': `${row.name}: zamknięte` });
      const opens = h('input', { type: 'time', class: 'pn-input', value: toInputTime(row.opens), step: '900', 'aria-label': `${row.name}: otwarcie`, disabled: row.closed });
      const closes = h('input', { type: 'time', class: 'pn-input', value: toInputTime(row.closes), step: '900', 'aria-label': `${row.name}: zamknięcie`, disabled: row.closed });
      closed.addEventListener('change', () => { opens.disabled = closed.checked; closes.disabled = closed.checked; });
      return { row, closed, opens, closes };
    });
    const result = h('p', { class: 'pn-status', role: 'alert' });
    const save = saveButton('Zapisz godziny');
    const live = h('span', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });   // to samo dla czytników ekranu

    const form = h('form', { class: 'pn-form', novalidate: true }, [
      h('div', { class: 'pn-hours' }, refs.map(({ row, closed, opens, closes }) => h('div', { class: 'pn-hours-row' }, [
        h('span', { class: 'pn-hours-day', text: row.name }),
        h('label', { class: 'pn-check' }, [closed, h('span', { text: 'Zamknięte' })]),
        h('div', { class: 'pn-hours-times' }, [opens, h('span', { 'aria-hidden': 'true', text: '-' }), closes]),
      ]))),
      h('p', { class: 'pn-hint', text: 'Zamykasz o północy? Wpisz 00:00. Godziny widzi też gość w kalendarzu rezerwacji. Tabela godzin na samej stronie to osobny tekst - zmień ją u nas.' }),
      result,
      h('div', { class: 'pn-actions' }, [save.button, live]),
    ]);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const check = validateHours(refs.map(({ row, closed, opens, closes }) => ({
        weekday: row.weekday, closed: closed.checked, opens: opens.value, closes: closeFromInput(closes.value),
      })));
      if (!check.ok) { result.className = 'pn-status'; result.textContent = check.errors.join(' '); return; }
      live.textContent = '';
      save.set('busy');
      const res = await call(() => api.setOpeningHours(check.payload), result, save.button);
      if (!res) { save.set('idle'); return; }
      apply(res, []);   // pola pokazują już zapisane godziny; bez przerysowania, żeby animacja przycisku się nie urwała
      save.set('done');
      live.textContent = 'Zapisano godziny.';
    });
    form.addEventListener('input', () => { if (save.button.classList.contains('is-done')) save.set('idle'); });

    hoursBox.replaceChildren(...section('pn-set-hours', 'Godziny otwarcia',
      'Kiedy gość może zarezerwować stolik online. Rezerwację telefoniczną w panelu można wpisać o każdej porze.', form));
  }

  // ——— Stoliki ———

  function renderTables() {
    const tableResult = h('p', { class: 'pn-status', role: 'alert' });
    const addBox = h('div');
    const list = h('ul', { class: 'pn-list', 'aria-label': 'Stoliki' });

    function row(t) {
      const meta = `${formatSeats(t.seats)} · od ${t.min_party} ${t.min_party === 1 ? 'osoby' : 'osób'}`;
      if (editingTable === t.id) return editRow(t);
      return h('li', { class: `pn-row pn-row-compact${t.active ? '' : ' is-cancelled'}` }, [
        h('div', { class: 'pn-who' }, [
          h('p', { class: 'pn-name' }, [`Stolik ${t.label}`, ...(t.active ? [] : [' ', h('span', { class: 'pn-badge pn-badge-muted', text: 'wyłączony' })])]),
          h('p', { class: 'pn-meta', text: `${meta}${t.upcoming ? ` · przyszłe rezerwacje: ${t.upcoming}` : ''}` }),
        ]),
        h('div', { class: 'pn-row-actions' }, [
          h('button', { type: 'button', class: 'pn-btn', text: 'Zmień', 'aria-label': `Zmień stolik ${t.label}`, onclick: () => { editingTable = t.id; renderTables(); } }),
          h('button', {
            type: 'button', class: t.active ? 'pn-btn pn-btn-danger' : 'pn-btn', text: t.active ? 'Wyłącz' : 'Włącz',
            'aria-label': `${t.active ? 'Wyłącz' : 'Włącz'} stolik ${t.label}`,
            onclick: async (e) => {
              if (t.active && !window.confirm(`Wyłączyć stolik ${t.label}?\n\nNie będzie brany pod uwagę przy nowych rezerwacjach. Stolika nie da się usunąć, bo mógł mieć rezerwacje - wyłączony można włączyć z powrotem.`)) return;
              const res = await call(() => api.updateTable(t.id, { active: !t.active }), tableResult, e.currentTarget);
              if (res) apply(res, ['tables']);
            },
          }),
        ]),
      ]);
    }

    function editRow(t) {
      const seats = h('input', { type: 'number', inputmode: 'numeric', class: 'pn-input', min: '1', max: '30', value: String(t.seats), 'aria-label': `Stolik ${t.label}: liczba miejsc` });
      const minParty = h('input', { type: 'number', inputmode: 'numeric', class: 'pn-input', min: '1', max: '30', value: String(t.min_party), 'aria-label': `Stolik ${t.label}: od ilu osób` });
      const result = h('p', { class: 'pn-status', role: 'alert' });
      const form = h('form', { class: 'pn-form', novalidate: true }, [
        h('h3', { class: 'pn-form-title', text: `Stolik ${t.label}` }),
        h('div', { class: 'pn-grid' }, [
          h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Liczba miejsc' }), seats]),
          h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Od ilu osób' }), minParty]),
        ]),
        h('p', { class: 'pn-hint', text: '„Od ilu osób” chroni duży stolik przed małą grupą (np. szóstka od 3 osób). Nie dotyczy rezerwacji, które wpisujesz ręcznie.' }),
        result,
        h('div', { class: 'pn-actions' }, [
          h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Zapisz stolik' }),
          h('button', { type: 'button', class: 'pn-link', text: 'Anuluj', onclick: () => { editingTable = null; renderTables(); } }),
        ]),
      ]);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const check = validateTable({ seats: seats.value, minParty: minParty.value }, { needLabel: false });
        if (!check.ok) { result.className = 'pn-status'; result.textContent = Object.values(check.errors).join(' '); return; }
        const res = await call(() => api.updateTable(t.id, { seats: check.value.seats, min_party: check.value.min_party }), result, e.submitter ?? form.querySelector('[type="submit"]'));
        if (res) { editingTable = null; apply(res, ['tables']); }
      });
      return h('li', {}, form);
    }

    list.replaceChildren(...state.tables.map(row));

    // dodawanie
    function renderAdd(open) {
      if (!open) {
        addBox.replaceChildren(h('div', { class: 'pn-actions' }, h('button', { type: 'button', class: 'pn-btn', text: '+ Dodaj stolik', onclick: () => renderAdd(true) })));
        return;
      }
      const label = h('input', { type: 'text', class: 'pn-input', maxlength: String(LIMITS.tableLabelChars), autocomplete: 'off', placeholder: 'np. 7 albo okno 2' });
      const seats = h('input', { type: 'number', inputmode: 'numeric', class: 'pn-input', min: '1', max: '30', value: '4' });
      const minParty = h('input', { type: 'number', inputmode: 'numeric', class: 'pn-input', min: '1', max: '30', value: '1' });
      const result = h('p', { class: 'pn-status', role: 'alert' });
      const form = h('form', { class: 'pn-form', novalidate: true }, [
        h('h3', { class: 'pn-form-title', text: 'Nowy stolik' }),
        h('div', { class: 'pn-grid' }, [
          h('label', { class: 'pn-field pn-wide' }, [h('span', { class: 'pn-label', text: 'Oznaczenie' }), label]),
          h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Liczba miejsc' }), seats]),
          h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Od ilu osób' }), minParty]),
        ]),
        result,
        h('div', { class: 'pn-actions' }, [
          h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Dodaj stolik' }),
          h('button', { type: 'button', class: 'pn-link', text: 'Anuluj', onclick: () => renderAdd(false) }),
        ]),
      ]);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const check = validateTable({ label: label.value, seats: seats.value, minParty: minParty.value });
        if (!check.ok) { result.className = 'pn-status'; result.textContent = Object.values(check.errors).join(' '); return; }
        const res = await call(() => api.addTable(check.value), result, form.querySelector('[type="submit"]'));
        if (res) { apply(res, ['tables']); tablesBox.querySelector('[role="alert"]').textContent = `Dodano stolik ${check.value.label}.`; }
      });
      addBox.replaceChildren(form);
      label.focus();
    }
    renderAdd(false);

    tablesBox.replaceChildren(...section('pn-set-tables', 'Stoliki',
      'Stolika nie da się usunąć (mógł mieć rezerwacje) - wyłączony nie przyjmuje nowych rezerwacji. Największy włączony stolik musi pomieścić „maksymalną grupę online”.',
      [tableResult, list, addBox]));
  }

  // ——— Zasady i maile ———

  function renderRules() {
    const s = state.settings;
    const refs = {};
    const errorList = h('div', { class: 'pn-status', role: 'alert' });
    const result = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });

    const input = (key, label, attrs, hint) => {
      const el = h('input', { class: 'pn-input', ...attrs });
      refs[key] = el;
      return h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: label }), el, hint ? h('span', { class: 'pn-hint', text: hint }) : null]);
    };
    const checkbox = (key, label, checked) => {
      const el = h('input', { type: 'checkbox', class: 'pn-check-box', ...(checked ? { checked: true } : {}) });
      refs[key] = el;
      return h('label', { class: 'pn-check' }, [el, h('span', { text: label })]);
    };
    const textarea = (key, label, value, hint) => {
      const el = h('textarea', { class: 'pn-input pn-textarea', rows: '5', maxlength: String(LIMITS.rulesChars) });
      el.value = value ?? '';
      refs[key] = el;
      return h('label', { class: 'pn-field pn-wide' }, [h('span', { class: 'pn-label', text: label }), el, hint ? h('span', { class: 'pn-hint', text: hint }) : null]);
    };

    // czasy przy stoliku: popularne + te, które restauracja już ma
    const knownDurations = [...new Set([...COMMON_DURATIONS, ...s.durations_min])].sort((a, b) => a - b);
    const durChecks = knownDurations.map((m) => {
      const el = h('input', { type: 'checkbox', class: 'pn-check-box', value: String(m), ...(s.durations_min.includes(m) ? { checked: true } : {}) });
      return { m, el, node: h('label', { class: 'pn-check' }, [el, h('span', { text: formatDuration(m) })]) };
    });
    const defaultSelect = h('select', { class: 'pn-input', 'aria-label': 'Czas zaznaczony na start' },
      knownDurations.map((m) => h('option', { value: String(m), text: formatDuration(m), selected: m === s.default_duration_min })));
    refs.durations = durChecks;
    refs.defaultDuration = defaultSelect;

    const hourOptions = [];
    for (let hr = LIMITS.digestHour[0]; hr <= LIMITS.digestHour[1]; hr++) {
      hourOptions.push(h('option', { value: String(hr), text: `${String(hr).padStart(2, '0')}:00`, selected: hr === s.digest_hour }));
    }
    refs.digestHour = h('select', { class: 'pn-input', 'aria-label': 'Godzina porannego maila' }, hourOptions);

    const tr = s.rules_translations ?? {};
    const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Zapisz zasady' });

    const form = h('form', { class: 'pn-form', novalidate: true }, [
      h('fieldset', { class: 'pn-fieldset' }, [
        h('legend', { class: 'pn-label', text: 'Rezerwacja online' }),
        h('div', { class: 'pn-grid' }, [
          input('maxParty', 'Największa grupa online (osób)', { type: 'number', inputmode: 'numeric', min: '1', max: '50', value: String(s.max_party) },
            'Większe grupy wysyłają zapytanie. Musi się zmieścić przy największym włączonym stoliku.'),
          input('perPhone', 'Rezerwacji na jeden numer telefonu', { type: 'number', inputmode: 'numeric', min: '1', max: '20', value: String(s.max_active_per_phone) },
            'Ile aktywnych rezerwacji naraz może mieć ten sam numer.'),
          input('leadHours', 'Najpóźniej przed wizytą (godz.)', { type: 'text', inputmode: 'decimal', value: minutesToHoursText(s.min_lead_min), autocomplete: 'off' },
            'Np. 1 = rezerwacja najpóźniej godzinę przed. 0 = do ostatniej chwili.'),
          input('horizonDays', 'Jak daleko naprzód (dni)', { type: 'number', inputmode: 'numeric', min: '1', max: '365', value: String(s.booking_horizon_days) }),
          input('cancelHours', 'Zmiana i odwołanie z maila do (godz. przed)', { type: 'text', inputmode: 'decimal', value: minutesToHoursText(s.guest_cancel_min_before), autocomplete: 'off' },
            'Później gość musi zadzwonić.'),
          input('graceMin', '„Nie przyszedł” po (minutach od startu)', { type: 'number', inputmode: 'numeric', min: '0', max: '120', value: String(s.noshow_grace_min) },
            'Po tym czasie rezerwacja robi się żółta i pojawia się przycisk „Nie przyszedł”.'),
        ]),
        h('div', { class: 'pn-field' }, [
          h('span', { class: 'pn-label', text: 'Czasy przy stoliku do wyboru przez gościa' }),
          h('div', { class: 'pn-checks' }, durChecks.map((d) => d.node)),
          h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Zaznaczony na start' }), defaultSelect]),
        ]),
      ]),
      h('fieldset', { class: 'pn-fieldset' }, [
        h('legend', { class: 'pn-label', text: 'Maile' }),
        h('div', { class: 'pn-grid' }, [
          input('notifyEmail', 'Skrzynka restauracji (e-mail)', { type: 'email', inputmode: 'email', maxlength: '254', autocomplete: 'off', value: state.restaurant.notify_email ?? '' },
            'Tu trafiają zapytania o duże grupy i poranny mail. Puste = formularz zapytań i poranny mail wyłączone.'),
          h('div', { class: 'pn-field' }, [
            checkbox('reminders', 'Przypomnienie dla gościa dzień przed wizytą', s.reminders),
            checkbox('dailyDigest', 'Poranny mail z listą rezerwacji na dziś', s.daily_digest),
            h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Poranny mail o godzinie' }), refs.digestHour]),
          ]),
        ]),
      ]),
      h('fieldset', { class: 'pn-fieldset' }, [
        h('legend', { class: 'pn-label', text: 'Treść zasad pod formularzem rezerwacji' }),
        h('div', { class: 'pn-grid' }, [
          textarea('rulesText', 'Polski', s.rules_text, 'Pokazuje się gościowi. Pisz tylko to, co system faktycznie robi (limity wyżej).'),
          textarea('en', 'Angielski (EN)', tr.en, 'Puste = gość zobaczy wersję polską.'),
          textarea('de', 'Niemiecki (DE)', tr.de),
          textarea('uk', 'Ukraiński (UK)', tr.uk),
        ]),
      ]),
      errorList, result,
      h('div', { class: 'pn-actions' }, submit),
    ]);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorList.replaceChildren();
      result.textContent = '';
      const check = validateRules({
        maxParty: refs.maxParty.value, durations: durChecks.filter((d) => d.el.checked).map((d) => d.m),
        defaultDuration: refs.defaultDuration.value, leadHours: refs.leadHours.value, horizonDays: refs.horizonDays.value,
        perPhone: refs.perPhone.value, cancelHours: refs.cancelHours.value, graceMin: refs.graceMin.value,
        reminders: refs.reminders.checked, dailyDigest: refs.dailyDigest.checked, digestHour: refs.digestHour.value,
        notifyEmail: refs.notifyEmail.value, rulesText: refs.rulesText.value,
        translations: { en: refs.en.value, de: refs.de.value, uk: refs.uk.value },
      });
      if (!check.ok) {
        errorList.replaceChildren(h('p', { text: 'Popraw:' }), h('ul', { class: 'pn-history' }, Object.values(check.errors).map((m) => h('li', { text: m }))));
        return;
      }
      const res = await call(() => api.updateSettings(check.patch), result, submit);
      if (res) { apply(res, ['rules']); rulesBox.querySelector('[role="status"]').textContent = 'Zapisano zasady.'; }
    });

    rulesBox.replaceChildren(...section('pn-set-rules', 'Zasady rezerwacji i maile', null, form));
  }

  // ——— Start ———

  async function load() {
    let res;
    try {
      res = await api.getSettings();
    } catch (err) {
      console.error('Panel: ustawienia', err);
      loadStatus.textContent = settingsErrorMessage(err).replace('zapisać', 'wczytać');
      return;
    }
    if (!res?.ok) { loadStatus.textContent = 'Nie udało się wczytać ustawień.'; return; }
    loadStatus.textContent = '';
    state = res;
    renderOnline();
    renderHours();
    renderTables();
    renderRules();
  }

  load();
}
