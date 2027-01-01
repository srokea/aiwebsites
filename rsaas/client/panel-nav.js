// Menu panelu. Komputer i tablet: pasek po lewej (da się zwinąć do samych ikon). Telefon: 5 przycisków na dole, reszta pod „Więcej”.
import { h } from './dom.js';
import { icon } from './icons.js';

/** Widoki w „Rezerwacje”: te same w menu i w pigułkach nad dniem. */
export const DAY_VIEWS = [['siatka', 'Siatka'], ['plan', 'Plan sali'], ['lista', 'Lista'], ['tydzien', 'Tydzień']];

const MAIN = [['pulpit', 'Pulpit', 'home'], ['dzien', 'Rezerwacje', 'book'], ['zapytania', 'Zapytania', 'chat'], ['goscie', 'Goście', 'people'], ['statystyki', 'Statystyki', 'chart'], ['blokady', 'Blokady', 'ban']];
const EXTRA = [['powiadomienia', 'Powiadomienia', 'bell']];
const SETTINGS = [['ustawienia', 'Ustawienia', 'sliders']];
const FOLD_KEY = 'pn-menu-zwiniete';
const ROOMY = '(min-width: 1200px)';      // od tej szerokości menu jest domyślnie rozwinięte

/**
 * @param {{ logo?: string, name: string, role: string, hasSettings: boolean, open(tab, opts?): void, add(): void, logout(): void }} opts
 */
export function createNav({ logo, name, role, hasSettings, open, add, logout }) {
  const items = [...MAIN, ...EXTRA, ...(hasSettings ? SETTINGS : [])];
  const counts = [];
  const links = new Map();        // id → element w menu po lewej
  const bottom = new Map();       // id → element w pasku telefonu
  const subs = new Map();         // widok dnia → element podmenu

  const count = () => { const el = h('span', { class: 'pn-count', hidden: true }); counts.push(el); return el; };
  const go = (id, opts) => { toggleDrawer(false); open(id, opts); };
  const link = ([id, label, ico]) => {
    const el = h('button', { type: 'button', class: 'pn-nav-link', title: label, onclick: () => go(id) }, [icon(ico), h('span', { class: 'pn-nav-text', text: label }), id === 'zapytania' ? count() : null]);
    links.set(id, el);
    return el;
  };
  const submenu = h('div', { class: 'pn-nav-sub' }, DAY_VIEWS.map(([view, label]) => {
    const el = h('button', { type: 'button', class: 'pn-nav-sublink', text: label, onclick: () => go('dzien', { view }) });
    subs.set(view, el);
    return el;
  }));
  const brand = h('button', { type: 'button', class: 'pn-nav-home', title: 'Pulpit', 'aria-label': `${name}, przejdź na pulpit`, onclick: () => go('pulpit') },
    logo ? h('img', { src: logo, alt: '', class: 'pn-nav-logo' }) : h('strong', { text: name }));
  const fold = h('button', { type: 'button', class: 'pn-nav-fold', onclick: () => setFolded(!node.classList.contains('is-folded'), true) }, icon('left', 16));

  const node = h('nav', { class: 'pn-nav-side', id: 'pn-nav', 'aria-label': 'Menu panelu' }, [
    h('div', { class: 'pn-nav-brand' }, [brand, fold]),
    h('div', { class: 'pn-nav-list' }, MAIN.flatMap((x) => (x[0] === 'dzien' ? [link(x), submenu] : [link(x)]))),
    h('div', { class: 'pn-nav-list pn-nav-extra' }, [...EXTRA, ...(hasSettings ? SETTINGS : [])].map(link)),
    h('div', { class: 'pn-nav-user' }, [
      h('span', { class: 'pn-nav-avatar', 'aria-hidden': 'true', text: name.slice(0, 1).toUpperCase() }),
      h('span', { class: 'pn-nav-who' }, [h('strong', { text: name }), h('small', { text: role })]),
      h('button', { type: 'button', class: 'pn-icon-btn', 'aria-label': 'Wyloguj', title: 'Wyloguj', onclick: logout }, icon('logout')),
    ]),
  ]);
  const shade = h('div', { class: 'pn-nav-shade', onclick: () => toggleDrawer(false) });

  // ——— Telefon ———
  const tab = (id, label, ico, onclick) => {
    const el = h('button', { type: 'button', class: 'pn-tab', onclick }, [icon(ico, 22), h('span', { text: label }), id === 'wiecej' ? count() : null]);
    bottom.set(id, el);
    return el;
  };
  const moreBtn = tab('wiecej', 'Więcej', 'more', () => toggleDrawer(!node.classList.contains('is-open')));
  moreBtn.setAttribute('aria-controls', 'pn-nav');
  const bar = h('div', { class: 'pn-tabbar', role: 'group', 'aria-label': 'Najczęstsze widoki' }, [
    tab('pulpit', 'Pulpit', 'home', () => go('pulpit')),
    tab('lista', 'Rezerwacje', 'book', () => go('dzien', { view: 'lista' })),
    h('button', { type: 'button', class: 'pn-tab-add', 'aria-label': 'Nowa rezerwacja', onclick: () => { toggleDrawer(false); add(); } }, icon('plus', 26)),
    tab('plan', 'Sala', 'sofa', () => go('dzien', { view: 'plan' })),
    moreBtn,
  ]);

  function toggleDrawer(on) {
    node.classList.toggle('is-open', on);
    shade.classList.toggle('is-open', on);
    moreBtn.setAttribute('aria-expanded', String(on));
  }
  const onKey = (e) => { if (e.key === 'Escape' && node.classList.contains('is-open')) { toggleDrawer(false); moreBtn.focus(); } };
  document.addEventListener('keydown', onKey);

  // ——— Zwijanie do ikon ———
  const roomy = window.matchMedia(ROOMY);
  const saved = () => { try { return localStorage.getItem(FOLD_KEY); } catch { return null; } };
  function setFolded(on, remember = false) {
    node.classList.toggle('is-folded', on);
    fold.setAttribute('aria-label', on ? 'Rozwiń menu' : 'Zwiń menu');
    fold.title = on ? 'Rozwiń menu' : 'Zwiń menu';
    if (remember) try { localStorage.setItem(FOLD_KEY, on ? '1' : '0'); } catch { /* tryb prywatny: działa do odświeżenia */ }
  }
  const auto = () => setFolded(saved() === null ? !roomy.matches : saved() === '1');
  roomy.addEventListener('change', auto);
  auto();
  toggleDrawer(false);

  const mark = (el, on) => (on ? el.setAttribute('aria-current', 'page') : el.removeAttribute('aria-current'));
  return {
    node, shade, bar,
    title: (id) => items.find(([x]) => x === id)?.[1] ?? '',
    knows: (id) => items.some(([x]) => x === id),
    /** tab: zakładka, view: widok dnia (tylko w „Rezerwacje”). */
    setCurrent(id, view = null) {
      for (const [x, el] of links) mark(el, x === id);
      for (const [x, el] of subs) mark(el, id === 'dzien' && x === view);
      submenu.hidden = id !== 'dzien';
      const active = id === 'pulpit' ? 'pulpit' : id !== 'dzien' ? 'wiecej' : view === 'plan' ? 'plan' : 'lista';
      for (const [x, el] of bottom) mark(el, x === active);
    },
    setCount(n) { for (const el of counts) { el.textContent = String(n); el.hidden = !n; } },
    dispose() { document.removeEventListener('keydown', onKey); roomy.removeEventListener('change', auto); },
  };
}
