import { DEMO } from './config.js';
import { mountOrder } from './rsaas/order.js';
import { mountBooking } from './rsaas/booking.js';
import { menuChips } from './rsaas/menu-html.js';
import { menuArt } from './ilustracje.js';

const menuRoot = document.getElementById('karta');
const bookingRoot = document.getElementById('booking-app');
const demoNote = document.getElementById('pokaz');
if (!DEMO) demoNote?.remove();

// ——— Rozmiar pizzy: koła w skali i mały przełącznik przy kategoriach pokazują to samo ———
const sizeInputs = document.querySelectorAll('input[data-size-pick]');
function setSize(size) {
  menuRoot.dataset.size = size;
  sizeInputs.forEach((i) => { i.checked = i.value === size; });
}
sizeInputs.forEach((i) => i.addEventListener('change', () => setSize(i.value)));
setSize('32');

// ——— Zamówienia i rezerwacja: tryb pokazowy albo prawdziwa baza ———
async function orderApi(menu) {
  if (DEMO) {
    const [{ createDemoOrderApi }, demo] = await Promise.all([import('./rsaas/guest-demo-api.js'), import('./demo.js')]);
    return createDemoOrderApi({ menu, ...demo });
  }
  return (await import('./rsaas/order-api.js')).createOrderApi();
}
async function bookingApi() {
  if (DEMO) {
    const [{ createDemoBookingApi }, demo] = await Promise.all([import('./rsaas/guest-demo-api.js'), import('./demo.js')]);
    return createDemoBookingApi(demo);
  }
  return (await import('./rsaas/booking-api.js')).createBookingApi({ lang: 'pl', theme: 'light' });
}

(async () => {
  try {
    const menu = await (await fetch('js/menu.json')).json();
    mountOrder({ root: menuRoot, api: await orderApi(menu), menu, art: menuArt, city: 'Piotrków Trybunalski' });
    menuRoot.classList.add('is-ready');
  } catch (err) {
    console.error('Zamówienia: nie wczytano', err);   // karta i numer telefonu zostają na stronie
  }
})();

let bookingStarted = false;
async function startBooking() {
  if (bookingStarted) return;
  bookingStarted = true;
  try {
    mountBooking(bookingRoot, await bookingApi(), { lang: 'pl', privacyUrl: 'privacy.html' });
  } catch (err) {
    console.error('Rezerwacje: nie wczytano', err);
    bookingRoot.innerHTML = '<div class="bk-card"><div class="bk-message"><p>Kalendarz się nie wczytał. Zadzwoń, a zarezerwujemy stolik: <a href="tel:+48446480833">44&nbsp;648&nbsp;08&nbsp;33</a>.</p></div></div>';
  }
}
const seen = new IntersectionObserver((entries) => {
  if (entries.some((e) => e.isIntersecting)) { seen.disconnect(); startBooking(); }
}, { rootMargin: '800px 0px' });
seen.observe(bookingRoot);

if (!DEMO) import('./rsaas/hours.js');

// ——— Godziny: dziś i „otwarte teraz” (czas warszawski, nie urządzenia) ———
function markHours() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday);
  const now = Number(parts.hour) * 60 + Number(parts.minute);
  document.querySelectorAll('tr[data-day]').forEach((row) => {
    const today = Number(row.dataset.day) === day;
    row.classList.toggle('today', today);
    row.querySelector('.today-badge')?.remove();
    if (!today) return;
    const badge = document.createElement('span');
    badge.className = 'today-badge';
    badge.textContent = 'dziś';
    row.querySelector('th').append(badge);
    const [from, to] = [...row.querySelector('td').textContent.matchAll(/(\d{1,2}):(\d{2})/g)].map((m) => Number(m[1]) * 60 + Number(m[2]));
    const out = document.getElementById('otwarte');
    if (!out) return;
    if (from === undefined) { out.textContent = 'Dziś zamknięte'; return; }
    const end = to === 0 ? 1440 : to;
    const hm = (m) => `${Math.floor(m / 60) % 24}:${String(m % 60).padStart(2, '0')}`;
    out.textContent = now < from ? `Dziś otwieramy o ${hm(from)}` : now < end ? `Otwarte dziś do ${hm(end)}` : 'Dziś już zamknięte';
  });
}
markHours();
document.addEventListener('rsaas:hours', markHours);

