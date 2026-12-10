// Application principale : chargement des données, filtres, vues, fiche détaillée.
import { initMap, updateMap, locate, setMapTheme, invalidate } from "./map.js";
import { renderThemeDonut, renderMonthly, resetCharts } from "./charts.js";
import { exportFiche, exportSelection, printFiche, printSelection } from "./export.js";
import {
  CONFIG, PRIOS, PRIO_LABEL, STATUTS, THEMES, esc, fmtDate, fmtDateTime, isoDay, monthKey, monthLabel,
  prioColor, relTime, safeUrl, storage, themeColor,
} from "./util.js";

const $ = (sel) => document.querySelector(sel);
const state = {
  q: "", themes: new Set(), prios: new Set(), source: "", status: "", period: "",
  useBounds: false, bounds: null, view: "cards", sort: { key: "date_publication", dir: "desc" }, open: null,
};
let ALERTS = [];
let META = {};
let byId = new Map();

// ---------------------------------------------------------------------------
// Chargement
// ---------------------------------------------------------------------------
async function loadData() {
  if (window.VEILLE_DATA) return window.VEILLE_DATA; // mode autonome (démo hors serveur)
  const bust = `?v=${Date.now().toString(36)}`;      // évite un cache périmé après une synchro
  const [alerts, meta] = await Promise.all([
    fetch(`data/alerts.json${bust}`).then((r) => r.json()),
    fetch(`data/meta.json${bust}`).then((r) => r.json()).catch(() => ({})),
  ]);
  return { alerts, meta };
}

// ---------------------------------------------------------------------------
// Filtres (le paramètre skip permet les « filtres croisés » des KPI et du donut)
// ---------------------------------------------------------------------------
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function matches(a, skip = []) {
  if (!skip.includes("theme") && state.themes.size && !state.themes.has(a.theme)) return false;
  if (!skip.includes("prio") && state.prios.size && !state.prios.has(a.priorite)) return false;
  if (state.source && a.source_id !== state.source) return false;
  if (state.status && a.statut !== state.status) return false;
  if (state.period) {
    const limit = Date.now() - Number(state.period) * 86400000;
    if (!a.date_publication || new Date(a.date_publication) < limit) return false;
  }
  if (!skip.includes("bounds") && state.useBounds && state.bounds && !state.bounds.contains([a.lat, a.lon])) return false;
  if (state.q) {
    const hay = a._search;
    if (!norm(state.q).split(/\s+/).filter(Boolean).every((t) => hay.includes(t))) return false;
  }
  return true;
}
const filtered = (skip) => ALERTS.filter((a) => matches(a, skip));

function describeFilters() {
  const parts = [];
  if (state.themes.size) parts.push(`axes : ${[...state.themes].join(", ")}`);
  if (state.prios.size) parts.push(`priorités : ${[...state.prios].join(", ")}`);
  if (state.source) parts.push(`source : ${$("#f-source").selectedOptions[0]?.text}`);
  if (state.status) parts.push(`statut : ${state.status}`);
  if (state.period) parts.push(`${state.period} derniers jours`);
  if (state.q) parts.push(`recherche « ${state.q} »`);
  return parts.join(" · ") || "toutes les fiches";
}

// ---------------------------------------------------------------------------
// URL partageable (#th=Docker&p=P1&view=table&id=K8S-2026-004)
// ---------------------------------------------------------------------------
function writeHash() {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  if (state.themes.size) p.set("th", [...state.themes].join(","));
  if (state.prios.size) p.set("p", [...state.prios].join(","));
  if (state.source) p.set("src", state.source);
  if (state.status) p.set("st", state.status);
  if (state.period) p.set("per", state.period);
  if (state.view !== "cards") p.set("view", state.view);
  if (state.open) p.set("id", state.open);
  const hash = p.toString();
  if (location.hash.slice(1) !== hash) history.replaceState(null, "", hash ? `#${hash}` : location.pathname + location.search);
}

function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  state.q = p.get("q") || "";
  state.themes = new Set((p.get("th") || "").split(",").filter((t) => THEMES.includes(t)));
  state.prios = new Set((p.get("p") || "").split(",").filter((t) => PRIOS.includes(t)));
  state.source = p.get("src") || "";
  state.status = p.get("st") || "";
  state.period = p.get("per") || "";
  state.view = ["cards", "timeline", "table"].includes(p.get("view")) ? p.get("view") : "cards";
  state.open = p.get("id");
}

