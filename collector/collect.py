#!/usr/bin/env python3
"""Collecteur de veille cybersécurité.

Lit les flux officiels déclarés dans sources.yaml, normalise chaque entrée
en "fiche de veille", dédoublonne, catégorise, attribue une priorité,
fusionne avec les fiches existantes puis écrit :
  site/data/alerts.json  (les fiches)
  site/data/meta.json    (date de synchro, état des sources, compteurs)

Usage :
  python collector/collect.py              # collecte réelle
  python collector/collect.py --offline    # utilise collector/fixtures/ (démo, tests)
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

import feedparser
import requests
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent))
from classify import ID_PREFIX, classify, extract_cvss, prefill_analysis, priority  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
COLLECTOR = ROOT / "collector"
DATA_DIR = ROOT / "site" / "data"
USER_AGENT = "VeilleCyberBot/1.0 (+https://github.com/; projet pédagogique de veille)"
CVE_RE = re.compile(r"CVE-\d{4}-\d{4,7}", re.I)
STATUTS = ("À vérifier", "À traiter", "En cours", "Traité", "Non applicable")
NOW = datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# Utilitaires
# ---------------------------------------------------------------------------
def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def strip_html(text: str, limit: int = 700) -> str:
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", text or "", flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = html.unescape(html.unescape(text))  # certains flux sont doublement échappés
    text = re.sub(r"\s+", " ", text).strip()
    return text if len(text) <= limit else text[: limit - 1].rsplit(" ", 1)[0] + "…"


def canonical_url(url: str) -> str:
    """Supprime les paramètres de tracking pour fiabiliser le dédoublonnage."""
    parts = urlsplit((url or "").strip())
    query = [(k, v) for k, v in parse_qsl(parts.query) if not k.lower().startswith(("utm_", "xtor"))]
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/") or "/", urlencode(query), parts.fragment))


def norm_title(title: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (title or "").lower()).strip()


def uid_for(url: str, title: str) -> str:
    key = canonical_url(url) if url else norm_title(title)
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:16]


def parse_date(value) -> datetime | None:
    if not value:
        return None
    if isinstance(value, time.struct_time):
        return datetime(*value[:6], tzinfo=timezone.utc)
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).astimezone(timezone.utc)
    except ValueError:
        return None


# ---------------------------------------------------------------------------
# Lecture des flux
# ---------------------------------------------------------------------------
def fetch(source: dict, offline: bool) -> bytes | None:
    if offline:
        if not source.get("fixture"):
            return None
        return (COLLECTOR / "fixtures" / source["fixture"]).read_bytes()
    last_error = None
    for attempt in range(3):
        try:
            resp = requests.get(source["url"], headers={"User-Agent": USER_AGENT}, timeout=25)
            resp.raise_for_status()
            return resp.content
        except requests.RequestException as exc:  # réseau, 4xx/5xx
            last_error = exc
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"échec après 3 tentatives : {last_error}")


def parse_entries(source: dict, raw: bytes) -> list[dict]:
    """Retourne une liste d'entrées brutes homogènes."""
    entries = []
    if source["format"] == "jsonfeed":
        feed = json.loads(raw)
        for item in feed.get("items", []):
            entries.append({
                "title": f"{item.get('id', '')} – {item.get('summary', '')}".strip(" –"),
                "link": item.get("url") or item.get("external_url") or "",
                "summary": item.get("content_text", ""),
                "published": parse_date(item.get("date_published")),
                "updated": parse_date(item.get("date_modified")),
            })
        return entries

    feed = feedparser.parse(raw)
    if feed.bozo and not feed.entries:
        raise RuntimeError(f"flux illisible : {feed.bozo_exception}")
    for e in feed.entries:
        content = ""
        if e.get("content"):
            content = " ".join(c.get("value", "") for c in e.content)
        entries.append({
            "title": e.get("title", "").strip(),
            "link": e.get("link", ""),
            "summary": e.get("summary", "") or content,
            "published": parse_date(e.get("published_parsed") or e.get("updated_parsed")),
            "updated": parse_date(e.get("updated_parsed")),
        })
    return entries


