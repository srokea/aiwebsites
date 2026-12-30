// Katalog: białe tło, tekst w kolumnie po lewej, panel jak zdjęcie produktu. Spokojnie, bez perkusji.
import kroki from '../scenariusze/telefon.mjs';
export default {
  kroki, kadr: [1920, 1080], okno: [770, 100, 1070, 880], panel: 1070,
  bit: 0.6, klik: 1.2, kamera: 1.1, wejscie: 1, czytanie: [1, 0.055],
  napisy: { px: 104, min: 104, max: 1e9 },
  css: `body{background:#fff}#ziarno{display:none}
    #okno{border-radius:20px;box-shadow:0 0 0 1px rgba(0,0,0,.08),0 40px 90px rgba(20,20,40,.18)}
    #napis{left:84px;top:300px;width:640px;height:auto;display:block;white-space:normal;color:#111;line-height:1.08;letter-spacing:-.045em}
    #napis .s{margin:0 .22em .02em 0}#napis .s.klej{margin-left:-.22em}
    .z,#tytul .z{background:linear-gradient(transparent 58%,#FFA6CF 58%,#FFA6CF 92%,transparent 92%);color:#111;padding:0 .06em;border-radius:0}
    #numer{left:84px;top:100px;width:auto;height:auto;background:none;color:#C9CCD3;font-size:120px;letter-spacing:-.05em;line-height:1}
    #tytul{color:#111;align-items:flex-start;padding-left:84px;font-size:220px;gap:10px}
    #ramka{border-color:#111;border-width:5px;box-shadow:0 0 0 4px #fff;border-radius:16px}.fala{border-color:#FF5FA8}`,
  muzyka: { akordy: [[53, [60, 64, 67, 72]], [57, [60, 64, 67, 71]], [50, [57, 60, 65, 69]], [55, [59, 62, 65, 69]]], plama: 0.05, melodia: [[0, 0, 0.07], [1.5, 2, 0.05], [2.5, 1, 0.05], [3.5, 3, 0.035]], jasnosc: 0.5 },
};
