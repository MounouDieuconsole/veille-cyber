"""Tests unitaires : python -m pytest collector/tests -q"""
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from classify import classify, extract_cvss, priority  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]


def test_kubernetes_theme():
    theme, tags, _ = classify("Vulnérabilité dans le contrôleur ingress-nginx de Kubernetes")
    assert theme == "Kubernetes"
    assert "kubernetes" in tags


def test_docker_theme():
    assert classify("Évasion de conteneur via runc")[0] == "Docker"


def test_iam_theme():
    assert classify("Contournement de l'authentification multifacteur (MFA) dans Keycloak")[0] == "IAM"


def test_rgpd_theme_accents_ignored():
    assert classify("Violation de données personnelles chez un hébergeur cloud")[0] == "RGPD/Cloud"


def test_out_of_scope_returns_default():
    assert classify("Multiples vulnérabilités dans Mozilla Firefox")[0] is None
    assert classify("Mise à jour de sécurité", default_theme="Docker")[0] == "Docker"


def test_priority_rules():
    assert priority("Vulnérabilité activement exploitée") == "P1"
    assert priority("Correctif pour CVE-2026-1234") == "P2"
    assert priority("Guide de bonnes pratiques") == "P3"
    assert priority("Guide", base="P1") == "P1"
    assert priority("Problème", cvss=9.8) == "P1"


def test_cvss_extraction():
    assert extract_cvss("rated MEDIUM CVSS:3.1/AV:L/AC:L (6.5)") == 6.5
    assert extract_cvss("pas de score") is None


def test_offline_collect_is_idempotent(tmp_path):
    """Deux exécutions successives ne créent pas de doublons."""
    script = ROOT / "collector" / "collect.py"
    subprocess.run([sys.executable, str(script), "--offline"], check=True, capture_output=True)
    first = json.loads((ROOT / "site/data/alerts.json").read_text("utf-8"))
    subprocess.run([sys.executable, str(script), "--offline"], check=True, capture_output=True)
    second = json.loads((ROOT / "site/data/alerts.json").read_text("utf-8"))
    assert [a["id"] for a in first] == [a["id"] for a in second]
    ids = [a["id"] for a in second]
    assert len(ids) == len(set(ids))
    for alert in second:
        assert alert["priorite"] in ("P1", "P2", "P3")
        assert alert["theme"] in ("RGPD/Cloud", "Docker", "Kubernetes", "IAM")
        assert alert["statut"] == "À vérifier" or alert["statut"]
