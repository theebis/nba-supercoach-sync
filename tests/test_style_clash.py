"""No accidental style clashes between modules (1 Dec 2026: planner.js styled a class "pl", which live.js already used
for the box score's player column, and stacked every photo above its name). A class styled in one file and used in the
markup of another must be on the shared list below; mobile.js (the phone layer) restyles other modules on purpose."""
import glob
import os
import re
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHARED = {"sb-account", "chip-btn", "insp-close", "lc-empty-page", "pill-row", "sb-live-dot", "ta-empty", "ta-view"}
# edge.js ("Beat my opponent") draws its trade cards with the Trade Advisor's own card styles on purpose
SHARED |= {"ta-act", "ta-add", "ta-arrow", "ta-faces", "ta-hold", "ta-in", "ta-l", "ta-out", "ta-pname", "ta-pts", "ta-stat",
           "ta-sw", "ta-sw-meta", "ta-sw-names", "ta-sw-txt", "ta-swaps", "ta-this", "ta-v", "ta-why", "ta-why-l"}
# playerctx.js adds sections to the player page in the page's own section style
SHARED |= {"insp-section", "insp-section-title"}
SHARED_PREFIXES = ("sc-", "pos-", "neg-", "muted", "warn", "mono", "dim-", "primary", "ghost", "lc-import", "linklike",
                   "sr-only", "tip-", "micro-tag")


def test_no_accidental_style_clashes():
    files = [f for f in glob.glob(os.path.join(ROOT, "*.js")) if os.path.basename(f) not in ("sw.js", "pricing.js")]
    files.append(os.path.join(ROOT, "index.html"))
    src = {os.path.basename(f): open(f, encoding="utf-8").read() for f in files}
    defs, uses = defaultdict(set), defaultdict(set)
    for f, s in src.items():
        for m in re.finditer(r"(?m)^\s*\.([a-zA-Z][\w-]*)(?=[\s,{:.\[>+~])", s):
            defs[m.group(1)].add(f)
        for m in re.finditer(r'class="([^"$]*)', s):
            for c in m.group(1).split():
                uses[c].add(f)
    clashes = []
    for c, where in defs.items():
        others = uses.get(c, set()) - where - {"mobile.js"}
        if others and where != {"mobile.js"} and c not in SHARED and not c.startswith(SHARED_PREFIXES):
            clashes.append(f"{c}: styled in {sorted(where)}, used in {sorted(others)}")
    assert not clashes, "Style class used across modules (rename it, or add it to SHARED if intended):\n" + "\n".join(clashes)
