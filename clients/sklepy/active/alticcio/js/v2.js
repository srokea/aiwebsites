/* Alticcio v2: logo w navbarze na telefonie, fade zakładek karty, animacje wejścia. */
(function () {
  var hd = document.querySelector('.site-header'), logo = document.querySelector('.v2-hero-logo');
  if ('IntersectionObserver' in window && hd && logo) {
    new IntersectionObserver(function (e) { hd.classList.toggle('logo-off', e[0].isIntersecting); },
      { rootMargin: '-60px 0px 0px 0px' }).observe(logo);
  }

  var tabs = document.querySelector('.tabs-scroll');
  if (tabs) {
    var upd = function () { tabs.classList.toggle('at-end', tabs.scrollLeft + tabs.clientWidth >= tabs.scrollWidth - 4); };
    tabs.addEventListener('scroll', upd, { passive: true }); upd();
  }

  // Pasek zdjęć bez końca: po ostatnim jest znowu pierwsze, w obie strony. Działa tam, gdzie pasek się przesuwa (telefon), nie w siatce.
  // Po bokach stoją kopie zdjęć; gdy pasek stanie na kopii, przeskakujemy niewidocznie na to samo zdjęcie w środku.
  function loopRow(row) {
    var items = [].slice.call(row.children).filter(function (el) { return !el.hidden; }), n = items.length, sets = Math.ceil(6 / n), copies = [], held = false, timer;
    if (n < 2) return;
    function copy(el) {
      var c = el.cloneNode(true);
      c.classList.remove('rv'); c.removeAttribute('data-full'); c.setAttribute('aria-hidden', 'true'); c.tabIndex = -1;
      c.addEventListener('click', function () { el.click(); });
      copies.push(c); return c;
    }
    function left(el) { return el.getBoundingClientRect().left; }
    function jump(x) { row.scrollTo({ left: x, behavior: 'instant' }); }
    function home() {
      if (!copies.length || held) return;
      var base = left(items[0]) - left(row.children[0]), set = base / sets;
      var off = Math.round((row.scrollLeft - base) / set) * set;
      if (off) jump(row.scrollLeft - off);
    }
    function later() { clearTimeout(timer); timer = setTimeout(home, 140); }
    function setup() {
      var on = /auto|scroll/.test(getComputedStyle(row).overflowX);
      if (on === !!copies.length) return;
      if (!on) { copies.forEach(function (c) { c.remove(); }); copies = []; return; }
      for (var k = sets; k--;) {      // po co najmniej 6 zdjęć zapasu z każdej strony
        var a = document.createDocumentFragment(), b = document.createDocumentFragment();
        items.forEach(function (el) { a.append(copy(el)); b.append(copy(el)); });
        row.prepend(a); row.append(b);
      }
      var wide = row.clientWidth, first = items[0].getBoundingClientRect(), mid = getComputedStyle(items[0]).scrollSnapAlign.indexOf('center') >= 0;
      jump(row.scrollLeft + first.left - left(row) - (mid ? (wide - first.width) / 2 : 0));
    }
    row.addEventListener('scroll', later, { passive: true });
    row.addEventListener('touchstart', function () { home(); held = true; }, { passive: true });
    row.addEventListener('pointerdown', function (e) { if (e.pointerType === 'mouse') { home(); held = true; } });
    ['touchend', 'touchcancel', 'pointerup'].forEach(function (t) { addEventListener(t, function () { if (held) { held = false; later(); } }, { passive: true }); });
    // Zdjęcia wczytujemy wszystkie naraz, gdy pasek jest blisko, żeby przy przeskoku nic nie mignęło.
    new IntersectionObserver(function (e, io) {
      if (!e[0].isIntersecting) return;
      io.disconnect(); row.querySelectorAll('img').forEach(function (i) { i.loading = 'eager'; });
    }, { rootMargin: '600px' }).observe(row);
    addEventListener('resize', setup); setup();
  }
  if ('IntersectionObserver' in window) document.querySelectorAll('.v2-gal').forEach(loopRow);

  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var els = document.querySelectorAll('main section:not(.v2-hero) h2, main section .eyebrow, #karta [role="tablist"], .v2-gal .ph, .rev, #o-nas img, #kontakt table');
  var io = new IntersectionObserver(function (en) {
    en.forEach(function (x) {
      if (!x.isIntersecting) return;
      // Galeria wchodzi cała naraz: zdjęcia poza krawędzią nie mogą pojawiać się dopiero przy przesuwaniu.
      (x.target.matches('.v2-gal .ph') ? x.target.parentNode.querySelectorAll('.ph') : [x.target]).forEach(function (el) { el.classList.add('in'); io.unobserve(el); });
    });
  }, { rootMargin: '0px 0px -8% 0px' });
  els.forEach(function (el, i) {
    if (el.closest('.v2-hero')) return;
    el.classList.add('rv');
    if (el.matches('.v2-gal .ph')) el.style.transitionDelay = (i % 6) * 60 + 'ms';
    io.observe(el);
  });
})();
