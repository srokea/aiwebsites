// Ikony panelu: proste kreski 24×24. Stałe napisy z tego pliku, więc innerHTML jest tu bezpieczne.
const PATHS = {
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
  book: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8.5 3v4M15.5 3v4"/>',
  chat: '<path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-4 3.5V17H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/><path d="M8 9.5h8M8 13h5"/>',
  people: '<circle cx="9" cy="8.5" r="3.2"/><path d="M3.5 19c.5-3.4 2.6-5 5.5-5s5 1.6 5.5 5"/><path d="M15.5 5.7a3 3 0 0 1 0 5.7M17 14.3c2 .5 3.2 2 3.5 4.7"/>',
  chart: '<path d="M4 20h16"/><path d="M7 16v-5M12 16V6M17 16v-8"/>',
  ban: '<circle cx="12" cy="12" r="8"/><path d="M6.5 6.5l11 11"/>',
  bell: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5z"/><path d="M10 20.5h4"/>',
  sliders: '<path d="M4 8h9M17 8h3M4 16h3M11 16h9"/><circle cx="15" cy="8" r="2"/><circle cx="9" cy="16" r="2"/>',
  logout: '<path d="M10 4.5H6a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h4"/><path d="M15 8l4 4-4 4M19 12H9.5"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L20 20"/>',
  chevron: '<path d="M7 10l5 5 5-5"/>',
  left: '<path d="M14 7l-5 5 5 5"/>',
  right: '<path d="M10 7l5 5-5 5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  more: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  pencil: '<path d="M5 19l1-4L16.5 4.5l3 3L9 18z"/>',
  sofa: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><circle cx="7.25" cy="16.75" r="3.25"/><circle cx="16.75" cy="16.75" r="3.25"/>',
  phone: '<path d="M6 4h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a1.5 1.5 0 0 1-1.5 1.5C10.5 19.5 4.5 13.5 4.5 5.5A1.5 1.5 0 0 1 6 4z"/>',
  walk: '<circle cx="13" cy="4.8" r="1.8"/><path d="M12.5 9l-3 3.5 3.5 2.5-1 5.5M12.5 9l3 3h3M12.5 9L9 10l-1.5 3M9.5 15.5L7 20.5"/>',
  // stan stolika
  seated: '<path d="M7.5 4v6a2 2 0 0 0 2 2V20M5.5 4v5M9.5 4v5M16 20v-6h-2.5c0-5 1-8.5 2.5-10z"/>',
  reserved: '<circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/>',
  late: '<path d="M12 5v9M12 18.5v.1"/>',
  check: '<path d="M6 12.5l4 4 8-9"/>',
  round: '<circle cx="12" cy="12" r="7.5"/>',
  square: '<rect x="5" y="5" width="14" height="14" rx="2.5"/>',
  rect: '<rect x="2.5" y="6.5" width="19" height="11" rx="2.5"/>',
  turnLeft: '<path d="M5 12a7 7 0 1 0 2.2-5.1"/><path d="M4.5 4v4h4"/>',
  turnRight: '<path d="M19 12a7 7 0 1 1-2.2-5.1"/><path d="M19.5 4v4h-4"/>',
  print: '<path d="M7 9V4h10v5M7 17H4.5V9.5h15V17H17"/><rect x="7" y="14" width="10" height="6"/>',
};

export const hasIcon = (name) => Object.hasOwn(PATHS, name);

export function icon(name, size = 20) {
  const box = document.createElement('span');
  box.className = 'pn-ico';
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${PATHS[name]}</svg>`;
  return box;
}