# ---------------------------------------------------------------------------
# Construction des fiches
# ---------------------------------------------------------------------------
def build_record(entry: dict, source: dict) -> dict | None:
    title = strip_html(entry["title"], 220)
    summary = strip_html(entry["summary"])
    text = f"{title}\n{summary}"
    theme, tags, _ = classify(text, source.get("default_theme"))
    if theme is None and source.get("require_match", True):
        return None  # hors des 3 axes : ignoré
    theme = theme or "RGPD/Cloud"
    cves = sorted({c.upper() for c in CVE_RE.findall(text)})
    cvss = extract_cvss(entry["summary"])
    prio = priority(text, source.get("base_priority", "P3"), cvss)
    published = entry["published"]
    record = {
        "uid": uid_for(entry["link"], title),
        "titre": title,
        "date_publication": iso(published) if published else None,
        "date_maj": iso(entry["updated"]) if entry.get("updated") and entry["updated"] != published else None,
        "date_collecte": iso(NOW),
        "date_estimee": published is None,  # True = pas de date dans le flux
        "theme": theme,
        "tags": tags,
        "source_id": source["id"],
        "source": source["name"],
        "organisme": source["org"],
        "pays": source["country"],
        "lieu": source["location"],
        "lat": source["lat"],
        "lon": source["lon"],
        "url": entry["link"],
        "resume": summary,
        "resume_auto": False,
        "priorite": prio,
        "cves": cves,
        "cvss": cvss,
        "statut": "À vérifier",
        "analyse_auto": True,
    }
    record.update(prefill_analysis(theme, prio))
    return record


def next_id(theme: str, date_str: str | None, used: set[str]) -> str:
    year = (date_str or iso(NOW))[:4]
    prefix = f"{ID_PREFIX[theme]}-{year}-"
    numbers = [int(i.rsplit("-", 1)[1]) for i in used if i.startswith(prefix)]
    new_id = f"{prefix}{(max(numbers) + 1 if numbers else 1):03d}"
    used.add(new_id)
    return new_id


# ---------------------------------------------------------------------------
# Résumé automatique optionnel (API compatible OpenAI : Mistral, Groq, OpenAI…)
# Activé seulement si les secrets LLM_API_URL, LLM_API_KEY, LLM_MODEL existent.
# ---------------------------------------------------------------------------
def llm_summary(record: dict) -> str | None:
    url, key, model = (os.getenv(k) for k in ("LLM_API_URL", "LLM_API_KEY", "LLM_MODEL"))
    if not (url and key and model):
        return None
    prompt = (
        "Résume en 2 phrases factuelles, en français, pour une fiche de veille cybersécurité. "
        "Pas d'opinion, cite les produits et versions touchés si présents.\n\n"
        f"Titre : {record['titre']}\nTexte : {record['resume'][:3000]}"
    )
    try:
        resp = requests.post(
            url,
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            json={"model": model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.2, "max_tokens": 180},
            timeout=40,
        )
        resp.raise_for_status()
        return resp.json()["choices"][0]["message"]["content"].strip()
    except Exception as exc:  # le résumé IA ne doit jamais bloquer la collecte
        print(f"  ! résumé IA ignoré : {exc}")
        return None


