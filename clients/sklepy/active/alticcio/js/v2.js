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

  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var els = document.querySelectorAll('main section:not(.v2-hero) h2, main section .eyebrow, #karta [role="tablist"], .v2-gal .ph, .rev, #o-nas img, #kontakt table');
  var io = new IntersectionObserver(function (en) {
    en.forEach(function (x) { if (x.isIntersecting) { x.target.classList.add('in'); io.unobserve(x.target); } });
  }, { rootMargin: '0px 0px -8% 0px' });
  els.forEach(function (el, i) {
    if (el.closest('.v2-hero')) return;
    el.classList.add('rv');
    if (el.matches('.v2-gal .ph')) el.style.transitionDelay = (i % 6) * 60 + 'ms';
    io.observe(el);
  });
})();
