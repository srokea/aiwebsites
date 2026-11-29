// DSaaS. Treści maili (tekst + HTML). Style inline i układ na tabelach, bo tak wymagają programy pocztowe.
//
//   M1 requestClinicEmail   do recepcji: nowa prośba (BEZ danych pacjenta i rodzaju wizyty)
//   M2 requestPatientEmail  do pacjenta: mamy Twoją prośbę (bez rodzaju wizyty)
//   M3 appointmentEmail     kind 'confirmed' | 'changed' (+ appointmentIcs)
//   M4 appointmentEmail     kind 'reminder' (bez załącznika)
//   M5 reviewEmail          prośba o opinię (tylko za zgodą)
//   M6 recallEmail          przypomnienie o przeglądzie (tylko za zgodą)
//   M7 summaryEmail         podsumowanie miesiąca (same liczby)
//
// Rodzaj wizyty nie trafia do żadnego maila ani pliku .ics. Bez słów reklamowych (test je sprawdza).
// clinic: { name } · location: { name, address, phone } · brand: { accent, background, tagline } (opcjonalne)

import { formatLongDate, formatShortDate, formatMonth } from '../../rsaas/client/format.js';
import { buildIcs } from '../../rsaas/server/ics.js';
import { DAYS, TIMES_OF_DAY } from '../client/options.js';

const DEFAULT_BRAND = { accent: '#14110F', background: '#F4F6F7', tagline: '' };

