"""This repository is public. Fail if personal details or private notes leak into it (see CLAUDE.md:
those belong in the private repo theebis/schoops-private, notes/PRIVATE_NOTES.md)."""
import os
import re
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SKIP = ("history/", "debug/", "data/", ".claude/skills/", "supercoach_data.json", "package-lock.json", "tests/test_privacy.py")
BANNED = [
    (re.compile(r"@(gmail|hotmail|outlook|yahoo|icloud|bigpond)\.", re.I), "a personal email address"),
    (re.compile(r"impersonation|bypass\w*\s+\w*\s*(403|firewall)", re.I), "scraping workaround wording"),
]
ALLOWED = ("Not affiliated with",)  # the site's own disclaimer


def tracked():
    out = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True).stdout.split()
    return [f for f in out if not f.startswith(SKIP) and not f.endswith((".png", ".jpg", ".webp", ".ico", ".woff2"))]


def test_public_files_hold_nothing_private():
    problems = []
    for f in tracked():
        try:
            text = open(os.path.join(ROOT, f), encoding="utf-8").read()
        except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
            continue
        for n, line in enumerate(text.splitlines(), 1):
            if any(a in line for a in ALLOWED):
                continue
            for rx, why in BANNED:
                if rx.search(line):
                    problems.append(f"{f}:{n}: {why}")
    assert not problems, "Move these to the private notes:\n" + "\n".join(problems[:20])


def test_commits_use_no_personal_email():
    out = subprocess.run(["git", "log", "-20", "--format=%ae%n%ce"], cwd=ROOT, capture_output=True, text=True).stdout
    bad = sorted({e for e in out.split() if re.search(r"@(gmail|hotmail|outlook|yahoo|icloud|bigpond)\.", e, re.I)})
    assert not bad, f"commits carry a personal email: {bad}. Use the GitHub no-reply address."
