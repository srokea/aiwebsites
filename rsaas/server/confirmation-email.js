// RSaaS. Treści maili (tekst + HTML). Style inline i układ na tabelach, bo tak wymagają programy pocztowe.
//
// Do gościa (w jego języku: pl / en / de):
//   confirmationEmail — kind 'confirmed' (nowa rezerwacja) · 'changed' (nowy termin) · 'reminder' (dzień przed)
//                       · 'cancelled' (odwołała restauracja)
//   inquiryGuestEmail — potwierdzenie, że zapytanie o grupę doszło
// Do restauracji (po polsku):
//   inquiryRestaurantEmail — nowe zapytanie o grupę / lokal na wyłączność
//   digestEmail — poranny mail z listą dnia
//
// restaurant (z bazy): { name, address, phone }
// brand (z functions/api/[[path]].js strony): { accent, background, tagline } — wszystko opcjonalne.

import { formatDuration, formatLongDate, formatPeople, formatShortDate, pickLang } from '../client/format.js';
import { t } from '../client/i18n.js';
import { buildIcs } from './ics.js';

export const DEFAULT_BRAND = { accent: '#14110F', background: '#F5EFE3', tagline: '' };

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

/** /odwolaj/#token → /odwolaj/?zmien#token (strona od razu pokazuje wybór nowego terminu). */
export function changeUrlFrom(cancelUrl) {
  const i = cancelUrl.indexOf('#');
  return i === -1 ? cancelUrl : `${cancelUrl.slice(0, i)}?zmien${cancelUrl.slice(i)}`;
}

/** /odwolaj/#token → /odwolaj/?potwierdz#token (pytanie „Będziesz u nas?”). */
export const confirmUrlFrom = (cancelUrl) => changeUrlFrom(cancelUrl).replace('?zmien#', '?potwierdz#');

function cancelRule(minutes, lang) {
  return minutes > 0 ? t(lang, 'mailRule', formatDuration(minutes, lang)) : t(lang, 'mailRuleZero');
}

export function button(href, label, { accent, background }, ghost = false) {
  return `<td style="${ghost ? `border:1px solid ${accent};` : `background:${accent};`}border-radius:6px;">
            <a href="${e(href)}" style="display:inline-block;padding:14px 22px;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:${ghost ? accent : background};text-decoration:none;">${e(label)}</a>
          </td>`;
}

