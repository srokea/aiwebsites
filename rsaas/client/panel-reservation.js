// Jedna rezerwacja w panelu: karta ze szczegółami i wszystkim, co obsługa może z nią zrobić.
// Przyciski oznaczone w kodzie jako v10 wymagają migracji 0010; bez niej ich nie pokazujemy.
import { h } from './dom.js';
import { formatPeople, formatShortDate, formatMoment, todayInWarsaw, dayTitle, lateText } from './format.js';
import { formatSeats } from './panel-floor.js';
import { prettyPhone } from './phone.js';
import { flagElement } from './flags.js';
import { openModal } from './modal.js';
import { guestBadges, sendNotice } from './panel-form.js';
import { minutesOf, etaOptions, isSeated, stayText, soonMin } from './floor-plan.js';
import { hhmm } from './phone-slots.js';
import { rowState, endsAt } from './agenda.js';

const SOURCE_LABEL = { phone: 'przez telefon' };
const REF_LABEL = { google: 'z Google', instagram: 'z Instagrama', facebook: 'z Facebooka' };

export const dateOf = (r) => todayInWarsaw(new Date(r.starts_at));
/** Nagłówek okna: „Stolik ⑤” i z boku, ile ma miejsc (to nie to samo, co ilu jest gości). */
export const tableTitle = (label, seats) => [h('span', { class: 'pn-tt-title' }, [String(label).includes('+') ? 'Stoliki ' : 'Stolik ', h('b', { class: 'pn-num', text: label })]), seats ? h('span', { class: 'pn-tt-seats', text: formatSeats(seats) }) : null];

export const minutesLate = (r) => (Date.now() - new Date(r.starts_at).getTime()) / 60000;

/**
 * @param {object} ctx { api, tables, settings, v10, toast, open(tab, opts), openForm(kind, opts), changed() }
 * @returns {{ card(r): Node, show(r): void, list(title, rows, extra?): void, line(r): Node, quick(r): Node|null, close(): void }}
 */
