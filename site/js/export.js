// Export Markdown (téléchargement) et PDF (impression navigateur -> « Enregistrer en PDF »)
import { download, esc, fmtDate, fmtDateTime, isoDay, safeUrl } from "./util.js";

const line = (k, v) => `| ${k} | ${String(v ?? "—").replace(/\|/g, "\\|")} |`;

export function ficheMarkdown(a) {
  return [
    `# ${a.id} — ${a.titre}`,
    "",
    "| Champ | Valeur |",
    "| --- | --- |",
    line("Identifiant", `\`${a.id}\``),
    line("Thème", a.theme),
    line("Priorité", a.priorite),
    line("Statut", a.statut),
    line("Date de publication", `${isoDay(a.date_publication)}${a.date_estimee ? " (date de collecte, absente du flux)" : ""}`),
    line("Date de mise à jour", isoDay(a.date_maj)),
    line("Date de collecte", isoDay(a.date_collecte)),
    line("Organisme source", a.organisme),
    line("Localisation de la source", `${a.lieu} (${a.lat}, ${a.lon})`),
    line("URL primaire", a.url),
    line("CVE", a.cves?.length ? a.cves.join(", ") : "—"),
    line("Score CVSS", a.cvss ?? "—"),
    "",
    "## Résumé factuel",
    "",
    a.resume || "—",
    "",
    `## Analyse du risque${a.analyse_auto ? " *(pré-remplie automatiquement, à valider)*" : ""}`,
    "",
    a.analyse_risque || "—",
    "",
    "## Impact organisationnel",
    "",
    a.impact || "—",
    "",
    "## Action recommandée",
    "",
    a.action || "—",
    "",
  ].join("\n");
}

export function exportFiche(a) {
  download(`${a.id}.md`, ficheMarkdown(a));
}

export function exportSelection(alerts, description) {
  const today = new Date().toISOString().slice(0, 10);
  const md = [
    `# Rapport de veille cybersécurité — ${today}`,
    "",
    `Sélection : ${description} — ${alerts.length} fiche(s).`,
    "",
    "| ID | Date | Thème | Priorité | Statut | Titre |",
    "| --- | --- | --- | --- | --- | --- |",
    ...alerts.map((a) => `| \`${a.id}\` | ${isoDay(a.date_publication)} | ${a.theme} | ${a.priorite} | ${a.statut} | [${a.titre.replace(/\|/g, "\\|")}](${a.url}) |`),
    "",
    ...alerts.map((a) => ficheMarkdown(a).replace(/^# /, "## ").replace(/\n## /g, "\n### ")),
  ].join("\n");
  download(`veille-${today}.md`, md);
}

function ficheHtml(a) {
  return `<section class="fiche">
    <h2>${esc(a.id)} — ${esc(a.titre)}</h2>
    <dl class="kv">
      <dt>Thème / priorité</dt><dd>${esc(a.theme)} · ${esc(a.priorite)} · ${esc(a.statut)}</dd>
      <dt>Publication</dt><dd>${fmtDate(a.date_publication)} (collecte : ${fmtDateTime(a.date_collecte)})</dd>
      <dt>Source</dt><dd>${esc(a.organisme)} — ${esc(a.lieu)}</dd>
      <dt>URL</dt><dd>${esc(safeUrl(a.url))}</dd>
      <dt>CVE</dt><dd>${esc(a.cves?.join(", ") || "—")}</dd>
    </dl>
    <p><b>Résumé.</b> ${esc(a.resume)}</p>
    <p><b>Analyse du risque.</b> ${esc(a.analyse_risque)}</p>
    <p><b>Impact.</b> ${esc(a.impact)}</p>
    <p><b>Action recommandée.</b> ${esc(a.action)}</p>
  </section>`;
}

function printHtml(html) {
  const area = document.getElementById("print-area");
  area.innerHTML = html;
  window.print();
}

export function printFiche(a) {
  printHtml(`<h1>Fiche de veille ${esc(a.id)}</h1>${ficheHtml(a)}`);
}

export function printSelection(alerts, description) {
  const rows = alerts.map((a) => `<tr><td>${esc(a.id)}</td><td>${isoDay(a.date_publication)}</td><td>${esc(a.theme)}</td><td>${a.priorite}</td><td>${esc(a.statut)}</td><td>${esc(a.titre)}</td></tr>`).join("");
  printHtml(`<h1>Rapport de veille — ${new Date().toLocaleDateString("fr-FR")}</h1>
    <p>${esc(description)} — ${alerts.length} fiche(s)</p>
    <table><thead><tr><th>ID</th><th>Date</th><th>Thème</th><th>Prio.</th><th>Statut</th><th>Titre</th></tr></thead><tbody>${rows}</tbody></table>
    ${alerts.map(ficheHtml).join("")}`);
}
