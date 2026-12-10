// Utilitaires partagés (formatage, couleurs, sécurité HTML)

export const CONFIG = {
  // À adapter : utilisé pour le bouton « Modifier le suivi » de chaque fiche.
  repo: "MounouDieuconsole/veille-cyber",
  branch: "main",
};

export const THEMES = ["RGPD/Cloud", "Docker", "Kubernetes", "IAM"];
export const PRIOS = ["P1", "P2", "P3"];
export const STATUTS = ["À vérifier", "À traiter", "En cours", "Traité", "Non applicable"];
export const THEME_VAR = { "RGPD/Cloud": "--th-rgpd", Docker: "--th-docker", Kubernetes: "--th-k8s", IAM: "--th-iam" };
export const PRIO_VAR = { P1: "--p1", P2: "--p2", P3: "--p3" };
export const PRIO_LABEL = { P1: "Critique", P2: "Planifié", P3: "Surveillance" };

export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
export const themeColor = (t) => cssVar(THEME_VAR[t] || "--accent");
export const prioColor = (p) => cssVar(PRIO_VAR[p] || "--p3");

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** Toujours échapper le texte venant des flux avant de l'insérer dans le DOM. */
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
/** N'accepte que les liens http(s) (protège contre javascript:…). */
export const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "#");

const dateFmt = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric" });
const dateTimeFmt = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" });
const monthFmt = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" });
const rtf = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });

export const fmtDate = (iso) => (iso ? dateFmt.format(new Date(iso)) : "—");
export const fmtDateTime = (iso) => (iso ? dateTimeFmt.format(new Date(iso)) : "—");
export const isoDay = (iso) => (iso ? iso.slice(0, 10) : "—");
export const monthKey = (iso) => iso.slice(0, 7);
export const monthLabel = (key) => monthFmt.format(new Date(`${key}-01T12:00:00Z`));

export function relTime(iso) {
  if (!iso) return "—";
  const diff = (new Date(iso) - Date.now()) / 1000;
  const steps = [[60, "second"], [3600, "minute"], [86400, "hour"], [604800, "day"], [2629800, "week"], [31557600, "month"], [Infinity, "year"]];
  const div = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2629800, year: 31557600 };
  for (const [limit, unit] of steps) {
    if (Math.abs(diff) < limit) return rtf.format(Math.round(diff / div[unit]), unit);
  }
  return fmtDate(iso);
}

export function download(filename, content, type = "text/markdown;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* navigation privée */ } },
};
