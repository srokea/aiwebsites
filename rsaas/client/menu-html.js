// RSaaS. Karta dań jako HTML. Ten sam kod działa przy budowie strony (Node, karta trafia do index.html
// dla wyszukiwarek i osób bez JavaScriptu) i w przeglądarce, gdy menu w bazie różni się od wersji ze strony.
import { formatPrice, orderable } from './order-logic.js';

const e = (s) => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

function prices(item) {
  if (!item.sizes) return `<span class="mn-price">${formatPrice(item.price)}</span>`;
  // Wszystkie rozmiary są w HTML; CSS pokazuje wybrany (data-size na kontenerze). Bez JS widać wszystkie.
  return item.sizes.map((s) => `<span class="mn-price" data-price-size="${e(s.id)}"><span class="mn-size">${e(s.label)}</span> ${formatPrice(s.price)}</span>`).join('');
}

function row(item) {
  const sizes = item.sizes ? ` data-sizes="${e(item.sizes.map((s) => s.id).join(' '))}"` : '';
  const button = orderable(item)
    ? `<button type="button" class="mn-add" data-add="${e(item.id)}" aria-label="Dodaj do zamówienia: ${e(item.name)}"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>`
    : item.off ? '<span class="mn-off">dziś nie ma</span>' : '';
  return `<li class="mn-item${item.off ? ' is-off' : ''}" data-item="${e(item.id)}"${sizes}>
<div class="mn-text"><h4>${e(item.name)}</h4>${item.desc ? `<p>${e(item.desc)}</p>` : ''}</div>
<div class="mn-prices">${prices(item)}</div>${button}
</li>`;
}

/** art: id kategorii → adres ilustracji obok nagłówka albo null (kategoria dodana później w bazie nie musi jej mieć). */
export function menuHtml(menu, { art = () => null } = {}) {
  return menu.categories.map((c) => `<section class="mn-cat" id="menu-${e(c.id)}" aria-labelledby="h-${e(c.id)}">
<div class="mn-head">${art(c.id) ? `<img class="mn-art" src="${e(art(c.id))}" width="36" height="36" loading="lazy" alt="">` : ''}<div><h3 id="h-${e(c.id)}">${e(c.name)}</h3>${c.note ? `<p class="mn-note">${e(c.note)}</p>` : ''}</div></div>
<ul class="mn-list">
${c.items.map(row).join('\n')}
</ul>
</section>`).join('\n');
}

export const menuChips = (menu) => menu.categories.map((c) => `<a href="#menu-${e(c.id)}" data-cat="${e(c.id)}">${e(c.short ?? c.name)}</a>`).join('\n');