// ---------------------------------------------------------------------------
// Rendu
// ---------------------------------------------------------------------------
const prioBadge = (p) => `<span class="badge prio ${p}" title="${PRIO_LABEL[p]}">${p}</span>`;
const themeBadge = (t) => `<span class="badge theme" style="--c:${themeColor(t)}">${esc(t)}</span>`;
const statusBadge = (s) => `<span class="badge status" data-s="${esc(s)}">${esc(s)}</span>`;

function renderControls() {
  $("#f-theme").innerHTML = THEMES.map((t) => `<button class="chip" style="--c:${themeColor(t)}" data-theme="${esc(t)}" aria-pressed="${state.themes.has(t)}">${esc(t)}</button>`).join("");
  $("#f-prio").innerHTML = PRIOS.map((p) => `<button class="chip" style="--c:${prioColor(p)}" data-prio="${p}" aria-pressed="${state.prios.has(p)}">${p} · ${PRIO_LABEL[p]}</button>`).join("");
  $("#q").value = state.q;
  $("#f-source").value = state.source;
  $("#f-status").value = state.status;
  $("#f-period").value = state.period;
  document.querySelectorAll(".tabs [data-view]").forEach((b) => b.setAttribute("aria-selected", b.dataset.view === state.view));
  document.querySelectorAll("[data-kpi]").forEach((b) => b.classList.toggle("active", state.prios.has(b.dataset.kpi)));
}

function renderKpis() {
  const base = filtered(["prio"]);
  for (const p of PRIOS) $(`#k-${p.toLowerCase()}`).textContent = base.filter((a) => a.priorite === p).length;
  const active = new Set(base.filter((a) => !["Traité", "Non applicable"].includes(a.statut)).flatMap((a) => a.cves || []));
  $("#k-cve").textContent = active.size;
}

function renderDonut() {
  const counts = renderThemeDonut($("#chart-themes"), filtered(["theme"]), toggleTheme);
  $("#legend-themes").innerHTML = THEMES.map((t, i) => `<li class="${state.themes.size && !state.themes.has(t) ? "off" : ""}" data-theme="${esc(t)}"><span class="swatch" style="--c:${themeColor(t)}"></span>${esc(t)}<b>${counts[i]}</b></li>`).join("");
}

function renderSources() {
  const list = META.sources?.length ? META.sources : [...new Set(ALERTS.map((a) => a.source_id))].map((id) => ({ id, name: ALERTS.find((a) => a.source_id === id).source, ok: true }));
  $("#sources").innerHTML = list.map((s) => {
    const n = ALERTS.filter((a) => a.source_id === s.id).length;
    return `<li title="${esc(s.error || "OK")}"><span class="st ${s.ok ? "" : "ko"}"></span><span>${esc(s.name)}</span><span class="n">${n}</span></li>`;
  }).join("");
}

function cardHtml(a) {
  return `<article class="card alert-card" tabindex="0" data-id="${esc(a.id)}" style="--pc:${prioColor(a.priorite)}">
    <div class="row">${prioBadge(a.priorite)}${themeBadge(a.theme)}${statusBadge(a.statut)}</div>
    <h3>${esc(a.titre)}</h3>
    <p>${esc(a.resume)}</p>
    <div class="meta"><span class="mono">${esc(a.id)} · ${isoDay(a.date_publication)}</span>
      <button class="locate" data-locate="${esc(a.id)}" title="Voir sur la carte">📍 ${esc(a.organisme)}</button></div>
  </article>`;
}

function renderCards(list) {
  return `<div class="grid-cards">${list.map(cardHtml).join("")}</div>`;
}

function renderTimeline(list) {
  const sorted = [...list].sort((a, b) => (b.date_publication || "").localeCompare(a.date_publication || ""));
  let current = "";
  const out = ['<div class="timeline">'];
  for (const a of sorted) {
    const key = a.date_publication ? monthKey(a.date_publication) : "????";
    if (key !== current) {
      current = key;
      const n = sorted.filter((x) => x.date_publication && monthKey(x.date_publication) === key).length;
      out.push(`<div class="tl-month"><b>${key === "????" ? "Sans date" : monthLabel(key)}</b> ${n} alerte${n > 1 ? "s" : ""}</div>`);
    }
    out.push(`<div class="tl-item" tabindex="0" data-id="${esc(a.id)}" style="--pc:${prioColor(a.priorite)}">
      <div class="tl-date">${fmtDate(a.date_publication)}</div>
      <div class="tl-body card"><div class="row">${prioBadge(a.priorite)}${themeBadge(a.theme)}<span class="id">${esc(a.id)}</span><span class="muted">· ${esc(a.source)}</span></div>
      <h3>${esc(a.titre)}</h3></div></div>`);
  }
  out.push("</div>");
  return out.join("");
}

