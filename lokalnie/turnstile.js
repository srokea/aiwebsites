// Kopia lokalna: zamiast „nie jestem robotem” od Cloudflare. Od razu przepuszcza.
window.turnstile = {
  render(el, { callback }) {
    el.textContent = 'Kopia lokalna: sprawdzanie „nie jestem robotem” pominięte.';
    el.style.cssText = 'font-size:.85rem;opacity:.7';
    this.callback = callback;
    setTimeout(() => callback('kopia-lokalna-token'), 0);
    return 1;
  },
  reset() { setTimeout(() => this.callback('kopia-lokalna-token'), 0); },
  remove() {},
};
