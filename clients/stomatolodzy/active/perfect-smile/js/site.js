// Scroll-spy w nawigacji i oznaczenie „dziś” w godzinach (wyjęte z index.html; CSP bez 'unsafe-inline').
(function () {
  if (!('IntersectionObserver' in window)) return;
  var links = {};
  document.querySelectorAll('.navlink[data-nav]').forEach(function (a) { links[a.dataset.nav] = a; });
  var current = null;
  var nav = document.querySelector('nav[aria-label="Sekcje strony"]');
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function centerInNav(link) {
    if (!nav || nav.scrollWidth <= nav.clientWidth) return;
    var navRect = nav.getBoundingClientRect();
    var linkRect = link.getBoundingClientRect();
    var delta = (linkRect.left + linkRect.width / 2) - (navRect.left + navRect.width / 2);
    nav.scrollBy({ left: delta, behavior: reduceMotion ? 'auto' : 'smooth' });
  }
  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      if (current) current.classList.remove('active');
      current = links[entry.target.id] || null;
      if (current) { current.classList.add('active'); centerInNav(current); }
    });
  }, { rootMargin: '-45% 0px -50% 0px', threshold: 0 });
  Object.keys(links).forEach(function (id) {
    var section = document.getElementById(id);
    if (section) observer.observe(section);
  });
})();

(function () {
  var todayIdx = (new Date().getDay() + 6) % 7;
  document.querySelectorAll('.hours tr[data-day="' + todayIdx + '"]').forEach(function (row) {
    row.classList.add('today');
    var th = row.querySelector('th');
    if (th) {
      var badge = document.createElement('span');
      badge.className = 'today-badge';
      badge.textContent = 'dziś';
      th.appendChild(badge);
    }
  });
})();