export function layout({ lang, subject, preheader, name, brand, inner, footer }) {
  const { accent, background } = brand;
  return `<!doctype html>
<html lang="${lang}">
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
      <tr><td style="padding:0 0 24px;font-family:Georgia,'Times New Roman',serif;font-size:22px;letter-spacing:4px;font-weight:bold;color:${accent};">${e(name.toUpperCase())}</td></tr>
      <tr><td style="background:#FFFFFF;border:1px solid #DDD1BD;border-radius:8px;padding:28px 24px;font-family:Georgia,'Times New Roman',serif;color:#14110F;">
${inner}
      </td></tr>
      <tr><td style="padding:20px 4px 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#5F5349;">
        ${footer}
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

/**
 * Mail do gościa o rezerwacji.
 * @param {{ reservation: object, restaurant: object, brand?: object, cancelUrl: string, cancelMinBefore: number,
 *           cancellable?: boolean, confirmable?: boolean, lang?: string, kind?: 'confirmed'|'changed'|'reminder'|'cancelled' }} p
 * @returns {{ subject: string, text: string, html: string }}
 */
export function confirmationEmail({ reservation: r, restaurant, brand = {}, cancelUrl, cancelMinBefore, cancellable = true, confirmable = false, lang = 'pl', kind = 'confirmed' }) {
  lang = pickLang(lang);
  const NAME = restaurant.name;
  const PHONE = restaurant.phone;
  const PHONE_HREF = phoneHref(PHONE);
  const ADDRESS = restaurant.address;
  const place = ADDRESS ? `${NAME}, ${ADDRESS}` : NAME;
  const b = { ...DEFAULT_BRAND, ...brand };
  const when = formatLongDate(r.date, lang);
  const hours = `${r.time}-${r.end_time}`;
  const people = formatPeople(r.party_size, lang);
  const rule = cancelRule(cancelMinBefore, lang);
  const changeUrl = changeUrlFrom(cancelUrl);

  const subject = {
    confirmed: () => t(lang, 'mailSubject', NAME, formatShortDate(r.date, lang), r.time),
    changed: () => t(lang, 'mailSubjectChanged', NAME, formatShortDate(r.date, lang), r.time),
    reminder: () => t(lang, 'mailSubjectReminder', NAME, r.time),
    cancelled: () => t(lang, 'mailSubjectCancelled', NAME, formatShortDate(r.date, lang), r.time),
  }[kind]();
  const lead = { confirmed: 'mailConfirmed', changed: 'mailChanged', reminder: 'mailReminder', cancelled: 'mailCancelled' }[kind];
  const headline = { confirmed: 'mailConfirmedH1', changed: 'mailChangedH1', reminder: 'mailReminderH1', cancelled: 'mailCancelledH1' }[kind];
  const cancelled = kind === 'cancelled';
  const withIcs = kind !== 'reminder' && !cancelled;
  const askConfirm = kind === 'reminder' && confirmable;
  const confirmUrl = confirmUrlFrom(cancelUrl);
  const bookUrl = `${new URL(cancelUrl).origin}/#rezerwacja`;

  const text = [
    t(lang, 'mailHi', r.guest_name),
    '',
    t(lang, lead),
    '',
    when,
    `${hours} · ${people}`,
    place,
    '',
    ...(askConfirm ? [t(lang, 'mailConfirmAsk'), confirmUrl, ''] : []),
    ...(cancelled ? [t(lang, 'mailCancelledNext'), bookUrl] : cancellable
      ? [t(lang, 'mailCantComeText'), cancelUrl, rule]
      : [t(lang, 'mailCallInstead', PHONE)]),
    '',
    t(lang, 'mailQuestions', PHONE),
    ...(withIcs ? ['', t(lang, 'mailIcs')] : []),
    '',
    ...(cancelled ? [] : [t(lang, 'mailBye')]),
    NAME,
  ].join('\n');

  const inner = `
        <p style="margin:0 0 6px;font-size:16px;line-height:1.5;">${e(t(lang, 'mailHi', r.guest_name))}</p>
        <h1 style="margin:0 0 20px;font-size:24px;line-height:1.25;font-weight:normal;">${e(t(lang, headline))}</h1>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #DDD1BD;border-bottom:1px solid #DDD1BD;margin:0 0 24px;">
          <tr><td style="padding:16px 0;font-size:16px;line-height:1.6;">
            <strong style="font-size:18px;">${e(when)}</strong><br>
            ${e(hours)} · ${e(people)}<br>
            <span style="color:#5F5349;">${e(place)}</span>
          </td></tr>
        </table>
        ${askConfirm ? `<p style="margin:0 0 12px;font-size:16px;line-height:1.5;">${e(t(lang, 'mailConfirmAsk'))}</p>
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 28px;"><tr>${button(confirmUrl, t(lang, 'mailConfirmBtn'), b)}</tr></table>` : ''}
        ${cancelled ? `<p style="margin:0 0 12px;font-size:16px;line-height:1.5;">${e(t(lang, 'mailCancelledNext'))}</p>
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr>${button(bookUrl, t(lang, 'mailBookBtn'), b)}</tr></table>` : cancellable ? `<p style="margin:0 0 12px;font-size:16px;line-height:1.5;">${e(t(lang, 'mailCantCome'))}</p>
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 12px;">
          <tr>
          ${button(changeUrl, t(lang, 'mailChangeBtn'), b, askConfirm)}
          <td style="width:10px;"></td>
          ${button(cancelUrl, t(lang, 'mailCancelBtn'), b, true)}
          </tr>
        </table>
        <p style="margin:0 0 24px;font-size:14px;line-height:1.5;color:#5F5349;">${e(rule)}</p>` : `<p style="margin:0 0 24px;font-size:16px;line-height:1.5;">${e(t(lang, 'mailCallInsteadHtml'))}<a href="${e(PHONE_HREF)}" style="color:${b.accent};white-space:nowrap;">${e(PHONE)}</a>${e(t(lang, 'mailCallInsteadEnd'))}</p>`}
        <p style="margin:0;font-size:16px;line-height:1.5;">${e(t(lang, 'mailQuestionsHtml'))}<a href="${e(PHONE_HREF)}" style="color:${b.accent};white-space:nowrap;">${e(PHONE)}</a>.</p>
        ${withIcs ? `<p style="margin:12px 0 0;font-size:14px;line-height:1.5;color:#5F5349;">${e(t(lang, 'mailIcs'))}</p>` : ''}`;

  const html = layout({
    lang, subject, preheader: `${when}, ${hours} · ${people}`, name: NAME, brand: b, inner,
    footer: `${e([NAME, b.tagline, ADDRESS].filter(Boolean).join(' · '))}<br>
        ${e(t(lang, 'mailFooter'))}`,
  });

  return { subject, text, html };
}

/**
 * Załącznik .ics z terminem. UID oparty na id rezerwacji i domenie strony.
 * @returns {{ filename: string, contentType: string, content: string }}
 */
export function reservationIcs({ reservation: r, restaurant, cancelUrl, lang = 'pl', host }) {
  lang = pickLang(lang);
  const content = buildIcs({
    uid: `${r.id}@${host || 'rsaas'}`,
    start: r.starts_at,
    end: r.ends_at,
    sequence: r.revision ?? 0,
    summary: t(lang, 'icsTitle', restaurant.name),
    location: [restaurant.name, restaurant.address].filter(Boolean).join(', '),
    description: [`${formatPeople(r.party_size, lang)} · ${r.guest_name}`, restaurant.phone, cancelUrl ? `${t(lang, 'icsManage')}: ${cancelUrl}` : '']
      .filter(Boolean).join('\n'),
    url: cancelUrl,
  });
  return { filename: 'rezerwacja.ics', contentType: 'text/calendar; charset=UTF-8; method=PUBLISH', content };
}


// ——— zapytania o grupy ———

const KIND_PL = { group: 'większa grupa', exclusive: 'lokal na wyłączność' };
const LANG_PL = { pl: 'polski', en: 'angielski', de: 'niemiecki', uk: 'ukraiński' };

/** Potwierdzenie dla gościa, że zapytanie doszło. Bez treści wiadomości gościa: adresu nikt nie weryfikuje,
 *  więc cytowanie jej dawałoby każdemu możliwość wysłania dowolnego tekstu „od restauracji”. */
export function inquiryGuestEmail({ inquiry: q, restaurant, brand = {} }) {
  const lang = pickLang(q.lang);
  const b = { ...DEFAULT_BRAND, ...brand };
  const subject = t(lang, 'iqMailSubject', restaurant.name);
  const kind = t(lang, q.kind === 'exclusive' ? 'iqExclusive' : 'iqGroup');
  const when = `${formatLongDate(q.date, lang)}${q.time ? `, ${q.time}` : ''}`;
  const people = formatPeople(q.party_size, lang);

  const text = [
    t(lang, 'mailHi', q.guest_name), '', t(lang, 'iqMailText'), '',
    kind, when, people, '',
    t(lang, 'mailQuestions', restaurant.phone), '', restaurant.name,
  ].join('\n');

  const inner = `
        <p style="margin:0 0 6px;font-size:16px;line-height:1.5;">${e(t(lang, 'mailHi', q.guest_name))}</p>
        <p style="margin:0 0 20px;font-size:18px;line-height:1.4;">${e(t(lang, 'iqMailText'))}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #DDD1BD;border-bottom:1px solid #DDD1BD;margin:0 0 24px;">
          <tr><td style="padding:16px 0;font-size:16px;line-height:1.6;">
            <strong>${e(kind)}</strong><br>${e(when)} · ${e(people)}
          </td></tr>
        </table>
        <p style="margin:0;font-size:16px;line-height:1.5;">${e(t(lang, 'mailQuestionsHtml'))}<a href="${e(phoneHref(restaurant.phone))}" style="color:${b.accent};white-space:nowrap;">${e(restaurant.phone)}</a>.</p>`;

  const html = layout({
    lang, subject, preheader: `${kind}: ${when}`, name: restaurant.name, brand: b, inner,
    footer: `${e([restaurant.name, b.tagline, restaurant.address].filter(Boolean).join(' · '))}<br>${e(t(lang, 'iqMailFooter'))}`,
  });
  return { subject, text, html };
}

/** Nowe zapytanie do skrzynki restauracji. Odpowiedź („Odpowiedz”) trafia prosto do gościa (Reply-To). */
export function inquiryRestaurantEmail({ inquiry: q, restaurant, brand = {}, panelUrl }) {
  const b = { ...DEFAULT_BRAND, ...brand };
  const when = `${formatLongDate(q.date)}${q.time ? `, ${q.time}` : ''}`;
  const subject = `Zapytanie: ${KIND_PL[q.kind]}, ${formatPeople(q.party_size)}, ${formatShortDate(q.date)}`;
  const rows = [
    ['Rodzaj', KIND_PL[q.kind]],
    ['Termin', when],
    ['Liczba osób', String(q.party_size)],
    ['Imię', q.guest_name],
    ['Telefon', q.guest_phone],
    ['E-mail', q.guest_email],
    ['Język gościa', LANG_PL[q.lang] ?? q.lang],
    ...(q.message ? [['Wiadomość', q.message]] : []),
  ];
  const text = [
    'Nowe zapytanie ze strony:', '',
    ...rows.map(([k, v]) => `${k}: ${v}`), '',
    'Żeby odpowiedzieć gościowi, kliknij „Odpowiedz”. Gość dostał już automatyczne potwierdzenie, że zapytanie doszło.',
    ...(panelUrl ? ['', `Panel: ${panelUrl}`] : []),
  ].join('\n');

  const inner = `
        <h1 style="margin:0 0 16px;font-size:22px;line-height:1.25;font-weight:normal;">Nowe zapytanie ze strony</h1>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;font-size:15px;line-height:1.5;">
          ${rows.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#5F5349;vertical-align:top;white-space:nowrap;">${e(k)}</td><td style="padding:6px 0;">${
            k === 'Telefon' ? `<a href="${e(phoneHref(v))}" style="color:${b.accent};">${e(v)}</a>` : e(v)}</td></tr>`).join('\n          ')}
        </table>
        <p style="margin:0;font-size:15px;line-height:1.5;">Żeby odpowiedzieć gościowi, kliknij „Odpowiedz”. Gość dostał już automatyczne potwierdzenie, że zapytanie doszło.</p>
        ${panelUrl ? `<p style="margin:12px 0 0;font-size:14px;"><a href="${e(panelUrl)}" style="color:${b.accent};">Otwórz panel</a></p>` : ''}`;

  const html = layout({
    lang: 'pl', subject, preheader: `${q.guest_name}: ${when}`, name: restaurant.name, brand: b, inner,
    footer: 'Mail z systemu rezerwacji strony.',
  });
  return { subject, text, html };
}


