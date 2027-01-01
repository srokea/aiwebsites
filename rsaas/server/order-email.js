// RSaaS. Maile o zamówieniach jedzenia (po polsku). Kwoty w groszach.
//   orderRestaurantEmail — nowe zamówienie, pełne dane dla obsługi
//   orderCancelledEmail  — gość odwołał: numer, tryb, kwota (bez danych gościa)
//   orderGuestEmail      — „dostaliśmy zamówienie”. BEZ imienia, notatek, komentarza i adresu: e-maila nikt nie
//                          weryfikuje, więc inaczej każdy mógłby wysłać własny tekst w imieniu restauracji.

import { layout, escapeHtml as e, button, phoneHref, DEFAULT_BRAND } from './confirmation-email.js';

const MODE_PL = { pickup: 'odbiór', delivery: 'dowóz' };
const PAY_PL = { cash: 'gotówką', card: 'kartą' };

export function formatMoney(grosze) {
  const n = Math.round(Number(grosze) || 0);
  return `${Math.floor(n / 100)},${String(n % 100).padStart(2, '0')} zł`;
}

const modeText = (o) => MODE_PL[o.mode] ?? o.mode;
const whenText = (o) => (o.when === 'asap' ? 'jak najszybciej' : `na ${o.when}`);
const paymentText = (o) => `${PAY_PL[o.payment] ?? o.payment}, ${o.mode === 'delivery' ? 'przy dostawie' : 'przy odbiorze'}`;

const lineTitle = (l) => `${l.qty} × ${l.name}${l.size_label ? ` (${l.size_label})` : ''}`;

function sumRows(o) {
  return [
    ...(o.mode === 'delivery' ? [['Dania', formatMoney(o.subtotal)], ['Dowóz', formatMoney(o.delivery_fee)]] : []),
    ['Razem', formatMoney(o.total)],
  ];
}

function linesText(o, { notes }) {
  return (o.lines ?? []).flatMap((l) => [
    `${lineTitle(l)}: ${formatMoney(l.total)}`,
    ...(l.options?.length ? [`  dodatki: ${l.options.join(', ')}`] : []),
    ...(notes && l.note ? [`  uwaga: ${l.note}`] : []),
  ]);
}

