// Zakładka „Ustawienia” panelu. Obsługa widzi tylko „Stolik czeka na rezerwację”, właściciel wszystko: rezerwacje online, godziny otwarcia, stoliki, zasady i maile.
// Panel jest tylko po polsku. Walidacja w settings-validate.js to wygoda — ostatnie słowo ma baza
// (migracja 0007): odmawia z gotowym komunikatem, który pokazujemy w całości.
import { h } from './dom.js';
import { formatDuration } from './format.js';
import { openModal } from './modal.js';
import { matchRoom } from './floor-plan.js';
import {
  hoursToRows, validateHours, validateRulesPart, validateSoon, rulesForm, validateTable, settingsErrorMessage, minutesToHoursText,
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
export function settingsView({ body, setHash, onStop, isOwner, settings }, api, { onSaved } = {}) {
  setHash({ widok: 'ustawienia' });
  let state = null;
  let modal = null;             // otwarte okno (stolik albo grupa zasad)

  const loadStatus = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite', text: 'Wczytuję…' });
  const onlineBox = h('section', { class: 'pn-set', 'aria-labelledby': 'pn-set-online' });
  const hoursBox = h('section', { class: 'pn-set', 'aria-labelledby': 'pn-set-hours' });
  const tablesBox = h('section', { class: 'pn-set', 'aria-labelledby': 'pn-set-tables' });
  const rulesBox = h('section', { class: 'pn-set', 'aria-labelledby': 'pn-set-rules' });

  body.replaceChildren(
    h('p', { class: 'pn-hint', text: !isOwner ? 'Resztę ustawień zmienia właściciel.' : 'Widzi i zmienia je tylko właściciel, oprócz „Stolik czeka na rezerwację”: to może zmienić też obsługa. Zmiany działają od razu u gości. Baza nie pozwoli zapisać zmiany, która unieważniłaby rezerwację na przyszłość - pokaże, które rezerwacje trzeba najpierw przenieść albo anulować.' }),
    loadStatus, onlineBox, hoursBox, tablesBox, rulesBox,
  );

  onStop?.(() => modal?.close());

  // ——— Wspólne ———

  function showModal(title, content) {
    modal?.close();
    modal = openModal({ title, content, onClose: () => { modal = null; } });
  }
  const cancelButton = () => h('button', { type: 'button', class: 'pn-btn', text: 'Anuluj', onclick: () => modal?.close() });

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
    const addBox = h('div', { class: 'pn-actions pn-after-list' }, h('button', { type: 'button', class: 'pn-btn', text: '+ Dodaj stolik', onclick: () => addTable() }));
    const list = h('ul', { class: 'pn-list', 'aria-label': 'Stoliki' });

    function row(t) {
      const meta = `${t.room ? `${t.room} · ` : ''}${formatSeats(t.seats)} · od ${t.min_party} ${t.min_party === 1 ? 'osoby' : 'osób'}`;
      return h('li', { class: `pn-row pn-row-compact${t.active ? '' : ' is-cancelled'}` }, [
        h('div', { class: 'pn-who' }, [
          h('p', { class: 'pn-name' }, [`Stolik ${t.label}`, ...(t.active ? [] : [' ', h('span', { class: 'pn-badge pn-badge-muted', text: 'wyłączony' })])]),
          h('p', { class: 'pn-meta', text: `${meta}${t.upcoming ? ` · przyszłe rezerwacje: ${t.upcoming}` : ''}` }),
        ]),
        h('div', { class: 'pn-row-actions' }, [
          h('button', { type: 'button', class: 'pn-btn', text: 'Zmień', 'aria-label': `Zmień stolik ${t.label}`, onclick: () => editTable(t) }),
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

    // Sala: podpowiada nazwy już używane. Bez migracji 0010 baza jej nie zna, więc pola nie ma.
    const hasRooms = state.tables.some((t) => 'room' in t);
    function roomField(value, others = state.tables) {
      const names = [...new Set(['Sala 1', 'Sala 2', ...state.tables.map((t) => t.room).filter(Boolean)])];
      const input = h('input', { type: 'text', class: 'pn-input', maxlength: '40', autocomplete: 'off', list: 'pn-rooms', placeholder: 'np. Sala 2, ogródek, piętro', value: value ?? '' });
      return { input, value: () => matchRoom(input.value, others), node: h('label', { class: 'pn-field pn-wide' }, [h('span', { class: 'pn-label', text: 'Sala (puste = Sala 1)' }), input, h('datalist', { id: 'pn-rooms' }, names.map((n) => h('option', { value: n })))]) };
    }

    function editTable(t) {
      const room = hasRooms ? roomField(t.room, state.tables.filter((x) => x.id !== t.id)) : null;
      const seats = h('input', { type: 'number', inputmode: 'numeric', class: 'pn-input', min: '1', max: '30', value: String(t.seats), 'aria-label': `Stolik ${t.label}: liczba miejsc` });
      const minParty = h('input', { type: 'number', inputmode: 'numeric', class: 'pn-input', min: '1', max: '30', value: String(t.min_party), 'aria-label': `Stolik ${t.label}: od ilu osób` });
      const result = h('p', { class: 'pn-status', role: 'alert' });
      const form = h('form', { class: 'pn-modal-form', novalidate: true }, [
        h('div', { class: 'pn-grid' }, [
          h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Liczba miejsc' }), seats]),
          h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Od ilu osób' }), minParty]),
          room?.node,
        ]),
        h('p', { class: 'pn-hint', text: '„Od ilu osób” chroni duży stolik przed małą grupą (np. szóstka od 3 osób). Nie dotyczy rezerwacji, które wpisujesz ręcznie.' }),
        result,
        h('div', { class: 'pn-actions' }, [
          h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Zapisz stolik' }),
          cancelButton(),
        ]),
      ]);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const check = validateTable({ seats: seats.value, minParty: minParty.value }, { needLabel: false });
        if (!check.ok) { result.className = 'pn-status'; result.textContent = Object.values(check.errors).join(' '); return; }
        const res = await call(() => api.updateTable(t.id, { seats: check.value.seats, min_party: check.value.min_party, ...(room && room.value() !== (t.room ?? '') && { room: room.value() }) }), result, e.submitter ?? form.querySelector('[type="submit"]'));
        if (res) { modal?.close(); apply(res, ['tables']); }
      });
      showModal(`Stolik ${t.label}`, form);
    }

    list.replaceChildren(...state.tables.map(row));

    function addTable() {
      const room = hasRooms ? roomField('') : null;
      const label = h('input', { type: 'text', class: 'pn-input', maxlength: String(LIMITS.tableLabelChars), autocomplete: 'off', placeholder: 'np. 7 albo okno 2' });
      const seats = h('input', { type: 'number', inputmode: 'numeric', class: 'pn-input', min: '1', max: '30', value: '4' });
      const minParty = h('input', { type: 'number', inputmode: 'numeric', class: 'pn-input', min: '1', max: '30', value: '1' });
      const result = h('p', { class: 'pn-status', role: 'alert' });
      const form = h('form', { class: 'pn-modal-form', novalidate: true }, [
        h('div', { class: 'pn-grid' }, [
          h('label', { class: 'pn-field pn-wide' }, [h('span', { class: 'pn-label', text: 'Oznaczenie' }), label]),
          h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Liczba miejsc' }), seats]),
          h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Od ilu osób' }), minParty]),
          room?.node,
        ]),
        result,
        h('div', { class: 'pn-actions' }, [
          h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Dodaj stolik' }),
          cancelButton(),
        ]),
      ]);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const check = validateTable({ label: label.value, seats: seats.value, minParty: minParty.value });
        if (!check.ok) { result.className = 'pn-status'; result.textContent = Object.values(check.errors).join(' '); return; }
        const res = await call(() => api.addTable({ ...check.value, ...(room && room.value() && { room: room.value() }) }), result, form.querySelector('[type="submit"]'));
        if (res) { modal?.close(); apply(res, ['tables']); tablesBox.querySelector('[role="alert"]').textContent = `Dodano stolik ${check.value.label}.`; }
      });
      showModal('Nowy stolik', form);
      label.focus();
    }

    tablesBox.replaceChildren(...section('pn-set-tables', 'Stoliki',
      'Stolika nie da się usunąć (mógł mieć rezerwacje) - wyłączony nie przyjmuje nowych rezerwacji. Największy włączony stolik musi pomieścić „maksymalną grupę online”.',
      [tableResult, list, addBox]));
  }

  // ——— Zasady i maile ———
  // Na wierzchu tylko zdania „jak jest teraz”. Pola dopiero po „Zmień”, po kilka naraz.

  const hoursText = (min) => (min === 0 ? 'do ostatniej chwili' : `najpóźniej ${formatDuration(min)} przed`);

  function ruleGroups() {
    const s = state.settings;
    const mail = state.restaurant?.notify_email;
    const digest = `${String(s.digest_hour).padStart(2, '0')}:00`;
    const langs = ['en', 'de', 'uk'].filter((l) => s.rules_translations?.[l]).map((l) => l.toUpperCase());
    const groups = [
      isOwner && {
        title: 'Kto może zarezerwować online',
        now: [`Grupy do ${s.max_party} os., ${hoursText(s.min_lead_min)}, do ${s.booking_horizon_days} dni naprzód.`],
        keys: ['max_party', 'min_lead_min', 'booking_horizon_days', 'max_active_per_phone'],
        fields: ({ input }) => [
          input('maxParty', 'Największa grupa (osób)', { type: 'number', inputmode: 'numeric', min: '1', max: '50' }, 'Większe grupy wysyłają zapytanie.'),
          input('leadHours', 'Ile godzin przed wizytą najpóźniej', { type: 'text', inputmode: 'decimal' }, '0 = do ostatniej chwili.'),
          input('horizonDays', 'Ile dni naprzód', { type: 'number', inputmode: 'numeric', min: '1', max: '365' }),
          input('perPhone', 'Ile rezerwacji naraz na jeden numer', { type: 'number', inputmode: 'numeric', min: '1', max: '20' }),
        ],
      },
      isOwner && {
        title: 'Czas przy stoliku',
        now: [`Gość wybiera: ${s.durations_min.map((m) => formatDuration(m).replace(' godz.', '')).join(' / ')} godz. Na start zaznaczone: ${formatDuration(s.default_duration_min)}`],
        keys: ['durations_min', 'default_duration_min'],
        fields: ({ durations }) => durations(),
      },
      'soon_min' in s && {
        title: 'Stolik czeka na rezerwację',
        now: [`Stolik robi się żółty ${s.soon_min} min przed rezerwacją. Wcześniej możesz przy nim sadzać gości.`],
        keys: ['soon_min'],
        fields: ({ input }) => [
          input('soonMin', 'Ile minut przed rezerwacją', { type: 'number', inputmode: 'numeric', min: '15', max: '240', step: '5' }, 'Tyle, ile goście zwykle siedzą przy stoliku, np. 90.'),
        ],
      },
      isOwner && {
        title: 'Odwołania i spóźnienia',
        now: [
          s.guest_cancel_min_before === 0
            ? 'Gość sam zmieni albo odwoła rezerwację do ostatniej chwili.'
            : `Gość sam zmieni albo odwoła rezerwację do ${formatDuration(s.guest_cancel_min_before)} przed wizytą.`,
          `Po ${s.noshow_grace_min} min spóźnienia pojawia się przycisk „Nie przyszedł”.`,
        ],
        keys: ['guest_cancel_min_before', 'noshow_grace_min'],
        fields: ({ input }) => [
          input('cancelHours', 'Zmiana i odwołanie do ilu godzin przed', { type: 'text', inputmode: 'decimal' }, 'Później gość musi zadzwonić.'),
          input('graceMin', 'Ile minut czekamy na spóźnionych', { type: 'number', inputmode: 'numeric', min: '0', max: '120' }),
        ],
      },
      isOwner && {
        title: 'Maile',
        now: [
          mail ? `Skrzynka restauracji: ${mail}.` : 'Brak skrzynki restauracji, więc zapytania o grupy i poranny mail nie działają.',
          `Przypomnienie dla gościa dzień przed: ${s.reminders ? 'włączone' : 'wyłączone'}.`,
          `Poranny mail z listą na dziś: ${s.daily_digest ? `włączony, ${digest}` : 'wyłączony'}.`,
        ],
        keys: ['notify_email', 'reminders', 'daily_digest', 'digest_hour'],
        fields: ({ input, checkbox, hourSelect }) => [
          input('notifyEmail', 'Skrzynka restauracji', { type: 'email', inputmode: 'email', maxlength: '254' }, 'Tu przychodzą zapytania o duże grupy i poranny mail.'),
          checkbox('reminders', 'Przypomnienie dla gościa dzień przed wizytą'),
          checkbox('dailyDigest', 'Poranny mail z listą rezerwacji na dziś'),
          hourSelect('digestHour', 'Poranny mail o godzinie'),
        ],
      },
      isOwner && {
        title: 'Zasady, które czyta gość',
        now: [s.rules_text ? `Po polsku${langs.length ? ` i w tłumaczeniach: ${langs.join(', ')}` : ', bez tłumaczeń'}.` : 'Brak treści.'],
        keys: ['rules_text', 'rules_translations', 'rules_en', 'rules_de', 'rules_uk'],
        fields: ({ textarea }) => [
          textarea('rulesText', 'Po polsku', 'Gość widzi to pod formularzem rezerwacji.'),
          h('details', { class: 'pn-details' }, [
            h('summary', { text: 'Tłumaczenia' }),
            h('p', { class: 'pn-hint', text: 'Puste pole = gość zobaczy wersję polską.' }),
            textarea('en', 'Angielski'), textarea('de', 'Niemiecki'), textarea('uk', 'Ukraiński'),
          ]),
        ],
      },
    ];
    return groups.filter(Boolean);
  }

  function renderRules() {
    const result = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    rulesBox.replaceChildren(...section('pn-set-rules', isOwner ? 'Zasady rezerwacji i maile' : 'Plan sali', null, [
      h('ul', { class: 'pn-list' }, ruleGroups().map((g) => h('li', { class: 'pn-row pn-row-compact' }, [
        h('div', { class: 'pn-who' }, [h('p', { class: 'pn-name', text: g.title }), ...g.now.map((text) => h('p', { class: 'pn-meta', text }))]),
        h('div', { class: 'pn-row-actions' }, h('button', { type: 'button', class: 'pn-btn', text: 'Zmień', 'aria-label': `Zmień: ${g.title}`, onclick: () => editGroup(g) })),
      ]))),
      result,
    ]));
  }

  function editGroup(group) {
    const values = isOwner ? rulesForm(state) : { soonMin: String(state.settings.soon_min) };
    const read = {};              // pole → funkcja oddająca wartość z formularza
    const field = (label, el, hint) => h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: label }), el, hint ? h('span', { class: 'pn-hint', text: hint }) : null]);
    const make = {
      input(key, label, attrs, hint) {
        const el = h('input', { class: 'pn-input', autocomplete: 'off', value: values[key], ...attrs });
        read[key] = () => el.value;
        return field(label, el, hint);
      },
      checkbox(key, label) {
        const el = h('input', { type: 'checkbox', class: 'pn-check-box', checked: values[key] });
        read[key] = () => el.checked;
        return h('label', { class: 'pn-check' }, [el, h('span', { text: label })]);
      },
      textarea(key, label, hint) {
        const el = h('textarea', { class: 'pn-input pn-textarea', rows: '5', maxlength: String(LIMITS.rulesChars) });
        el.value = key === 'rulesText' ? values.rulesText : values.translations[key];
        read[key] = () => el.value;
        return field(label, el, hint);
      },
      hourSelect(key, label) {
        const [lo, hi] = LIMITS.digestHour;
        const el = h('select', { class: 'pn-input' }, Array.from({ length: hi - lo + 1 }, (_, i) => String(lo + i))
          .map((v) => h('option', { value: v, text: `${v.padStart(2, '0')}:00`, selected: v === values[key] })));
        read[key] = () => el.value;
        return field(label, el);
      },
      durations() {
        const known = [...new Set([...COMMON_DURATIONS, ...values.durations])].sort((a, b) => a - b);   // popularne + te, które restauracja już ma
        const boxes = known.map((m) => ({ m, el: h('input', { type: 'checkbox', class: 'pn-check-box', checked: values.durations.includes(m) }) }));
        const start = h('select', { class: 'pn-input' }, known.map((m) => h('option', { value: String(m), text: formatDuration(m), selected: m === values.defaultDuration })));
        read.durations = () => boxes.filter((b) => b.el.checked).map((b) => b.m);
        read.defaultDuration = () => start.value;
        return [
          h('div', { class: 'pn-checks', role: 'group', 'aria-label': 'Czasy do wyboru przez gościa' }, boxes.map(({ m, el }) => h('label', { class: 'pn-check' }, [el, h('span', { text: formatDuration(m) })]))),
          field('Zaznaczony na start', start),
        ];
      },
    };
    const fields = group.fields(make);
    const errors = h('div', { class: 'pn-status', role: 'alert' });
    const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Zapisz' });
    const form = h('form', { class: 'pn-modal-form', novalidate: true }, [...fields, errors, h('div', { class: 'pn-actions' }, [submit, cancelButton()])]);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const edits = Object.fromEntries(Object.entries(read).map(([k, get]) => [k, get()]));
      if ('en' in edits) edits.translations = { en: edits.en, de: edits.de, uk: edits.uk };
      const check = isOwner ? validateRulesPart(state, edits, group.keys) : validateSoon(edits.soonMin);
      if (!check.ok) { errors.className = 'pn-status'; errors.replaceChildren(...Object.values(check.errors).map((m) => h('p', { text: m }))); return; }
      const res = await call(() => (isOwner ? api.updateSettings(check.patch) : api.setSoonMin(check.patch.soon_min)), errors, submit);
      if (!res) return;
      modal?.close();
      apply(res, ['rules']);
      rulesBox.querySelector('[role="status"]').textContent = `Zapisano: ${group.title.toLowerCase()}.`;
    });
    showModal(group.title, form);
  }

  // ——— Start ———

  async function load() {
    if (!isOwner) {       // pozostałych ustawień baza obsłudze nie oddaje
      loadStatus.textContent = '';
      state = { settings: { ...settings } };
      body.replaceChildren(rulesBox, body.firstChild);
      renderRules();
      return;
    }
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
