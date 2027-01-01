// Ilustracje obok nagłówków menu: cienka czerwona kreska, bez tła. Plik: img/menu/<id kategorii>.svg
const READY = new Set(['wegetarianskie', 'z-boczkiem', 'z-szynka', 'z-salami', 'z-poledwica', 'z-ryba', 'inne-pizze', 'shoarma', 'makarony', 'salatki', 'desery']);
export const menuArt = (id) => (READY.has(id) ? `img/menu/${id}.svg` : null);