export function createReservations(ctx) {
  const { api, tables, settings, v10, toast, changed } = ctx;
  let modal = null;

  function showModal(title, content, wide) {
    modal?.close();
    const mine = openModal({ title, content, wide, onClose: () => { if (modal === mine) modal = null; } });
    modal = mine;
  }
  const close = () => modal?.close();
  const show = (r) => showModal(tableTitle(r.table_label, tables.filter((t) => r.table_ids?.includes(t.id)).reduce((sum, t) => sum + t.seats, 0)), card(r));

  /** Wykonuje zmianę; okno zamyka się, a wynik mówi dymek. errors: kod z bazy → zdanie; undo: jak cofnąć (przycisk w dymku). */
  let quickLock = 0;      // po odhaczeniu lista podjeżdża i pod palcem ląduje następny gość: drugie szybkie stuknięcie pomijamy
  async function run(button, call, okText, errors = {}, undo = null, undoText = undefined) {
    let own = false;
    if (button?.dataset.focus?.startsWith('quick:')) { if (performance.now() < quickLock) return; quickLock = performance.now() + 5000; own = true; }
    if (button) button.disabled = true;
    try {
      const res = await call();
      const text = res?.ok
        ? `${typeof okText === 'function' ? okText(res) : okText}${await sendNotice(api, res)}`
        : (typeof errors === 'function' ? errors(res) : errors[res?.error])
          ?? { not_confirmed: 'Ta rezerwacja ma już inny status.', not_found: 'Tej rezerwacji już nie ma.', table_taken: 'Stolik zajął już ktoś inny.' }[res?.error] ?? 'Nie udało się.';
      close();
      toast(text, !res?.ok, res?.ok && undo ? () => run(null, undo, 'Cofnięto.', { too_late: 'Ten termin już minął, nie da się tego cofnąć.' }) : null, undoText);
      changed();
    } catch (err) {
      console.error('Panel: zmiana rezerwacji', err);
      close();
      toast('Nie udało się. Sprawdź połączenie i spróbuj ponownie.', true);
      changed();
    } finally {
      if (own) quickLock = performance.now() + 900;
    }
  }

  const mini = (text, onclick, attrs = {}) => h('button', { type: 'button', class: 'pn-mini', text, ...attrs, onclick: (e) => onclick(e.currentTarget) });
  const btn = (text, onclick, cls = '') => h('button', { type: 'button', class: `pn-btn${cls ? ` ${cls}` : ''}`, text, onclick: (e) => onclick(e.currentTarget) });

  /** Jedno zdanie na górze karty: co się teraz dzieje. Kolor jak na planie sali. */
  function statusLine(r) {
    const state = rowState(r, { graceMin: settings.noshow_grace_min });
    const day = dateOf(r);
    const eta = r.eta_min ? `będą ok. ${hhmm(minutesOf(r.start_time) + r.eta_min)}` : null;
    const soon = -minutesLate(r) <= soonMin(settings);
    const { weekday, day: date } = dayTitle(day);
    const text = {
      planned: day !== todayInWarsaw() ? `${weekday}, ${date}` : eta ? `Spóźnią się, ${eta}` : `Przyjdą o ${r.start_time}`,
      late: `Powinni już być, ${lateText(minutesLate(r))}${eta ? `, ${eta}` : ''}`,
      seated: r.source === 'walk_in' ? `Siedzą ${stayText(r)}` : isSeated(r) ? 'Siedzą' : 'Pewnie już siedzą',
      left: 'Wyszli', ended: 'Zakończona', no_show: 'Nie przyszli',
      cancelled: r.cancelled_via === 'guest' ? 'Odwołana przez gościa' : 'Anulowana',
    }[state];
    return h('p', { class: 'pn-state', 'data-state': state === 'planned' && soon ? 'soon' : state, text });
  }

  /** Drobiazgi, które rzadko są potrzebne: jedna szara linijka na dole karty. */
  function small(r) {
    const state = rowState(r, { graceMin: settings.noshow_grace_min });
    return [
      ['planned', 'late'].includes(state) && r.guest_confirmed_at ? 'potwierdził, że będzie' : null,
      r.moved_from ? `przeniesieni z ${r.moved_from} na ${r.table_label}` : r.staff_changed_at ? 'zmieniona przez obsługę' : null,
      r.revision > 0 ? 'zmieniona przez gościa' : null,
      r.source === 'walk_in' ? null : `przyjęta ${formatMoment(r.created_at)}`,
      SOURCE_LABEL[r.source],
      r.ref ? (Object.hasOwn(REF_LABEL, r.ref) ? REF_LABEL[r.ref] : `źródło: ${r.ref}`) : null,
    ].filter(Boolean).join(' · ');
  }

  const arrivedBtn = (r, cls) => btn('Przyszli', (b) => run(b, () => api.markArrived(r.id, true), `${r.guest_name}: na miejscu.`, { too_early: 'To więcej niż godzina przed rezerwacją.' }, () => api.markArrived(r.id, false)), cls);
  const leftBtn = (r, cls) => btn('Goście wyszli', (b) => run(b, () => api.markLeft(r.id, true), `Stolik ${r.table_label} jest wolny.`, {}, () => api.markLeft(r.id, false)), cls);

  const noShowBtn = (r, cls) => btn('Nie przyszli', (b) => run(b, () => api.markNoShow(r.id), `${r.guest_name}: nie przyszli. Stolik jest wolny.`, { too_early: 'Jeszcze za wcześnie, goście mają czas na dojście.' }, () => api.undoNoShow(r.id)), cls);

  /** Najważniejsze przyciski do wiersza listy; te same warunki co na karcie. Gdy goście powinni już być, pytamy o jedno: są czy nie. */
  function quick(r) {
    const state = rowState(r, { graceMin: settings.noshow_grace_min });
    const late = minutesLate(r);
    const buttons = state === 'late' ? [arrivedBtn(r), noShowBtn(r)]
      : state === 'planned' && late >= -60 ? [arrivedBtn(r)]
        : state === 'seated' && v10 && late >= 0 ? [leftBtn(r)] : [];
    buttons.forEach((button, i) => {
      button.setAttribute('aria-label', `${button.textContent}: ${r.guest_name}, ${r.start_time}`);
      button.setAttribute('data-focus', `quick:${i}:${r.id}`);
    });
    return buttons.length ? h('div', { class: 'pn-li-quick' }, buttons) : null;
  }

  function actions(r) {
    const late = minutesLate(r);
    const grace = settings.noshow_grace_min + (r.eta_min ?? 0);
    const ended = Date.now() >= endsAt(r);
    const sinceEnd = (Date.now() - endsAt(r)) / 60000;
    const walkIn = r.source === 'walk_in';
    const state = rowState(r, { graceMin: settings.noshow_grace_min });
    const arrived = Boolean(r.arrived_at);
    const main = [];
    const more = [];

    if (r.status === 'no_show') main.push(btn('Cofnij, jednak przyszli', (b) => run(b, () => api.undoNoShow(r.id), `Cofnięto. ${r.guest_name}: rezerwacja znów czeka.`, { table_taken: 'Stolik zajął już ktoś inny. Wybierz im inny na planie sali.' })));
    if (r.status === 'cancelled' && v10 && !ended) {
      main.push(btn('Przywróć', (b) => run(b, () => api.restore(r.id), `Przywrócono: ${r.guest_name}, ${r.start_time}.`, { table_taken: 'Nie da się przywrócić, stolik zajął już ktoś inny. Dodaj nową rezerwację.', too_late: 'Ten termin już minął.' })));
    }
    if (r.status !== 'confirmed') return { main, more, eta: null };

    if (r.left_at) {
      if (Date.now() - new Date(r.left_at).getTime() < 3 * 3600000) {
        main.push(btn('Cofnij, jeszcze siedzą', (b) => run(b, () => api.markLeft(r.id, false), `Cofnięto. ${r.guest_name}: nadal przy stoliku.`)));
      }
      return { main, more, eta: null };
    }
    // Nikt nic nie kliknął, a pora minęła: przyjmujemy, że siedzą (albo już wyszli). Zostaje „Nie przyszli”.
    const seated = arrived || walkIn || state === 'seated' || state === 'ended';
    if (!seated && late >= -60) main.push(arrivedBtn(r, 'pn-btn-primary'));
    if (seated && v10 && late >= 0 && sinceEnd < 180) {
      if (!ended) main.push(leftBtn(r, 'pn-btn-primary'));
      more.push(mini('+30 min', (b) => run(b, () => api.extend(r.id, 30), (res) => `${r.guest_name}: stolik do ${res.end_time}.`,
        (res) => (res?.error === 'table_taken' && res.next_time ? `O ${res.next_time} jest tu następna rezerwacja. Możesz przesadzić gości: „Zmień stolik”.` : undefined)), { title: 'Siedzą dłużej', 'aria-label': 'Siedzą dłużej: +30 min' }));
    }
    if (!arrived && !walkIn && late >= grace) main.push(noShowBtn(r, 'pn-btn-warn'));
    if (arrived) more.push(mini('Cofnij „przyszli”', (b) => run(b, () => api.markArrived(r.id, false), `Cofnięto. ${r.guest_name}: jeszcze nie ma na miejscu.`)));
    if (v10 && !ended) {
      const withDate = { ...r, date: dateOf(r) };
      more.push(mini('Zmień stolik', () => { close(); ctx.openForm('move', { r: withDate }); }));
      more.push(mini(walkIn ? 'Zmień osoby albo czas' : 'Zmień rezerwację', () => { close(); ctx.openForm('edit', { r: withDate }); }));
    }
    if (!seated) more.push(mini('Anuluj', () => askCancel(r), { class: 'pn-mini is-danger', 'aria-label': 'Anuluj rezerwację' }));

    let eta = null;
    const etas = v10 && !seated && !ended && late >= -180 ? etaOptions(minutesOf(r.start_time), late) : [];
    if (etas.length || (r.eta_min && !seated && !ended)) {
      eta = h('div', { class: 'pn-eta', hidden: true }, [
        h('p', { class: 'pn-label', text: late > 0 ? 'Dzwonią, że będą za' : 'Dzwonią, że się spóźnią o' }),
        h('div', { class: 'pn-pills' }, [
          ...etas.map(({ step, eta: m, at }) => h('button', { type: 'button', class: 'pn-pill', 'aria-pressed': String(r.eta_min === m),
            onclick: (e) => run(e.currentTarget, () => api.setEta(r.id, m), `${r.guest_name}: będą ok. ${hhmm(at)}. Stolik czeka.`) }, [`${step} min`, h('small', { text: ` · ${hhmm(at)}` })])),
          r.eta_min ? h('button', { type: 'button', class: 'pn-link', text: 'Cofnij', onclick: (e) => run(e.currentTarget, () => api.setEta(r.id, null), 'Cofnięto spóźnienie.') }) : null,
        ]),
      ]);
      const box = eta;
      more.unshift(mini('Spóźnią się', (b) => { box.hidden = !box.hidden; b.setAttribute('aria-expanded', String(!box.hidden)); }, { 'aria-expanded': 'false' }));
    }
    return { main, more, eta };
  }

  /**
   * Szczegóły i przyciski (okno rezerwacji albo okno stolika). Od góry: co się dzieje, kto i jak zadzwonić, ilu i o której,
   * jeden główny przycisk. Reszta jest mała, bo rzadko potrzebna.
   */
  function card(r) {
    const { main, more, eta } = actions(r);
    const walkIn = r.source === 'walk_in';
    const phone = r.guest_phone ? h('a', { class: 'pn-phone', href: `tel:${r.guest_phone}`, text: prettyPhone(r.guest_phone) }) : null;
    const mail = r.guest_email ? h('a', { class: 'pn-mail', href: `mailto:${r.guest_email}`, text: r.guest_email }) : null;
    const stats = r.guest_id ? guestBadges({ visits: r.guest_visits, no_shows: r.guest_no_shows, lates: r.guest_lates }) : [];
    const info = small(r);
    return h('div', { class: 'pn-card' }, [
      statusLine(r),
      h('div', { class: 'pn-facts' }, [
        h('strong', { class: 'pn-fact', text: formatPeople(r.party_size) }),
        walkIn ? null : h('strong', { class: 'pn-fact', text: stayText(r) }),
      ]),
      h('div', { class: 'pn-person' }, [
        h('p', { class: 'pn-person-name' }, [walkIn && r.guest_name.startsWith('Gość') ? 'Gość bez rezerwacji' : r.guest_name, r.lang && r.lang !== 'pl' ? flagElement(r.lang, { className: 'pn-flag' }) : null]),
        phone,
        r.guest_id || mail ? h('div', { class: 'pn-guest' }, [
          r.guest_id ? h('button', { type: 'button', class: 'pn-link', text: 'Karta gościa', onclick: () => { close(); ctx.open('goscie', { guestId: r.guest_id }); } }) : null,
          ...stats, mail,
        ]) : null,
      ]),
      r.guest_note ? h('p', { class: 'pn-note', text: `Notatka: ${r.guest_note}` }) : null,
      r.comment ? h('p', { class: 'pn-comment', text: `„${r.comment}”` }) : null,
      main.length ? h('div', { class: 'pn-actions pn-card-main' }, main) : null,
      more.length ? h('div', { class: 'pn-minis' }, more) : null,
      eta,
      info ? h('p', { class: 'pn-created', text: info }) : null,
    ]);
  }

  /** Jeden wiersz na liście w oknie; stuknięcie otwiera kartę. */
  function line(r) {
    const state = rowState(r, { graceMin: settings.noshow_grace_min });
    return h('li', {}, h('button', { type: 'button', class: 'pn-line', 'data-state': state, onclick: () => show(r) }, [
      h('strong', { class: 'pn-stat-num', text: stayText(r) }),
      h('span', { class: 'pn-line-who', text: r.guest_name }),
      h('span', { class: 'pn-meta', text: `${r.party_size} os. · st. ${r.table_label}` }),
    ]));
  }

  function askCancel(r) {
    const notify = h('input', { type: 'checkbox', class: 'pn-check-box', checked: true });
    const canMail = v10 && Boolean(r.guest_email) && Date.now() < new Date(r.starts_at).getTime();
    showModal('Anulować rezerwację?', h('div', { class: 'pn-card' }, [
      h('p', {}, [h('strong', { text: r.guest_name }), ` · ${formatShortDate(dateOf(r))}, ${r.start_time} · ${formatPeople(r.party_size)}`]),
      h('p', { class: 'pn-hint', text: 'Ta godzina znów będzie wolna dla innych gości.' }),
      canMail ? h('label', { class: 'pn-check' }, [notify, h('span', { text: 'Wyślij gościowi maila, że rezerwacja jest anulowana' })]) : null,
      !canMail && r.guest_phone ? h('p', {}, ['Gość nie dostanie wiadomości. Zadzwoń: ', h('a', { class: 'pn-phone', href: `tel:${r.guest_phone}`, text: prettyPhone(r.guest_phone) })]) : null,
      h('div', { class: 'pn-actions' }, [
        btn('Anuluj rezerwację', (b) => run(b, () => (v10 ? api.cancelWithNotice(r.id, canMail && notify.checked) : api.cancel(r.id)),
          `Anulowano: ${r.guest_name}, ${r.start_time}.`, () => 'Ta rezerwacja była już anulowana.', v10 ? () => api.restore(r.id) : null, canMail && notify.checked ? 'Cofnij i wyślij gościowi sprostowanie' : 'Cofnij'), 'pn-btn-danger'),
        btn('Zostaw', () => show(r)),
      ]),
    ]));
  }

  return {
    card, show, line, quick, close, showModal,
    list: (title, rows, extra) => showModal(title, [h('ul', { class: 'pn-lines' }, rows.map(line)), ...[].concat(extra ?? [])]),
  };
}