function linesHtml(o, { notes }) {
  const rows = (o.lines ?? []).map((l) => `<tr><td style="padding:8px 8px 8px 0;border-top:1px solid #DDD1BD;vertical-align:top;">
            <strong>${e(lineTitle(l))}</strong>${l.options?.length ? `<br><span style="color:#5F5349;">${e(l.options.join(', '))}</span>` : ''}${notes && l.note ? `<br><em>${e(l.note)}</em>` : ''}
          </td><td style="padding:8px 0;border-top:1px solid #DDD1BD;vertical-align:top;text-align:right;white-space:nowrap;">${e(formatMoney(l.total))}</td></tr>`);
  const sums = sumRows(o).map(([k, v]) => `<tr><td style="padding:6px 8px 0 0;">${e(k)}</td><td style="padding:6px 0 0;text-align:right;white-space:nowrap;"><strong>${e(v)}</strong></td></tr>`);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;font-size:15px;line-height:1.5;">
          ${[...rows, ...sums].join('\n          ')}
        </table>`;
}

const phoneA = (phone, b) => `<a href="${e(phoneHref(phone))}" style="color:${b.accent};white-space:nowrap;">${e(phone)}</a>`;
const paragraph = (html) => `<p style="margin:0 0 12px;font-size:16px;line-height:1.5;">${html}</p>`;
const h1 = (text) => `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.25;font-weight:normal;">${e(text)}</h1>`;

function addressText(a) {
  if (!a) return '';
  return `${a.street}${a.flat ? ` m. ${a.flat}` : ''}, ${a.city}`;
}

export function orderRestaurantEmail({ order: o, restaurant, brand = {}, panelUrl }) {
  const b = { ...DEFAULT_BRAND, ...brand };
  const subject = `Zamówienie nr ${o.number}: ${modeText(o)}, ${formatMoney(o.total)}, ${whenText(o)}`;
  const rows = [
    ['Godzina', whenText(o)],
    ['Płatność', paymentText(o)],
    ['Imię', o.guest_name],
    ['Telefon', o.guest_phone],
    ...(o.address ? [['Adres', addressText(o.address)], ...(o.address.note ? [['Dla kierowcy', o.address.note]] : [])] : []),
    ...(o.comment ? [['Komentarz', o.comment]] : []),
  ];
  const text = [
    `Zamówienie nr ${o.number}: ${modeText(o)}`, '',
    ...rows.map(([k, v]) => `${k}: ${v}`), '',
    ...linesText(o, { notes: true }), '',
    ...sumRows(o).map(([k, v]) => `${k}: ${v}`),
    ...(panelUrl ? ['', `Panel: ${panelUrl}`] : []),
  ].join('\n');

  const inner = `
        ${h1(`Zamówienie nr ${o.number}: ${modeText(o)}`)}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;font-size:15px;line-height:1.5;">
          ${rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#5F5349;vertical-align:top;white-space:nowrap;">${e(k)}</td><td style="padding:4px 0;">${
            k === 'Telefon' ? phoneA(v, b) : e(v)}</td></tr>`).join('\n          ')}
        </table>
        ${linesHtml(o, { notes: true })}
        ${panelUrl ? `<p style="margin:0;font-size:14px;"><a href="${e(panelUrl)}" style="color:${b.accent};">Otwórz panel</a></p>` : ''}`;

  const html = layout({
    lang: 'pl', subject, preheader: `${modeText(o)}, ${formatMoney(o.total)}, ${whenText(o)}`, name: restaurant.name, brand: b, inner,
    footer: 'Mail z systemu zamówień strony.',
  });
  return { subject, text, html };
}

export function orderCancelledEmail({ order: o, restaurant, brand = {}, panelUrl }) {
  const b = { ...DEFAULT_BRAND, ...brand };
  const subject = `ANULOWANE: zamówienie nr ${o.number}`;
  const summary = `Zamówienie nr ${o.number} (${modeText(o)}, ${formatMoney(o.total)}) zostało odwołane przez gościa. Nie przygotowujcie go.`;
  const text = [summary, ...(panelUrl ? ['', `Panel: ${panelUrl}`] : [])].join('\n');
  const inner = `
        ${h1(subject)}
        ${paragraph(e(summary))}
        ${panelUrl ? `<p style="margin:0;font-size:14px;"><a href="${e(panelUrl)}" style="color:${b.accent};">Otwórz panel</a></p>` : ''}`;
  const html = layout({ lang: 'pl', subject, preheader: summary, name: restaurant.name, brand: b, inner, footer: 'Mail z systemu zamówień strony.' });
  return { subject, text, html };
}

export function orderGuestEmail({ order: o, restaurant, brand = {}, url }) {
  const b = { ...DEFAULT_BRAND, ...brand };
  const subject = `Dostaliśmy zamówienie nr ${o.number}: ${restaurant.name}`;
  const lead = 'Dostaliśmy zamówienie, restauracja jeszcze je potwierdzi.';
  const summary = `Zamówienie nr ${o.number}: ${modeText(o)}, ${whenText(o)}, płatność ${paymentText(o)}.`;
  const text = [
    lead, summary, '',
    ...linesText(o, { notes: false }), '',
    ...sumRows(o).map(([k, v]) => `${k}: ${v}`), '',
    'Status zamówienia:', url, '',
    `Pytania albo zmiany? Zadzwoń: ${restaurant.phone}`, '',
    restaurant.name,
  ].join('\n');

  const inner = `
        ${h1(lead)}
        ${paragraph(e(summary))}
        ${linesHtml(o, { notes: false })}
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px;"><tr>${button(url, 'Sprawdź status zamówienia', b)}</tr></table>
        ${paragraph(`Pytania albo zmiany? Zadzwoń: ${phoneA(restaurant.phone, b)}.`)}`;

  const html = layout({
    lang: 'pl', subject, preheader: lead, name: restaurant.name, brand: b, inner,
    footer: e([restaurant.name, b.tagline, restaurant.address].filter(Boolean).join(' · ')),
  });
  return { subject, text, html };
}
