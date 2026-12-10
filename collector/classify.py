"""Catégorisation automatique (3 axes / 4 thèmes) et calcul de priorité.

Méthode volontairement simple et explicable (utile en soutenance) :
chaque mot-clé a un poids ; le thème qui obtient le score le plus élevé
l'emporte, à condition d'atteindre MIN_SCORE.
"""
from __future__ import annotations

import re
import unicodedata

THEMES = ("RGPD/Cloud", "Docker", "Kubernetes", "IAM")

# Préfixe des identifiants de fiche (ex. K8S-2026-004)
ID_PREFIX = {"RGPD/Cloud": "RGPD", "Docker": "DOCKER", "Kubernetes": "K8S", "IAM": "IAM"}

# (motif regex sans accents, en minuscules) -> poids
KEYWORDS: dict[str, dict[str, int]] = {
    "Kubernetes": {
        r"kubernetes": 3, r"\bk8s\b": 3, r"kubelet": 3, r"kubectl": 3,
        r"kube-?apiserver": 3, r"ingress-?nginx": 3, r"\bingress\b": 2,
        r"\bhelm\b": 2, r"\betcd\b": 2, r"openshift": 3, r"rancher": 2,
        r"\b(eks|aks|gke)\b": 2, r"\bpods?\b": 1, r"\brbac\b": 1,
        r"csi driver": 2, r"admission controller": 2,
    },
    "Docker": {
        r"docker": 3, r"\bmoby\b": 3, r"containerd": 2, r"\brunc\b": 3,
        r"buildkit": 3, r"dockerfile": 3, r"podman": 2,
        r"conteneurs?": 2, r"containers?": 1, r"images? de conteneur": 2,
        r"container images?": 2, r"registre d.images": 2, r"registry": 1,
    },
    "IAM": {
        r"\biam\b": 3, r"\bmfa\b": 3, r"multi-?facteurs?": 3, r"multifactor": 3,
        r"double authentification": 3, r"\b2fa\b": 3, r"\bsso\b": 3,
        r"\bsaml\b": 3, r"\boauth": 3, r"openid|\boidc\b": 3,
        r"active directory": 3, r"entra id": 3, r"azure ad": 3, r"\bldap\b": 2,
        r"kerberos": 2, r"keycloak": 3, r"\bokta\b": 3,
        r"comptes? de service": 3, r"service accounts?": 3,
        r"comptes? a privileges": 3, r"privileged access": 3, r"\bpam\b": 2,
        r"moindre privilege": 3, r"least privilege": 3, r"recyf": 3,
        r"identites?|identity": 2, r"controle d.acces|access control": 2,
        r"habilitations?": 2, r"mots? de passe|passwords?": 1,
        r"authentification|authentication": 1, r"jetons?|tokens?": 1,
    },
    "RGPD/Cloud": {
        r"\brgpd\b": 3, r"\bgdpr\b": 3, r"donnees personnelles": 3,
        r"donnees a caractere personnel": 3, r"personal data": 3,
        r"violation de donnees": 3, r"fuite de donnees": 3, r"data breach": 3,
        r"\bcnil\b": 1, r"\bcloud\b": 2, r"infonuagique": 2, r"secnumcloud": 3, r"\bhds\b": 2,
        r"hebergeurs?": 1, r"\baws\b|amazon web services": 2,
        r"\bazure\b": 2, r"google cloud|\bgcp\b": 2, r"chiffrement|encryption": 1,
        r"reversibilite": 3, r"\bpca\b|\bpra\b": 2, r"continuite d.activite": 2,
        r"sauvegardes?|backups?": 1, r"sous-traitants?": 2,
        r"transferts? de donnees": 3, r"cartographie des donnees": 3,
        r"sanctions?": 1, r"bases? de donnees": 1, r"vie privee|privacy": 2,
    },
}

MIN_SCORE = 2

P1_PATTERNS = [
    r"activement exploitee", r"exploitation active", r"actively exploited",
    r"\bcritique\b", r"\bcritical\b", r"cvss[^0-9]{0,15}(9\.\d|10(\.0)?)\b",
    r"execution de code arbitraire a distance", r"remote code execution",
    r"\brce\b", r"zero-?day|0-day",
]
P2_PATTERNS = [
    r"cve-\d{4}-\d{4,7}", r"vulnerabilit", r"\bhigh\b", r"\beleve\b",
    r"contournement", r"bypass", r"injection", r"elevation de privileges",
    r"privilege escalation", r"fuite|leak", r"violation",
]

PRIORITY_ORDER = {"P1": 1, "P2": 2, "P3": 3}


