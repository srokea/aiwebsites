// RSaaS. Plik .ics (iCalendar, RFC 5545) z terminem rezerwacji — załącznik do maila.
// METHOD:PUBLISH = zwykłe wydarzenie do dodania (bez „Akceptuj / Odrzuć” jak przy zaproszeniu).
// UID stały dla rezerwacji, SEQUENCE = reservation.revision: po zmianie terminu kalendarz
// podmienia stare wydarzenie zamiast dodawać drugie.

const encoder = new TextEncoder();

/** Escapowanie tekstu w wartości (RFC 5545 §3.3.11). */
export function icsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Linie dłuższe niż 75 bajtów zawijane spacją na początku kolejnej (bez rozcinania znaków UTF-8). */
export function foldLine(line) {
  const out = [];
  let chunk = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > (out.length ? 74 : 75)) {
      out.push(chunk);
      chunk = '';
      bytes = 0;
    }
    chunk += char;
    bytes += size;
  }
  out.push(chunk);
  return out.join('\r\n ');
}

/** Date | ISO → 20260925T170000Z */
export function icsUtc(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw new Error('ics: zła data');
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

/**
 * @param {{ uid: string, start: string|Date, end: string|Date, sequence?: number,
 *           summary: string, location?: string, description?: string, url?: string, stamp?: Date }} e
 */
export function buildIcs(e) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//RSaaS//Rezerwacje//PL',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${icsText(e.uid)}`,
    `DTSTAMP:${icsUtc(e.stamp ?? new Date())}`,
    `DTSTART:${icsUtc(e.start)}`,
    `DTEND:${icsUtc(e.end)}`,
    `SEQUENCE:${Number.isInteger(e.sequence) ? e.sequence : 0}`,
    `SUMMARY:${icsText(e.summary)}`,
  ];
  if (e.location) lines.push(`LOCATION:${icsText(e.location)}`);
  if (e.description) lines.push(`DESCRIPTION:${icsText(e.description)}`);
  if (e.url && /^https:\/\//.test(e.url)) lines.push(`URL:${icsText(e.url)}`);
  lines.push(
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE',
    // przypomnienie w kalendarzu 2 godz. przed
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsText(e.summary)}`,
    'TRIGGER:-PT2H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  );
  return lines.map(foldLine).join('\r\n') + '\r\n';
}