const COLUMNS = [
  ["id", "ID"], ["date_publication", "Date"], ["theme", "Thème"], ["source", "Source"],
  ["priorite", "Priorité"], ["titre", "Titre"], ["statut", "Statut"],
];

function renderTable(list) {
  const { key, dir } = state.sort;
  const sorted = [...list].sort((a, b) => {
    const r = String(a[key] ?? "").localeCompare(String(b[key] ?? ""), "fr", { numeric: true });
    return dir === "asc" ? r : -r;
  });
  const head = COLUMNS.map(([k, label]) => `<th scope="col" data-sort="${k}" aria-sort="${k === key ? (dir === "asc" ? "ascending" : "descending") : "none"}">${label}</th>`).join("");
  const rows = sorted.map((a) => `<tr data-id="${esc(a.id)}" tabindex="0">
    <td class="mono">${esc(a.id)}</td><td class="mono">${isoDay(a.date_publication)}</td><td>${themeBadge(a.theme)}</td>
    <td>${esc(a.source)}</td><td>${prioBadge(a.priorite)}</td>
    <td class="title">${esc(a.titre)}${a.cves?.length ? `<div class="cves">${esc(a.cves.join(" · "))}</div>` : ""}</td>
    <td>${statusBadge(a.statut)}</td></tr>`).join("");
  return `<div class="card table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function renderView(list) {
  $("#count").textContent = `${list.length} / ${ALERTS.length} fiches`;
  if (!list.length) {
    $("#view").innerHTML = `<div class="card empty">Aucune fiche ne correspond à ces filtres. <button class="btn ghost" data-reset>Réinitialiser</button></div>`;
    return;
  }
  $("#view").innerHTML = state.view === "table" ? renderTable(list) : state.view === "timeline" ? renderTimeline(list) : renderCards(list);
}

function render() {
  const list = filtered();
  renderControls();
  renderKpis();
  renderDonut();
  renderMonthly($("#chart-months"), list);
  updateMap(filtered(["bounds"]));
  renderView(list);
  writeHash();
}

// ---------------------------------------------------------------------------
// Fiche détaillée (drawer)
// ---------------------------------------------------------------------------
function openDrawer(id, { focus = true } = {}) {
  const a = byId.get(id);
  if (!a) return;
  state.open = id;
  const related = ALERTS.filter((x) => x.id !== a.id && x.cves?.some((c) => a.cves?.includes(c)));
  const editUrl = `https://github.com/${CONFIG.repo}/edit/${CONFIG.branch}/collector/overrides.yaml`;
  const auto = a.analyse_auto ? '<span class="auto">pré-rempli automatiquement · à valider</span>' : "";
  $("#drawer").innerHTML = `
    <div class="d-head">
      <div class="row"><div class="row">${prioBadge(a.priorite)}${themeBadge(a.theme)}${statusBadge(a.statut)}<span class="id">${esc(a.id)}</span></div>
        <button class="close" data-close aria-label="Fermer la fiche">×</button></div>
      <h2 class="d-title" id="d-title">${esc(a.titre)}</h2>
    </div>
    <div class="d-body">
      <div class="d-actions">
        <a class="btn primary" href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">Avis original ↗</a>
        <button class="btn" data-export-md>⇩ Markdown</button>
        <button class="btn" data-export-pdf>⎙ PDF</button>
        <button class="btn ghost" data-locate="${esc(a.id)}">📍 Carte</button>
        <button class="btn ghost" data-copy="${esc(a.id)}">Copier l'ID</button>
      </div>
      <section class="d-section"><h4>Résumé factuel${a.resume_auto ? ' <span class="auto">résumé IA</span>' : ""}</h4><p>${esc(a.resume || "—")}</p></section>
      ${a.cves?.length ? `<section class="d-section"><h4>CVE</h4><div class="cve-list">${a.cves.map((c) => `<a href="https://www.cve.org/CVERecord?id=${esc(c)}" target="_blank" rel="noopener">${esc(c)}</a>`).join("")}${a.cvss != null ? `<span class="badge status">CVSS ${a.cvss}</span>` : ""}</div></section>` : ""}
      <section class="d-section"><h4>Analyse ${auto}</h4>
        <div class="analysis">
          <div><b>Analyse du risque</b>${esc(a.analyse_risque)}</div>
          <div><b>Impact organisationnel</b>${esc(a.impact)}</div>
          <div><b>Action recommandée</b>${esc(a.action)}</div>
        </div></section>
      <section class="d-section"><h4>Traçabilité</h4>
        <dl class="kv">
          <dt>Publication</dt><dd class="mono">${fmtDate(a.date_publication)}${a.date_estimee ? ' <span class="auto">date de collecte (absente du flux)</span>' : ""}</dd>
          <dt>Mise à jour</dt><dd class="mono">${fmtDate(a.date_maj)}</dd>
          <dt>Collecte automatique</dt><dd class="mono">${fmtDateTime(a.date_collecte)}</dd>
          <dt>Organisme</dt><dd>${esc(a.organisme)}</dd>
          <dt>Flux</dt><dd>${esc(a.source)}</dd>
          <dt>Lieu d'émission</dt><dd>${esc(a.lieu)} <span class="mono muted">(${a.lat}, ${a.lon})</span></dd>
          <dt>Pays</dt><dd>${esc(a.pays)}</dd>
          <dt>URL primaire</dt><dd><a href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">${esc(a.url)}</a></dd>
          <dt>Mots-clés</dt><dd>${esc((a.tags || []).join(", ") || "—")}</dd>
        </dl></section>
      ${related.length ? `<section class="d-section"><h4>Fiches liées (même CVE)</h4><ul class="related">${related.map((r) => `<li><button data-open="${esc(r.id)}">${esc(r.id)} — ${esc(r.titre)}</button> <span class="muted">(${esc(r.source)})</span></li>`).join("")}</ul></section>` : ""}
      <section class="d-section"><h4>Suivi</h4>
        <p class="muted">Statut actuel : <b>${esc(a.statut)}</b>. Le site est statique : pour changer le statut ou l'analyse, ajoutez l'identifiant dans
        <a href="${editUrl}" target="_blank" rel="noopener">collector/overrides.yaml</a>. Le site se republie automatiquement.</p>
      </section>
    </div>`;
  $("#drawer").classList.add("open");
  $("#drawer").setAttribute("aria-hidden", "false");
  $("#scrim").hidden = false;
  if (focus) $("#drawer").focus();
  writeHash();
}

