// Rolka pionowa 9:16: panel na telefonie, palec zamiast myszy, limonka i czerń. Napisy poza strefami zasłanianymi przez Instagram.
const d = 'dialog.pn-modal';
const pole = (nazwa) => ({ s: `${d} label.pn-field`, t: nazwa });
const wejscie = (nazwa) => ({ ...pole(nazwa), w: 'input' });
const sala = { s: '.pn-viewmode button', t: 'Sala' }, tel = { s: 'button', t: 'Rezerwacja telefoniczna' };
const spoznieni = { s: '.pn-li-group.is-late' };
export default {
  kroki: [
    { tytul: 'Sala pełna.\nTelefon\n*dzwoni.*' },
    { napis: 'Spokojnie. *Masz panel.*', kadr: 'calosc' },
    { napis: 'Spóźnieni świecą *na czerwono.*', kadr: [spoznieni], maxZoom: 1.25, cel: spoznieni, bezKursora: true },
    { napis: 'Cała sala *na planie.*', kadr: 'calosc', cel: sala, klik: true, potem: [{ s: '.pn-floor .pn-stage' }], min: 3 },
    { napis: 'Nowa rezerwacja? *Jedno stuknięcie.*', kadr: 'calosc', cel: tel, klik: true },
    { napis: 'Wpisz, *ile osób.*', kadr: [pole('Dzień'), pole('Liczba osób'), { s: `${d} .pn-slots` }], cel: wejscie('Liczba osób'), klik: true, zaznacz: true, pisz: '4' },
    { napis: 'Zajęte godziny są *przekreślone.*', cel: { s: `${d} .pn-slot`, t: '20:00' }, klik: true },
    { napis: 'Numer *telefonu.*', przewinW: d, przewin: 560, kadr: [pole('Telefon'), pole('Imię')], maxZoom: 1.2, cel: wejscie('Telefon'), klik: true, pisz: '600200300' },
    { napis: 'I *imię.*', przewinW: d, przewin: 560, cel: wejscie('Imię'), klik: true, pisz: 'Marta' },
    { napis: 'Zapisz. *Koniec.*', przewinW: d, przewin: 560, kadr: 'calosc', cel: { s: `${d} button[type="submit"]` }, klik: true, min: 2.5 },
    { napis: 'Zero kartek. *Zero zeszytu.*', kadr: 'calosc', ukryjKursor: true, dzwonek: true },
    { tytul: 'Cała sala\nw Twoim\n*telefonie.*', wyjazd: true, napis: '' },
  ],
  kadr: [1080, 1920], okno: [160, 500, 760, 1290], panel: 430, spozniony: true,
  bit: 0.5, klik: 1.0, kamera: 0.55, wejscie: 1.18, czytanie: [0.8, 0.045],
  napisy: { px: 104, min: 104, max: 1e9 },
  css: `body{width:1080px;height:1920px;background:#C9FF3B}#ziarno{width:1080px;height:1920px;opacity:.05}
    #okno{border-radius:58px;border:14px solid #0B0B0B;box-sizing:content-box;margin:-14px;box-shadow:0 60px 110px rgba(40,60,0,.42)}
    #napis{left:60px;top:220px;width:960px;height:250px;white-space:normal;flex-wrap:wrap;align-content:center;color:#0B0B0B;line-height:1.02;letter-spacing:-.05em}
    .z{background:#0B0B0B;color:#C9FF3B;padding:.1em .22em .08em;margin:.05em .1em}
    #numer{display:none}#tytul{color:#0B0B0B;font-size:210px;gap:18px}
    #ramka{border-color:#0B0B0B;border-width:9px;box-shadow:0 0 0 5px #C9FF3B;border-radius:26px}.fala{border-color:#0B0B0B;box-shadow:0 0 0 5px #C9FF3B}
    #kursor{margin:-38px 0 0 -35px;transform-origin:50% 50%;border-radius:50%;background:rgba(11,11,11,.42);border:7px solid #fff}#kursor path{display:none}`,
  muzyka: { akordy: [[53, [60, 65, 69, 72]], [55, [59, 62, 67, 71]], [57, [60, 64, 69, 72]], [48, [60, 64, 67, 72]]], stopa: [0, 1, 2, 3], moc: 0.28, klask: [1, 3],
    hat: [[0.5, 0.02], [1.5, 0.02], [2.5, 0.02], [3.5, 0.02]], bas: [[0, 0.17], [0.75, 0.12], [1.5, 0.17], [2.5, 0.17], [3.25, 0.12]], stab: [0.5, 1.5, 2.25, 3.5], pianino: 0.05, jasnosc: 0.55 },
};
