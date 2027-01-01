// „Pulpit”: dzisiejszy dzień na jednym ekranie. Co czeka na załatwienie, liczby dnia, kto się spóźnia i kto zaraz przyjdzie.
import { h } from './dom.js';
import { icon } from './icons.js';
import { todayInWarsaw, nowMinutes, dayTitle } from './format.js';
import { rowState } from './agenda.js';
import { spanOf, soonMin } from './floor-plan.js';
import { renderList } from './panel-agenda.js';
import { closureOnDay } from './closure-format.js';

const TICK_MS = 60000;

/** Ile rezerwacji pokazać na pulpicie, gdy niedługo przyjdzie mało kto. */
const NEXT_ROWS = 6;

/** Goście z ulicy to nie rezerwacje, a obsługa nie musi ich zaznaczać: liczymy tylko to, co panel wie na pewno. */
const booked = (rows) => rows.filter((r) => r.status === 'confirmed' && r.source !== 'walk_in');

/** Liczby dnia: rezerwacje, osoby i godzina najbliższej rezerwacji (null, gdy to nie dziś albo nikt już nie przyjdzie). */
export function dayNumbers(rows, now) {
  const active = booked(rows);
  const next = now === null ? null : active.filter((r) => spanOf(r).start >= now).sort((a, b) => spanOf(a).start - spanOf(b).start)[0];
  return { bookings: active.length, guests: active.reduce((n, r) => n + r.party_size, 0), next: next?.start_time ?? null };
}

export function kpis({ bookings, guests, next }) {
  return h('dl', { class: 'pn-kpis' }, [['Rezerwacje', bookings], ['Osoby', guests], ...(next === null ? [] : [['Najbliższa', next]])]
    .map(([label, value]) => h('div', { class: 'pn-kpi' }, [h('dt', { text: label }), h('dd', { text: String(value) })])));
}

export function homeView({ api, body, settings, setHash, onStop, open, showDay }, { reservations, addGuest, addBooking }) {
  setHash({ widok: 'pulpit' });
  const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite', text: 'Wczytuję…' });
  const head = h('div', { class: 'pn-homehead' });
  const lateBox = h('div', { class: 'pn-homecol' });
  const soonBox = h('div', { class: 'pn-homecol' });
  const jobsBox = h('div');
  const numbersBox = h('div', { class: 'pn-homenow' });
  const card = (title, content) => h('section', { class: 'pn-panel' }, [h('h2', { class: 'pn-panel-title', text: title }), content]);
  // Spóźnieni i nadchodzący w osobnych kolumnach: w ruchliwy dzień widać jednych i drugich bez przewijania.
  const stage = h('div', { hidden: true }, [
    head,
    h('div', { class: 'pn-home' }, [
      card('Do załatwienia', jobsBox), card('Stan obecny', numbersBox),
      lateBox, soonBox,
    ]),
  ]);
  body.replaceChildren(
    h('div', { class: 'pn-homeadd' }, [
      h('button', { type: 'button', class: 'pn-btn', text: '+ Gość', onclick: addGuest }),
      h('button', { type: 'button', class: 'pn-btn pn-btn-primary', text: '+ Nowa rezerwacja', onclick: addBooking }),
    ]),
    status, stage,
  );
  const opened = new Set();
  let data = null;
  let stopped = false;
  let seq = 0;
  let timer = null;

  async function load() {
    const s = ++seq;
    const date = todayInWarsaw();
    try {
      const [rows, closures, inquiries] = await Promise.all([
        api.dayReservations(date), api.closures(date), api.inquiries(),
      ]);
      if (s !== seq || stopped) return;
      data = { date, rows, closures, inquiries: inquiries.filter((q) => q.status === 'new') };
      showDay(date, rows);
      status.textContent = '';
      draw();
    } catch (err) {
      if (s !== seq || stopped) return;
      console.error('Panel: pulpit', err);
      status.textContent = 'Nie udało się wczytać dnia. Sprawdź połączenie i odśwież stronę.';
    }
  }

  const todo = (ico, text, label, onclick) => h('li', {}, h('button', { type: 'button', class: 'pn-todo', onclick }, [icon(ico), h('span', { text }), h('span', { class: 'pn-todo-go', text: label })]));

  function draw() {
    if (!data || stopped) return;
    if (data.date !== todayInWarsaw()) { load(); return; }
    const focus = stage.contains(document.activeElement) ? document.activeElement.dataset.focus : null;
    const now = nowMinutes();
    const { rows, closures, inquiries } = data;
    const { weekday, day } = dayTitle(data.date);
    const stateOf = (r) => rowState(r, { graceMin: settings.noshow_grace_min });
    // Wszyscy, którzy powinni już być albo niedługo przyjdą, a gdy to mało, także następni.
    const waiting = booked(rows).filter((r) => ['planned', 'late'].includes(stateOf(r))).sort((a, b) => spanOf(a).start - spanOf(b).start);
    const soon = soonMin(settings);
    const late = waiting.filter((r) => stateOf(r) === 'late');
    const coming = waiting.filter((r) => stateOf(r) !== 'late');
    const near = coming.filter((r) => spanOf(r).start - now <= soon).length;
    const fill = (box, rows, cls, title, none) => box.replaceChildren(rows.length
      ? renderList({ rows, now, soon, stateOf, isNew: () => false, onOpen: reservations.show, quick: reservations.quick, opened })
      : h('section', { class: `pn-li-group ${cls}` }, [h('h2', { class: 'pn-li-title', text: title }), h('p', { class: 'pn-homenone', text: none })]));
    const jobs = [
      inquiries.length ? todo('chat', `Zapytania bez odpowiedzi: ${inquiries.length}`, 'Odpisz', () => open('zapytania')) : null,
      ...closures.map((c) => todo('ban', `Dziś zablokowane: ${closureOnDay(c, data.date)}${c.reason ? `, ${c.reason}` : ''}`, 'Zmień', () => open('blokady'))),
    ].filter(Boolean);
    head.replaceChildren(h('p', { class: 'pn-date' }, [h('strong', { text: weekday }), `, ${day}`]));
    numbersBox.replaceChildren(kpis(dayNumbers(rows, now)));
    fill(lateBox, late, 'is-late', 'Powinni już być', 'Nikt się nie spóźnia.');
    fill(soonBox, coming.slice(0, Math.max(near, NEXT_ROWS)), 'is-soon', 'Niedługo przyjdą', 'Dziś nie ma już więcej rezerwacji.');
    jobsBox.replaceChildren(jobs.length ? h('ul', { class: 'pn-todos' }, jobs) : h('p', { class: 'pn-meta', text: 'Nic nie czeka.' }));
    stage.hidden = false;
    if (focus) stage.querySelector(`[data-focus="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  }

  const onRefresh = () => { clearTimeout(timer); timer = setTimeout(load, 60); };
  body.addEventListener('pn-refresh', onRefresh);
  const tick = setInterval(draw, TICK_MS);
  onStop(() => { stopped = true; clearInterval(tick); clearTimeout(timer); body.removeEventListener('pn-refresh', onRefresh); });
  load();
}