// ——— Podświetlenie sekcji w nagłówku i kategorii nad kartą ———
function spy(links, id, margin) {
  let current = null;
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      current?.classList.remove('active');
      current = links.get(entry.target.id);
      current.classList.add('active');
      const nav = current.closest('.scroller');
      if (nav.scrollWidth > nav.clientWidth) {
        const a = nav.getBoundingClientRect();
        const b = current.getBoundingClientRect();
        nav.scrollBy({ left: b.left + b.width / 2 - a.left - a.width / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }
    }
  }, { rootMargin: margin });
  for (const key of links.keys()) { const el = document.getElementById(key); if (el) io.observe(el); }
  return io;
}
const byHash = (sel) => new Map([...document.querySelectorAll(sel)].map((a) => [a.getAttribute('href').slice(1), a]));
spy(byHash('.navlink'), 'nav', '-45% 0px -50% 0px');
const spyChips = () => spy(byHash('.chips a'), 'chips', '-15% 0px -80% 0px');
let chipsSpy = spyChips();
document.addEventListener('rsaas:menu', (e) => {   // menu z bazy inne niż wbudowane: karta powstała od nowa
  chipsSpy.disconnect();
  document.querySelector('.chips').innerHTML = menuChips(e.detail);
  chipsSpy = spyChips();
});

// ——— Galeria ———
const photos = [...document.querySelectorAll('#zdjecia [data-full]')].map((b) => ({ src: b.dataset.full, alt: b.querySelector('img')?.alt ?? b.dataset.alt }));
const box = document.getElementById('lightbox');
const boxImg = box.querySelector('img');
let at = 0;
function show(i) {
  at = (i + photos.length) % photos.length;
  boxImg.src = photos[at].src;
  boxImg.alt = photos[at].alt;
  box.querySelector('[data-count]').textContent = `${at + 1} / ${photos.length}`;
}
document.querySelectorAll('#zdjecia button').forEach((b, i) => b.addEventListener('click', () => { show(i); box.showModal(); }));
box.querySelector('[data-prev]').addEventListener('click', () => show(at - 1));
box.querySelector('[data-next]').addEventListener('click', () => show(at + 1));
box.addEventListener('click', (e) => { if (e.target !== boxImg && !e.target.closest('[data-prev],[data-next]')) box.close(); });
box.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') show(at + 1); if (e.key === 'ArrowLeft') show(at - 1); });

// Pasek zdjęć bez końca: po ostatnim jest znowu pierwsze, w obie strony. Działa tam, gdzie pasek się przesuwa (telefon), nie w siatce.
// Po bokach stoją kopie zdjęć; gdy pasek stanie na kopii, przeskakujemy niewidocznie na to samo zdjęcie w środku.
function loopRow(row) {
  var items = [].slice.call(row.children).filter(function (el) { return !el.hidden; }), n = items.length, sets = Math.ceil(6 / n), copies = [], held = false, timer;
  if (n < 2) return;
  function copy(el) {
    var c = el.cloneNode(true);
    c.classList.remove('rv'); c.removeAttribute('data-full'); c.setAttribute('aria-hidden', 'true'); c.tabIndex = -1;
    c.addEventListener('click', function () { el.click(); });
    copies.push(c); return c;
  }
  function left(el) { return el.getBoundingClientRect().left; }
  function jump(x) { row.scrollTo({ left: x, behavior: 'instant' }); }
  function home() {
    if (!copies.length || held) return;
    var base = left(items[0]) - left(row.children[0]), set = base / sets;
    var off = Math.round((row.scrollLeft - base) / set) * set;
    if (off) jump(row.scrollLeft - off);
  }
  function later() { clearTimeout(timer); timer = setTimeout(home, 140); }
  function setup() {
    var on = /auto|scroll/.test(getComputedStyle(row).overflowX);
    if (on === !!copies.length) return;
    if (!on) { copies.forEach(function (c) { c.remove(); }); copies = []; return; }
    for (var k = sets; k--;) {      // po co najmniej 6 zdjęć zapasu z każdej strony
      var a = document.createDocumentFragment(), b = document.createDocumentFragment();
      items.forEach(function (el) { a.append(copy(el)); b.append(copy(el)); });
      row.prepend(a); row.append(b);
    }
    var wide = row.clientWidth, first = items[0].getBoundingClientRect(), mid = getComputedStyle(items[0]).scrollSnapAlign.indexOf('center') >= 0;
    jump(row.scrollLeft + first.left - left(row) - (mid ? (wide - first.width) / 2 : 0));
  }
  row.addEventListener('scroll', later, { passive: true });
  row.addEventListener('touchstart', function () { home(); held = true; }, { passive: true });
  row.addEventListener('pointerdown', function (e) { if (e.pointerType === 'mouse') { home(); held = true; } });
  ['touchend', 'touchcancel', 'pointerup'].forEach(function (t) { addEventListener(t, function () { if (held) { held = false; later(); } }, { passive: true }); });
  // Zdjęcia wczytujemy wszystkie naraz, gdy pasek jest blisko, żeby przy przeskoku nic nie mignęło.
  new IntersectionObserver(function (e, io) {
    if (!e[0].isIntersecting) return;
    io.disconnect(); row.querySelectorAll('img').forEach(function (i) { i.loading = 'eager'; });
  }, { rootMargin: '600px' }).observe(row);
  addEventListener('resize', setup); setup();
}
document.querySelectorAll('.tiles').forEach(loopRow);
