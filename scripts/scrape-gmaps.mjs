#!/usr/bin/env node
/**
 * Scraper leadów z Google Maps → CSV/JSON zgodny ze schematem arkusza
 * (docs/AI_WEB_AGENCY_CONTEXT.md §4): nazwa, telefon, miasto, www, facebook,
 * instagram, booksy, youtube, tiktok (także ze strony firmy), liczba opinii, ocena, jakość(1-5), status, notatki.
 *
 * Użycie:
 *   node scripts/scrape-gmaps.mjs "fryzjer Piotrków Trybunalski" [opcje]
 *
 * Opcje:
 *   --limit N       maks. liczba firm (domyślnie 20)
 *   --no-details    pomiń wchodzenie na karty miejsc (szybciej, ale bez telefonu/www)
 *   --headed        pokaż okno przeglądarki (debug / captcha)
 *   --out PATH      ścieżka wyjściowa bez rozszerzenia (domyślnie leads/<query>-<data>)
 *
 * Uwaga: skrypt do użytku własnego na małą skalę (ręczny research zamiast
 * przeklikiwania Maps). Nie odpalać masowo/równolegle.
 */

import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Ta sama kolejność szukania przeglądarki co w scripts/screenshot.mjs (macOS, Windows, Linux).
function findChrome() {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return process.env.PUPPETEER_EXECUTABLE_PATH;
  const candidates = process.platform === 'win32'
    ? [
        `${process.env['ProgramFiles']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env['ProgramFiles(x86)']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env['LOCALAPPDATA']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env['ProgramFiles']}\\Microsoft\\Edge\\Application\\msedge.exe`,
        `${process.env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
      ]
    : process.platform === 'darwin'
    ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      ]
    : ['/usr/bin/google-chrome', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) {
    console.error('Nie znaleziono przeglądarki. Ustaw zmienną PUPPETEER_EXECUTABLE_PATH na ścieżkę do Chrome/Edge.');
    process.exit(1);
  }
  return found;
}
const CHROME = findChrome();

const args = process.argv.slice(2);
const query = args.find((a, i) => !a.startsWith('--') && !['--limit', '--out'].includes(args[i - 1]));
if (!query) {
  console.error('Podaj zapytanie, np.: node scripts/scrape-gmaps.mjs "fryzjer Piotrków Trybunalski"');
  process.exit(1);
}
const flag = (name) => args.includes(`--${name}`);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] ? args[i + 1] : def;
};
const LIMIT = parseInt(opt('limit', '20'), 10);
const DETAILS = !flag('no-details');
const HEADED = flag('headed');
const slug = query.toLowerCase().replace(/[^a-z0-9ąćęłńóśźż]+/gi, '-').replace(/^-|-$/g, '');
const OUT = opt('out', join('leads', `${slug}-${new Date().toISOString().slice(0, 10)}`));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const SOCIAL = ['facebook', 'instagram', 'booksy', 'youtube', 'tiktok'];

// Profil firmy, a nie przycisk "udostępnij", wtyczka, regulamin, pojedynczy post ani strona główna serwisu.
function socialOf(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|pl-pl|web|l)\./, '');
  const path = u.pathname.replace(/\/+$/, '');
  if (host === 'facebook.com' || host === 'fb.com') {
    return /^\/(sharer|share\.php|plugins|tr|dialog|policies|privacy|help|login|events|hashtag|watch|groups|photo|story\.php)(\/|\.php|$)/i.test(path) || !path ? null : 'facebook';
  }
  if (host === 'instagram.com') return /^\/(p|reel|reels|explore|accounts|stories|legal)(\/|$)/i.test(path) || !path ? null : 'instagram';
  if (host.endsWith('booksy.com')) return path.length > 6 ? 'booksy' : null;
  if (host === 'youtube.com') return /^\/(@|c\/|channel\/|user\/)/i.test(path) ? 'youtube' : null;
  if (host === 'tiktok.com') return /^\/@[^/]+$/.test(path) ? 'tiktok' : null;
  return null;
}

const isSocialHost = (url) => /(^|\.)(facebook|fb|instagram|booksy|youtube|tiktok)\.com$/i.test(new URL(url).hostname);

function classifyUrl(url) {
  const out = { www: '', ...Object.fromEntries(SOCIAL.map((s) => [s, ''])) };
  if (!url) return out;
  const s = socialOf(url);
  if (s) out[s] = url;
  else if (!isSocialHost(url)) out.www = url;
  return out;
}

// Linki do social mediów ze strony firmy (najczęściej w stopce). Strona nie działa -> puste, bez paniki.
async function socialsFromSite(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'pl' } });
    if (!res.ok) return {};
    const found = {};
    for (const [, href] of (await res.text()).matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
      const link = href.replace(/&amp;/g, '&').replace(/^\/\//, 'https://');
      const s = socialOf(link);
      // profile.php bez ?id= prowadzi donikąd, reszta parametrów to śledzenie
      if (s && !found[s]) found[s] = /profile\.php/i.test(link) ? link.split(/[&#]/)[0] : link.split(/[?#]/)[0];
    }
    return found;
  } catch { return {}; }
}

async function acceptConsent(page) {
  try {
    if (!page.url().includes('consent.google.')) return;
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) =>
        /zaakceptuj wszystko|accept all|odrzuć wszystko|reject all/i.test(b.textContent || ''),
      );
      if (btn) btn.click();
    });
    await page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
  } catch { /* brak ekranu zgody */ }
}

async function main() {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: HEADED ? false : 'new',
    args: ['--no-sandbox', '--disable-gpu', '--lang=pl-PL'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'pl-PL,pl;q=0.9' });
  // headless UA dostaje od Google okrojoną wersję Maps (m.in. bez liczby opinii)
  const ua = await browser.userAgent();
  await page.setUserAgent(ua.replace('HeadlessChrome', 'Chrome'));

  console.error(`Szukam: "${query}" (limit ${LIMIT}, details=${DETAILS})`);
  await page.goto(`https://www.google.com/maps/search/${encodeURIComponent(query)}?hl=pl`, {
    waitUntil: 'domcontentloaded', timeout: 60000,
  });
  await acceptConsent(page);
  await page.waitForSelector('div[role="feed"], a.hfpxzc, h1', { timeout: 30000 });

  // Scrolluj feed wyników aż do limitu albo końca listy
  let prevCount = 0, stableRounds = 0;
  for (let i = 0; i < 40; i++) {
    const count = await page.evaluate(() => document.querySelectorAll('a.hfpxzc').length);
    if (count >= LIMIT) break;
    const atEnd = await page.evaluate(() =>
      /osiągnięto koniec listy|reached the end/i.test(document.querySelector('div[role="feed"]')?.textContent || ''),
    );
    if (atEnd) break;
    stableRounds = count === prevCount ? stableRounds + 1 : 0;
    if (stableRounds >= 4) break;
    prevCount = count;
    await page.evaluate(() => {
      const feed = document.querySelector('div[role="feed"]');
      if (feed) feed.scrollBy(0, feed.scrollHeight);
    });
    await sleep(900);
  }

  // Ekstrakcja z kart feedu
  const cards = await page.evaluate((limit) => {
    return [...document.querySelectorAll('a.hfpxzc')].slice(0, limit).map((a) => {
      const card = a.closest('div[jsaction]')?.parentElement || a.parentElement;
      const ratingLabel = card?.querySelector('span[role="img"]')?.getAttribute('aria-label') || '';
      // "4,9-gwiazdkowy" / "4.9 stars"
      const rating = ratingLabel.replace(',', '.').match(/(\d+(?:\.\d+)?)(?:-gwiazdkow|\s*star|\s*gwiazd)/);
      // liczba opinii: span.UY7F9 w karcie feedu ("(9)"), fallback: tekst karty
      const text = card?.textContent || '';
      const countEl = card?.querySelector('span.UY7F9')?.textContent || '';
      const count = (countEl || text).match(/\((\d{1,3}(?:[\s\u202f\u00a0]?\d{3})*)\)/);
      return {
        nazwa: a.getAttribute('aria-label') || '',
        url: a.href,
        ocena: rating ? rating[1] : '',
        liczba_opinii: count ? count[1].replace(/[\s ]/g, '') : '',
        tekst_karty: text.slice(0, 300),
      };
    });
  }, LIMIT);
  console.error(`Znaleziono ${cards.length} firm w wynikach.`);

  const leads = [];
  for (const [i, c] of cards.entries()) {
    const lead = {
      nazwa: c.nazwa, telefon: '', miasto: '', www: '', facebook: '', instagram: '',
      booksy: '', youtube: '', tiktok: '', liczba_opinii: c.liczba_opinii, ocena: c.ocena,
      jakosc: '', status: 'nowy', notatki: '', maps_url: c.url,
    };
    // telefon bywa widoczny już w karcie feedu
    const phoneInCard = c.tekst_karty.match(/(\+?48[\s-]?)?\d{3}[\s-]?\d{3}[\s-]?\d{3}/);
    if (phoneInCard) lead.telefon = phoneInCard[0].replace(/[\s-]/g, '');

    if (DETAILS) {
      try {
        await page.goto(c.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForSelector('button[data-item-id], a[data-item-id]', { timeout: 15000 }).catch(() => {});
        const d = await page.evaluate(() => {
          const get = (sel, attr) => document.querySelector(sel)?.getAttribute(attr) || '';
          const phone = get('button[data-item-id^="phone"]', 'data-item-id').replace(/^phone:tel:/, '');
          const website = document.querySelector('a[data-item-id="authority"]')?.href || '';
          const address = document.querySelector('button[data-item-id="address"]')?.getAttribute('aria-label') || '';
          // nagłówek miejsca: "4,9 ... (9)" — liczba opinii w nawiasie,
          // fallback: dowolny element z aria-label "N opinii"
          const header = document.querySelector('div.F7nice')?.textContent || '';
          let rc = header.match(/\((\d{1,3}(?:[\s  ]?\d{3})*)\)/);
          if (!rc) {
            const el = [...document.querySelectorAll('[aria-label]')].find((e) =>
              /^\d[\d\s  ]*\s*opini/i.test(e.getAttribute('aria-label') || ''));
            if (el) rc = el.getAttribute('aria-label').match(/^(\d[\d\s  ]*)/);
          }
          return { phone, website, address, reviews: rc ? rc[1].replace(/[\s  ]/g, '') : '' };
        });
        if (d.phone) lead.telefon = d.phone.replace(/[\s-]/g, '');
        if (d.reviews) lead.liczba_opinii = d.reviews;
        Object.assign(lead, classifyUrl(d.website));
        if (lead.www) for (const [s, link] of Object.entries(await socialsFromSite(lead.www))) lead[s] ||= link;
        // miasto = ostatni człon adresu po kodzie pocztowym
        const city = d.address.match(/\d{2}-\d{3}\s+([^,]+)/);
        if (city) lead.miasto = city[1].trim();
        await sleep(700 + Math.random() * 800);
      } catch (e) {
        lead.notatki = 'nie udało się pobrać szczegółów';
      }
    }
    leads.push(lead);
    console.error(`  [${i + 1}/${cards.length}] ${lead.nazwa} ${lead.telefon ? '☎ ' + lead.telefon : ''}`);
  }

  await browser.close();

  mkdirSync(dirname(OUT), { recursive: true });
  const cols = ['nazwa', 'telefon', 'miasto', 'www', 'facebook', 'instagram', 'booksy',
    'youtube', 'tiktok', 'liczba_opinii', 'ocena', 'jakosc', 'status', 'notatki', 'maps_url'];
  const esc = (v) => /[",\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v;
  const csv = [cols.join(','), ...leads.map((l) => cols.map((k) => esc(String(l[k] ?? ''))).join(','))].join('\n');
  writeFileSync(`${OUT}.csv`, csv);
  writeFileSync(`${OUT}.json`, JSON.stringify(leads, null, 2));
  console.error(`Zapisano: ${OUT}.csv oraz ${OUT}.json (${leads.length} leadów)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
