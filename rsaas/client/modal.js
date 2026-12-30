// Okno na środku ekranu: przyciemnione i lekko rozmyte tło, Esc i „×” zamykają, fokus zostaje w środku
// (natywny <dialog>, bez bibliotek). Wygląd: .pn-modal w panel/index.html restauracji.
import { h } from './dom.js';

let seq = 0;

/**
 * @param {{ title: string, content: Node | Node[], wide?: boolean, onClose?: () => void }} opts
 * @returns {{ close: () => void, node: HTMLDialogElement }}
 */
export function openModal({ title, content, wide = false, onClose }) {
  const titleId = `pn-modal-${++seq}`;
  const closeBtn = h('button', { type: 'button', class: 'pn-modal-x', 'aria-label': 'Zamknij', text: '×', onclick: () => close() });
  const box = h('div', { class: 'pn-modal-box' }, [
    h('header', { class: 'pn-modal-head' }, [h('h2', { class: 'pn-form-title', id: titleId, text: title }), closeBtn]),
    ...[].concat(content),
  ]);
  const node = h('dialog', { class: `pn-modal${wide ? ' is-wide' : ''}`, 'aria-labelledby': titleId }, box);
  let touched = false;      // ktoś już coś wpisał: przypadkowe stuknięcie w tło nie kasuje formularza
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    if (node.open) node.close();
    node.remove();
    onClose?.();
  }

  node.addEventListener('input', () => { touched = true; });
  node.addEventListener('close', close);      // Esc
  // mousedown, nie click: zaznaczanie tekstu wyciągnięte poza okno nie może go zamknąć
  node.addEventListener('mousedown', (e) => { if (e.target === node && !touched) { e.preventDefault(); close(); } });

  document.body.append(node);
  node.showModal();
  return { close, node };
}
