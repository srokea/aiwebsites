// Panel właściciela: logowanie, układ ekranu (sala po lewej, zakładki po prawej), zapytania o grupy,
// baza gości, blokady dni. Rezerwacje: panel-day.js, ustawienia: panel-settings.js. mountPanel(root, api) — `api` z js/panel-api.js (albo atrapa w testach UI).
// Panel jest tylko po polsku.

import { h } from './dom.js';
import { todayInWarsaw, formatShortDate, formatPeople, formatMoment } from './format.js';
import { prettyPhone } from './phone.js';
import { flagElement } from './flags.js';
import { settingsView } from './panel-settings.js';
import { mountPushBar } from './panel-push.js';
import { digestBar } from './panel-digest.js';
import { createFloor, formatSeats } from './panel-floor.js';
import { dayView } from './panel-day.js';
import { createReservations } from './panel-reservation.js';
import { openReservationForm, guestBadges } from './panel-form.js';
import { statsView } from './panel-stats.js';
import { openModal } from './modal.js';
import { closureRange } from './closure-format.js';
import { hhmm } from './phone-slots.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TICK_MS = 60000;
const TOAST_MS = 8000;
const TOAST_UNDO_MS = 20000;      // z „Cofnij” dłużej: trzeba zdążyć przeczytać i zdecydować
/** Od tej szerokości panel dzieli się na dwie części: sala po lewej, reszta po prawej. */
const WIDE = '(min-width: 768px)';

function hashParams() {
  return new URLSearchParams(location.hash.slice(1));
}

function authErrorMessage(err) {
  const msg = String(err?.message || '').toLowerCase();
  if (msg.includes('invalid login')) return 'Nieprawidłowy e-mail lub hasło.';
  if (msg.includes('email not confirmed')) return 'Ten adres e-mail nie został jeszcze potwierdzony.';
  if (msg.includes('rate limit') || err?.status === 429) return 'Za dużo prób. Odczekaj chwilę i spróbuj ponownie.';
  if (msg.includes('password') && msg.includes('characters')) return 'Hasło jest za krótkie.';
  if (msg.includes('fetch') || msg.includes('network')) return 'Brak połączenia. Sprawdź internet.';
  return 'Coś poszło nie tak. Spróbuj ponownie.';
}

