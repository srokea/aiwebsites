// Panel, „Statystyki”: ile rezerwacji i skąd przyszły. Źródło po kliknięciu otwiera okno z opisem po ludzku.
import { h } from './dom.js';
import { todayInWarsaw, addDays, formatDayRange, formatPeople } from './format.js';
import { openModal } from './modal.js';

const REF = {
  google: {
    label: 'Google',
    about: 'Gość znalazł Was w Google albo w Mapach, kliknął „Zarezerwuj” lub adres strony w wizytówce i zarezerwował stolik.',
    not: 'Ktoś, kto wszedł na stronę ze zwykłych wyników wyszukiwania, a nie z wizytówki. Trafia do „Strona”.',
  },
  instagram: {
    label: 'Instagram',
    about: 'Gość był na Waszym profilu na Instagramie, kliknął link w bio i zarezerwował stolik na stronie.',
    not: 'Ktoś, kto zobaczył post, a potem zadzwonił albo sam wpisał adres strony. Trafia do „Telefon” albo „Strona”.',
  },
  facebook: {
    label: 'Facebook',
    about: 'Gość kliknął link na Waszym profilu na Facebooku i zarezerwował stolik na stronie.',
    not: 'Ktoś, kto zobaczył post, a potem zadzwonił albo sam wpisał adres strony. Trafia do „Telefon” albo „Strona”.',
  },
  tiktok: {
    label: 'TikTok',
    about: 'Gość kliknął link na Waszym profilu na TikToku i zarezerwował stolik na stronie.',
    not: 'Ktoś, kto obejrzał film, a potem zadzwonił albo sam wpisał adres strony. Trafia do „Telefon” albo „Strona”.',
  },
};

/** Nazwa i opis źródła rezerwacji. c = { source: 'online' | 'phone' | 'walk_in', ref } */
export function channelInfo(c) {
  if (c.source === 'phone') return { label: 'Telefon', about: 'Gość zadzwonił, a obsługa wpisała rezerwację w panelu.' };
  if (c.source === 'walk_in') return { label: 'Z ulicy', about: 'Gość przyszedł bez rezerwacji, a obsługa posadziła go przyciskiem „Gość z ulicy”.' };
  if (!c.ref) {
    return {
      label: 'Strona',
      about: 'Gość zarezerwował na stronie, ale nie wszedł przez żaden z Waszych oznaczonych linków. Na przykład wpisał adres, znalazł stronę w wyszukiwarce albo dostał link od znajomych.',
    };
  }
  if (Object.hasOwn(REF, c.ref)) return REF[c.ref];
  return { label: `Link „${c.ref}”`, about: `Gość wszedł przez link albo kod QR oznaczony „${c.ref}” i zarezerwował stolik na stronie.` };
}

const pct = (part, all) => `${Math.round((part / all) * 100)}%`;

function tiles(items) {
  return h('dl', { class: 'pn-tiles' }, items.filter(Boolean).map(([label, value, extra]) => h('div', { class: 'pn-tile' }, [
    h('dt', { text: label }),
    h('dd', {}, [String(value), extra ? h('small', { text: extra }) : null]),
  ])));
}

function openChannel(c, total, range) {
  const info = channelInfo(c);
  openModal({
    title: info.label,
    content: [
      h('p', { text: info.about }),
      tiles([
        ['Rezerwacje', c.bookings, pct(c.bookings, total)],
        ['Goście', c.guests],
        ['Nie przyszło', c.no_shows],
        ['Odwołane', c.cancelled],
      ]),
      info.not ? h('p', { class: 'pn-hint' }, [h('strong', { text: 'Tu się nie liczy: ' }), info.not]) : null,
      h('p', { class: 'pn-hint', text: `Okres: ${range}.` }),
    ],
  });
}

export function statsView({ body, setHash, hashParams, onStop }, api) {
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
  const saved = hashParams().get('okres');
  let period = PERIODS.some(([id]) => id === saved) ? saved : '30';
  let seq = 0;
  setHash({ widok: 'statystyki', okres: period });

  const pills = h('div', { class: 'pn-pills', role: 'group', 'aria-label': 'Okres' });
  const summary = h('div');
  const listTitle = h('h2', { class: 'pn-stats-title', text: 'Skąd przyszli', hidden: true });
  const list = h('ol', { class: 'pn-stats', 'aria-label': 'Rezerwacje według źródła' });
  const note = h('p', { class: 'pn-hint' });
  const status = h('p', { class: 'pn-status', role: 'status', 'aria-live': 'polite' });
  onStop(() => { seq++; });

  body.replaceChildren(h('h1', { class: 'pn-section-title', text: 'Statystyki' }), pills, status, summary, listTitle, list, note);

  function renderPills() {
    pills.replaceChildren(...PERIODS.map(([id, label]) => h('button', {
      type: 'button', class: 'pn-pill', 'aria-pressed': String(id === period), text: label,
      onclick: () => { period = id; setHash({ widok: 'statystyki', okres: id }); renderPills(); load(); },
    })));
  }

  async function load() {
    const s = ++seq;
    const [, , from, to] = PERIODS.find(([id]) => id === period);
    const range = formatDayRange(from, to);
    status.textContent = 'Liczę…';
    try {
      const res = await api.stats(from, to);
      if (s !== seq) return;      // w międzyczasie wybrano inny okres
      if (!res?.ok) throw new Error(res?.error ?? 'stats');
      status.textContent = '';
      const sum = (key) => res.channels.reduce((n, c) => n + c[key], 0);
      const total = sum('bookings');
      const noShows = sum('no_shows');
      const cancelled = sum('cancelled');
      const channels = res.channels.filter((c) => c.bookings > 0);
      summary.replaceChildren(h('p', { class: 'pn-meta', text: range }), total || cancelled
        ? tiles([
          ['Rezerwacje', total],
          ['Goście', sum('guests')],
          ['Nie przyszło', noShows, noShows && total ? pct(noShows, total) : null],
          ['Odwołane', cancelled],
        ])
        : h('p', { class: 'pn-empty', text: 'W tym okresie nie ma rezerwacji.' }));
      listTitle.hidden = channels.length === 0;
      const max = Math.max(1, ...channels.map((c) => c.bookings));
      list.replaceChildren(...channels.map((c) => {
        const { label } = channelInfo(c);
        // Szerokość przez CSSOM, nie atrybut style (CSP panelu).
        const fill = h('span', { class: 'pn-stat-fill' });
        fill.style.width = `${Math.max(2, (c.bookings / max) * 100)}%`;
        return h('li', {}, h('button', {
          type: 'button', class: 'pn-stat', 'aria-label': `${label}: ${c.bookings} rez., ${formatPeople(c.guests)}. Pokaż szczegóły`,
          onclick: () => openChannel(c, total, range),
        }, [
          h('span', { class: 'pn-stat-name', text: label }),
          h('span', { class: 'pn-stat-num', text: `${c.bookings} · ${pct(c.bookings, total)}` }),
          h('span', { class: 'pn-stat-more', 'aria-hidden': 'true', text: '›' }),
          h('span', { class: 'pn-stat-bar', 'aria-hidden': 'true' }, fill),
        ]));
      }));
      note.textContent = res.oldest_day && res.oldest_day > from ? `Liczymy od ${formatDayRange(res.oldest_day, res.oldest_day)}, wcześniejszych danych nie ma.` : '';
    } catch (err) {
      if (s !== seq) return;
      console.error('Panel: statystyki', err);
      status.textContent = 'Nie udało się wczytać statystyk. Spróbuj ponownie.';
    }
  }

  renderPills();
  load();
}
