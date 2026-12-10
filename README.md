# Veille Cyber — site de veille cybersécurité automatisé

Tableau de bord statique de veille sur 3 axes : **RGPD & cloud**, **Docker & Kubernetes**, **IAM**.
Un workflow GitHub Actions collecte chaque jour les flux officiels (CERT-FR, CNIL, Docker,
Kubernetes, Centre canadien pour la cybersécurité), classe et priorise les alertes, puis republie
le site sur GitHub Pages. Coût : 0 €/mois.

## Démarrage rapide (local)

```bash
python -m venv .venv && source .venv/bin/activate      # Windows : .venv\Scripts\activate
pip install -r collector/requirements.txt pytest
python collector/collect.py --offline   # données de démo (dossier collector/fixtures)
python collector/collect.py             # vraie collecte (Internet requis)
python -m pytest collector/tests -q     # tests
cd site && python -m http.server 8000   # puis http://localhost:8000
```

## Mise en ligne

1. Créer un dépôt **public** `veille-cyber` sur GitHub et y pousser ce dossier.
2. *Settings → Pages → Build and deployment → Source* : **GitHub Actions**.
3. *Settings → Actions → General → Workflow permissions* : **Read and write permissions**.
4. Onglet *Actions → Veille automatique → Run workflow* pour la première collecte.
5. Le site est publié sur `https://<pseudo>.github.io/veille-cyber/`.
6. Dans `site/js/util.js`, remplacer `VOTRE-PSEUDO/veille-cyber` par votre dépôt.

## Arborescence

```
.github/workflows/veille.yml   CRON quotidien : collecte -> commit -> déploiement Pages
collector/collect.py           collecte, dédoublonnage, fiches, IDs, fusion, rétention
collector/classify.py          catégorisation par mots-clés + priorité P1/P2/P3
collector/sources.yaml         flux officiels + géolocalisation des émetteurs
collector/overrides.yaml       suivi manuel (statut, analyse) par identifiant
collector/fixtures/            flux d'exemple pour la démo et les tests
collector/tests/               tests pytest
site/index.html                tableau de bord (aucune étape de build)
site/css/style.css             thème sombre/clair, bento grid, impression PDF
site/js/app.js                 filtres, vues Cartes/Timeline/Tableau, fiche détaillée
site/js/map.js                 carte Leaflet + clustering + synchronisation filtres
site/js/charts.js              graphiques Chart.js
site/js/export.js              export Markdown / PDF
site/js/util.js                configuration et utilitaires
site/data/alerts.json          fiches générées (ne pas éditer à la main)
site/data/meta.json            date de synchro et état des sources
```

## Ajouter une source

Ajouter un bloc dans `collector/sources.yaml` (URL du flux, format `rss` ou `jsonfeed`,
lieu et coordonnées de l'émetteur, filtre `require_match`). Rien d'autre à modifier.

## Résumé IA (optionnel)

Créer les secrets de dépôt `LLM_API_URL`, `LLM_API_KEY`, `LLM_MODEL` (toute API compatible
OpenAI `/chat/completions`). Sans ces secrets, le résumé reste celui du flux officiel.