// ——— poranny mail ———

const SOURCE_PL = { phone: 'telefon', walk_in: 'z ulicy' };

export function digestEmail({ digest: d, brand = {}, panelUrl }) {
  const b = { ...DEFAULT_BRAND, ...brand };
  const list = d.reservations ?? [];
  const guests = list.reduce((s, r) => s + r.party_size, 0);
  const summary = list.length === 0 ? 'Na dziś nie ma rezerwacji.' : `${list.length} ${list.length === 1 ? 'rezerwacja' : (list.length % 10 >= 2 && list.length % 10 <= 4 && !(list.length % 100 >= 12 && list.length % 100 <= 14)) ? 'rezerwacje' : 'rezerwacji'} · ${formatPeople(guests)}`;
  const subject = `Dziś: ${summary.replace(/\.$/, '')}`;

  const line = (r) => {
    const extra = [
      `stolik ${r.table_label}`,
      SOURCE_PL[r.source],
      r.confirmed ? 'potwierdził, że będzie' : null,
      r.no_shows > 0 ? `nie przyszedł ${r.no_shows}×` : null,
      r.lates > 0 ? `spóźnił się ${r.lates}×` : null,
    ].filter(Boolean).join(', ');
    return { main: `${r.time}-${r.end_time} · ${formatPeople(r.party_size)} · ${r.guest_name}`, extra, phone: r.guest_phone, comment: r.comment };
  };

  const text = [
    `${formatLongDate(d.date)}`, summary, '',
    ...(d.closures?.length ? [...d.closures.map((c) => `BLOKADA ${c.from_date === d.date ? c.from_time : '…'}-${c.to_date === d.date ? c.to_time : '…'}${c.reason ? `: ${c.reason}` : ''}`), ''] : []),
    ...list.flatMap((r) => {
      const l = line(r);
      return [l.main, `  ${[l.extra, l.phone].filter(Boolean).join(' · ')}`, ...(l.comment ? [`  „${l.comment}”`] : [])];
    }),
    ...(d.new_inquiries > 0 ? ['', `Zapytania o grupy czekające na odpowiedź: ${d.new_inquiries}`] : []),
    ...(panelUrl ? ['', `Panel: ${panelUrl}`] : []),
  ].join('\n');

  const inner = `
        <h1 style="margin:0 0 4px;font-size:22px;line-height:1.25;font-weight:normal;">${e(formatLongDate(d.date))}</h1>
        <p style="margin:0 0 16px;font-size:16px;color:#5F5349;">${e(summary)}</p>
        ${(d.closures ?? []).map((c) => `<p style="margin:0 0 12px;padding:10px 12px;border-radius:6px;background:#FBE3DF;font-size:15px;">Blokada ${e(c.from_date === d.date ? c.from_time : '…')}-${e(c.to_date === d.date ? c.to_time : '…')}${c.reason ? `: ${e(c.reason)}` : ''}</p>`).join('')}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:15px;line-height:1.45;">
          ${list.map((r) => {
            const l = line(r);
            return `<tr><td style="padding:10px 0;border-top:1px solid #DDD1BD;">
            <strong>${e(l.main)}</strong><br>
            <span style="color:#5F5349;">${e(l.extra)}</span>${l.phone ? ` · <a href="${e(phoneHref(l.phone))}" style="color:${b.accent};">${e(l.phone)}</a>` : ''}
            ${l.comment ? `<br><em>„${e(l.comment)}”</em>` : ''}
          </td></tr>`;
          }).join('\n          ')}
        </table>
        ${d.new_inquiries > 0 ? `<p style="margin:16px 0 0;font-size:15px;">Zapytania o grupy czekające na odpowiedź: <strong>${d.new_inquiries}</strong></p>` : ''}
        ${panelUrl ? `<p style="margin:16px 0 0;font-size:14px;"><a href="${e(panelUrl)}" style="color:${b.accent};">Otwórz panel</a></p>` : ''}`;

  const html = layout({
    lang: 'pl', subject, preheader: summary, name: d.restaurant.name, brand: b, inner,
    footer: 'Poranny mail z systemu rezerwacji. Wyłączenie: napisz do agencji.',
  });
  return { subject, text, html };
}
