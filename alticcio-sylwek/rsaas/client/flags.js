// Flagi języków jako SVG (emoji flag nie działają na Windowsie — pokazują litery „PL”).
// Wszystkie w tym samym pudełku 3:2; flaga UK przycięta symetrycznie (slice).
// Te same rysunki są wklejone w przełącznik języka na stronach restauracji.

const BOX = 'viewBox="0 0 30 20" width="21" height="14" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"';

export const FLAG_SVG = {
  pl: `<svg ${BOX}><path fill="#fff" d="M0 0h30v10H0z"/><path fill="#DC143C" d="M0 10h30v10H0z"/></svg>`,
  en: `<svg viewBox="0 0 60 30" width="21" height="14" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false"><path fill="#012169" d="M0 0h60v30H0z"/><path stroke="#fff" stroke-width="6" d="M0 0l60 30M60 0L0 30"/><path stroke="#C8102E" stroke-width="2" d="M0 0l60 30M60 0L0 30"/><path stroke="#fff" stroke-width="10" d="M30 0v30M0 15h60"/><path stroke="#C8102E" stroke-width="6" d="M30 0v30M0 15h60"/></svg>`,
  de: `<svg ${BOX}><path fill="#000" d="M0 0h30v6.67H0z"/><path fill="#D00" d="M0 6.67h30v6.66H0z"/><path fill="#FFCE00" d="M0 13.33h30V20H0z"/></svg>`,
  uk: `<svg ${BOX}><path fill="#0057B7" d="M0 0h30v10H0z"/><path fill="#FFD700" d="M0 10h30v10H0z"/></svg>`,
};

export const LANG_NAME_PL = { pl: 'polski', en: 'angielski', de: 'niemiecki', uk: 'ukraiński' };

/** <span class="…"> z flagą — dla panelu. null dla nieznanego języka. */
export function flagElement(lang, { className = 'flag', title } = {}) {
  if (!Object.hasOwn(FLAG_SVG, lang)) return null;
  const span = document.createElement('span');
  span.className = className;
  span.innerHTML = FLAG_SVG[lang];   // stałe napisy z tego pliku, nie dane z zewnątrz
  span.setAttribute('role', 'img');
  span.setAttribute('aria-label', title ?? `Język: ${LANG_NAME_PL[lang]}`);
  span.title = title ?? `Język gościa: ${LANG_NAME_PL[lang]}`;
  return span;
}
