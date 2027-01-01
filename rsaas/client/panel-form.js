// Formularz rezerwacji w panelu: telefoniczna, gość z ulicy, zmiana istniejącej i samo przesadzenie do innego stolika.
// Stoliki wybiera się na planie sali: na szerokim ekranie leży po lewej (tam, gdzie zwykle stan sali), na telefonie w formularzu.
import { h } from './dom.js';
import { todayInWarsaw, isoWeekday, formatShortDate, formatPeople, formatDuration, nowMinutes } from './format.js';
import { normalizePhone } from './phone.js';
import { normalizeEmail } from './email.js';
import { createPlanPicker, formatSeats } from './panel-floor.js';
import { minutesOf, spanOf, atTable, isSeated, roomsOf } from './floor-plan.js';
import { openTables, freeTables, daySlots, walkInOptions } from './phone-slots.js';
import { closureOnDay } from './closure-format.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;

/** „wizyty: 4 · nieobecności: 1× · spóźnienia: 2×” jako znaczki; pusta tablica = nic ciekawego. */
export function guestBadges({ visits = 0, no_shows: noShows = 0, lates = 0 }) {
  const badge = (text, warn) => h('span', { class: `pn-guest-stat${warn ? ' is-warn' : ''}`, text });
  return [
    visits > 0 ? badge(`wizyty: ${visits}`) : null,
    noShows > 0 ? badge(`nieobecności: ${noShows}×`, true) : null,
    lates > 0 ? badge(`spóźnienia: ${lates}×`, true) : null,
  ].filter(Boolean);
}

/** Wysyła maila do gościa, jeśli baza o niego prosi. Zwraca dopisek do komunikatu. */
export async function sendNotice(api, res) {
  if (!res?.notice_token) return '';
  const mail = await api.sendNotice(res.notice_token);
  return mail?.ok && mail.email === 'sent' ? ' Gość dostał maila.' : ' Mail do gościa nie wyszedł, zadzwoń do niego.';
}

const TITLES = { phone: 'Rezerwacja telefoniczna', walk_in: 'Gość z ulicy, od teraz', edit: 'Zmiana rezerwacji', move: 'Zmiana stolika' };

/**
 * @param {object} ctx  { api, tables, settings, v10, toast, mountForm }
 * @param {{ kind: 'phone'|'walk_in'|'edit'|'move', r?: object, preset?: object, onSaved: (date: string) => void, onClose?: () => void }} opts
 *        r = zmieniana rezerwacja (+ pole date), preset = { date, time, party, name, phone, tableIds, waitId }
 */