function closeDrawer() {
  state.open = null;
  $("#drawer").classList.remove("open");
  $("#drawer").setAttribute("aria-hidden", "true");
  $("#scrim").hidden = true;
  writeHash();
}

// ---------------------------------------------------------------------------
// Interactions
// ---------------------------------------------------------------------------
function toggleTheme(t) { state.themes.has(t) ? state.themes.delete(t) : state.themes.add(t); render(); }
function togglePrio(p) { state.prios.has(p) ? state.prios.delete(p) : state.prios.add(p); render(); }

function resetFilters() {
  Object.assign(state, { q: "", themes: new Set(), prios: new Set(), source: "", status: "", period: "", useBounds: false });
  $("#map-bounds").checked = false;
  render();
}

function applyColorScheme(mode) {
  document.documentElement.dataset.theme = mode;
  storage.set("veille-theme", mode);
  resetCharts();
  setMapTheme(mode);
}

function bindEvents() {
  let t;
  $("#q").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value.trim(); render(); }, 120); });
  $("#f-theme").addEventListener("click", (e) => { const b = e.target.closest("[data-theme]"); if (b) toggleTheme(b.dataset.theme); });
  $("#f-prio").addEventListener("click", (e) => { const b = e.target.closest("[data-prio]"); if (b) togglePrio(b.dataset.prio); });
  $("#legend-themes").addEventListener("click", (e) => { const li = e.target.closest("[data-theme]"); if (li) toggleTheme(li.dataset.theme); });
  document.querySelectorAll("[data-kpi]").forEach((b) => b.addEventListener("click", () => togglePrio(b.dataset.kpi)));
  $("#f-source").addEventListener("change", (e) => { state.source = e.target.value; render(); });
  $("#f-status").addEventListener("change", (e) => { state.status = e.target.value; render(); });
  $("#f-period").addEventListener("change", (e) => { state.period = e.target.value; render(); });
  $("#reset").addEventListener("click", resetFilters);
  $("#map-bounds").addEventListener("change", (e) => { state.useBounds = e.target.checked; render(); });
  document.querySelectorAll(".tabs [data-view]").forEach((b) => b.addEventListener("click", () => { state.view = b.dataset.view; render(); }));
  $("#export-md-all").addEventListener("click", () => exportSelection(sortedForExport(), describeFilters()));
  $("#export-pdf-all").addEventListener("click", () => printSelection(sortedForExport(), describeFilters()));
  $("#theme-toggle").addEventListener("click", () => {
    applyColorScheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
    render();
  });

  // Clics dans les vues et la fiche (délégation)
  document.addEventListener("click", (e) => {
    const el = e.target;
    const loc = el.closest("[data-locate]");
    if (loc) { e.stopPropagation(); closeDrawer(); locate(loc.dataset.locate); return; }
    if (el.closest("[data-reset]")) return resetFilters();
    if (el.closest("[data-close]") || el === $("#scrim")) return closeDrawer();
    const openBtn = el.closest("[data-open]");
    if (openBtn) return openDrawer(openBtn.dataset.open);
    const sortTh = el.closest("th[data-sort]");
    if (sortTh) {
      const key = sortTh.dataset.sort;
      const first = key === "date_publication" ? "desc" : "asc"; // P1 et A→Z d'abord
      state.sort = { key, dir: state.sort.key === key ? (state.sort.dir === "asc" ? "desc" : "asc") : first };
      return render();
    }
    const item = el.closest("#view [data-id]");
    if (item && !el.closest("a")) return openDrawer(item.dataset.id);
    const a = byId.get(state.open);
    if (a && el.closest("[data-export-md]")) exportFiche(a);
    if (a && el.closest("[data-export-pdf]")) printFiche(a);
    const copy = el.closest("[data-copy]");
    if (copy) navigator.clipboard?.writeText(copy.dataset.copy).then(() => { copy.textContent = "Copié ✓"; });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement !== $("#q")) { e.preventDefault(); $("#q").focus(); }
    if (e.key === "Escape" && state.open) closeDrawer();
    if (e.key === "Enter" && e.target.matches?.("#view [data-id]")) openDrawer(e.target.dataset.id);
  });
  window.addEventListener("hashchange", () => {
    const before = state.open;
    readHash();
    render();
    if (state.open && state.open !== before) openDrawer(state.open, { focus: false });
    if (!state.open && before) closeDrawer();
  });
}

