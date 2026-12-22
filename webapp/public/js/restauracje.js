// Aplikacja "Restauracje": lokale z systemem rezerwacji i lista tego, czego brakuje do startu
// (GET /api/restaurants). Kazdy zapis oddaje cala liste, wiec rysujemy ja od nowa.
let data = null;
const listEl = document.getElementById("rest-list");
const opened = new Set(); // ktore listy startowe sa rozwiniete, przezywa odswiezenie

function venueHtml(r) {
  const status = data.statuses.find((s) => s.value === r.status);
  const pct = Math.round((r.steps.length / data.steps.length) * 100);
  const group = (who, title) => `
    <fieldset><legend>${title}</legend>${data.steps
      .filter((s) => s.who === who)
      .map((s) => `<label class="rest-step"><input type="checkbox" data-step="${s.key}"${r.steps.includes(s.key) ? " checked" : ""}><span>${escapeHtml(s.label)}</span></label>`)
      .join("")}</fieldset>`;
  const link = (url, label) => (url ? `<a class="btn" href="${escapeHtml(url)}" target="_blank" rel="noopener">${label}</a>` : "");
  return `
    <article class="rest-card" data-id="${r.id}">
      <div class="rest-head">
        <div><h2>${escapeHtml(r.name)}</h2><p>${escapeHtml(r.city)}</p></div>
        <select class="rest-status" style="--c:${status.color}" aria-label="Etap: ${escapeHtml(r.name)}">${data.statuses
          .map((s) => `<option value="${s.value}"${s === status ? " selected" : ""}>${s.label}</option>`)
          .join("")}</select>
      </div>
      ${r.note ? `<p class="rest-note">${escapeHtml(r.note)}</p>` : ""}
      <div class="rest-progress"><span class="progress-track"><span class="progress-fill" style="width:${pct}%"></span></span><b>${r.steps.length}/${data.steps.length}</b></div>
      <p class="rest-next">${r.next ? `Następny krok: <b>${escapeHtml(r.next)}</b>` : "Wszystko gotowe do startu"}</p>
      <details data-box="steps"${opened.has(`${r.id}-steps`) ? " open" : ""}><summary>Lista startowa</summary><div class="rest-steps">${group("lokal", "Od restauracji")}${group("my", "Po naszej stronie")}</div></details>
      <details data-box="edit"${opened.has(`${r.id}-edit`) ? " open" : ""}><summary>Zmień dane</summary>
        <form class="rest-edit">
          <label>Nazwa<input name="name" maxlength="120" required value="${escapeHtml(r.name)}"></label>
          <label>Miasto<input name="city" maxlength="80" value="${escapeHtml(r.city)}"></label>
          <label>Adres strony<input name="site_url" inputmode="url" value="${escapeHtml(r.site_url)}"></label>
          <label>Adres panelu<input name="panel_url" inputmode="url" value="${escapeHtml(r.panel_url)}"></label>
          <label class="is-wide">Notatka<textarea name="note" rows="2" maxlength="2000">${escapeHtml(r.note)}</textarea></label>
          <div class="is-wide"><button type="submit" class="btn primary">Zapisz</button><button type="button" class="cl-linkbtn" data-del>Usuń lokal</button></div>
        </form>
      </details>
      <div class="rest-links">${link(r.site_url, "Strona")}${link(r.panel_url, "Panel obsługi")}</div>
    </article>`;
}

function render() {
  listEl.innerHTML = data.items.map(venueHtml).join("") || `<div class="empty-state">Nie ma jeszcze żadnego lokalu.</div>`;
}

async function save(promise) {
  try {
    data = await promise;
    render();
    return true;
  } catch (err) {
    alert("Nie udało się zapisać: " + err.message);
    if (data) render();
    return false;
  }
}

const idOf = (el) => el.closest("[data-id]").dataset.id;
listEl.addEventListener("change", (e) => {
  if (e.target.matches(".rest-status")) save(api.patch(`/api/restaurants/${idOf(e.target)}`, { status: e.target.value }));
  else if (e.target.dataset.step) save(api.patch(`/api/restaurants/${idOf(e.target)}`, { step: e.target.dataset.step, done: e.target.checked }));
});
listEl.addEventListener("submit", (e) => {
  e.preventDefault();
  const id = idOf(e.target);
  opened.delete(`${id}-edit`);
  save(api.patch(`/api/restaurants/${id}`, Object.fromEntries(new FormData(e.target))));
});
listEl.addEventListener("click", (e) => {
  if (!e.target.closest("[data-del]")) return;
  const id = idOf(e.target);
  if (confirm(`Usunąć „${data.items.find((r) => r.id === Number(id)).name}” z listy?`)) save(api.del(`/api/restaurants/${id}`));
});
listEl.addEventListener(
  "toggle",
  (e) => {
    if (e.target.isConnected) opened[e.target.open ? "add" : "delete"](`${idOf(e.target)}-${e.target.dataset.box}`);
  },
  true
);
document.getElementById("rest-add").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (await save(api.post("/api/restaurants", Object.fromEntries(new FormData(e.target))))) e.target.reset();
});

pingOnlinePresence();
api
  .get("/api/restaurants")
  .then((d) => {
    data = d;
    render();
  })
  .catch((err) => (listEl.innerHTML = `<div class="empty-state">Nie udało się wczytać: ${escapeHtml(err.message)}</div>`));