/** '531 122 360' → 'tel:+48531122360'; numer z kierunkowym zostawiamy z „+”. */
export function phoneHref(phone) {
  const digits = String(phone ?? '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return `tel:${digits}`;
  return `tel:+48${digits}`;
}

export const escapeHtml = (s) => String(s)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const e = escapeHtml;

function button(href, label, { accent, background }, ghost = false) {
  return `<td style="${ghost ? `border:1px solid ${accent};` : `background:${accent};`}border-radius:6px;">
            <a href="${e(href)}" style="display:inline-block;padding:14px 22px;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:${ghost ? accent : background};text-decoration:none;">${e(label)}</a>
          </td>`;
}

function layout({ subject, preheader, name, brand, inner, footer }) {
  const { accent, background } = brand;
  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${e(subject)}</title>
</head>
<body style="margin:0;padding:0;background:${background};">
<div style="display:none;max-height:0;overflow:hidden;">${e(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${background};">
  <tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
      <tr><td style="padding:0 0 24px;font-family:Arial,Helvetica,sans-serif;font-size:20px;letter-spacing:2px;font-weight:bold;color:${accent};">${e(name.toUpperCase())}</td></tr>
      <tr><td style="background:#FFFFFF;border:1px solid #D9DEE1;border-radius:8px;padding:28px 24px;font-family:Arial,Helvetica,sans-serif;color:#14110F;">
${inner}
      </td></tr>
      <tr><td style="padding:20px 4px 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#5F6568;">
        ${footer}
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

const P = 'margin:0 0 14px;font-size:16px;line-height:1.5;';
const p = (text, extra = '') => `<p style="${P}${extra}">${e(text)}</p>`;
const mix = (brand) => ({ ...DEFAULT_BRAND, ...brand });
const placeOf = (loc) => (loc.address ? `${loc.name}, ${loc.address}` : loc.name);
const phoneLink = (phone, b) => `<a href="${e(phoneHref(phone))}" style="color:${b.accent};white-space:nowrap;">${e(phone)}</a>`;
const footerOf = (clinic, b, extra = '') => `${e([clinic.name, b.tagline].filter(Boolean).join(' · '))}${extra}`;

// ——— M1: do recepcji ———

export function requestClinicEmail({ clinic, location, brand = {}, panelUrl }) {
  const b = mix(brand);
  const subject = `Nowa prośba o termin: ${location.name}`;
  const line = 'W panelu czeka nowa prośba o termin.';
  const text = [line, '', `Lokalizacja: ${location.name}`, ...(panelUrl ? ['', `Panel: ${panelUrl}`] : []), '', 'Dane pacjenta są tylko w panelu.'].join('\n');
  const inner = `
        ${p(line, 'font-size:18px;')}
        ${p(`Lokalizacja: ${location.name}`)}
        ${panelUrl ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 0;"><tr>${button(panelUrl, 'Otwórz panel', b)}</tr></table>` : ''}`;
  const html = layout({ subject, preheader: line, name: clinic.name, brand: b, inner, footer: e('Dane pacjenta są tylko w panelu.') });
  return { subject, text, html };
}

// ——— M2: do pacjenta ———

/** „pon., śr.” albo „dowolny dzień”. */
function daysText(days) {
  const list = (Array.isArray(days) ? days : []).filter((d) => Object.hasOwn(DAYS, d)).map((d) => DAYS[d]);
  return list.length ? list.join(', ') : 'dowolny dzień';
}
const timeText = (code) => (typeof code === 'string' && Object.hasOwn(TIMES_OF_DAY, code) ? TIMES_OF_DAY[code] : TIMES_OF_DAY.dowolna);

export function requestPatientEmail({ request, clinic, location, brand = {} }) {
  const b = mix(brand);
  const subject = `Prośba o termin przyjęta: ${clinic.name}`;
  // Bez imienia: adres e-mail nie jest jeszcze sprawdzony, więc mail nie niesie tekstu wpisanego przez nadawcę.
  const hello = 'Dzień dobry.';
  const lead = 'Dziękujemy. Oddzwonimy, żeby ustalić termin.';
  const place = placeOf(location);
  const prefs = `Preferowane dni: ${daysText(request.days)}. Pora: ${timeText(request.time_of_day)}.`;
  const call = 'Można też od razu zadzwonić:';
  const warn = 'Jeśli formularz został wysłany bez Państwa wiedzy, prosimy zignorować tę wiadomość. Bez rozmowy z nami wizyta nie zostanie umówiona.';
  const text = [hello, lead, '', place, prefs, '', `${call} ${location.phone}`, '', clinic.name].join('\n');
  const inner = `
        ${p(hello)}
        ${p(lead, 'font-size:18px;')}
        <p style="${P}color:#5F6568;">${e(place)}<br>${e(prefs)}</p>
        <p style="${P}">${e(call)} ${phoneLink(location.phone, b)}</p>`;
  const html = layout({ subject, preheader: lead, name: clinic.name, brand: b, inner, footer: footerOf(clinic, b, `<br>${e(warn)}`) });
  return { subject, text: `${text}\n\n${warn}`, html };
}

// ——— M3 / M4: termin ———

/** @param {{ kind: 'confirmed'|'changed'|'reminder', request: object, clinic: object, brand?: object }} p */
export function appointmentEmail({ kind = 'confirmed', request, clinic, brand = {} }) {
  const b = mix(brand);
  const a = request.appointment;
  const loc = a.location;
  const short = `${formatShortDate(a.date)}, ${a.time}`;
  const subject = {
    confirmed: `Wizyta ${short}: ${clinic.name}`,
    changed: `Nowy termin wizyty: ${short}`,
    reminder: `Przypomnienie: wizyta ${short}`,
  }[kind];
  const lead = {
    confirmed: 'Wizyta jest umówiona.',
    changed: 'Termin wizyty się zmienił. Poniżej nowe dane.',
    reminder: 'Przypominamy o zbliżającej się wizycie.',
  }[kind];
  const hello = `Dzień dobry, ${request.name}.`;
  const when = formatLongDate(a.date);
  const hours = `${a.time}–${a.end_time}`;
  const place = placeOf(loc);
  const change = kind === 'reminder'
    ? `W razie zmiany planów prosimy o telefon: ${loc.phone} — termin przyda się innej osobie.`
    : `Zmiana albo odwołanie terminu: prosimy o telefon ${loc.phone}.`;
  const ics = kind === 'reminder' ? '' : 'W załączniku plik do kalendarza.';

  const text = [hello, '', lead, '', when, hours, place, '', change, ...(ics ? ['', ics] : []), '', clinic.name].join('\n');
  const inner = `
        ${p(hello)}
        ${p(lead, 'font-size:18px;')}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #D9DEE1;border-bottom:1px solid #D9DEE1;margin:0 0 20px;">
          <tr><td style="padding:16px 0;font-size:16px;line-height:1.6;">
            <strong style="font-size:18px;">${e(when)}</strong><br>
            ${e(hours)}<br>
            <span style="color:#5F6568;">${e(place)}</span>
          </td></tr>
        </table>
        <p style="${P}">${kind === 'reminder'
    ? `${e('W razie zmiany planów prosimy o telefon: ')}${phoneLink(loc.phone, b)}${e(' — termin przyda się innej osobie.')}`
    : `${e('Zmiana albo odwołanie terminu: prosimy o telefon ')}${phoneLink(loc.phone, b)}.`}</p>
        ${ics ? `<p style="margin:0;font-size:14px;line-height:1.5;color:#5F6568;">${e(ics)}</p>` : ''}`;
  const html = layout({
    subject, preheader: `${when}, ${hours}`, name: clinic.name, brand: b, inner,
    footer: footerOf(clinic, b, loc.address ? ` · ${e(loc.address)}` : ''),
  });
  return { subject, text, html };
}

/** Załącznik .ics. Bez imienia i rodzaju wizyty. UID `{id}@{host}`, SEQUENCE = revision. */
export function appointmentIcs({ request, clinic, host }) {
  const a = request.appointment;
  const loc = a.location;
  const content = buildIcs({
    uid: `${request.id}@${host || 'dsaas'}`,
    start: a.starts_at,
    end: a.ends_at,
    sequence: request.revision ?? 0,
    summary: `Wizyta: ${clinic.name}`,
    location: placeOf(loc),
    description: loc.phone || '',
  });
  return { filename: 'wizyta.ics', contentType: 'text/calendar; charset=UTF-8; method=PUBLISH', content };
}

// ——— M5: prośba o opinię ———

export function reviewEmail({ name, clinic, brand = {}, reviewUrl, unsubscribeUrl }) {
  const b = mix(brand);
  const subject = `Dziękujemy za wizytę w ${clinic.name}`;
  const hello = `Dzień dobry, ${name}.`;
  const lead = 'Jeśli znajdzie Pani/Pan chwilę, prosimy o kilka słów w Google o wizycie. Każda szczera opinia pomaga innym pacjentom w wyborze.';
  const once = 'Nie będziemy o to przypominać.';
  const unsub = 'Rezygnacja z takich wiadomości:';
  const text = [hello, '', lead, '', `Napisz opinię: ${reviewUrl}`, '', once, '', clinic.name, '', `${unsub} ${unsubscribeUrl}`].join('\n');
  const inner = `
        ${p(hello)}
        ${p(lead)}
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 14px;"><tr>${button(reviewUrl, 'Napisz opinię', b)}</tr></table>
        <p style="margin:0;font-size:14px;line-height:1.5;color:#5F6568;">${e(once)}</p>`;
  const html = layout({
    subject, preheader: lead, name: clinic.name, brand: b, inner,
    footer: footerOf(clinic, b, `<br>${e(unsub)} <a href="${e(unsubscribeUrl)}" style="color:#5F6568;">${e('wypisz mnie')}</a>`),
  });
  return { subject, text, html };
}

// ——— M6: przypomnienie o przeglądzie ———

export function recallEmail({ name, months, clinic, location, brand = {}, requestUrl, unsubscribeUrl }) {
  const b = mix(brand);
  const subject = `Przypomnienie o przeglądzie: ${clinic.name}`;
  const hello = `Dzień dobry, ${name}.`;
  const lead = `Przy zapisie poproszono nas o przypomnienie o przeglądzie. Od ostatniej wizyty minęło ${months} ${monthsWord(months)}.`;
  const unsub = 'Rezygnacja z takich wiadomości:';
  const phone = location?.phone ? `Telefon: ${location.phone}` : '';
  const text = [hello, '', lead, '', `Poproś o termin: ${requestUrl}`, ...(phone ? ['', phone] : []), '', clinic.name, '', `${unsub} ${unsubscribeUrl}`].join('\n');
  const inner = `
        ${p(hello)}
        ${p(lead)}
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 14px;"><tr>${button(requestUrl, 'Poproś o termin', b)}</tr></table>
        ${location?.phone ? `<p style="margin:0;font-size:16px;line-height:1.5;">${e('Telefon: ')}${phoneLink(location.phone, b)}</p>` : ''}`;
  const html = layout({
    subject, preheader: lead, name: clinic.name, brand: b, inner,
    footer: footerOf(clinic, b, `<br>${e(unsub)} <a href="${e(unsubscribeUrl)}" style="color:#5F6568;">${e('wypisz mnie')}</a>`),
  });
  return { subject, text, html };
}

/** 6 miesięcy · 1 miesiąc · 2–4 miesiące · 12 miesięcy. */
function monthsWord(n) {
  const last = n % 10;
  const lastTwo = n % 100;
  if (n === 1) return 'miesiąc';
  if (last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14)) return 'miesiące';
  return 'miesięcy';
}

// ——— M7: podsumowanie miesiąca ———

export function summaryEmail({ summary: s, brand = {}, panelUrl }) {
  const b = mix(brand);
  const clinic = { name: typeof s.clinic === 'string' ? s.clinic : (s.clinic?.name ?? 'Gabinet') };
  const [year, month] = String(s.month).split('-').map(Number);
  const monthName = formatMonth(year, month - 1);
  const subject = `Podsumowanie: ${monthName}`;
  const t = s.totals ?? {};
  const m = s.mails ?? {};
  const rows = [
    ['Prośby o termin', t.requests], ['Umówione', t.scheduled], ['Odbyte', t.done],
    ['Nie umówiono', t.not_scheduled], ['Otwarte', t.open],
    ...(s.by_location ?? []).map((l) => [`${l.name}: prośby / umówione / odbyte`, `${l.requests} / ${l.scheduled} / ${l.done}`]),
    ['Wysłane potwierdzenia', m.confirmations], ['Wysłane przypomnienia o wizycie', m.reminders],
    ['Wysłane prośby o opinię', m.reviews], ['Wysłane przypomnienia o przeglądzie', m.recalls],
    ['Aktywne zgody', s.consents_active], ['Wypisane osoby', s.unsubscribed],
  ].map(([k, v]) => [k, String(v ?? 0)]);
  const text = [`Podsumowanie: ${monthName}`, '', ...rows.map(([k, v]) => `- ${k}: ${v}`), ...(panelUrl ? ['', `Panel: ${panelUrl}`] : [])].join('\n');
  const inner = `
        <h1 style="margin:0 0 16px;font-size:22px;line-height:1.25;font-weight:normal;">${e(`Podsumowanie: ${monthName}`)}</h1>
        <ul style="margin:0 0 16px;padding:0 0 0 20px;font-size:16px;line-height:1.6;">
          ${rows.map(([k, v]) => `<li>${e(k)}: <strong>${e(v)}</strong></li>`).join('\n          ')}
        </ul>
        ${panelUrl ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr>${button(panelUrl, 'Otwórz panel', b)}</tr></table>` : ''}`;
  const html = layout({ subject, preheader: `Podsumowanie: ${monthName}`, name: clinic.name, brand: b, inner, footer: e('Same liczby, bez danych pacjentów.') });
  return { subject, text, html };
}