function sortedForExport() {
  return filtered().sort((a, b) => (b.date_publication || "").localeCompare(a.date_publication || ""));
}

function renderSync() {
  const last = META.last_sync || ALERTS.map((a) => a.date_collecte).sort().at(-1);
  $("#sync-text").textContent = `Synchro ${relTime(last)}`;
  $("#last-sync-abs").textContent = fmtDateTime(last);
  $("#sync").classList.toggle("stale", !last || Date.now() - new Date(last) > 36 * 3600 * 1000);
  $("#demo-banner").hidden = !(META.mode === "demo" || ALERTS.some((a) => a.demo));
}

// ---------------------------------------------------------------------------
// Démarrage
// ---------------------------------------------------------------------------
async function main() {
  const mode = storage.get("veille-theme") || "dark";
  document.documentElement.dataset.theme = mode;
  try {
    const data = await loadData();
    ALERTS = data.alerts || [];
    META = data.meta || {};
  } catch (err) {
    $("#view").innerHTML = `<div class="card empty">Impossible de charger <code>data/alerts.json</code>. Lancez le site via un serveur local (<code>python -m http.server</code>), pas en ouvrant le fichier directement.</div>`;
    console.error(err);
    return;
  }
  for (const a of ALERTS) a._search = norm([a.id, a.titre, a.resume, a.source, a.organisme, a.theme, ...(a.cves || []), ...(a.tags || [])].join(" "));
  byId = new Map(ALERTS.map((a) => [a.id, a]));

  const sources = [...new Map(ALERTS.map((a) => [a.source_id, a.source])).entries()].sort((x, y) => x[1].localeCompare(y[1], "fr"));
  $("#f-source").insertAdjacentHTML("beforeend", sources.map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`).join(""));
  $("#f-status").insertAdjacentHTML("beforeend", STATUTS.map((s) => `<option>${esc(s)}</option>`).join(""));

  readHash();
  initMap($("#map"), {
    theme: mode,
    onOpen: (id) => openDrawer(id),
    onFilterSource: (src) => { state.source = src; render(); $("#results").scrollIntoView({ behavior: "smooth" }); },
    onMove: (bounds) => { state.bounds = bounds; if (state.useBounds) render(); },
  });
  bindEvents();
  renderSync();
  renderSources();
  render();
  setTimeout(invalidate, 200);
  if (state.open) openDrawer(state.open, { focus: false });
}

main();
