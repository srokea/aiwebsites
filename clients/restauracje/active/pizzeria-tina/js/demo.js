// Dane trybu pokazowego. Godziny z wizytówki Google; stoliki, limity i dowóz czekają na odpowiedzi właścicieli.
export const restaurant = { name: 'Pizzeria Tina', address: 'ul. J. Słowackiego 107, 97-300 Piotrków Trybunalski', phone: '44 648 08 33' };
export const hours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, opens_min: 720, closes_min: weekday === 5 || weekday === 6 ? 1380 : 1320 }));
export const settings = {
  max_party: 8, durations_min: [60, 90, 120, 180], default_duration_min: 90, booking_horizon_days: 60, inquiries: true,
  rules_text: 'Spóźnisz się albo zmieniasz plany? Zadzwoń: 44 648 08 33, zwolnimy albo przesuniemy stolik.',
};
export const order = { pickup: true, delivery: { enabled: true, min_total: null, fee: null, area: null }, payments: ['cash', 'card'] };