export function mountPanel(root, api) {
  let view = null;          // 'loading' | 'login' | 'recovery' | 'forbidden' | 'app'
  let stops = [];           // sprzątanie bieżącego widoku (realtime, zegar)
  let recoveryMode = false;

  function stopView() {
    for (const stop of stops) stop?.();
    stops = [];
  }

  function render(node) {
    root.replaceChildren(node);
  }

  // ——— Autoryzacja ———

  let routeSeq = 0;

  async function route(session) {
    if (recoveryMode) return;
    if (!session) {
      routeSeq++;                    // unieważnia sprawdzanie uprawnień, które jeszcze trwa
      stopView();
      if (view !== 'login') showLogin();
      return;
    }
    if (view === 'app' || view === 'checking') return;

    view = 'checking';
    const seq = routeSeq;
    render(h('p', { class: 'pn-center', text: 'Sprawdzam uprawnienia…' }));
    let staff = false;
    let config = null;
    try {
      staff = await api.isStaff();
      if (staff) config = await api.config();
    } catch (err) {
      if (seq !== routeSeq) return;
      console.error('Panel: uprawnienia / konfiguracja', err);
      showMessage('Nie udało się sprawdzić uprawnień. Odśwież stronę.');
      return;
    }
    if (seq !== routeSeq) return;   // w międzyczasie nastąpiło wylogowanie
    if (!staff) {
      view = 'forbidden';
      render(h('div', { class: 'pn-box' }, [
        h('h1', { class: 'pn-title', text: 'Brak dostępu' }),
        h('p', { text: 'To konto nie ma dostępu do panelu rezerwacji.' }),
        h('button', { type: 'button', class: 'pn-btn', text: 'Wyloguj', onclick: () => api.signOut() }),
      ]));
      return;
    }
    showApp(config);
  }

  function showMessage(text) {
    view = 'message';
    render(h('div', { class: 'pn-box' }, h('p', { role: 'alert', text })));
  }

  function field(label, attrs) {
    const input = h('input', { class: 'pn-input', ...attrs });
    return { input, node: h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: label }), input]) };
  }

  function showLogin({ notice } = {}) {
    stopView();
    view = 'login';
    const email = field('E-mail', { type: 'email', name: 'email', autocomplete: 'username', required: true });
    const password = field('Hasło', { type: 'password', name: 'password', autocomplete: 'current-password', required: true });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite', text: notice ?? '' });
    const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Zaloguj' });

    const form = h('form', { class: 'pn-box', novalidate: true }, [
      h('h1', { class: 'pn-title', text: 'Panel rezerwacji' }),
      email.node, password.node, submit, status,
      h('button', { type: 'button', class: 'pn-link', text: 'Nie pamiętasz hasła?', onclick: () => showReset(email.input.value) }),
    ]);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!email.input.value.trim() || !password.input.value) {
        status.textContent = 'Wpisz e-mail i hasło.';
        return;
      }
      submit.disabled = true;
      status.textContent = 'Loguję…';
      try {
        await api.signIn(email.input.value.trim(), password.input.value);
        status.textContent = '';
        // dalej prowadzi onAuthChange → route()
      } catch (err) {
        status.textContent = authErrorMessage(err);
        submit.disabled = false;
        password.input.select();
      }
    });

    render(form);
    email.input.focus();
  }

  function showReset(prefill) {
    view = 'reset';
    const email = field('E-mail konta', { type: 'email', autocomplete: 'username', value: prefill || '' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Wyślij link do zmiany hasła' });
    const form = h('form', { class: 'pn-box', novalidate: true }, [
      h('h1', { class: 'pn-title', text: 'Zmiana hasła' }),
      h('p', { text: 'Wyślemy link na adres przypisany do konta.' }),
      email.node, submit, status,
      h('button', { type: 'button', class: 'pn-link', text: 'Wróć do logowania', onclick: () => showLogin() }),
    ]);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!email.input.value.trim()) { status.textContent = 'Wpisz e-mail.'; return; }
      submit.disabled = true;
      try {
        await api.sendPasswordReset(email.input.value.trim());
        status.textContent = 'Jeśli to konto istnieje, link jest już w drodze. Sprawdź skrzynkę (także spam).';
      } catch (err) {
        status.textContent = authErrorMessage(err);
        submit.disabled = false;
      }
    });
    render(form);
    email.input.focus();
  }

  function showRecovery() {
    stopView();
    recoveryMode = true;
    view = 'recovery';
    const pass = field('Nowe hasło (min. 10 znaków)', { type: 'password', autocomplete: 'new-password', minlength: '10' });
    const again = field('Powtórz hasło', { type: 'password', autocomplete: 'new-password' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Ustaw nowe hasło' });
    const form = h('form', { class: 'pn-box', novalidate: true }, [
      h('h1', { class: 'pn-title', text: 'Ustaw nowe hasło' }), pass.node, again.node, submit, status,
    ]);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (pass.input.value.length < 10) { status.textContent = 'Hasło musi mieć co najmniej 10 znaków.'; return; }
      if (pass.input.value !== again.input.value) { status.textContent = 'Hasła się różnią.'; return; }
      submit.disabled = true;
      try {
        await api.updatePassword(pass.input.value);
        recoveryMode = false;
        history.replaceState(null, '', location.pathname);
        view = null;
        route(await api.getSession());
      } catch (err) {
        status.textContent = authErrorMessage(err);
        submit.disabled = false;
      }
    });
    render(form);
    pass.input.focus();
  }

  // ——— Aplikacja: zakładki ———

  function showApp(config) {
    stopView();
    view = 'app';
    const { settings, tables } = config;
    // Rolę nadaje agencja w tabeli staff; brak roli w odpowiedzi (stara baza) = zwykła obsługa, bez ustawień.
    const isOwner = config.role === 'owner';
    // Nowe przyciski (zmiana, przywracanie, „wyszli”, oczekujący…) wymagają migracji 0010. Bez niej ich nie ma, reszta działa.
    const v10 = (config.version ?? 0) >= 10;

    const liveDot = h('span', { class: 'pn-live', role: 'status' });
    const inquiryCount = h('span', { class: 'pn-tab-count' });
    const tabs = [
      ['dzien', 'Rezerwacje'],
      ['zapytania', 'Zapytania'],
      ['goscie', 'Goście'],
    ];
    // Pod zębatką: powiadomienia, blokady, statystyki i — dla właściciela — ustawienia restauracji.
    const subTabs = [
      ['powiadomienia', 'Powiadomienia'],
      ['blokady', 'Blokady'],
      ['statystyki', 'Statystyki'],
      ...(isOwner ? [['ustawienia', 'Restauracja']] : []),
    ];
    const allTabs = [...tabs, ...subTabs];
    const known = (id) => allTabs.some(([t]) => t === id);
    const tabBar = h('nav', { class: 'pn-tabs', 'aria-label': 'Sekcje panelu' });
    const pushBar = mountPushBar(api);
    const body = h('div', { class: 'pn-body' });
    let current = null;
    let viewStops = [];

    // „← Wróć” w menu zębatki: widać go tylko w widokach spod zębatki, prowadzi na główny widok panelu.
    const backBtn = h('button', { type: 'button', class: 'pn-menu-item', text: '← Wróć', hidden: true, onclick: () => { closeMenu(); open('dzien'); } });
    const menu = h('div', { class: 'pn-menu', id: 'pn-menu', hidden: true }, [
      ...subTabs.map(([id, label]) => h('button', { type: 'button', class: 'pn-menu-item', text: label, onclick: () => { closeMenu(); open(id); } })),
      backBtn,      // pod spodem, żeby pozostałe pozycje nie zmieniały miejsca
      h('button', { type: 'button', class: 'pn-menu-item pn-menu-logout', text: 'Wyloguj', onclick: () => api.signOut() }),
    ]);
    const gearBtn = h('button', {
      type: 'button', class: 'pn-gear', 'aria-label': 'Więcej: powiadomienia, blokady, statystyki, wyloguj', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': 'pn-menu',
      onclick: (e) => { e.stopPropagation(); menu.hidden ? openMenu(e.detail === 0) : closeMenu(); },
    });
    gearBtn.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
    const gear = h('div', { class: 'pn-gear-wrap' }, [gearBtn, menu]);
    // Odśwież: ikona obok zębatki. Widok dnia i zapytania słuchają 'pn-refresh'; pozostałe widoki otwieramy od nowa.
    const refreshBtn = h('button', {
      type: 'button', class: 'pn-gear', 'aria-label': 'Odśwież', title: 'Odśwież',
      onclick: () => { if (current === 'dzien') changed(); else if (current === 'zapytania') body.dispatchEvent(new CustomEvent('pn-refresh')); else open(current); },
    });
    refreshBtn.innerHTML = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>';
    const onDocClick = (e) => { if (!gear.contains(e.target)) closeMenu(); };
    const onKey = (e) => { if (e.key === 'Escape' && !menu.hidden) { closeMenu(); gearBtn.focus(); } };
    function openMenu(fromKeyboard) { menu.hidden = false; gearBtn.setAttribute('aria-expanded', 'true'); if (fromKeyboard) menu.querySelector('.pn-menu-item:not([hidden])').focus(); }
    function closeMenu() { menu.hidden = true; gearBtn.setAttribute('aria-expanded', 'false'); }
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKey);

    // ——— Układ: na tablecie i komputerze po lewej stan sali, po prawej wszystko inne ———
    const side = h('aside', { class: 'pn-side', 'aria-label': 'Stan sali' });
    const floorSlot = h('div', { hidden: true });       // telefon: plan sali jako trzeci widok w „Rezerwacje”
    const formHost = h('div');
    const toastBox = h('div', { class: 'pn-toast', role: 'status', 'aria-live': 'polite' });
    const layout = h('div', { class: 'pn-shell' }, [
      side,
      h('div', { class: 'pn-main' }, [h('header', { class: 'pn-bar' }, [tabBar, liveDot, refreshBtn, gear]), formHost, body]),
      toastBox,
    ]);
    const wide = window.matchMedia(WIDE);
    let shown = { date: todayInWarsaw(), rows: [] };    // dzień widoczny na planie sali
    let picking = null;                                 // { picker, pickerSlot, inline }: formularz, w którym wybiera się stolik
    let form = null;

    const floor = createFloor({ api, tables, settings, isOwner, getRows: () => shown.rows, getDate: () => shown.date, getToday: todayInWarsaw, onTable: openTable, toast: (text) => toast(text) });

    function placeFloor() {
      const pane = wide.matches && Boolean(picking?.inline);      // okno otwarte na telefonie trzyma plan u siebie, także po obrocie ekranu
      layout.classList.toggle('is-picking', pane);
      if (picking && !pane) picking.pickerSlot.append(picking.picker);
      if (wide.matches) side.replaceChildren(pane ? picking.picker : floor.node);
      else { side.replaceChildren(); floorSlot.replaceChildren(floor.node); }
    }
    const onWide = () => { placeFloor(); body.dispatchEvent(new CustomEvent('pn-layout')); };
    wide.addEventListener('change', onWide);

    let toastTimer = null;
    /** undo: funkcja cofająca to, co przed chwilą kliknięto; dymek dostaje wtedy przycisk „Cofnij”. */
    function toast(text, warn = false, undo = null, undoText = 'Cofnij') {
      clearTimeout(toastTimer);
      toastBox.replaceChildren(h('p', { class: warn ? 'is-warn' : '' }, [h('span', { text }), undo ? h('button', { type: 'button', text: undoText, onclick: () => { toastBox.replaceChildren(); undo(); } }) : null]));
      // Nie zabieramy przycisku spod palca, kursora ani klawiatury.
      const hide = () => { if (toastBox.matches(':hover') || toastBox.contains(document.activeElement)) toastTimer = setTimeout(hide, 2000); else toastBox.replaceChildren(); };
      toastTimer = setTimeout(hide, undo ? TOAST_UNDO_MS : TOAST_MS);
    }

    /** Plan sali pokazuje oglądany dzień; poza widokiem dnia (date = null) zawsze dziś. */
    let todaySeq = 0;
    async function showDay(date, rows) {
      const s = ++todaySeq;
      if (date) { shown = { date, rows }; floor.update(); return; }
      try {
        const today = todayInWarsaw();
        const data = await api.dayReservations(today);
        if (s !== todaySeq) return;
        shown = { date: today, rows: data };
        floor.update();
      } catch (err) { console.error('Panel: stan sali', err); }
    }
    let dayShown = false;       // czy planem sali steruje widok dnia
    let changeTimer = null;
    function changed() {
      if (current === 'dzien') body.dispatchEvent(new CustomEvent('pn-refresh'));
      if (!dayShown) { clearTimeout(changeTimer); changeTimer = setTimeout(() => showDay(null), 200); }
      form?.refresh();          // ktoś właśnie zarezerwował: wolne godziny w otwartym formularzu też się zmieniają
    }

    /** Formularz: na szerokim ekranie w prawej części (stolik wybiera się po lewej), na telefonie w oknie. */
    function mountForm({ title, content, picker, pickerSlot, onClose }) {
      picking = picker ? { picker, pickerSlot, inline: wide.matches } : null;
      const done = () => { picking = null; placeFloor(); onClose(); };
      if (!wide.matches) {
        placeFloor();
        return openModal({ title, content, wide: true, onClose: done });
      }
      const back = document.activeElement;
      let closed = false;
      const onEsc = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close(); };
      function close() {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onEsc);
        formHost.replaceChildren();
        body.hidden = false;
        done();
        if (back?.isConnected) back.focus({ preventScroll: true });
      }
      document.addEventListener('keydown', onEsc);
      formHost.replaceChildren(h('section', { class: 'pn-inline', 'aria-label': title }, [
        h('header', { class: 'pn-modal-head' }, [h('h2', { class: 'pn-form-title', text: title }), h('button', { type: 'button', class: 'pn-modal-x', 'aria-label': 'Zamknij', text: '×', onclick: close })]),
        content,
      ]));
      body.hidden = true;
      placeFloor();
      window.scrollTo(0, 0);
      return { close };
    }

    const formCtx = { api, tables, settings, v10, toast, mountForm, changed };
    function openForm(kind, opts = {}) {
      form?.close();
      const mine = openReservationForm(formCtx, {
        kind, ...opts,
        onSaved: (date) => {
          day?.saved(date);
          changed();
        },
        onClose: () => { if (form === mine) form = null; },
      });
      form = mine;
    }

    const reservations = createReservations({ api, settings, v10, toast, open: (...a) => open(...a), openForm, changed });

    /** Stuknięty stolik: kto przy nim jest, kto będzie i co można zrobić. */
    function openTable(t, { state, next, rows, live, at }) {
      const others = rows.filter((r) => r !== next);
      const add = (text, onclick, cls = '') => h('button', { type: 'button', class: `pn-btn${cls}`, text, onclick: () => { reservations.close(); onclick(); } });
      reservations.showModal(`Stolik ${t.label}, ${formatSeats(t.seats)}`, [
        next ? reservations.card(next, { withName: true }) : h('p', { text: live ? 'Teraz wolny.' : `O ${hhmm(at)} wolny.` }),
        others.length ? h('div', {}, [h('h3', { class: 'pn-label', text: next ? 'Poza tym tego dnia' : 'Tego dnia' }), h('ul', { class: 'pn-lines' }, others.map(reservations.line))]) : null,
        h('div', { class: 'pn-actions' }, [
          live && state !== 'seated' && state !== 'late' ? add('+ Posadź teraz', () => openForm('walk_in', { preset: { tableIds: [t.id] } }), next ? '' : ' pn-btn-primary') : null,
          add('+ Rezerwacja', () => openForm('phone', { preset: { date: shown.date, tableIds: [t.id], time: live ? '' : hhmm(at) } })),
        ]),
      ].filter(Boolean));
    }

    function setHash(params) {
      history.replaceState(null, '', `${location.pathname}${location.search}#${new URLSearchParams(params)}`);
    }

    let day = null;
    function open(tab, opts = {}) {
      form?.close();
      for (const stop of viewStops) stop?.();
      viewStops = [];
      current = tab;
      day = null;
      floorSlot.hidden = true;
      tabBar.replaceChildren(...tabs.map(([id, label]) => h('a', {
        href: `#widok=${id}`, class: 'pn-tab', 'aria-current': id === tab ? 'page' : null,
        onclick: (e) => { e.preventDefault(); open(id); },
      }, [label, id === 'zapytania' ? inquiryCount : null])));
      const target = body;
      const inSub = subTabs.some(([id]) => id === tab);
      gearBtn.classList.toggle('is-active', inSub);
      backBtn.hidden = !inSub;
      const ctx = { api, body: target, settings, tables, v10, setHash, onStop: (fn) => viewStops.push(fn), open, isOwner };
      if (tab === 'zapytania') inquiriesView(ctx);
      else if (tab === 'powiadomienia') {
        target.replaceChildren(h('h1', { class: 'pn-section-title', text: 'Powiadomienia' }), pushBar.node,
          h('p', { class: 'pn-push-none', text: 'Na tym urządzeniu powiadomienia na telefon nie są dostępne. Otwórz panel na telefonie, ze skrótu na ekranie głównym.' }),
          ...(isOwner ? [digestBar(api, { onSettings: () => open('ustawienia') })] : []));
      }
      else if (tab === 'ustawienia' && isOwner) settingsView(ctx, api, { onSaved: refreshConfig });
      else if (tab === 'goscie') guestsView(ctx, opts);
      else if (tab === 'blokady') closuresView(ctx);
      else if (tab === 'statystyki') statsView({ ...ctx, hashParams }, api);
      else {
        const fromHash = hashParams().get('dzien') ?? '';
        const date = opts.date ?? (DATE_RE.test(fromHash) ? fromHash : todayInWarsaw());
        day = dayView({
          ...ctx, floorSlot, reservations, toast, openForm, isWide: () => wide.matches, lostAccess: () => showMessage('To konto straciło dostęp do panelu.'),
          showDay: (d, rows) => { dayShown = d !== null; showDay(d, rows); },
        }, { date, week: !opts.date && hashParams().get('uklad') === 'tydzien' });
        return;
      }
      dayShown = false;
      showDay(null);
    }

    // Po zmianie ustawień widok dnia (stoliki do wyboru, domyślny czas, próg „nie przyszedł”) ma działać na nowych wartościach.
    async function refreshConfig() {
      try {
        const fresh = await api.config();
        Object.assign(settings, fresh.settings);
        tables.splice(0, tables.length, ...fresh.tables);
        floor.update();
      } catch (err) {
        console.error('Panel: odświeżenie konfiguracji', err);
      }
    }

    async function refreshInquiryCount() {
      try {
        const list = await api.inquiries();
        const n = list.filter((q) => q.status === 'new').length;
        inquiryCount.textContent = n ? String(n) : '';
        inquiryCount.hidden = !n;
      } catch (err) {
        console.error('Panel: zapytania (licznik)', err);
      }
    }

    render(layout);
    placeFloor();
    const start = hashParams().get('widok');
    open(known(start) ? start : 'dzien');
    refreshInquiryCount();

    // Co minutę: „spóźniają się”, „zaraz ktoś przyjdzie”, a po północy nowy dzień na planie.
    const minute = setInterval(() => (!dayShown && shown.date !== todayInWarsaw() ? showDay(null) : floor.update()), TICK_MS);

    // Kliknięcie w powiadomienie przy otwartym panelu: service worker przysyła wiadomość z zakładką.
    const onSwMessage = (e) => {
      if (e.data?.type !== 'rsaas-open') return;
      const tab = known(e.data.tab) ? e.data.tab : 'dzien';
      open(tab, tab === 'dzien' && DATE_RE.test(e.data.date ?? '') ? { date: e.data.date } : {});
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);

    stops.push(
      () => { navigator.serviceWorker?.removeEventListener('message', onSwMessage); pushBar.dispose(); document.removeEventListener('click', onDocClick); document.removeEventListener('keydown', onKey); },
      () => {
        form?.close();
        reservations.close();
        for (const stop of viewStops) stop?.();
        clearInterval(minute);
        clearTimeout(toastTimer);
        clearTimeout(changeTimer);
        wide.removeEventListener('change', onWide);
        floor.dispose();
      },
      v10 ? api.onWaitlistChange(() => current === 'dzien' && body.dispatchEvent(new CustomEvent('pn-refresh'))) : null,
      api.onReservationsChange(
        changed,
        (live) => {
          liveDot.textContent = live ? 'Połączono' : 'Brak połączenia';
          liveDot.title = live ? 'Zmiany pojawiają się same' : 'Brak podglądu na żywo, użyj Odśwież';
          liveDot.classList.toggle('is-off', !live);
        },
      ),
      api.onInquiriesChange(() => {
        refreshInquiryCount();
        if (current === 'zapytania') body.dispatchEvent(new CustomEvent('pn-refresh'));
      }),
    );
  }

  // ——— Zapytania o grupy ———

  function inquiriesView({ body, setHash, onStop }) {
    setHash({ widok: 'zapytania' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite', text: 'Wczytuję…' });
    const list = h('ol', { class: 'pn-list', 'aria-label': 'Zapytania' });
    body.replaceChildren(
      h('h1', { class: 'pn-section-title', text: 'Zapytania o grupy i lokal na wyłączność' }),
      h('p', { class: 'pn-hint', text: 'To nie są rezerwacje. Gość czeka na odpowiedź - odpisz z poczty albo zadzwoń, a potem oznacz jako obsłużone. Jeśli się umówicie, dodaj rezerwację telefoniczną albo blokadę.' }),
      status,
      list,
    );

    async function load() {
      let data;
      try {
        data = await api.inquiries();
      } catch (err) {
        console.error('Panel: zapytania', err);
        status.textContent = 'Nie udało się wczytać zapytań.';
        return;
      }
      status.textContent = data.length ? '' : 'Na razie nie ma zapytań.';
      list.replaceChildren(...data.map((q) => h('li', { class: `pn-row${q.status === 'handled' ? ' is-cancelled' : ''}` }, [
        h('div', { class: 'pn-when' }, [
          h('span', { class: 'pn-time', text: formatShortDate(q.date) }),
          h('span', { class: 'pn-meta', text: `${q.time ? `${q.time} · ` : ''}${formatPeople(q.party_size)}` }),
          h('span', { class: `pn-badge${q.status === 'new' ? '' : ' pn-badge-muted'}`, text: q.status === 'new' ? 'Oczekuje na odpowiedź' : 'Obsłużone' }),
          h('span', { class: 'pn-badge pn-badge-muted', text: q.kind === 'exclusive' ? 'lokal na wyłączność' : 'większa grupa' }),
          q.lang && q.lang !== 'pl' ? flagElement(q.lang, { className: 'pn-flag' }) : null,
        ]),
        h('div', { class: 'pn-who' }, [
          h('p', { class: 'pn-name', text: q.guest_name }),
          h('p', { class: 'pn-contact' }, [
            h('a', { class: 'pn-phone', href: `tel:${q.guest_phone}`, text: prettyPhone(q.guest_phone) }),
            h('a', { class: 'pn-mail', href: `mailto:${q.guest_email}?subject=${encodeURIComponent(`Re: zapytanie na ${formatShortDate(q.date)}`)}`, text: q.guest_email }),
          ]),
          q.message ? h('p', { class: 'pn-comment', text: `„${q.message}”` }) : null,
          h('p', { class: 'pn-created', text: `wysłane ${formatMoment(q.created_at)}` }),
        ]),
        h('div', { class: 'pn-row-actions' }, h('button', {
          type: 'button', class: 'pn-btn', text: q.status === 'new' ? 'Obsłużone' : 'Przywróć',
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try { await api.setInquiryStatus(q.id, q.status === 'new' ? 'handled' : 'new'); } catch (err) { console.error(err); }
            load();
          },
        })),
      ])));
    }
    const onRefresh = () => load();
    body.addEventListener('pn-refresh', onRefresh);
    onStop(() => body.removeEventListener('pn-refresh', onRefresh));
    load();
  }

  // ——— Baza gości ———

  function guestsView({ body, settings, v10, setHash, isOwner }, { guestId } = {}) {
    setHash({ widok: 'goscie' });
    const search = h('input', { type: 'search', class: 'pn-input', placeholder: 'Imię albo fragment numeru', 'aria-label': 'Szukaj gościa', autocomplete: 'off' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const list = h('ol', { class: 'pn-list', 'aria-label': 'Goście' });
    const detail = h('div');
    let timer = null;
    let seq = 0;
    let found = [];
    let only = 'all';
    const FILTERS = [['all', 'Wszyscy', () => true], ['regular', 'Stali', (g) => g.visits >= 3], ['noshow', 'Nie przyszli', (g) => g.no_shows > 0]];
    const filterBar = h('div', { class: 'pn-segment pn-guest-filter', role: 'group', 'aria-label': 'Których gości pokazać' }, FILTERS.map(([id, label]) => h('button', {
      type: 'button', class: 'pn-btn', text: label, 'aria-pressed': String(id === only),
      onclick: (e) => { only = id; for (const b of filterBar.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); draw(); },
    })));

    body.replaceChildren(
      h('h1', { class: 'pn-section-title', text: 'Goście' }),
      h('p', { class: 'pn-hint', text: `Gość = numer telefonu. ${v10 ? 'Trzymamy imię, numer, notatkę i liczniki (wizyty, spóźnienia, nieobecności). Wszystko znika samo' : 'Historia wizyt znika sama'} po ${settings.guest_retention_months} mies. od ostatniej rezerwacji. ${isOwner ? 'Gdy gość poprosi o usunięcie danych, otwórz go i kliknij „Usuń gościa”.' : 'Usunięcie gościa na jego prośbę robi właściciel restauracji.'} W notatce tylko to, co gość sam powiedział i co pomaga go obsłużyć.` }),
      search, filterBar, status, detail, list,
    );

    async function find() {
      const s = ++seq;
      status.textContent = 'Szukam…';
      let data;
      try {
        data = await api.guests(search.value.trim());
      } catch (err) {
        console.error('Panel: goście', err);
        status.textContent = 'Nie udało się wczytać gości.';
        return;
      }
      if (s !== seq) return;
      found = data;
      draw();
    }

    function draw() {
      const data = found.filter(FILTERS.find(([id]) => id === only)[2]);
      // Baza oddaje najwyżej 50 ostatnich gości: mówimy to wprost, żeby filtr nie udawał pełnej listy.
      const part = found.length >= 50 ? 'Szukamy wśród 50 ostatnich gości. Starszych znajdziesz po imieniu albo numerze.' : '';
      status.textContent = data.length ? part : ['Brak takich gości.', part].filter(Boolean).join(' ');
      list.replaceChildren(...data.map((g) => h('li', { class: 'pn-row pn-row-compact' }, [
        h('div', { class: 'pn-who' }, [
          h('button', { type: 'button', class: 'pn-name pn-name-link', text: g.name, onclick: () => showGuest(g.id) }),
          h('p', { class: 'pn-contact' }, h('a', { class: 'pn-phone', href: `tel:${g.phone}`, text: prettyPhone(g.phone) })),
        ]),
        h('p', { class: 'pn-guest' }, guestBadges(g)),
      ])));
    }

    async function showGuest(id) {
      detail.replaceChildren(h('p', { class: 'pn-status', text: 'Wczytuję…' }));
      let res;
      try {
        res = await api.guest(id);
      } catch (err) {
        console.error('Panel: gość', err);
        detail.replaceChildren(h('p', { class: 'pn-status', text: 'Nie udało się wczytać gościa.' }));
        return;
      }
      if (!res?.ok) { detail.replaceChildren(h('p', { class: 'pn-status', text: 'Tego gościa już nie ma w bazie.' })); return; }
      const g = res.guest;
      const note = h('textarea', { class: 'pn-input pn-textarea', maxlength: '500', rows: '2', 'aria-label': 'Notatka o gościu' });
      note.value = g.note ?? '';
      const noteStatus = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
      const OUT = { visit: 'był', no_show: 'nie przyszedł', upcoming: 'zarezerwowane', cancelled: 'odwołane' };

      detail.replaceChildren(h('section', { class: 'pn-form', 'aria-label': `Gość ${g.name}` }, [
        h('h2', { class: 'pn-form-title', text: g.name }),
        h('p', { class: 'pn-contact' }, [
          h('a', { class: 'pn-phone', href: `tel:${g.phone}`, text: prettyPhone(g.phone) }),
          g.email ? h('a', { class: 'pn-mail', href: `mailto:${g.email}`, text: g.email }) : null,
        ]),
        h('p', { class: 'pn-guest' }, guestBadges(g)),
        h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: 'Notatka' }), note]),
        h('p', { class: 'pn-hint', text: 'Tylko preferencje, np. ulubiony stolik. Bez informacji o zdrowiu (alergie, dieta z powodów zdrowotnych): te wpisuj w komentarzu do jednej rezerwacji, znika razem z nią.' }),
        h('div', { class: 'pn-actions' }, [
          h('button', {
            type: 'button', class: 'pn-btn', text: 'Zapisz notatkę',
            onclick: async () => {
              try {
                const r = await api.updateGuestNote(g.id, note.value);
                noteStatus.textContent = r?.ok ? 'Zapisano.' : 'Nie udało się zapisać.';
              } catch (err) { console.error(err); noteStatus.textContent = 'Nie udało się zapisać.'; }
            },
          }),
          isOwner ? h('button', {
            type: 'button', class: 'pn-btn pn-btn-danger', text: 'Usuń gościa',
            onclick: async () => {
              if (!window.confirm(`Usunąć ${g.name} (${prettyPhone(g.phone)}) z bazy gości?\n\nZnikną liczniki i notatka. Bieżące rezerwacje zostaną.`)) return;
              try {
                const r = await api.deleteGuest(g.id);
                if (r?.error === 'owner_only') { noteStatus.textContent = r.message || 'Gości może usuwać tylko właściciel restauracji.'; return; }
                detail.replaceChildren(h('p', { class: 'pn-status', text: r?.ok ? `Usunięto ${g.name} z bazy gości.` : 'Tego gościa już nie ma w bazie.' }));
                find();
              } catch (err) { console.error(err); noteStatus.textContent = 'Nie udało się usunąć.'; }
            },
          }) : null,
          h('button', { type: 'button', class: 'pn-link', text: 'Zamknij', onclick: () => detail.replaceChildren() }),
        ]),
        noteStatus,
        h('h3', { class: 'pn-label', text: 'Rezerwacje' }),
        res.history.length
          ? h('ul', { class: 'pn-history' }, res.history.map((v) => h('li', { class: v.outcome === 'no_show' ? 'is-warn' : '' },
            `${formatShortDate(v.date)} ${v.time} · ${formatPeople(v.party_size)} · ${OUT[v.outcome] ?? v.outcome}`)))
          : h('p', { class: 'pn-hint', text: 'Brak rezerwacji.' }),
      ]));
      detail.querySelector('h2')?.scrollIntoView?.({ block: 'nearest' });
    }

    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(find, 250); });
    find();
    if (guestId) showGuest(guestId);
  }

  // ——— Blokady ———

  function closuresView({ body, setHash }) {
    setHash({ widok: 'blokady' });
    const today = todayInWarsaw();
    let mode = 'days';
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const result = h('div');
    const list = h('ol', { class: 'pn-list', 'aria-label': 'Blokady' });
    const formBox = h('div');

    body.replaceChildren(
      h('h1', { class: 'pn-section-title', text: 'Blokady dni i godzin' }),
      h('p', { class: 'pn-hint', text: 'Święta, remont, zamknięta impreza albo nagła awaria. W zablokowanym czasie gość nie zarezerwuje online. Rezerwacje, które już są, zostają - po zapisaniu zobaczysz ich listę z telefonami.' }),
      formBox, result, status, list,
    );

    function renderForm() {
      const mk = (label, attrs) => {
        const input = h('input', { class: 'pn-input', ...attrs });
        return { input, node: h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: label }), input]) };
      };
      const from = mk(mode === 'days' ? 'Od dnia' : 'Dzień', { type: 'date', min: today, value: today, required: true });
      const to = mk('Do dnia (włącznie)', { type: 'date', min: today, value: today });
      const start = mk('Od godziny', { type: 'time', step: '900', value: '12:00' });
      const end = mk('Do godziny', { type: 'time', step: '900', value: '16:00' });
      const reason = mk('Powód (widzi tylko obsługa)', { type: 'text', maxlength: '120', placeholder: 'np. Wigilia, awaria kuchni' });
      const err = h('p', { class: 'pn-status', role: 'alert' });
      const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: 'Zablokuj' });

      const form = h('form', { class: 'pn-form', novalidate: true }, [
        h('div', { class: 'pn-segment', role: 'group', 'aria-label': 'Rodzaj blokady' }, [
          h('button', { type: 'button', class: 'pn-btn', 'aria-pressed': String(mode === 'days'), text: 'Cały dzień / kilka dni', onclick: () => { mode = 'days'; renderForm(); } }),
          h('button', { type: 'button', class: 'pn-btn', 'aria-pressed': String(mode === 'hours'), text: 'Kilka godzin', onclick: () => { mode = 'hours'; renderForm(); } }),
        ]),
        h('div', { class: 'pn-grid' }, mode === 'days' ? [from.node, to.node, reason.node] : [from.node, start.node, end.node, reason.node]),
        err,
        h('div', { class: 'pn-actions' }, submit),
      ]);
      from.input.addEventListener('change', () => { if (to.input.value < from.input.value) to.input.value = from.input.value; to.input.min = from.input.value; });

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        err.textContent = '';
        if (!DATE_RE.test(from.input.value)) { err.textContent = 'Wybierz dzień.'; return; }
        if (mode === 'days' && to.input.value && to.input.value < from.input.value) { err.textContent = '„Do dnia” jest przed „Od dnia”.'; return; }
        if (mode === 'hours' && (!start.input.value || !end.input.value)) { err.textContent = 'Podaj godziny.'; return; }
        submit.disabled = true;
        let res;
        try {
          res = await api.createClosure(mode === 'days'
            ? { from: from.input.value, to: to.input.value || from.input.value, reason: reason.input.value }
            : { from: from.input.value, start: start.input.value, end: end.input.value, reason: reason.input.value });
        } catch (er) {
          console.error('Panel: blokada', er);
          err.textContent = 'Nie udało się zapisać blokady.';
          submit.disabled = false;
          return;
        }
        submit.disabled = false;
        if (!res?.ok) {
          err.textContent = { in_past: 'Ten czas już minął.', invalid: 'Sprawdź daty i godziny (blokada najwyżej na rok).' }[res?.error] ?? 'Nie udało się zapisać blokady.';
          return;
        }
        showResult(res);
        load();
      });
      formBox.replaceChildren(form);
    }

    const closureText = (c) => { const { title, when } = closureRange(c); return `${title}, ${when}`; };

    function showResult(res) {
      const affected = res.affected ?? [];
      result.replaceChildren(h('div', { class: `pn-closure${affected.length ? ' is-warn' : ''}`, role: 'status' }, [
        h('p', {}, [h('strong', { text: 'Zablokowano: ' }), closureText(res.closure)]),
        affected.length
          ? h('div', {}, [
            h('p', { text: `W tym czasie są już rezerwacje (${affected.length}). Zadzwoń do gości albo anuluj w widoku dnia:` }),
            h('ul', { class: 'pn-history' }, affected.map((a) => h('li', {}, [
              `${formatShortDate(a.date)} ${a.time} · ${a.guest_name} · ${formatPeople(a.party_size)} · `,
              a.guest_phone ? h('a', { class: 'pn-phone', href: `tel:${a.guest_phone}`, text: prettyPhone(a.guest_phone) }) : 'bez telefonu',
            ]))),
          ])
          : h('p', { text: 'W tym czasie nie było żadnych rezerwacji.' }),
      ]));
    }

    async function load() {
      let data;
      try {
        data = await api.closures();
      } catch (err) {
        console.error('Panel: blokady', err);
        status.textContent = 'Nie udało się wczytać blokad.';
        return;
      }
      status.textContent = data.length ? '' : 'Brak zaplanowanych blokad.';
      list.replaceChildren(...data.map((c) => h('li', { class: 'pn-row pn-row-compact' }, [
        h('div', { class: 'pn-who' }, [
          h('p', { class: 'pn-name', text: closureRange(c).title }),
          h('p', { class: 'pn-meta', text: `${closureRange(c).when}${c.reason ? ` · ${c.reason}` : ''}` }),
        ]),
        h('div', { class: 'pn-row-actions' }, h('button', {
          type: 'button', class: 'pn-btn pn-btn-danger', text: 'Usuń blokadę',
          onclick: async (e) => {
            if (!window.confirm(`Usunąć blokadę: ${closureText(c)}?\n\nTen czas od razu wróci do rezerwacji online.`)) return;
            e.currentTarget.disabled = true;
            try { await api.deleteClosure(c.id); result.replaceChildren(); } catch (err) { console.error(err); }
            load();
          },
        })),
      ])));
    }

    renderForm();
    load();
  }

  // ——— Start ———

  if (location.hash.includes('type=recovery')) recoveryMode = true;

  api.onAuthChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') { showRecovery(); return; }
    if (event === 'SIGNED_OUT') { recoveryMode = false; view = null; route(null); return; }
    if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') route(session);
  });

  render(h('p', { class: 'pn-center', text: 'Wczytuję…' }));
  view = 'loading';
  api.getSession().then((session) => { if (!recoveryMode) route(session); });
}

