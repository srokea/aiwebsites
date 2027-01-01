// Panel właściciela: logowanie, układ ekranu (menu po lewej, na telefonie na dole), zapytania o grupy,
// baza gości, blokady dni. Rezerwacje: panel-day.js, ustawienia: panel-settings.js. mountPanel(root, api) — `api` z js/panel-api.js (albo atrapa w testach UI).
// Panel jest tylko po polsku.

import { h } from './dom.js';
import { todayInWarsaw, formatShortDate, formatPeople, formatMoment, nowMinutes } from './format.js';
import { prettyPhone } from './phone.js';
import { flagElement } from './flags.js';
import { settingsView } from './panel-settings.js';
import { mountPushBar } from './panel-push.js';
import { digestBar } from './panel-digest.js';
import { createFloor } from './panel-floor.js';
import { dayView, isDayView } from './panel-day.js';
import { homeView } from './panel-home.js';
import { createNav } from './panel-nav.js';
import { createSearch } from './panel-search.js';
import { icon } from './icons.js';
import { tableStates, soonMin } from './floor-plan.js';
import { dateField } from './panel-calendar.js';
import { createReservations, tableTitle } from './panel-reservation.js';
import { createWalkIn } from './panel-walkin.js';
import { openReservationForm, guestBadges } from './panel-form.js';
import { statsView } from './panel-stats.js';
import { openModal } from './modal.js';
import { closureRange } from './closure-format.js';
import { hhmm, freeUntil } from './phone-slots.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TICK_MS = 60000;
const TOAST_MS = 8000;
const TOAST_UNDO_MS = 20000;      // z „Cofnij” dłużej: trzeba zdążyć przeczytać i zdecydować
/** Od tej szerokości menu stoi po lewej, a formularz ma obok plan sali. */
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
    // Obsługa ma w ustawieniach jedną rzecz: kiedy stolik robi się żółty (migracja 0014).
    const hasSettings = isOwner || 'soon_min' in settings;
    // Nowe przyciski (zmiana, przywracanie, „wyszli”…) wymagają migracji 0010. Bez niej ich nie ma, reszta działa.
    const v10 = (config.version ?? 0) >= 10;

    const nav = createNav({
      logo: root.dataset.logo, name: config.restaurant?.name ?? 'Panel', role: isOwner ? 'Właściciel' : 'Obsługa', hasSettings,
      open: (tab, opts = {}) => { if (tab === 'dzien' && day && opts.view) { form?.close(); day.setView(opts.view); } else open(tab, opts); },
      add: newBooking,
      logout: () => api.signOut(),
    });
    const pushBar = mountPushBar(api);
    const body = h('div', { class: 'pn-body' });
    let current = null;
    let viewStops = [];

    const title = h('h1', { class: 'pn-page-title' });
    const offline = h('div', { class: 'pn-offline', role: 'status', hidden: true }, [
      h('span', { text: 'Brak połączenia na żywo' }),
      h('button', { type: 'button', class: 'pn-link', text: 'Odśwież', onclick: () => { if (['dzien', 'pulpit'].includes(current)) changed(); else if (current === 'zapytania') body.dispatchEvent(new CustomEvent('pn-refresh')); else open(current); } }),
    ]);
    const search = createSearch({ api, getDay: () => shown, onReservation: (r) => reservations.show(r), onGuest: (id) => open('goscie', { guestId: id }) });
    const topBar = h('header', { class: 'pn-top' }, [
      title, offline, search.node,
      h('button', { type: 'button', class: 'pn-icon-btn pn-search-open', 'aria-label': 'Szukaj', onclick: () => { topBar.classList.add('is-searching'); search.focus(); } }, icon('search', 22)),
      h('div', { class: 'pn-top-add' }, [
        h('button', { type: 'button', class: 'pn-btn', text: '+ Gość', onclick: () => walkIn.open() }),
        h('button', { type: 'button', class: 'pn-btn pn-btn-primary', text: '+ Nowa rezerwacja', onclick: newBooking }),
      ]),
    ]);
    search.node.addEventListener('pn-search-done', () => topBar.classList.remove('is-searching'));

    // ——— Układ: menu, obok treść. Przy formularzu na szerokim ekranie z lewej strony stoi plan do wyboru stolika ———
    const side = h('aside', { class: 'pn-side', 'aria-label': 'Wybór stolika' });
    const formHost = h('div');
    const toastBox = h('div', { class: 'pn-toast', role: 'status', 'aria-live': 'polite' });
    const layout = h('div', { class: 'pn-shell' }, [
      nav.node, nav.shade,
      h('div', { class: 'pn-main' }, [topBar, h('div', { class: 'pn-work' }, [side, h('div', { class: 'pn-col' }, [formHost, body])])]),
      nav.bar, toastBox,
    ]);
    const wide = window.matchMedia(WIDE);
    let shown = { date: todayInWarsaw(), rows: [] };    // dzień widoczny na planie sali i w wyszukiwarce
    let picking = null;                                 // { picker, pickerSlot, inline }: formularz, w którym wybiera się stolik
    let form = null;

    const floor = createFloor({ api, tables, settings, isOwner, v13: (config.version ?? 0) >= 13, getRows: () => shown.rows, getDate: () => shown.date, getToday: todayInWarsaw, onTable: openTable, onTables: refreshConfig, toast: (text) => toast(text) });

    function placeFloor() {
      const pane = wide.matches && Boolean(picking?.inline);      // okno otwarte na telefonie trzyma plan u siebie, także po obrocie ekranu
      layout.classList.toggle('is-picking', pane);
      if (picking && !pane) picking.pickerSlot.append(picking.picker);
      side.replaceChildren(...(pane ? [picking.picker] : []));
    }
    wide.addEventListener('change', placeFloor);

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
      if (['dzien', 'pulpit'].includes(current)) body.dispatchEvent(new CustomEvent('pn-refresh'));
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

    /** Na telefonie nie ma przycisku „+ Gość” u góry, więc wejście do niego jest w tym oknie. */
    function newBooking() {
      const top = wide.matches ? null : h('button', { type: 'button', class: 'pn-btn', text: 'Gość bez rezerwacji, już tu jest', onclick: () => { form?.close(); walkIn.open(); } });
      openForm('phone', { top, preset: { date: current === 'dzien' ? shown.date : undefined } });
    }

    const reservations = createReservations({ api, tables, settings, v10, toast, open: (...a) => open(...a), openForm, changed });

    const walkIn = createWalkIn({ api, tables, settings, reservations, toast, changed, openForm });

    /** Stuknięty stolik: kto przy nim jest, kto będzie i co można zrobić. */
    function openTable(t, { next, rows, live, at }) {
      const others = rows.filter((r) => r !== next);
      const until = next ? null : freeUntil(t, rows, at);
      const seat = live ? walkIn.forTable(t, shown.rows) : null;
      reservations.showModal(tableTitle(t.label, t.seats), [
        next ? reservations.card(next) : h('p', { class: 'pn-state', 'data-state': 'free', text: `${live ? 'Wolny' : `O ${hhmm(at)} wolny`}${until ? ` do ${until}` : ''}` }),
        // Stolik na kogoś czeka: sadzanie innych to wyjątek, więc jest schowane.
        next && seat ? h('details', { class: 'pn-more' }, [h('summary', { text: 'Usiadł tu ktoś inny?' }), seat]) : seat,
        others.length ? h('div', {}, [h('h3', { class: 'pn-label', text: 'Inne rezerwacje tego dnia' }), h('ul', { class: 'pn-lines' }, others.map(reservations.line))]) : null,
        h('div', { class: 'pn-minis' }, h('button', { type: 'button', class: 'pn-mini', text: '+ Rezerwacja na ten stolik', onclick: () => { reservations.close(); openForm('phone', { preset: { date: shown.date, tableIds: [t.id], time: live ? '' : hhmm(at) } }); } })),
      ].filter(Boolean));
    }

    /** Stuknięte w siatce „teraz”: to samo okno, co po stuknięciu stolika na planie. */
    function openNow(t) {
      const at = nowMinutes();
      openTable(t, { ...tableStates([t], shown.rows, { at, live: true, graceMin: settings.noshow_grace_min, soon: soonMin(settings) }).get(t.id), live: true, at });
    }

    /** Inna zakładka albo inny widok dnia = nowy krok w historii, więc strzałka „wstecz” (i gest w telefonie) wraca do poprzedniego ekranu. */
    let url = null;
    function setHash(params) {
      const next = new URLSearchParams(params);
      const was = hashParams();
      const step = url !== null && ['widok', 'uklad'].some((k) => was.get(k) !== next.get(k));
      url = `${location.pathname}${location.search}#${next}`;
      // Pierwszy ekran dostaje pod spodem wpis „base”: bez niego „wstecz” przy otwartym formularzu od razu zamykałoby panel.
      if (!history.state?.live) history.replaceState({ base: true }, '', url);
      history[step || !history.state?.live ? 'pushState' : 'replaceState']({ live: true }, '', url);
    }
    /** Strzałka „wstecz” albo „dalej”. Otwarte okno albo formularz najpierw się zamyka, a ekran zostaje ten sam. */
    function onHistory(e) {
      const dialog = document.querySelector('dialog[open]');
      if (form || dialog || !floor.leave()) {
        history.pushState({ live: true }, '', url);
        if (form) form.close(); else dialog?.close();
        return;
      }
      if (e.state?.base) { history.back(); return; }      // nic nie jest otwarte: wychodzimy z panelu
      const tab = hashParams().get('widok');
      open(nav.knows(tab) ? tab : 'pulpit', { left: true });
    }
    window.addEventListener('popstate', onHistory);

    let day = null;
    function open(tab, opts = {}) {
      if (!opts.left && !floor.leave()) return;      // left: zgoda na wyjście z edycji sali już padła
      form?.close();
      for (const stop of viewStops) stop?.();
      viewStops = [];
      current = tab;
      day = null;
      const target = body;
      title.textContent = nav.title(tab);
      nav.setCurrent(tab);
      topBar.classList.remove('is-searching');
      topBar.classList.toggle('is-home', tab === 'pulpit');        // pulpit ma własne, duże przyciski dodawania
      topBar.classList.toggle('no-search', tab === 'goscie');      // ta zakładka ma własną wyszukiwarkę
      window.scrollTo(0, 0);
      // Plan sali i wyszukiwarka pokazują oglądany dzień; w pozostałych zakładkach zawsze dziś.
      const showFrom = (d, rows) => { dayShown = d !== null; showDay(d, rows); };
      const ctx = { api, body: target, settings, tables, v10, setHash, onStop: (fn) => viewStops.push(fn), open, isOwner };
      if (tab === 'zapytania') inquiriesView(ctx);
      else if (tab === 'powiadomienia') {
        target.replaceChildren(pushBar.node,
          h('p', { class: 'pn-push-none', text: 'Na tym urządzeniu powiadomienia na telefon nie są dostępne. Otwórz panel na telefonie, ze skrótu na ekranie głównym.' }),
          ...(isOwner ? [digestBar(api, { onSettings: () => open('ustawienia') })] : []));
      }
      else if (tab === 'ustawienia' && hasSettings) settingsView(ctx, api, { onSaved: refreshConfig });
      else if (tab === 'goscie') guestsView(ctx, opts);
      else if (tab === 'blokady') closuresView(ctx);
      else if (tab === 'statystyki') statsView({ ...ctx, hashParams }, api);
      else if (tab === 'pulpit') { homeView({ ...ctx, showDay: showFrom }, { reservations, addGuest: () => walkIn.open(), addBooking: newBooking }); return; }
      else {
        const fromHash = hashParams().get('dzien') ?? '';
        const date = opts.date ?? (DATE_RE.test(fromHash) ? fromHash : todayInWarsaw());
        const hashView = hashParams().get('uklad');
        day = dayView({
          ...ctx, floor: floor.node, floorTools: floor.tools, leaveFloor: floor.leave, reservations, toast, openForm, isWide: () => wide.matches, lostAccess: () => showMessage('To konto straciło dostęp do panelu.'),
          onView: (view) => nav.setCurrent('dzien', view), showDay: showFrom, openNow,
        }, { date, view: opts.view ?? (!opts.date && isDayView(hashView) ? hashView : null) });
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
        nav.setCount(n);
      } catch (err) {
        console.error('Panel: zapytania (licznik)', err);
      }
    }

    render(layout);
    placeFloor();
    const start = hashParams().get('widok');
    open(nav.knows(start) ? start : 'pulpit');
    refreshInquiryCount();

    // Co minutę: „zaraz ktoś przyjdzie”, „powinni już być”, a po północy nowy dzień na planie.
    const minute = setInterval(() => (!dayShown && shown.date !== todayInWarsaw() ? showDay(null) : floor.update()), TICK_MS);

    // Kliknięcie w powiadomienie przy otwartym panelu: service worker przysyła wiadomość z zakładką.
    const onSwMessage = (e) => {
      if (e.data?.type !== 'rsaas-open') return;
      const tab = nav.knows(e.data.tab) ? e.data.tab : 'dzien';
      open(tab, tab === 'dzien' && DATE_RE.test(e.data.date ?? '') ? { date: e.data.date } : {});
    };
    navigator.serviceWorker?.addEventListener('message', onSwMessage);

    stops.push(
      () => { navigator.serviceWorker?.removeEventListener('message', onSwMessage); pushBar.dispose(); nav.dispose(); search.dispose(); },
      () => {
        form?.close();
        reservations.close();
        for (const stop of viewStops) stop?.();
        clearInterval(minute);
        clearTimeout(toastTimer);
        clearTimeout(changeTimer);
        wide.removeEventListener('change', placeFloor);
        window.removeEventListener('popstate', onHistory);
        floor.dispose();
      },
      api.onReservationsChange(
        changed,
        (live) => { offline.hidden = live; },
      ),
      api.onInquiriesChange(() => {
        refreshInquiryCount();
        if (['zapytania', 'pulpit'].includes(current)) body.dispatchEvent(new CustomEvent('pn-refresh'));
      }),
    );
  }

  // ——— Zapytania o grupy ———

  function inquiriesView({ body, setHash, onStop }) {
    setHash({ widok: 'zapytania' });
    const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite', text: 'Wczytuję…' });
    const list = h('ol', { class: 'pn-list', 'aria-label': 'Zapytania' });
    body.replaceChildren(
      h('p', { class: 'pn-hint', text: 'Większe grupy i lokal na wyłączność. To nie są rezerwacje. Gość czeka na odpowiedź - odpisz z poczty albo zadzwoń, a potem oznacz jako obsłużone. Jeśli się umówicie, dodaj rezerwację telefoniczną albo blokadę.' }),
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
      h('p', { class: 'pn-hint', text: 'Święta, remont, zamknięta impreza albo nagła awaria. W zablokowanym czasie gość nie zarezerwuje online. Rezerwacje, które już są, zostają - po zapisaniu zobaczysz ich listę z telefonami.' }),
      formBox, result, status, list,
    );

    function renderForm() {
      const mk = (label, attrs) => {
        const input = h('input', { class: 'pn-input', ...attrs });
        return { input, node: h('label', { class: 'pn-field' }, [h('span', { class: 'pn-label', text: label }), input]) };
      };
      const from = dateField(mode === 'days' ? 'Od dnia' : 'Dzień', { min: today, value: today });
      const to = dateField('Do dnia (włącznie)', { min: today, value: today });
      for (const x of [from, to]) x.node.append(x.calendar);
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

