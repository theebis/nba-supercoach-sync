"""This repository is public. Fail if personal details or private notes leak into it (see CLAUDE.md:
those belong in the private repo theebis/schoops-private, notes/PRIVATE_NOTES.md)."""
import os
import re
import subprocess
import warnings

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP = ("history/", "debug/", "data/", ".claude/skills/", "supercoach_data.json", "package-lock.json", "tests/test_privacy.py")
BANNED = [
    (re.compile(r"@(gmail|hotmail|outlook|yahoo|icloud|bigpond)\.", re.I), "a personal email address"),
    (re.compile(r"impersonation|bypass\w*\s+\w*\s*(403|firewall)", re.I), "scraping workaround wording"),
]
ALLOWED = ("Not affiliated with",)  # the site's own disclaimer


def extra_banned():
    """Private blocked terms (real names, data-owner notes) are supplied outside the public repo via
    PRIVACY_WORDS (CI secret, comma/newline separated) or local git-ignored .private/privacy_words.txt."""
    raw = os.environ.get("PRIVACY_WORDS", "")
    local_file = os.path.join(ROOT, ".private", "privacy_words.txt")
    if not raw and os.path.exists(local_file):
        raw = open(local_file, encoding="utf-8").read()
    words = [w.strip() for w in re.split(r"[\r\n,]+", raw) if w.strip() and not w.strip().startswith("#")]
    if not words:
        warnings.warn("PRIVACY_WORDS not configured (set env var or .private/privacy_words.txt); checking generic patterns only.", stacklevel=2)
        return []
    return [(re.compile(r"\b" + re.escape(w) + r"\b", re.I), "private term (from PRIVACY_WORDS)") for w in words]


def tracked():
    out = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True).stdout.split()
    return [f for f in out if not f.startswith(SKIP) and not f.endswith((".png", ".jpg", ".webp", ".ico", ".woff2"))]


def test_public_files_hold_nothing_private():
    rules = BANNED + extra_banned()
    problems = []
    for f in tracked():
        try:
            text = open(os.path.join(ROOT, f), encoding="utf-8").read()
        except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
            continue
        for n, line in enumerate(text.splitlines(), 1):
            if any(a in line for a in ALLOWED):
                continue
            for rx, why in rules:
                if rx.search(line):
                    problems.append(f"{f}:{n}: {why}")
    assert not problems, "Move these to the private notes:\n" + "\n".join(problems[:20])


def test_commits_use_no_personal_email():
    out = subprocess.run(["git", "log", "-20", "--format=%ae%n%ce"], cwd=ROOT, capture_output=True, text=True).stdout
    bad = sorted({e for e in out.split() if re.search(r"@(gmail|hotmail|outlook|yahoo|icloud|bigpond)\.", e, re.I)})
    assert not bad, f"commits carry a personal email: {bad}. Use the GitHub no-reply address."
