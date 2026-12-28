// Panel właściciela: logowanie, rezerwacje dnia (telefon, z ulicy, „nie przyszedł”), zapytania o grupy,
// baza gości, blokady dni i (tylko właściciel) ustawienia. mountPanel(root, api) — `api` z js/panel-api.js (albo atrapa w testach UI).
// Panel jest tylko po polsku.

import { h } from './dom.js';
import { todayInWarsaw, addDays, formatLongDate, formatShortDate, formatPeople, formatDuration, TIMEZONE } from './format.js';
import { normalizePhone, prettyPhone } from './phone.js';
import { normalizeEmail } from './email.js';
import { flagElement } from './flags.js';
import { settingsView } from './panel-settings.js';
import { mountPushBar } from './panel-push.js';
import { digestBar } from './panel-digest.js';
import { createFloor, createPlanPicker } from './panel-floor.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HIGHLIGHT_MS = 8000;
const TICK_MS = 60000;

const createdFmt = new Intl.DateTimeFormat('pl-PL', {
  timeZone: TIMEZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

const SOURCE_LABEL = { phone: 'telefon', walk_in: 'z ulicy' };
const REF_LABEL = { google: 'z Google', instagram: 'z Instagrama', facebook: 'z Facebooka' };

/** 1 rezerwacja · 2–4 rezerwacje · 5 rezerwacji · 12–14 rezerwacji · 22 rezerwacje */
function formatReservations(n) {
  if (n === 1) return '1 rezerwacja';
  const last = n % 10;
  const lastTwo = n % 100;
  return `${n} ${last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? 'rezerwacje' : 'rezerwacji'}`;
}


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
      backBtn,
      ...subTabs.map(([id, label]) => h('button', { type: 'button', class: 'pn-menu-item', text: label, onclick: () => { closeMenu(); open(id); } })),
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
      onclick: () => { if (current === 'dzien' || current === 'zapytania') body.dispatchEvent(new CustomEvent('pn-refresh')); else open(current); },
    });
    refreshBtn.innerHTML = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>';
    const onDocClick = (e) => { if (!gear.contains(e.target)) closeMenu(); };
    const onKey = (e) => { if (e.key === 'Escape' && !menu.hidden) { closeMenu(); gearBtn.focus(); } };
    function openMenu(fromKeyboard) { menu.hidden = false; gearBtn.setAttribute('aria-expanded', 'true'); if (fromKeyboard) menu.querySelector('.pn-menu-item:not([hidden])').focus(); }
    function closeMenu() { menu.hidden = true; gearBtn.setAttribute('aria-expanded', 'false'); }
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKey);

    const layout = h('div', { class: 'pn-day' }, [
      // Zakładki od razu w górnym pasku (zamiast samego napisu „Rezerwacje”).
      h('header', { class: 'pn-bar' }, [
        tabBar,
        liveDot,
        refreshBtn,
        gear,
      ]),
      body,
    ]);

    function setHash(params) {
      history.replaceState(null, '', `${location.pathname}${location.search}#${new URLSearchParams(params)}`);
    }

    function open(tab, opts = {}) {
      for (const stop of viewStops) stop?.();
      viewStops = [];
      current = tab;
      tabBar.replaceChildren(...tabs.map(([id, label]) => h('a', {
        href: `#widok=${id}`, class: 'pn-tab', 'aria-current': id === tab ? 'page' : null,
        onclick: (e) => { e.preventDefault(); open(id); },
      }, [label, id === 'zapytania' ? inquiryCount : null])));
      const target = body;
      const inSub = subTabs.some(([id]) => id === tab);
      gearBtn.classList.toggle('is-active', inSub);
      backBtn.hidden = !inSub;
      const ctx = { body: target, settings, tables, setHash, onStop: (fn) => viewStops.push(fn), open, isOwner };
      if (tab === 'zapytania') inquiriesView(ctx);
      else if (tab === 'powiadomienia') {
        target.replaceChildren(h('h1', { class: 'pn-section-title', text: 'Powiadomienia' }), pushBar.node,
          h('p', { class: 'pn-push-none', text: 'Na tym urządzeniu powiadomienia na telefon nie są dostępne. Otwórz panel na telefonie, ze skrótu na ekranie głównym.' }),
          ...(isOwner ? [digestBar(api, { onSettings: () => open('ustawienia') })] : []));
      }
      else if (tab === 'ustawienia' && isOwner) settingsView(ctx, api, { onSaved: refreshConfig });
      else if (tab === 'goscie') guestsView(ctx, opts);
      else if (tab === 'blokady') closuresView(ctx);
      else if (tab === 'statystyki') statsView(ctx);
      else dayView(ctx, opts.date ?? (DATE_RE.test(hashParams().get('dzien') ?? '') ? hashParams().get('dzien') : todayInWarsaw()));
    }

    // Po zmianie ustawień widok dnia (stoliki do wyboru, domyślny czas, próg „nie przyszedł”) ma działać na nowych wartościach.
    async function refreshConfig() {
      try {
        const fresh = await api.config();
        Object.assign(settings, fresh.settings);
        tables.splice(0, tables.length, ...fresh.tables);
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
    const start = hashParams().get('widok');
    open(known(start) ? start : 'dzien');
    refreshInquiryCount();

    // Kliknięcie w powiadomienie przy otwartym panelu: service worker przysyła wiadomość z zakładką.
    const onSwMessage = (e) => {
      if (e.data?.type !== 'rsaas-open') return;
      const tab = known(e.data.tab) ? e.data.tab : 'dzien';
      open(tab, tab === 'dzien' && DATE_RE.test(e.data.date ?? '') ? { date: e.data.date } : {});
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);

    stops.push(
      () => { navigator.serviceWorker?.removeEventListener('message', onSwMessage); pushBar.dispose(); document.removeEventListener('click', onDocClick); document.removeEventListener('keydown', onKey); },
      () => { for (const stop of viewStops) stop?.(); },
      api.onReservationsChange(
        () => current === 'dzien' && body.dispatchEvent(new CustomEvent('pn-refresh')),
        (live) => {
          liveDot.textContent = live ? 'Live' : 'Offline';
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

  // ——— Widok dnia ———

  function dayView(ctx, initialDate) {
    const { body, settings, tables, setHash, onStop, open, isOwner } = ctx;
    let date = initialDate;
    let rows = [];
    let closures = [];
    let knownIds = null;          // null = pierwsze wczytanie dnia, bez podświetlania
    const fresh = new Map();      // id → timeout podświetlenia
    let showCancelled = false;
    let loadSeq = 0;
    let adding = null;            // null | 'phone' | 'walk_in'
    let dayMode = 'list';         // 'list' | 'floor' (plan sali z góry)
    let picker = null;            // wybór stolika na planie w formularzu „Gość z ulicy”

    // Wiersz daty: „Piątek, 11 grudnia 2026 · dziś” + ikona kalendarza. „dziś” to przycisk (wraca na dziś),
    // kalendarz otwiera systemowy wybór dnia z ukrytego pola daty.
    const dateText = h('span');
    const todayBtn = h('button', { type: 'button', class: 'pn-date-today', text: 'dziś' });
    const dateInput = h('input', { type: 'date', class: 'pn-date-picker', tabindex: '-1', 'aria-hidden': 'true' });
    // Cały napis z datą + ikona to jeden przycisk otwierający kalendarz.
    const calBtn = h('button', { type: 'button', class: 'pn-cal', title: 'Wybierz dzień z kalendarza' }, [dateText]);
    const dateLabel = h('h1', { class: 'pn-date', 'aria-live': 'polite' }, [h('span', { class: 'pn-cal-wrap' }, [calBtn, dateInput])]);
    calBtn.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/></svg>');
    calBtn.addEventListener('click', () => {
      try { dateInput.showPicker(); } catch { dateInput.focus(); dateInput.click(); }
    });
    const counters = h('p', { class: 'pn-counters' });
    const cancelledToggle = h('button', { type: 'button', class: 'pn-link', 'aria-pressed': 'false' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const actionStatus = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const closureBox = h('div');
    const formBox = h('div');
    const list = h('ol', { class: 'pn-list', 'aria-label': 'Rezerwacje' });
    const floor = createFloor({ api, tables, settings, isOwner, getRows: () => rows, getDate: () => date, getToday: todayInWarsaw, renderRow });
    floor.node.hidden = true;
    const modeBtn = (mode, label) => h('button', {
      type: 'button', class: 'pn-btn', text: label, 'aria-pressed': String(mode === dayMode),
      onclick: () => setMode(mode),
    });
    const modeBox = h('div', { class: 'pn-segment pn-viewmode', role: 'group', 'aria-label': 'Widok dnia' });

    body.replaceChildren(
      h('div', { class: 'pn-nav' }, [
        h('button', { type: 'button', class: 'pn-round', 'aria-label': 'Poprzedni dzień', text: '‹', onclick: () => go(addDays(date, -1)) }),
        h('div', { class: 'pn-date-wrap' }, [dateLabel, todayBtn]),
        h('button', { type: 'button', class: 'pn-round', 'aria-label': 'Następny dzień', text: '›', onclick: () => go(addDays(date, 1)) }),
      ]),
      h('div', { class: 'pn-add' }, [
        h('button', { type: 'button', class: 'pn-btn pn-btn-primary', text: '+ Rezerwacja telefoniczna', onclick: () => toggleForm('phone') }),
        h('button', { type: 'button', class: 'pn-btn', text: '+ Gość z ulicy', onclick: () => toggleForm('walk_in') }),
      ]),
      formBox,
      closureBox,
      h('div', { class: 'pn-summary' }, [counters, cancelledToggle]),
      status,
      modeBox,
      actionStatus,
      list,
      floor.node,
    );
    renderModeBox();

    todayBtn.addEventListener('click', () => go(todayInWarsaw()));
    dateInput.addEventListener('change', () => { if (DATE_RE.test(dateInput.value)) go(dateInput.value); });
    cancelledToggle.addEventListener('click', () => { showCancelled = !showCancelled; renderList(); });
    const onRefresh = () => load();
    body.addEventListener('pn-refresh', onRefresh);
    onStop(() => body.removeEventListener('pn-refresh', onRefresh));
    // „Spóźnia się” i przycisk „Nie przyszedł” pojawiają się z upływem czasu — co minutę odświeżamy widok.
    const tick = setInterval(() => renderList(), TICK_MS);
    onStop(() => clearInterval(tick));
    onStop(() => { for (const t of fresh.values()) clearTimeout(t); });
    onStop(() => floor.dispose());

    function renderModeBox() {
      modeBox.replaceChildren(modeBtn('list', 'Lista'), modeBtn('floor', 'Sala'));
    }

    function setMode(mode) {
      dayMode = mode;
      renderModeBox();
      list.hidden = mode === 'floor';
      floor.node.hidden = mode !== 'floor';
      renderList();
    }

    function go(next) {
      if (next === date) return;
      date = next;
      knownIds = null;
      actionStatus.textContent = '';
      setHash({ widok: 'dzien', dzien: date });
      if (adding) renderForm();
      load();
    }

    // ——— Dodawanie: telefon / z ulicy ———

    function toggleForm(kind) {
      adding = adding === kind ? null : kind;
      renderForm(true);
    }

    function renderForm(reveal = false) {
      if (!adding) { picker = null; formBox.replaceChildren(); return; }
      const walkIn = adding === 'walk_in';
      const f = (label, { tag, options, ...attrs }, wide) => {
        const input = tag === 'select'
          ? h('select', { class: 'pn-input', ...attrs }, options)
          : h('input', { class: 'pn-input', ...attrs });
        return { input, node: h('label', { class: `pn-field${wide ? ' pn-wide' : ''}` }, [h('span', { class: 'pn-label', text: label }), input]) };
      };
      const durOptions = [...new Set([...settings.durations_min, 60, 45])].sort((a, b) => a - b)
        .map((m) => h('option', { value: String(m), text: formatDuration(m), selected: m === (walkIn ? 60 : settings.default_duration_min) }));
      const tableOptions = [h('option', { value: '', text: 'Dobierz automatycznie' }),
        ...tables.map((t) => h('option', { value: String(t.id), text: `Stolik ${t.label} (${t.seats}-os.)` }))];

      const dateF = f('Dzień', { type: 'date', value: date, required: true });
      const timeF = f('Godzina', { type: 'time', step: '300', required: true });
      const partyF = f('Liczba osób', { type: 'number', inputmode: 'numeric', min: '1', max: '50', value: '2', required: true });
      const durF = f('Czas przy stoliku', { tag: 'select', options: durOptions });
      const nameF = f(walkIn ? 'Imię (opcjonalnie)' : 'Imię', { type: 'text', maxlength: '80', autocomplete: 'off' });
      const phoneF = f(walkIn ? 'Telefon (opcjonalnie)' : 'Telefon', { type: 'tel', inputmode: 'tel', maxlength: '20', autocomplete: 'off', placeholder: '600 100 200' });
      const emailF = f('E-mail (opcjonalnie, wyślemy potwierdzenie)', { type: 'email', inputmode: 'email', maxlength: '254', autocomplete: 'off' }, true);
      const langF = f('Język maila', { tag: 'select', options: [['pl', 'polski'], ['en', 'angielski'], ['de', 'niemiecki'], ['uk', 'ukraiński']].map(([v, l]) => h('option', { value: v, text: l })) });
      const commentF = f('Komentarz', { type: 'text', maxlength: '500', autocomplete: 'off' }, true);
      const tableF = f('Stolik', { tag: 'select', options: tableOptions });
      picker = walkIn && tables.length
        ? createPlanPicker({
          tables, settings, getRows: () => rows, isToday: () => date === todayInWarsaw(),
          onPick: (id) => { tableF.input.value = id === null ? '' : String(id); },
        })
        : null;
      tableF.input.addEventListener('change', () => picker?.set(tableF.input.value ? Number(tableF.input.value) : null));
      const formStatus = h('p', { class: 'pn-status', role: 'alert' });
      const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: walkIn ? 'Posadź teraz' : 'Zapisz rezerwację' });
      let requestId = crypto.randomUUID();

      const form = h('form', { class: 'pn-form', novalidate: true }, [
        h('h2', { class: 'pn-form-title', text: walkIn ? 'Gość z ulicy, od teraz' : 'Rezerwacja telefoniczna' }),
        h('div', { class: 'pn-grid' }, [
          ...(walkIn ? [] : [dateF.node, timeF.node]),
          partyF.node, durF.node, nameF.node, phoneF.node,
          ...(walkIn ? [] : [emailF.node, langF.node]),
          tableF.node, ...(picker ? [h('div', { class: 'pn-field pn-wide' }, [h('span', { class: 'pn-label', text: 'Albo stuknij stolik na planie' }), picker.node])] : []), commentF.node,
        ]),
        h('p', { class: 'pn-hint', text: walkIn
          ? 'Stolik będzie zajęty od teraz na wybrany czas, więc online nikt go w tym czasie nie zarezerwuje.'
          : 'Bez limitów dla gości online (wyprzedzenie, godziny, blokady). Podwójnej rezerwacji stolika system i tak nie przepuści.' }),
        formStatus,
        h('div', { class: 'pn-actions' }, [submit, h('button', { type: 'button', class: 'pn-btn', text: 'Anuluj', onclick: () => toggleForm(adding) })]),
      ]);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        formStatus.textContent = '';
        const party = Number(partyF.input.value);
        const phoneRaw = phoneF.input.value.trim();
        const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
        const emailRaw = walkIn ? '' : emailF.input.value.trim();
        const email = emailRaw ? normalizeEmail(emailRaw) : null;
        const problems = [];
        if (!walkIn && !DATE_RE.test(dateF.input.value)) problems.push('dzień');
        if (!walkIn && !/^\d{2}:\d{2}$/.test(timeF.input.value)) problems.push('godzina');
        if (!Number.isInteger(party) || party < 1 || party > 50) problems.push('liczba osób');
        if (!walkIn && !nameF.input.value.trim()) problems.push('imię');
        if ((!walkIn && !phone) || (phoneRaw && !phone)) problems.push('telefon');
        if (emailRaw && !email) problems.push('e-mail');
        if (problems.length) { formStatus.textContent = `Sprawdź: ${problems.join(', ')}.`; return; }

        submit.disabled = true;
        let res;
        try {
          res = await api.createReservation({
            requestId, source: adding, date: walkIn ? null : dateF.input.value, time: walkIn ? null : timeF.input.value,
            party, duration: Number(durF.input.value), name: nameF.input.value.trim() || null, phone, email,
            comment: commentF.input.value.trim() || null, tableId: tableF.input.value ? Number(tableF.input.value) : null,
            lang: walkIn ? 'pl' : langF.input.value,
          });
        } catch (err) {
          console.error('Panel: dodanie rezerwacji', err);
          formStatus.textContent = err?.code === '42501' ? 'To konto straciło dostęp do panelu.' : 'Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.';
          submit.disabled = false;
          return;
        }
        submit.disabled = false;
        if (!res?.ok) {
          requestId = crypto.randomUUID();
          formStatus.textContent = {
            no_table: 'Nie ma wolnego stolika z taką liczbą miejsc na ten czas. Skróć czas albo wybierz stolik ręcznie, jeśli wiesz, że się zwolni.',
            table_taken: 'Ten stolik jest w tym czasie zajęty. Wybierz inny albo „Dobierz automatycznie”.',
            invalid: 'Coś w danych się nie zgadza (godzina sprzed ponad 12 godz.? za mały stolik?).',
          }[res?.error] ?? 'Nie udało się zapisać.';
          return;
        }
        const r = res.reservation;
        let mailNote = '';
        if (res.cancel_token) {
          const mail = await api.sendConfirmation(res.cancel_token);
          mailNote = mail?.ok && mail.email === 'sent' ? ' Potwierdzenie poszło mailem.' : ' Mail z potwierdzeniem nie wyszedł.';
        }
        actionStatus.textContent = `Zapisano: ${r.guest_name}, ${formatShortDate(r.date)} ${r.time}-${r.end_time}, ${formatPeople(r.party_size)}.${mailNote}`;
        adding = null;
        renderForm();
        if (r.date !== date) go(r.date); else load();
      });

      formBox.replaceChildren(form);
      // Po kliknięciu „+ Rezerwacja telefoniczna” / „+ Gość z ulicy” przewiń tak, żeby było widać pola formularza.
      (walkIn ? partyF : dateF).input.focus({ preventScroll: reveal });
      if (reveal) {
        const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        form.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
      }
    }

    // ——— Lista ———

    async function load() {
      const seq = ++loadSeq;
      const isToday = date === todayInWarsaw();
      dateText.textContent = formatLongDate(date);
      dateInput.value = date;
      todayBtn.classList.toggle('is-today', isToday);
      todayBtn.setAttribute('aria-label', isToday ? 'Dziś (pokazany dzień)' : 'Wróć na dziś');
      if (knownIds === null) {
        list.replaceChildren();
        status.textContent = 'Wczytuję…';
      }

      let data;
      try {
        [data, closures] = await Promise.all([api.dayReservations(date), api.closures(date)]);
      } catch (err) {
        if (seq !== loadSeq) return;
        console.error('Panel: staff_reservations', err);
        if (err?.code === '42501') { showMessage('To konto straciło dostęp do panelu.'); return; }
        status.textContent = 'Nie udało się wczytać rezerwacji. Sprawdź połączenie i kliknij „Odśwież”.';
        return;
      }
      if (seq !== loadSeq) return;

      if (knownIds !== null) {
        for (const r of data) {
          if (!knownIds.has(r.id) && !fresh.has(r.id)) {
            fresh.set(r.id, setTimeout(() => { fresh.delete(r.id); renderList(); }, HIGHLIGHT_MS));
          }
        }
      }
      knownIds = new Set(data.map((r) => r.id));
      rows = data;
      status.textContent = '';
      renderClosures();
      renderList();
    }

    function renderClosures() {
      closureBox.replaceChildren(...(closures ?? []).map((c) => h('p', { class: 'pn-closure' }, [
        h('strong', { text: 'Blokada: ' }),
        `${c.from_date === date ? c.from_time : 'od wcześniej'}-${c.to_date === date ? c.to_time : c.to_date > date ? 'do końca dnia' : c.to_time}`,
        c.reason ? ` · ${c.reason}` : '',
        ' · online nie da się w tym czasie zarezerwować. ',
        h('button', { type: 'button', class: 'pn-link', text: 'Zarządzaj blokadami', onclick: () => open('blokady') }),
      ])));
    }

    function renderList() {
      if (dayMode === 'floor') floor.update();
      picker?.redraw();
      const active = rows.filter((r) => r.status === 'confirmed');
      const noShows = rows.filter((r) => r.status === 'no_show').length;
      const cancelled = rows.filter((r) => r.status === 'cancelled').length;
      const guests = active.reduce((sum, r) => sum + r.party_size, 0);
      const walkIns = active.filter((r) => r.source === 'walk_in').length;

      counters.textContent = active.length === 0
        ? 'Brak rezerwacji'
        : `${formatReservations(active.length)} · ${formatPeople(guests)}${walkIns ? ` · w tym z ulicy: ${walkIns}` : ''}${noShows ? ` · nie przyszło: ${noShows}` : ''}`;

      cancelledToggle.hidden = cancelled === 0 || dayMode === 'floor';
      cancelledToggle.setAttribute('aria-pressed', String(showCancelled));
      cancelledToggle.textContent = showCancelled ? `Ukryj anulowane (${cancelled})` : `Pokaż anulowane (${cancelled})`;

      const visible = rows.filter((r) => r.status !== 'cancelled' || showCancelled);
      if (visible.length === 0) {
        list.replaceChildren(h('li', { class: 'pn-empty', text: 'Na ten dzień nie ma rezerwacji.' }));
        return;
      }
      list.replaceChildren(...visible.map(renderRow));
    }

    function renderRow(r) {
      const isCancelled = r.status === 'cancelled';
      const isNoShow = r.status === 'no_show';
      const minutesLate = (Date.now() - new Date(r.starts_at).getTime()) / 60000;
      const arrived = Boolean(r.arrived_at);
      const late = r.status === 'confirmed' && r.source !== 'walk_in' && !arrived && minutesLate >= settings.noshow_grace_min
        && minutesLate < settings.noshow_grace_min + 180;
      // „Przyszli”: od godziny przed startem, dopóki trwa okno „spóźnia się”.
      const canArrive = r.status === 'confirmed' && r.source !== 'walk_in' && !arrived && minutesLate >= -60 && minutesLate < settings.noshow_grace_min + 180;

      const contact = [];
      if (r.guest_phone) contact.push(h('a', { class: 'pn-phone', href: `tel:${r.guest_phone}`, text: prettyPhone(r.guest_phone) }));
      if (r.guest_email) contact.push(h('a', { class: 'pn-mail', href: `mailto:${r.guest_email}`, text: r.guest_email }));

      const badges = [
        fresh.has(r.id) ? h('span', { class: 'pn-badge', text: 'Nowa' }) : null,
        SOURCE_LABEL[r.source] ? h('span', { class: 'pn-badge pn-badge-muted', text: SOURCE_LABEL[r.source] }) : null,
        r.ref ? h('span', { class: 'pn-badge pn-badge-muted', text: Object.hasOwn(REF_LABEL, r.ref) ? REF_LABEL[r.ref] : `źródło: ${r.ref}` }) : null,
        r.lang && r.lang !== 'pl' ? flagElement(r.lang, { className: 'pn-flag' }) : null,
        r.revision > 0 ? h('span', { class: 'pn-badge pn-badge-muted', text: 'zmieniona przez gościa' }) : null,
        isCancelled ? h('span', { class: 'pn-badge pn-badge-muted', text: r.cancelled_via === 'guest' ? 'Odwołana przez gościa' : 'Anulowana' }) : null,
        isNoShow ? h('span', { class: 'pn-badge pn-badge-warn', text: 'Nie przyszedł' }) : null,
        late ? h('span', { class: 'pn-badge pn-badge-warn', text: `Spóźnia się ${Math.floor(minutesLate)} min` }) : null,
        arrived && r.status === 'confirmed' ? h('span', { class: 'pn-badge pn-badge-muted', text: 'Są na miejscu' }) : null,
      ];

      const stats = [];
      if (r.guest_id) {
        if (r.guest_visits > 0) stats.push(h('span', { class: 'pn-guest-stat', text: `${r.guest_visits + 1}. wizyta` }));
        if (r.guest_no_shows > 0) stats.push(h('span', { class: 'pn-guest-stat is-warn', text: `nie przyszedł: ${r.guest_no_shows}×` }));
      }

      const actions = [];
      if (canArrive) {
        actions.push(h('button', {
          type: 'button', class: 'pn-btn', text: 'Przyszli',
          'aria-label': `Przyszli: ${r.guest_name}, ${r.start_time}`,
          onclick: (e) => markArrived(r, true, e.currentTarget),
        }));
      }
      if (arrived && r.status === 'confirmed') {
        actions.push(h('button', { type: 'button', class: 'pn-btn', text: 'Cofnij', 'aria-label': `Cofnij „przyszli”: ${r.guest_name}`, onclick: (e) => markArrived(r, false, e.currentTarget) }));
      }
      if (r.status === 'confirmed' && !arrived && minutesLate >= settings.noshow_grace_min && r.source !== 'walk_in') {
        actions.push(h('button', {
          type: 'button', class: 'pn-btn pn-btn-warn', text: 'Nie przyszedł',
          'aria-label': `Nie przyszedł: ${r.guest_name}, ${r.start_time}`,
          onclick: (e) => markNoShow(r, e.currentTarget),
        }));
      }
      if (isNoShow) {
        actions.push(h('button', { type: 'button', class: 'pn-btn', text: 'Cofnij', 'aria-label': `Cofnij „nie przyszedł”: ${r.guest_name}`, onclick: (e) => undoNoShow(r, e.currentTarget) }));
      }
      if (r.status === 'confirmed') {
        actions.push(h('button', {
          type: 'button', class: 'pn-btn pn-btn-danger', text: 'Anuluj',
          'aria-label': `Anuluj rezerwację: ${r.guest_name}, ${r.start_time}`,
          onclick: (e) => cancel(r, e.currentTarget),
        }));
      }

      return h('li', { class: `pn-row${isCancelled || isNoShow ? ' is-cancelled' : ''}${fresh.has(r.id) ? ' is-new' : ''}${late ? ' is-late' : ''}` }, [
        h('div', { class: 'pn-when' }, [
          h('span', { class: 'pn-time', text: `${r.start_time}-${r.end_time}` }),
          h('span', { class: 'pn-meta', text: `${formatPeople(r.party_size)} · stolik ${r.table_label}${r.table_seats ? ` (${r.table_seats}-os.)` : ''}` }),
          ...badges,
        ]),
        h('div', { class: 'pn-who' }, [
          r.guest_id
            ? h('button', { type: 'button', class: 'pn-name pn-name-link', text: r.guest_name, title: 'Historia gościa', onclick: () => open('goscie', { guestId: r.guest_id }) })
            : h('p', { class: 'pn-name', text: r.guest_name }),
          stats.length ? h('p', { class: 'pn-guest' }, stats) : null,
          r.guest_note ? h('p', { class: 'pn-note', text: `Notatka: ${r.guest_note}` }) : null,
          contact.length ? h('p', { class: 'pn-contact' }, contact) : null,
          r.comment ? h('p', { class: 'pn-comment', text: `„${r.comment}”` }) : null,
          h('p', { class: 'pn-created', text: `przyjęta ${createdFmt.format(new Date(r.created_at))}` }),
        ]),
        actions.length ? h('div', { class: 'pn-row-actions' }, actions) : null,
      ]);
    }

    async function cancel(r, button) {
      const ok = window.confirm(`Anulować rezerwację?\n\n${r.guest_name}, ${r.start_time}-${r.end_time}, ${formatPeople(r.party_size)}\n\nGodzina od razu wróci do puli dla gości.`);
      if (!ok) return;
      button.disabled = true;
      try {
        const res = await api.cancel(r.id);
        actionStatus.textContent = res?.ok ? `Anulowano: ${r.guest_name}, ${r.start_time}.` : 'Ta rezerwacja była już anulowana.';
      } catch (err) {
        console.error('Panel: cancel', err);
        actionStatus.textContent = 'Nie udało się anulować. Spróbuj ponownie.';
        button.disabled = false;
      }
      load();
    }

    async function markNoShow(r, button) {
      button.disabled = true;
      try {
        const res = await api.markNoShow(r.id);
        actionStatus.textContent = res?.ok
          ? `${r.guest_name} (${r.start_time}): nie przyszedł. Stolik jest wolny.`
          : { too_early: 'Jeszcze za wcześnie, gość ma czas na dojście.', not_confirmed: 'Ta rezerwacja ma już inny status.' }[res?.error] ?? 'Nie udało się.';
      } catch (err) {
        console.error('Panel: no-show', err);
        actionStatus.textContent = 'Nie udało się. Spróbuj ponownie.';
        button.disabled = false;
      }
      load();
    }

    async function markArrived(r, arrivedNow, button) {
      button.disabled = true;
      try {
        const res = await api.markArrived(r.id, arrivedNow);
        actionStatus.textContent = res?.ok
          ? (arrivedNow ? `${r.guest_name} (${r.start_time}): są na miejscu.` : `Cofnięto: ${r.guest_name} jeszcze nie przyszedł.`)
          : { too_early: 'To więcej niż godzina przed rezerwacją.', not_confirmed: 'Ta rezerwacja ma już inny status.' }[res?.error] ?? 'Nie udało się.';
      } catch (err) {
        console.error('Panel: arrived', err);
        actionStatus.textContent = 'Nie udało się. Spróbuj ponownie.';
        button.disabled = false;
      }
      load();
    }

    async function undoNoShow(r, button) {
      button.disabled = true;
      try {
        const res = await api.undoNoShow(r.id);
        actionStatus.textContent = res?.ok
          ? `Cofnięto: ${r.guest_name} jednak przyszedł.`
          : res?.error === 'table_taken' ? 'Stolik zajął już ktoś inny - posadź gościa przez „+ Gość z ulicy”.' : 'Nie udało się.';
      } catch (err) {
        console.error('Panel: undo no-show', err);
        actionStatus.textContent = 'Nie udało się. Spróbuj ponownie.';
        button.disabled = false;
      }
      load();
    }

    setHash({ widok: 'dzien', dzien: date });
    load();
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
          h('p', { class: 'pn-created', text: `wysłane ${createdFmt.format(new Date(q.created_at))}` }),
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

  function guestsView({ body, settings, setHash, isOwner }, { guestId } = {}) {
    setHash({ widok: 'goscie' });
    const search = h('input', { type: 'search', class: 'pn-input', placeholder: 'Imię albo fragment numeru', 'aria-label': 'Szukaj gościa', autocomplete: 'off' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
    const list = h('ol', { class: 'pn-list', 'aria-label': 'Goście' });
    const detail = h('div');
    let timer = null;
    let seq = 0;

    body.replaceChildren(
      h('h1', { class: 'pn-section-title', text: 'Goście' }),
      h('p', { class: 'pn-hint', text: `Gość = numer telefonu. Historia wizyt znika sama po ${settings.guest_retention_months} mies. od ostatniej rezerwacji. ${isOwner ? 'Gdy gość poprosi o usunięcie danych, otwórz go i kliknij „Usuń gościa”.' : 'Usunięcie gościa na jego prośbę robi właściciel restauracji.'} W notatce tylko to, co gość sam powiedział i co pomaga go obsłużyć.` }),
      search, status, detail, list,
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
      status.textContent = data.length ? '' : 'Brak gości dla tego wyszukiwania.';
      list.replaceChildren(...data.map((g) => h('li', { class: 'pn-row pn-row-compact' }, [
        h('div', { class: 'pn-who' }, [
          h('button', { type: 'button', class: 'pn-name pn-name-link', text: g.name, onclick: () => showGuest(g.id) }),
          h('p', { class: 'pn-contact' }, h('a', { class: 'pn-phone', href: `tel:${g.phone}`, text: prettyPhone(g.phone) })),
        ]),
        h('p', { class: 'pn-guest' }, [
          h('span', { class: 'pn-guest-stat', text: `wizyty: ${g.visits}` }),
          g.no_shows ? h('span', { class: 'pn-guest-stat is-warn', text: `nie przyszedł: ${g.no_shows}×` }) : null,
        ]),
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
        h('p', { class: 'pn-guest' }, [
          h('span', { class: 'pn-guest-stat', text: `wizyty: ${g.visits}` }),
          h('span', { class: `pn-guest-stat${g.no_shows ? ' is-warn' : ''}`, text: `nie przyszedł: ${g.no_shows}×` }),
        ]),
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
              if (!window.confirm(`Usunąć ${g.name} (${prettyPhone(g.phone)}) z bazy gości?\n\nZniknie historia wizyt i notatka. Bieżące rezerwacje zostaną.`)) return;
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
        h('h3', { class: 'pn-label', text: 'Historia' }),
        res.history.length
          ? h('ul', { class: 'pn-history' }, res.history.map((v) => h('li', { class: v.outcome === 'no_show' ? 'is-warn' : '' },
            `${formatShortDate(v.date)} ${v.time} · ${formatPeople(v.party_size)} · ${OUT[v.outcome] ?? v.outcome}`)))
          : h('p', { class: 'pn-hint', text: 'Brak wizyt w historii.' }),
      ]));
      detail.querySelector('h2')?.scrollIntoView?.({ block: 'nearest' });
    }

    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(find, 250); });
    find();
    if (guestId) showGuest(guestId);
  }

  // ——— Blokady ———

  // ——— Statystyki: skąd przychodzą rezerwacje ———

  const CHANNEL_LABEL = { google: 'Google', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' };
  function channelLabel(c) {
    if (c.source === 'phone') return 'Telefon';
    if (c.source === 'walk_in') return 'Z ulicy';
    if (!c.ref) return 'Strona (bez źródła)';
    return Object.hasOwn(CHANNEL_LABEL, c.ref) ? CHANNEL_LABEL[c.ref] : `Link „${c.ref}”`;
  }

  function statsView({ body, setHash }) {
    setHash({ widok: 'statystyki' });
    const today = todayInWarsaw();
    const monthStart = `${today.slice(0, 8)}01`;
    const prevMonthEnd = addDays(monthStart, -1);
    const PERIODS = [
      ['7', 'Ostatnie 7 dni', addDays(today, -6), today],
      ['30', 'Ostatnie 30 dni', addDays(today, -29), today],
      ['month', 'Ten miesiąc', monthStart, today],
      ['prev', 'Poprzedni miesiąc', `${prevMonthEnd.slice(0, 8)}01`, prevMonthEnd],
      ['year', 'Ten rok', `${today.slice(0, 4)}-01-01`, today],
      ['next', 'Najbliższe 30 dni', today, addDays(today, 29)],
    ];
    let period = PERIODS.some(([id]) => id === hashParams().get('okres')) ? hashParams().get('okres') : '30';

    const pills = h('div', { class: 'pn-pills', role: 'group', 'aria-label': 'Okres' });
    const summary = h('p', { class: 'pn-summary' });
    const list = h('ol', { class: 'pn-stats', 'aria-label': 'Rezerwacje według źródła' });
    const note = h('p', { class: 'pn-hint' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });

    body.replaceChildren(
      h('h1', { class: 'pn-section-title', text: 'Skąd przychodzą goście' }),
      h('p', { class: 'pn-hint', text: 'Rezerwacje według dnia wizyty, bez odwołanych. Google i Instagram liczą się, gdy gość wszedł przez link z wizytówki albo z bio (dopisek ?ref=…). „Strona (bez źródła)” to wszyscy, którzy trafili na stronę inaczej.' }),
      pills, status, summary, list, note,
    );

    function renderPills() {
      pills.replaceChildren(...PERIODS.map(([id, label]) => h('button', {
        type: 'button', class: 'pn-pill', 'aria-pressed': String(id === period), text: label,
        onclick: () => { period = id; setHash({ widok: 'statystyki', okres: id }); renderPills(); load(); },
      })));
    }

    async function load() {
      const [, , from, to] = PERIODS.find(([id]) => id === period);
      status.textContent = 'Liczę…';
      try {
        const res = await api.stats(from, to);
        if (!res?.ok) throw new Error(res?.error ?? 'stats');
        status.textContent = '';
        const rows = res.channels;
        const total = rows.reduce((n, c) => n + c.bookings, 0);
        const guests = rows.reduce((n, c) => n + c.guests, 0);
        const noShows = rows.reduce((n, c) => n + c.no_shows, 0);
        const cancelled = rows.reduce((n, c) => n + c.cancelled, 0);
        const range = `${formatShortDate(from)} - ${formatShortDate(to)}`;
        summary.textContent = total
          ? `${range}: ${formatReservations(total)} · ${formatPeople(guests)}${noShows ? ` · nie przyszło: ${noShows} (${Math.round((noShows / total) * 100)}%)` : ''}${cancelled ? ` · odwołane: ${cancelled}` : ''}`
          : `${range}: brak rezerwacji.`;
        const max = Math.max(1, ...rows.map((c) => c.bookings));
        list.replaceChildren(...rows.filter((c) => c.bookings > 0).map((c) => {
          const pct = Math.round((c.bookings / total) * 100);
          // Szerokość przez CSSOM, nie atrybut style (CSP panelu).
          const fill = h('span', { class: 'pn-stat-fill' });
          fill.style.width = `${Math.max(2, (c.bookings / max) * 100)}%`;
          return h('li', { class: 'pn-stat' }, [
            h('span', { class: 'pn-stat-name', text: channelLabel(c) }),
            h('span', { class: 'pn-stat-num', text: `${c.bookings} · ${pct}%` }),
            h('span', { class: 'pn-stat-bar', 'aria-hidden': 'true' }, [fill]),
            h('span', { class: 'pn-stat-meta', text: `${formatPeople(c.guests)}${c.no_shows ? ` · nie przyszło: ${c.no_shows}` : ''}${c.cancelled ? ` · odwołane: ${c.cancelled}` : ''}` }),
          ]);
        }));
        note.textContent = res.oldest_day && res.oldest_day > from
          ? `Statystyki zbieramy od ${formatShortDate(res.oldest_day)}. Wcześniejszych dni nie ma w bazie.`
          : '';
      } catch (err) {
        console.error('Panel: statystyki', err);
        status.textContent = 'Nie udało się wczytać statystyk. Spróbuj ponownie.';
      }
    }

    renderPills();
    load();
  }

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

    function closureText(c) {
      const sameDay = c.from_date === c.to_date || (c.to_time === '00:00' && addDays(c.from_date, 1) === c.to_date);
      if (c.from_time === '00:00' && c.to_time === '00:00') {
        const last = addDays(c.to_date, -1);
        return last === c.from_date ? formatLongDate(c.from_date) : `${formatShortDate(c.from_date)} - ${formatShortDate(last)}`;
      }
      return sameDay
        ? `${formatShortDate(c.from_date)}, ${c.from_time}-${c.to_time === '00:00' ? '24:00' : c.to_time}`
        : `${formatShortDate(c.from_date)} ${c.from_time} - ${formatShortDate(c.to_date)} ${c.to_time}`;
    }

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
          h('p', { class: 'pn-name', text: closureText(c) }),
          c.reason ? h('p', { class: 'pn-comment', text: c.reason }) : null,
        ]),
        h('div', { class: 'pn-row-actions' }, h('button', {
          type: 'button', class: 'pn-btn pn-btn-danger', text: 'Usuń blokadę',
          onclick: async (e) => {
            if (!window.confirm(`Usunąć blokadę: ${closureText(c)}?\n\nTen czas od razu wróci do rezerwacji online.`)) return;
            e.currentTarget.disabled = true;
            try { await api.deleteClosure(c.id); } catch (err) { console.error(err); }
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