# ---------------------------------------------------------------------------
# Programme principal
# ---------------------------------------------------------------------------
def load_json(path: Path, default):
    return json.loads(path.read_text("utf-8")) if path.exists() else default


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--offline", action="store_true", help="lire collector/fixtures au lieu d'Internet (démo)")
    parser.add_argument("--max-age-days", type=int, default=730, help="durée de conservation des fiches closes")
    parser.add_argument("--llm-max", type=int, default=15, help="nombre max de résumés IA par exécution")
    args = parser.parse_args()

    config = yaml.safe_load((COLLECTOR / "sources.yaml").read_text("utf-8"))
    overrides_path = COLLECTOR / "overrides.yaml"
    overrides = (yaml.safe_load(overrides_path.read_text("utf-8")) or {}) if overrides_path.exists() else {}
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    alerts_path, meta_path = DATA_DIR / "alerts.json", DATA_DIR / "meta.json"

    existing: list[dict] = load_json(alerts_path, [])
    if not args.offline:
        existing = [a for a in existing if not a.get("demo")]  # la vraie collecte remplace la démo
    by_uid = {a["uid"]: a for a in existing}
    titles = {(norm_title(a["titre"])) for a in existing}
    used_ids = {a["id"] for a in existing}

    sources_status, new_count, updated_count, llm_used = [], 0, 0, 0
    for source in config["sources"]:
        status = {"id": source["id"], "name": source["name"], "ok": True, "entries": 0, "kept": 0, "error": None}
        try:
            raw = fetch(source, args.offline)
            entries = parse_entries(source, raw) if raw else []
        except Exception as exc:
            status.update(ok=False, error=str(exc)[:300])
            sources_status.append(status)
            print(f"✗ {source['id']}: {exc}")
            continue
        status["entries"] = len(entries)
        for entry in entries:
            record = build_record(entry, source)
            if not record:
                continue
            status["kept"] += 1
            old = by_uid.get(record["uid"])
            if old:  # déjà connue : on met à jour le contenu, on garde le suivi humain
                changed = any(old.get(k) != record[k] for k in ("titre", "resume", "date_maj"))
                if changed:
                    for k in ("titre", "resume", "date_maj", "cves", "cvss", "tags"):
                        old[k] = record[k]
                    updated_count += 1
                continue
            if norm_title(record["titre"]) in titles:  # même titre publié ailleurs
                continue
            if record["date_publication"] is None:
                record["date_publication"] = record["date_collecte"]
            record["id"] = next_id(record["theme"], record["date_publication"], used_ids)
            if args.offline:
                record["demo"] = True
            if llm_used < args.llm_max:
                summary = llm_summary(record)
                if summary:
                    record["resume"], record["resume_auto"] = summary, True
                    llm_used += 1
            by_uid[record["uid"]] = record
            titles.add(norm_title(record["titre"]))
            new_count += 1
            print(f"+ {record['id']} [{record['priorite']}] {record['titre'][:80]}")
        sources_status.append(status)
        print(f"✓ {source['id']}: {status['entries']} entrées, {status['kept']} dans le périmètre")

    # Corrections manuelles (statut, priorité, analyse…) depuis overrides.yaml
    by_id = {a["id"]: a for a in by_uid.values()}
    for alert_id, fields in (overrides or {}).items():
        if alert_id in by_id and isinstance(fields, dict):
            for key, value in fields.items():
                if key == "statut" and value not in STATUTS:
                    print(f"! statut inconnu pour {alert_id}: {value}")
                    continue
                by_id[alert_id][key] = value
            by_id[alert_id]["analyse_auto"] = False

    # Rétention : on supprime les fiches closes trop anciennes
    limit = NOW - timedelta(days=args.max_age_days)
    alerts = [
        a for a in by_uid.values()
        if a["statut"] in ("À traiter", "En cours") or (parse_date(a["date_publication"]) or NOW) >= limit
    ]
    alerts.sort(key=lambda a: (a["date_publication"] or "", a["id"]), reverse=True)

    alerts_json = json.dumps(alerts, ensure_ascii=False, indent=1)
    if not alerts_path.exists() or alerts_path.read_text("utf-8") != alerts_json:
        alerts_path.write_text(alerts_json, "utf-8")

    meta = {
        "last_sync": iso(NOW),
        "mode": "demo" if args.offline else "live",
        "total": len(alerts),
        "new_this_run": new_count,
        "updated_this_run": updated_count,
        "sources": sources_status,
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=1), "utf-8")

    print(f"\nTerminé : {new_count} nouvelle(s), {updated_count} mise(s) à jour, {len(alerts)} fiches au total.")
    if os.getenv("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as fh:
            fh.write(f"new_alerts={new_count}\n")
    failed = [s for s in sources_status if not s["ok"]]
    # Échec seulement si TOUTES les sources sont tombées (évite de publier un site vide)
    return 1 if failed and len(failed) == len(sources_status) else 0


if __name__ == "__main__":
    sys.exit(main())
