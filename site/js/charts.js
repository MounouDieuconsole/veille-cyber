// Graphiques : Chart.js (donut par axe + barres empilées mensuelles par priorité)
import { PRIOS, PRIO_LABEL, THEMES, cssVar, monthKey, prioColor, themeColor } from "./util.js";

let donut, bars;

function baseOptions() {
  Chart.defaults.font.family = cssVar("--font");
  Chart.defaults.color = cssVar("--muted");
  return { responsive: true, maintainAspectRatio: false, animation: { duration: 300 } };
}

export function renderThemeDonut(canvas, alerts, onClick) {
  const counts = THEMES.map((t) => alerts.filter((a) => a.theme === t).length);
  const data = {
    labels: THEMES,
    datasets: [{ data: counts, backgroundColor: THEMES.map(themeColor), borderColor: cssVar("--panel"), borderWidth: 3, hoverOffset: 6 }],
  };
  if (donut) { donut.data = data; donut.update(); return counts; }
  donut = new Chart(canvas, {
    type: "doughnut",
    data,
    options: {
      ...baseOptions(),
      cutout: "68%",
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${c.label} : ${c.raw}` } } },
      onClick: (_, els) => els.length && onClick(THEMES[els[0].index]),
    },
  });
  return counts;
}

export function renderMonthly(canvas, alerts) {
  // 12 derniers mois glissants, mois vides inclus
  const now = new Date();
  const keys = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(d.toISOString().slice(0, 7));
  }
  const labels = keys.map((k) => new Intl.DateTimeFormat("fr-FR", { month: "short", year: "2-digit" }).format(new Date(`${k}-15`)));
  const datasets = PRIOS.map((p) => ({
    label: `${p} · ${PRIO_LABEL[p]}`,
    data: keys.map((k) => alerts.filter((a) => a.priorite === p && a.date_publication && monthKey(a.date_publication) === k).length),
    backgroundColor: prioColor(p),
    borderRadius: 4,
    maxBarThickness: 34,
  }));
  if (bars) {
    bars.data.labels = labels;
    bars.data.datasets = datasets;
    bars.options.scales.x.grid.color = bars.options.scales.y.grid.color = cssVar("--grid");
    bars.update();
    return;
  }
  bars = new Chart(canvas, {
    type: "bar",
    data: { labels, datasets },
    options: {
      ...baseOptions(),
      scales: {
        x: { stacked: true, grid: { display: false, color: cssVar("--grid") } },
        y: { stacked: true, beginAtZero: true, ticks: { precision: 0 }, grid: { color: cssVar("--grid") } },
      },
      plugins: { legend: { position: "top", align: "end", labels: { boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 2 } } },
    },
  });
}

/** Au changement de thème clair/sombre, on recrée les graphiques avec les nouvelles couleurs. */
export function resetCharts() {
  donut?.destroy(); bars?.destroy();
  donut = bars = undefined;
}
