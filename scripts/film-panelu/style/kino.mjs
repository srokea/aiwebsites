// Kino: czarne tło, panel od krawędzi do krawędzi, ostre cięcia, szybki rytm.
import kroki from '../scenariusze/telefon.mjs';
export default {
  kroki, kadr: [1920, 1080], okno: [0, 0, 1920, 840], panel: 1360, pelny: true,
  bit: 0.5, klik: 1.0, kamera: 0.5, ciecie: true, wejscie: 1.25, czytanie: [0.8, 0.045],
  napisy: { px: 128, min: 88, max: 1840 },
  css: `body{background:#050505;letter-spacing:-.05em}#ziarno{opacity:.12}
    #okno{border-radius:0;box-shadow:none}#okno::after{content:'';position:absolute;inset:auto 0 0;height:28px;background:linear-gradient(transparent,#050505)}
    #napis,#numer{z-index:5}#napis{top:850px;height:220px;justify-content:flex-start;padding-left:44px}.z,#tytul .z{background:none;color:#FF4B2B;padding:0;margin:0 .13em}.s.klej{margin-left:-.13em}
    #numer{left:auto;right:36px;top:850px;width:auto;height:44px;background:none;color:#777;font-size:36px;letter-spacing:0}
    #tytul{align-items:flex-start;padding-left:60px;font-size:270px;gap:0;line-height:.98}
    #ramka{border-color:#FF4B2B;border-width:9px;box-shadow:0 0 0 2000px rgba(0,0,0,.28);border-radius:14px}.fala{border-color:#FF4B2B}`,
  muzyka: { akordy: [[45, [57, 60, 64, 69]], [45, [57, 60, 64, 67]], [41, [57, 60, 65, 69]], [43, [55, 59, 62, 67]]], stopa: [0, 1, 2, 3], moc: 0.3, klask: [1, 3],
    hat: [[0.5, 0.022], [1.5, 0.022], [2.5, 0.022], [3.5, 0.022], [3.75, 0.01]], bas: [[0.5, 0.16], [1.5, 0.16], [2.5, 0.16], [3.25, 0.12], [3.5, 0.16]], stab: [0, 1.5, 3], plama: 0.02, jasnosc: 0.5 },
};
