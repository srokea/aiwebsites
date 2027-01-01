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