export function openReservationForm(ctx, { kind, r = null, preset = {}, onSaved, onClose }) {
  const { api, tables, settings, v10, toast } = ctx;
  const walkIn = kind === 'walk_in';
  const move = kind === 'move';
  const isNew = !r;
  const timed = kind === 'phone' || kind === 'edit';     // te dwa mają dzień i godzinę
  const span = r ? spanOf(r) : null;
  const ownIds = r ? tables.filter((t) => atTable(r, t)).map((t) => t.id) : [];

  const f = (label, { tag, options, ...attrs }, wide) => {
    const input = tag === 'select' ? h('select', { class: 'pn-input', ...attrs }, options) : h('input', { class: 'pn-input', ...attrs });
    return { input, node: h('label', { class: `pn-field${wide ? ' pn-wide' : ''}` }, [h('span', { class: 'pn-label', text: label }), input]) };
  };
  const duration0 = span ? span.end - span.start : walkIn ? 60 : settings.default_duration_min;
  const durOptions = [...new Set([...settings.durations_min, 60, 45, duration0])].sort((a, b) => a - b)
    .map((m) => h('option', { value: String(m), text: m % 30 === 0 ? formatDuration(m) : `${m} min`, selected: m === duration0 }));

  const dateF = f('Dzień', { type: 'date', min: todayInWarsaw(), value: r?.date ?? preset.date ?? todayInWarsaw(), required: true });
  const timeF = f('Godzina', { type: 'time', step: '300', value: r?.start_time ?? preset.time ?? '', required: true });
  const partyF = f('Liczba osób', { type: 'number', inputmode: 'numeric', min: '1', max: '50', value: String(r?.party_size ?? preset.party ?? 2), required: true });
  const durF = f('Czas przy stoliku', { tag: 'select', options: durOptions });
  const nameF = f(walkIn ? 'Imię (opcjonalnie)' : 'Imię', { type: 'text', maxlength: '80', autocomplete: 'off', value: preset.name ?? '' });
  const phoneF = f(walkIn ? 'Telefon (opcjonalnie)' : 'Telefon', { type: 'tel', inputmode: 'tel', maxlength: '20', autocomplete: 'off', placeholder: '600 100 200', value: preset.phone ?? '' });
  const emailF = f('E-mail (opcjonalnie, wyślemy potwierdzenie)', { type: 'email', inputmode: 'email', maxlength: '254', autocomplete: 'off' }, true);
  const langF = f('Język maila', { tag: 'select', options: [['pl', 'polski'], ['en', 'angielski'], ['de', 'niemiecki'], ['uk', 'ukraiński']].map(([v, l]) => h('option', { value: v, text: l })) });
  const commentF = f('Komentarz', { type: 'text', maxlength: '500', autocomplete: 'off', value: preset.comment ?? '' }, true);
  // Siedzącym gościom nie zmieniamy początku wizyty, tylko stolik, liczbę osób i czas.
  const seated = Boolean(r) && isSeated(r);
  if (seated) { dateF.input.disabled = true; timeF.input.disabled = true; }

  const formStatus = h('p', { class: 'pn-status', role: 'alert' });
  const SUBMIT = { phone: 'Zapisz rezerwację', walk_in: 'Posadź teraz', edit: 'Zapisz zmianę', move: 'Przenieś' }[kind];
  const submit = h('button', { type: 'submit', class: 'pn-btn pn-btn-primary', text: SUBMIT });
  let waiting = false;        // „Dopisz do oczekujących” kliknięte, brakuje danych: główny przycisk dopisuje do listy, a nie rezerwuje
  let requestId = crypto.randomUUID();
  let closed = false;

  // ——— Kto dzwoni ———
  const guestBox = h('div', { class: 'pn-caller', role: 'status', 'aria-live': 'polite', hidden: true });
  let guestTimer = null;
  let guestSeq = 0;
  function lookupGuest() {
    clearTimeout(guestTimer);
    const s = ++guestSeq;
    const phone = normalizePhone(phoneF.input.value);
    if (!phone) { guestBox.hidden = true; return; }
    guestTimer = setTimeout(async () => {
      let found = null;
      try { found = (await api.guests(phone)).find((g) => g.phone === phone); } catch (err) { console.error('Panel: kto dzwoni', err); }
      if (s !== guestSeq || closed) return;
      guestBox.hidden = !found;
      if (!found) return;
      if (!nameF.input.value.trim()) nameF.input.value = found.name;
      guestBox.replaceChildren(h('strong', { text: `Dzwoni: ${found.name}` }), ...guestBadges(found), found.note ? h('span', { class: 'pn-meta', text: found.note }) : null);
    }, 350);
  }

  // ——— Wolne godziny i stoliki ———
  const slotBox = h('div', { class: 'pn-slots', role: 'group', 'aria-label': 'Wolne godziny' });
  const slotNote = h('p', { class: 'pn-slot-note', role: 'status', 'aria-live': 'polite' });
  const tableText = h('strong');
  const tableAuto = h('button', { type: 'button', class: 'pn-link', text: 'Dobierz automatycznie', onclick: () => { picked = null; picker?.set([]); render(); } });
  const pickerSlot = h('div');
  const planHint = h('p', { class: 'pn-hint pn-only-wide', text: 'Stolik możesz wybrać na planie po lewej.' });
  const waitBtn = h('button', { type: 'button', class: 'pn-btn', text: 'Dopisz do listy rezerwowej', hidden: true, onclick: addToWaitlist });
  const shortBtn = h('button', { type: 'button', class: 'pn-btn', hidden: true });      // z ulicy: wolny stolik, ale na krócej
  let avail = null;           // { date, rows, closures } dnia z formularza; null = jeszcze nie wiadomo
  let hours = null;
  let availSeq = 0;
  let availFailed = false;
  let picked = preset.tableIds?.length ? preset.tableIds : null;   // null = nikt nie wybierał: dobiera program (albo zostaje obecny)

  /** Dzień z formularza już minął: nie pokazujemy wolnych godzin ani zielonych stolików. */
  const isPast = () => timed && !seated && DATE_RE.test(dateF.input.value) && dateF.input.value < todayInWarsaw()
    && dateF.input.value !== r?.date;      // wczorajsza rezerwacja trwająca po północy: dzień bez zmian, resztę wolno poprawić

  const party = () => { const n = Number(partyF.input.value); return Number.isInteger(n) && n >= 1 ? n : null; };
  const duration = () => Number(durF.input.value);
  /** Okres, którego szukamy, w minutach doby; null = nie wybrano godziny. */
  function when() {
    if (walkIn) return { start: nowMinutes(), duration: duration() };
    if (seated || move) {
      const start = seated ? Math.max(span.start, r.date === todayInWarsaw() ? nowMinutes() : span.start) : span.start;
      const end = move ? span.end : span.start + duration();
      return { start, duration: Math.max(5, end - start) };
    }
    const start = minutesOf(timeF.input.value);
    return start === null ? null : { start, duration: duration() };
  }

  const picker = tables.length ? createPlanPicker({
    tables,
    multi: v10,
    getState: () => {
      const w = when();
      return avail && w && !isPast() ? { rows: avail.rows, ...w, party: party(), ignoreId: r?.id ?? null, showUntil: walkIn || move } : null;
    },
    onChange: (ids) => { picked = ids.length ? ids : null; formStatus.textContent = ''; render(false); },
  }) : null;
  if (picked) picker?.set(picked);
  else if (ownIds.length) picker?.set(ownIds);

  async function loadAvail() {
    const day = walkIn ? todayInWarsaw() : dateF.input.value;
    const s = ++availSeq;
    availFailed = false;
    if (!DATE_RE.test(day)) { avail = null; render(); return; }
    if (avail?.date !== day) { avail = null; render(); }
    try {
      hours ??= await api.openingHours();
      const [rows, closures] = await Promise.all([api.dayReservations(day), api.closures(day)]);
      if (s !== availSeq || closed) return;
      avail = { date: day, rows, closures };
    } catch (err) {
      if (s !== availSeq || closed) return;
      console.error('Panel: wolne godziny', err);
      avail = null;
      availFailed = true;
    }
    render();
  }

  /** „7, 9”, a gdy lokal ma kilka sal: „7 (Sala 1), 9, 10 (Ogródek)”, bo plan pokazuje jedną salę naraz. */
  const manyRooms = roomsOf(tables).length > 1;
  const labels = (list) => (manyRooms
    ? roomsOf(list).map((room) => `${room.tables.map((t) => t.label).join(', ')} (${room.name})`).join(', ')
    : list.map((t) => t.label).join(', '));
  const byIds = (ids) => ids.map((id) => tables.find((t) => t.id === id)).filter(Boolean);

  /** Czy przy tych stolikach zmieści się cała grupa przez cały czas. Dopóki nie wiadomo, zakładamy, że tak. */
  function fits(list, p) {
    const w = when();
    if (!avail || !w || p === null) return true;
    return list.reduce((sum, t) => sum + t.seats, 0) >= p && openTables(list, avail.rows, { ...w, ignoreId: r?.id ?? null }).length === list.length;
  }

  function render(redrawPicker = true) {
    if (redrawPicker) picker?.redraw();
    const p = party();
    const chosen = byIds(picked ?? []);
    const own = byIds(ownIds);
    const seats = chosen.reduce((sum, t) => sum + t.seats, 0);
    const tooBig = p !== null && tables.length > 0 && p > Math.max(...tables.map((t) => t.seats));     // jeden stolik nie wystarczy
    const ownFits = fits(own, p);
    const names = (list) => `${list.length === 1 ? 'Stolik' : 'Stoliki'} ${list.map((t) => t.label).join(' + ')}`;
    tableText.textContent = chosen.length
      ? `${names(chosen)}, ${chosen.length > 1 ? 'razem ' : ''}${formatSeats(seats)}`
      : own.length && ownFits ? `${names(own)} (bez zmiany)` : seated ? 'Wybierz stolik na planie' : tooBig ? 'Wybierz stoliki na planie' : 'Stolik dobierze się sam';
    tableAuto.hidden = !chosen.length;
    tableAuto.textContent = own.length ? 'Cofnij wybór' : 'Dobierz automatycznie';
    if (own.length && !chosen.length && redrawPicker && picker && !picker.ids.length) picker.set(ownIds);

    slotNote.classList.remove('is-warn');
    waitBtn.hidden = true;
    const w = when();
    if (!avail || p === null) {
      slotBox.replaceChildren();
      waiting = false;
      submit.textContent = SUBMIT;
      slotNote.textContent = avail ? 'Podaj liczbę osób.'
        : availFailed ? 'Nie udało się sprawdzić, co jest wolne. Zapisać i tak możesz.' : 'Sprawdzam, co jest wolne…';
      return;
    }
    if (isPast()) {
      slotBox.replaceChildren();
      slotNote.textContent = 'Ten dzień już minął. Wybierz dziś albo późniejszy.';
      slotNote.classList.add('is-warn');
      waiting = false;
      submit.textContent = SUBMIT;
      waitBtn.hidden = shortBtn.hidden = true;
      return;
    }
    const ignoreId = r?.id ?? null;
    if (timed && !seated) {
      const slots = daySlots(tables, avail.rows, hours.find((x) => x.weekday === isoWeekday(avail.date)) ?? null, {
        duration: duration(), party: p, ignoreId, joined: chosen, together: tooBig, notBefore: avail.date === todayInWarsaw() ? nowMinutes() : 0,
      });
      slotBox.replaceChildren(...slots.map((x) => h('button', {
        // Zajętą godzinę też da się stuknąć: pokazuje, że nie ma miejsca, i proponuje listę oczekujących.
        type: 'button', class: `pn-slot${x.free === 0 ? ' is-taken' : ''}`, text: x.time, 'aria-pressed': String(x.time === timeF.input.value),
        'aria-label': x.free === 0 ? `${x.time}, zajęte` : x.time,
        onclick: () => { timeF.input.value = x.time; formStatus.textContent = ''; render(); slotBox.querySelector('[aria-pressed="true"]')?.focus(); },
      })));
    }

    const blocked = isNew && timed ? avail.closures.map((c) => `Blokada: ${closureOnDay(c, avail.date)}${c.reason ? ` (${c.reason})` : ''}. `).join('') : '';
    const { text, warn, full } = describe({ p, w, chosen, seats, own, ignoreId });
    slotNote.textContent = blocked + text;
    if (full && !chosen.length) tableText.textContent = 'Brak wolnego stolika';
    slotNote.classList.toggle('is-warn', Boolean(warn || blocked));
    const canWait = Boolean(full) && kind === 'phone' && v10 && !preset.waitId;
    planHint.hidden = Boolean(full) && !chosen.length;      // nie ma z czego wybierać
    waiting &&= canWait;
    waitBtn.hidden = !canWait || waiting;
    submit.textContent = waiting ? 'Dopisz do listy rezerwowej' : SUBMIT;
    shortBtn.hidden = !(full && walkIn && offerShort(p, w));
  }

  /** Nic wolnego na cały czas: mówimy, kiedy coś się zwolni, i dajemy przycisk na stolik wolny krócej. Zwraca true, gdy jest co kliknąć. */
  function offerShort(p, w) {
    if (p > Math.max(0, ...tables.map((t) => t.seats))) return false;     // na żaden pojedynczy stolik: zostaje zdanie o zsuwaniu z describe()
    const closes = hours.find((x) => x.weekday === isoWeekday(avail.date))?.closes_min;
    const { partial, next } = walkInOptions(tables, avail.rows, { now: w.start, party: p, duration: w.duration, closes });
    slotNote.textContent = `Na ${durF.input.selectedOptions[0].textContent} nie ma teraz wolnego stolika. ${next ? `Najbliższy: ok. ${next.time}, stolik ${labels([next.table])}.` : 'W najbliższych godzinach żaden nie zwolni się na tak długo.'}`;
    if (!partial) return false;
    const minutes = Math.floor(partial.minutes / 5) * 5;
    shortBtn.textContent = `Weź stolik ${partial.table.label}, do ${partial.until}`;
    shortBtn.setAttribute('aria-label', `Wybierz stolik ${partial.table.label}, wolny do ${partial.until}`);
    shortBtn.onclick = () => {
      if (![...durF.input.options].some((o) => Number(o.value) === minutes)) durF.input.append(h('option', { value: String(minutes), text: `${minutes} min` }));
      durF.input.value = String(minutes);
      picked = [partial.table.id];
      picker?.set(picked);
      render();
      submit.focus({ preventScroll: true });
    };
    return true;
  }

  /** Jedno zdanie: czy to się uda. full = nie ma miejsca (proponujemy listę oczekujących). */
  function describe({ p, w, chosen, seats, own, ignoreId }) {
    const at = timed && !seated ? timeF.input.value : null;
    const open = w ? openTables(tables, avail.rows, { ...w, ignoreId }) : null;
    if (chosen.length) {
      const split = roomsOf(chosen).length > 1 ? ` Uwaga: te stoliki stoją w różnych salach (${labels(chosen)}).` : '';
      if (seats < p) return { warn: true, text: `Brakuje ${p - seats} ${p - seats === 1 ? 'miejsca' : 'miejsc'}. ${v10 ? 'Stuknij kolejny stolik, żeby go dostawić.' : 'Wybierz większy stolik.'}${split}` };
      if (!open) return { text: 'Wybierz godzinę. Przekreślone są zajęte.' };
      const taken = chosen.filter((t) => !open.includes(t));
      return taken.length ? { warn: true, text: `Zajęte: stolik ${labels(taken)}.` } : { warn: Boolean(split), text: `${at ? `${at} jest wolne.` : chosen.length > 1 ? 'Te stoliki są wolne.' : 'Ten stolik jest wolny.'}${split}` };
    }
    if (own.length && open && !fits(own, p)) {
      if (seated) return { warn: true, text: 'Przy tym stoliku się nie uda: za mało miejsc albo zaraz jest następna rezerwacja. Wybierz inny na planie.' };
    } else if (own.length && open) {
      return { text: move ? 'Stuknij na planie stolik, do którego się przesiadają.' : 'Zostają przy swoim stoliku.' };
    }
    const biggest = Math.max(0, ...tables.map((t) => t.seats));
    if (p > biggest) {
      if (!v10) return { warn: true, text: `Największy stolik ma ${formatSeats(biggest)}. Taka grupa się przy nim nie zmieści.` };
      const seatsOpen = open ? open.reduce((sum, t) => sum + t.seats, 0) : null;
      if (seatsOpen !== null && seatsOpen < p) return { warn: true, full: true, text: `${at ? `O ${at}` : 'Teraz'} nie ma ${formatSeats(p)}${seatsOpen ? `, wolne są tylko ${seatsOpen}` : ''}.` };
      if (open) return { warn: true, text: `Trzeba zsunąć stoliki, stuknij je na planie. Wolne: ${labels(open)}.` };
      return [...slotBox.children].some((x) => !x.classList.contains('is-taken'))
        ? { text: 'Wybierz godzinę, potem stoliki do zsunięcia. Przekreślone są zajęte.' }
        : { warn: true, full: true, text: `Tego dnia nie ma już ${formatSeats(p)} o jednej godzinie.` };
    }
    if (open) {
      const free = freeTables(tables, avail.rows, { ...w, party: p, ignoreId });
      if (!free.length) return { warn: true, full: true, text: at ? `${at} jest zajęte.` : 'Nie ma teraz wolnego stolika dla takiej grupy.' };
      if (own.length) return { warn: true, text: `Obecny stolik nie pasuje, program przeniesie ich na inny. Wolne: ${labels(free)}.` };
      return { text: `${at ? `${at} jest wolne` : 'Wolne teraz'}: ${free.length === 1 ? 'stolik' : 'stoliki'} ${labels(free)}.` };
    }
    const slots = [...slotBox.children];
    if (slots.some((x) => !x.classList.contains('is-taken'))) return { text: 'Przekreślone godziny są zajęte.' };
    return slots.length
      ? { warn: true, full: true, text: 'Tego dnia nie ma już wolnej godziny dla takiej grupy.' }
      : { text: 'Tego dnia zamknięte albo już po godzinach. Godzinę możesz wpisać ręcznie.' };
  }

  // ——— Zapis ———

  function contact() {
    const raw = phoneF.input.value.trim();
    return { name: nameF.input.value.trim(), phone: raw ? normalizePhone(raw) : null, badPhone: Boolean(raw) && !normalizePhone(raw) };
  }

  async function addToWaitlist() {
    const c = contact();
    if (!c.name || !c.phone) {
      waiting = true;
      render(false);
      formStatus.textContent = `Wpisz ${c.phone ? 'imię' : c.badPhone ? 'poprawny telefon' : c.name ? 'telefon' : 'telefon i imię'}, żeby było do kogo oddzwonić.`;
      (c.phone ? nameF : phoneF).input.focus();
      return;
    }
    waitBtn.disabled = submit.disabled = true;
    let res = null;
    try {
      res = await api.waitlistAdd({ date: dateF.input.value, time: TIME_RE.test(timeF.input.value) ? timeF.input.value : null, party: party(), name: c.name, phone: c.phone, note: commentF.input.value.trim().slice(0, 200) || null });
    } catch (err) { console.error('Panel: oczekujący', err); }
    waitBtn.disabled = submit.disabled = false;
    if (!res?.ok) { formStatus.textContent = 'Nie udało się dopisać. Spróbuj ponownie.'; return; }
    const day = dateF.input.value;
    const undo = res.id ? async () => {
      try { const gone = await api.waitlistRemove(res.id); toast(gone?.ok === false ? 'Tego wpisu już nie ma na liście.' : `Cofnięto: ${c.name} już nie czeka.`); } catch (err) { console.error('Panel: oczekujący', err); toast('Nie udało się cofnąć.', true); }
      ctx.changed();
    } : null;
    toast(`Na liście rezerwowej: ${c.name}, ${formatPeople(party())}, ${formatShortDate(day)}${TIME_RE.test(timeF.input.value) ? ` ${timeF.input.value}` : ''}.`, false, undo);
    close();
    onSaved(day);
  }

  const notifyBox = h('input', { type: 'checkbox', class: 'pn-check-box', checked: true });
  const canNotify = kind === 'edit' && !seated && Boolean(r.guest_email);

  async function save(e) {
    e.preventDefault();
    if (waiting) { addToWaitlist(); return; }
    formStatus.textContent = '';
    const c = contact();
    const emailRaw = kind === 'phone' ? emailF.input.value.trim() : '';
    const email = emailRaw ? normalizeEmail(emailRaw) : null;
    const problems = [];
    if (isPast()) { formStatus.textContent = 'Ten dzień już minął. Wybierz dziś albo późniejszy.'; return; }
    if (timed && !DATE_RE.test(dateF.input.value)) problems.push('dzień');
    if (timed && !TIME_RE.test(timeF.input.value)) problems.push('godzina');
    if (party() === null || party() > 50) problems.push('liczba osób');
    if (isNew) {
      if (!walkIn && !c.name) problems.push('imię');
      if ((!walkIn && !c.phone) || c.badPhone) problems.push('telefon');
      if (emailRaw && !email) problems.push('e-mail');
    }
    if (problems.length) { formStatus.textContent = `Sprawdź: ${problems.join(', ')}.`; return; }
    if (move && !picked) { formStatus.textContent = 'Stuknij nowy stolik na planie.'; return; }

    submit.disabled = true;
    let res;
    try {
      res = isNew
        ? await api.createReservation({
          requestId, source: kind, date: walkIn ? null : dateF.input.value, time: walkIn ? null : timeF.input.value,
          party: party(), duration: duration(), name: c.name || null, phone: c.phone, email,
          comment: commentF.input.value.trim() || null, tableIds: picked ?? [], lang: walkIn ? 'pl' : langF.input.value,
        })
        : await api.updateReservation(r.id, {
          date: dateF.input.value, time: timeF.input.value, party: party(), duration: move ? duration0 : duration(),
          tableIds: picked, notify: canNotify && notifyBox.checked, seen: { start: r.starts_at, end: r.ends_at, party: r.party_size },
        });
    } catch (err) {
      console.error('Panel: zapis rezerwacji', err);
      formStatus.textContent = err?.code === '42501' ? 'To konto straciło dostęp do panelu.' : 'Nie udało się zapisać. Sprawdź połączenie i spróbuj ponownie.';
      submit.disabled = false;
      return;
    }
    if (!res?.ok) {
      submit.disabled = false;
      requestId = crypto.randomUUID();
      formStatus.textContent = {
        no_table: seated ? 'Przy tym stoliku się nie uda: za mało miejsc albo zaraz jest następna rezerwacja. Wybierz inny na planie.' : walkIn ? 'Nie ma teraz wolnego stolika na tyle czasu. Skróć czas albo wybierz stolik na planie.' : 'Nie ma wolnego stolika dla takiej grupy na ten czas. Skróć czas, zmień godzinę albo wybierz stoliki na planie.',
        table_taken: 'Ten stolik jest w tym czasie zajęty. Wybierz inny.',
        arrived: 'Goście już siedzą, więc początku wizyty nie da się zmienić.',
        stale: 'Ktoś w międzyczasie zmienił tę rezerwację. Zamknij to okno i otwórz ją jeszcze raz.',
        not_confirmed: 'Ta rezerwacja ma już inny status. Zamknij okno i sprawdź kalendarz.',
        invalid: 'Coś w danych się nie zgadza. Sprawdź godzinę i liczbę miejsc przy stoliku.',
      }[res?.error] ?? 'Nie udało się zapisać.';
      loadAvail();
      return;
    }

    const x = res.reservation;
    const where = res.table_label ?? x.table_label;
    let note = '';
    if (res.cancel_token) {
      const mail = await api.sendConfirmation(res.cancel_token);
      note = mail?.ok && mail.email === 'sent' ? ' Potwierdzenie poszło mailem.' : ' Mail z potwierdzeniem nie wyszedł.';
    }
    note += await sendNotice(api, res);
    if (preset.waitId) await api.waitlistRemove(preset.waitId).catch((err) => console.error('Panel: oczekujący', err));
    const undoMove = move ? async () => {
      let back = null;
      try { back = await api.updateReservation(r.id, { date: r.date, time: r.start_time, party: r.party_size, duration: duration0, tableIds: r.table_ids ?? ownIds, notify: false, seen: { start: r.starts_at, end: r.ends_at, party: r.party_size } }); } catch (err) { console.error('Panel: cofnięcie zmiany stolika', err); }
      toast(back?.ok ? `Cofnięto. ${x.guest_name}: znów stolik ${r.table_label}.` : back?.error === 'table_taken' ? `Nie da się cofnąć, stolik ${r.table_label} jest już zajęty.` : 'Nie udało się cofnąć.', !back?.ok);
      ctx.changed();
    } : null;
    toast(move
      ? `${x.guest_name}: teraz stolik ${where}.`
      : `Zapisano: ${x.guest_name}, ${formatShortDate(x.date)} ${x.time}-${x.end_time}, ${formatPeople(x.party_size)}${where ? `, stolik ${where}` : ''}.${note}`, false, undoMove);
    close();
    onSaved(x.date);
  }

  // ——— Składanie ———

  if (timed) {
    dateF.input.addEventListener('change', loadAvail);
    timeF.input.addEventListener('input', () => render());
  }
  partyF.input.addEventListener('input', () => render());
  durF.input.addEventListener('input', () => render());
  partyF.input.addEventListener('focus', () => setTimeout(() => partyF.input.select()));      // inaczej „10” dopisuje się do „2” i wychodzi 210
  if (isNew) phoneF.input.addEventListener('input', lookupGuest);
  const syncLang = () => { langF.node.hidden = !emailF.input.value.trim(); };      // język maila dopiero, gdy jest adres
  emailF.input.addEventListener('input', syncLang);
  syncLang();

  const who = r ? h('p', { class: 'pn-form-who' }, [
    h('strong', { text: r.guest_name }), ` · ${formatShortDate(r.date)}, ${r.start_time}-${r.end_time} · ${formatPeople(r.party_size)} · stolik ${r.table_label}`,
  ]) : null;
  const node = h('form', { class: 'pn-modal-form', novalidate: true }, [
    who,
    move ? null : h('div', { class: 'pn-grid pn-grid-2' }, [...(walkIn ? [] : [dateF.node]), partyF.node, durF.node, ...(walkIn ? [] : [timeF.node])]),
    h('div', { class: 'pn-field' }, [timed && !seated ? slotBox : null, slotNote]),
    waitBtn, shortBtn,
    h('div', { class: 'pn-tablepick' }, [h('p', {}, tableText), tableAuto, planHint, pickerSlot]),
    isNew ? h('div', { class: 'pn-grid' }, [
      phoneF.node, nameF.node, guestBox, ...(walkIn ? [] : [emailF.node, langF.node]), commentF.node,
    ]) : null,
    canNotify ? h('label', { class: 'pn-check' }, [notifyBox, h('span', { text: 'Wyślij gościowi maila, jeśli zmieni się termin albo liczba osób' })]) : null,
    kind === 'edit' && !seated && !r.guest_email ? h('p', { class: 'pn-hint', text: 'Ta rezerwacja nie ma maila. O zmianie powiedz gościowi przez telefon.' }) : null,
    // Komunikat o błędzie stoi w przyklejonej stopce, tuż przy przycisku: wyżej nikt go nie widział.
    h('div', { class: 'pn-actions pn-modal-foot' }, [formStatus, submit, h('button', { type: 'button', class: 'pn-btn', text: 'Zamknij', onclick: () => close() })]),
  ]);
  node.addEventListener('submit', save);
  node.addEventListener('input', () => { formStatus.textContent = ''; });      // poprawia dane: stary komunikat już nie obowiązuje

  const mounted = ctx.mountForm({
    title: TITLES[kind], content: node, picker: picker?.node ?? null, pickerSlot,
    onClose: () => { closed = true; clearTimeout(guestTimer); onClose?.(); },
  });
  function close() { mounted.close(); }

  loadAvail();
  if (preset.phone) lookupGuest();
  if (!move) (kind === 'edit' && !seated ? timeF : partyF).input.focus({ preventScroll: true });
  return { close, refresh: loadAvail };
}