def normalize(text: str) -> str:
    """Minuscules + suppression des accents (pour des regex simples)."""
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c))
    return text.lower()


def classify(text: str, default_theme: str | None = None) -> tuple[str | None, list[str], dict[str, int]]:
    """Retourne (thème, tags, scores). thème=None si hors périmètre."""
    norm = normalize(text)
    scores: dict[str, int] = {}
    tags: list[str] = []
    for theme, patterns in KEYWORDS.items():
        score = 0
        for pattern, weight in patterns.items():
            match = re.search(pattern, norm)
            if match:
                score += weight
                tag = match.group(0).strip()
                if weight >= 2 and tag not in tags:
                    tags.append(tag)
        if theme == default_theme:
            score += 3  # bonus : le flux est dédié à ce thème (Docker, Kubernetes)
        scores[theme] = score
    best = max(scores, key=lambda t: scores[t])
    if scores[best] >= MIN_SCORE:
        return best, tags[:8], scores
    return default_theme, tags[:8], scores


def extract_cvss(text: str) -> float | None:
    norm = normalize(text)
    # "(6.5)" en priorité, puis "score 9.8" / "CVSS 9.8" (mais pas "CVSS:3.1/" = version)
    m = (re.search(r"\((\d{1,2}\.\d)\)", norm)
         or re.search(r"(?:score|cvss)(?:\s*v?[234](?:\.\d)?)?[^0-9/]{0,12}(\d{1,2}\.\d)(?![\d/])", norm))
    if m:
        try:
            value = float(m.group(1))
            return value if 0 <= value <= 10 else None
        except ValueError:
            return None
    return None


def priority(text: str, base: str = "P3", cvss: float | None = None) -> str:
    norm = normalize(text)
    computed = "P3"
    if cvss is not None and cvss >= 9.0:
        computed = "P1"
    elif any(re.search(p, norm) for p in P1_PATTERNS):
        computed = "P1"
    elif (cvss is not None and cvss >= 7.0) or any(re.search(p, norm) for p in P2_PATTERNS):
        computed = "P2"
    # On garde la plus urgente des deux (base de la source ou calcul)
    return min(computed, base, key=lambda p: PRIORITY_ORDER[p])


# ---------------------------------------------------------------------------
# Pré-remplissage de l'analyse (texte générique à relire, marqué "auto")
# ---------------------------------------------------------------------------
RISK = {
    "Kubernetes": "Compromission possible du cluster : accès à l'API, aux secrets ou aux charges de travail via le composant concerné.",
    "Docker": "Exposition de l'hôte ou des conteneurs : évasion de conteneur, image ou outil de build vulnérable, fuite de secrets.",
    "IAM": "Usurpation d'identité ou élévation de privilèges : contournement d'authentification, comptes ou jetons exposés.",
    "RGPD/Cloud": "Atteinte à la confidentialité des données personnelles ou à la disponibilité des services cloud ; non-conformité réglementaire.",
}
IMPACT = {
    "P1": "Élevé : interruption ou fuite de données probable si le composant est exposé ; obligation éventuelle de notification CNIL (72 h).",
    "P2": "Modéré : impact limité au périmètre concerné, à corriger dans le cycle de maintenance planifié.",
    "P3": "Faible : information de contexte ou recommandation, à intégrer à la politique de sécurité.",
}
ACTION = {
    ("Kubernetes", "P1"): "Inventorier les clusters et versions touchés (kubectl version, helm list), appliquer le correctif sous 24-72 h, restreindre l'accès à l'API en attendant.",
    ("Docker", "P1"): "Identifier les hôtes et images concernés, mettre à jour Docker Engine/Desktop, reconstruire et rescanner les images (Trivy, Docker Scout).",
    ("IAM", "P1"): "Vérifier les journaux d'authentification, révoquer les sessions et jetons suspects, imposer la MFA sur les comptes à privilèges.",
    ("RGPD/Cloud", "P1"): "Évaluer l'exposition des données personnelles, prévenir le DPO, préparer une éventuelle notification à la CNIL sous 72 h.",
}
DEFAULT_ACTION = {
    "P1": "Évaluer l'exposition immédiatement et appliquer le correctif ou la mesure de contournement.",
    "P2": "Planifier la correction dans le prochain cycle de mise à jour et vérifier les versions déployées.",
    "P3": "Lire la publication, l'archiver et mettre à jour la documentation ou la politique interne si nécessaire.",
}


def prefill_analysis(theme: str, prio: str) -> dict[str, str]:
    return {
        "analyse_risque": RISK.get(theme, "À analyser."),
        "impact": IMPACT[prio],
        "action": ACTION.get((theme, prio), DEFAULT_ACTION[prio]),
    }
