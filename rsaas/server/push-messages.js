// RSaaS. Treść powiadomień push. Z danych rezerwacji / zapytania bierze WYŁĄCZNIE termin i liczbę osób
// (po sprawdzeniu formatu). Imię, telefon, e-mail i uwagi gościa nie mają tu wstępu: powiadomienie
// pojawia się na ekranie blokady, a treść przechodzi przez usługę push Google / Apple / Mozilli.

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d/;
const DAYS = ['niedz', 'pon', 'wt', 'śr', 'czw', 'pt', 'sob'];

function parseDate(value) {
  const m = DATE_RE.exec(String(value ?? ''));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return { iso: value, short: `${d}.${String(mo).padStart(2, '0')}`, weekday: DAYS[dt.getUTCDay()] };
}

function parseParty(value) {
  return Number.isInteger(value) && value >= 1 && value <= 500 ? value : null;
}

/** „Nowa rezerwacja” + „sob 14.12, 19:00, 4 os.” */
export const reservationPush = (reservation) => termPush('Nowa rezerwacja', reservation);
export const changedPush = (reservation) => termPush('Gość zmienił termin', reservation);
export const cancelledPush = (reservation) => termPush('Gość odwołał rezerwację', reservation);

function termPush(title, reservation) {
  const date = parseDate(reservation?.date);
  const time = TIME_RE.exec(String(reservation?.time ?? ''))?.[0];
  const party = parseParty(reservation?.party_size);
  if (!date || !time || !party) {
    return { title, body: 'Szczegóły w panelu.', url: '/panel/#widok=dzien' };
  }
  return {
    title,
    body: `${date.weekday} ${date.short}, ${time}, ${party} os.`,
    url: `/panel/#widok=dzien&dzien=${date.iso}`,
  };
}

/** „Nowe zapytanie o grupę” + „15 os. na 20.12” (albo o lokal na wyłączność). */
export function inquiryPush(inquiry) {
  const title = inquiry?.kind === 'exclusive' ? 'Nowe zapytanie o lokal na wyłączność' : 'Nowe zapytanie o grupę';
  const date = parseDate(inquiry?.date);
  const party = parseParty(inquiry?.party_size);
  const body = date && party ? `${party} os. na ${date.short}` : 'Szczegóły w panelu.';
  return { title, body, url: '/panel/#widok=zapytania' };
}

const ORDER_MODE = { pickup: 'odbiór', delivery: 'dowóz' };

/** „Nowe zamówienie” + „nr 12: dowóz, jak najszybciej”. Tylko numer, tryb i godzina. */
export const orderPush = (order) => orderMessage('Nowe zamówienie', order);
export const orderCancelledPush = (order) => orderMessage('Anulowane zamówienie', order);

function orderMessage(title, order) {
  const number = Number.isInteger(order?.number) && order.number >= 1 && order.number <= 99999 ? order.number : null;
  const mode = Object.hasOwn(ORDER_MODE, order?.mode) ? ORDER_MODE[order.mode] : null;
  const when = order?.when === 'asap' ? 'jak najszybciej'
    : typeof order?.when === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(order.when) ? `na ${order.when}` : null;
  const body = number && mode && when ? `nr ${number}: ${mode}, ${when}` : 'Szczegóły w panelu.';
  return { title, body, url: '/panel/' };
}
