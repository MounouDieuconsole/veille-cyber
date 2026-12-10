// Carte interactive : Leaflet + MarkerCluster + fond CARTO (gratuit, sans clé)
import { esc, fmtDate, prioColor, safeUrl, themeColor } from "./util.js";

const TILES = {
  dark: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
  light: "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
};
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';
const RANK = { P1: 1, P2: 2, P3: 3 };

let map, tiles, cluster, handlers, fitted = false;
const markers = new Map(); // id -> marker

export function initMap(element, options) {
  handlers = options;
  map = L.map(element, { worldCopyJump: true, minZoom: 2, zoomControl: true, attributionControl: true })
    .setView([42, -40], 2);
  tiles = L.tileLayer(TILES[options.theme] || TILES.dark, { attribution: ATTRIBUTION, subdomains: "abcd", maxZoom: 19 }).addTo(map);
  tiles.once("tileerror", loadVectorFallback); // fond de carte indisponible -> contours vectoriels

  cluster = L.markerClusterGroup({
    showCoverageOnHover: false,
    spiderfyOnMaxZoom: true,
    maxClusterRadius: 45,
    iconCreateFunction(c) {
      const children = c.getAllChildMarkers();
      const top = children.reduce((best, m) => (RANK[m.options.prio] < RANK[best] ? m.options.prio : best), "P3");
      const n = children.length;
      const size = n < 10 ? 34 : n < 50 ? 42 : 50;
      return L.divIcon({
        html: `<div class="cluster" style="--c:${prioColor(top)};width:${size}px;height:${size}px">${n}</div>`,
        className: "", iconSize: [size, size],
      });
    },
  });
  map.addLayer(cluster);

  // Carte -> filtres : zone visible
  map.on("moveend", () => handlers.onMove?.(map.getBounds()));

  // Délégation des clics dans les popups
  element.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-map-action]");
    if (!btn) return;
    const { mapAction, id, source } = btn.dataset;
    if (mapAction === "open") handlers.onOpen(id);
    if (mapAction === "source") handlers.onFilterSource(source);
  });
  return map;
}

// Secours : si les tuiles CARTO sont bloquées (proxy, hors ligne…), on dessine
// les pays depuis world-atlas (Natural Earth, domaine public) via jsDelivr.
let fallbackLayer;
async function loadVectorFallback() {
  if (fallbackLayer) return;
  fallbackLayer = true;
  try {
    if (!window.topojson) {
      await new Promise((ok, ko) => document.head.append(Object.assign(document.createElement("script"),
        { src: "https://cdn.jsdelivr.net/npm/topojson-client@3.1.0/dist/topojson-client.min.js", onload: ok, onerror: ko })));
    }
    const world = window.WORLD_TOPO || await fetch("https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json").then((r) => r.json());
    const style = () => ({ color: getComputedStyle(document.documentElement).getPropertyValue("--border-strong").trim(), weight: 0.8,
      fillColor: getComputedStyle(document.documentElement).getPropertyValue("--panel").trim(), fillOpacity: 1 });
    const geo = topojson.feature(world, world.objects.countries);
    // Retire l'Antarctique et les anneaux qui traversent l'antiméridien (traits parasites)
    const okRing = (ring) => { const xs = ring.map((c) => c[0]); return Math.max(...xs) - Math.min(...xs) < 180; };
    geo.features = geo.features.filter((f) => f.id !== "010").map((f) => {
      const g = f.geometry;
      if (g.type === "Polygon") g.coordinates = g.coordinates.filter(okRing);
      if (g.type === "MultiPolygon") g.coordinates = g.coordinates.filter((poly) => okRing(poly[0]));
      return f;
    });
    fallbackLayer = L.geoJSON(geo, { style, interactive: false }).addTo(map);
    fallbackLayer.bringToBack();
    map.attributionControl.addAttribution("Contours : Natural Earth");
    map.on("baselayerchange", () => fallbackLayer.setStyle(style));
  } catch (err) {
    console.warn("Fond de carte indisponible", err);
  }
}

function popupHtml(a) {
  return `<div class="pop">
    <div class="row"><span class="badge prio ${a.priorite}">${a.priorite}</span>
      <span class="badge theme" style="--c:${themeColor(a.theme)}">${esc(a.theme)}</span>
      <span class="id">${esc(a.id)}</span></div>
    <h3>${esc(a.titre)}</h3>
    <div class="where">📍 ${esc(a.lieu)} · ${fmtDate(a.date_publication)}</div>
    <p>${esc((a.resume || "").slice(0, 170))}${(a.resume || "").length > 170 ? "…" : ""}</p>
    <div class="row">
      <button class="btn primary" data-map-action="open" data-id="${esc(a.id)}">Ouvrir la fiche</button>
      <a class="btn" href="${esc(safeUrl(a.url))}" target="_blank" rel="noopener">Avis original ↗</a>
      <button class="btn ghost" data-map-action="source" data-source="${esc(a.source_id)}">Filtrer cette source</button>
    </div></div>`;
}

/** Filtres -> carte : ré-affiche uniquement les fiches filtrées. */
export function updateMap(alerts) {
  if (!cluster) return;
  cluster.clearLayers();
  markers.clear();
  const layer = alerts.filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lon)).map((a) => {
    const marker = L.marker([a.lat, a.lon], {
      prio: a.priorite,
      title: `${a.id} – ${a.titre}`,
      icon: L.divIcon({ html: `<div class="pin" style="--c:${prioColor(a.priorite)}"></div>`, className: "", iconSize: [14, 14] }),
    }).bindPopup(() => popupHtml(a), { maxWidth: 310 });
    markers.set(a.id, marker);
    return marker;
  });
  cluster.addLayers(layer);
  if (!fitted && layer.length) {
    map.fitBounds(cluster.getBounds().pad(0.35), { maxZoom: 4 });
    fitted = true;
  }
}

/** Fiche -> carte : centre la carte sur l'alerte et ouvre sa popup. */
export function locate(id) {
  const marker = markers.get(id);
  if (!marker) return false;
  document.getElementById("map").scrollIntoView({ behavior: "smooth", block: "center" });
  cluster.zoomToShowLayer(marker, () => marker.openPopup());
  return true;
}

export function setMapTheme(theme) {
  tiles?.setUrl(TILES[theme] || TILES.dark);
  if (fallbackLayer && fallbackLayer !== true) {
    const css = getComputedStyle(document.documentElement);
    fallbackLayer.setStyle({ color: css.getPropertyValue("--border-strong").trim(), fillColor: css.getPropertyValue("--panel").trim() });
  }
  if (cluster) cluster.refreshClusters();
}

export const currentBounds = () => map?.getBounds();
export const invalidate = () => map?.invalidateSize();
