"""Official NBA injury reports (5 PM ET PDFs): download (cached in <data>/pdfs/) and read each player's status.
Shared by scripts/history/injury_rounds.py. Data dir: $SCHOOPS_HISTORY_DIR (default .private/lab/multi_season)."""
import os, re, time, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import HERE
import pypdf
from curl_cffi import requests

PDF_DIR = os.path.join(HERE, "pdfs")
URLS = ["https://ak-static.cms.nba.com/referee/injury/Injury-Report_{d}_05PM.pdf",
        "https://ak-static.cms.nba.com/referee/injury/Injury-Report_{d}_05_00PM.pdf"]
STATUSES = ["Available", "Probable", "Questionable", "Doubtful", "Out"]


def fetch(date):
    path = os.path.join(PDF_DIR, f"{date}.pdf")
    if os.path.exists(path) and os.path.getsize(path) > 1000:
        return path, "cached"
    for u in URLS:
        for attempt in range(2):
            try:
                r = requests.get(u.format(d=date), impersonate="chrome", timeout=40)
                if r.status_code == 200 and r.content[:4] == b"%PDF":
                    open(path, "wb").write(r.content); time.sleep(0.4); return path, "fetched"
                if r.status_code in (403, 404):
                    break
            except Exception:
                time.sleep(2)
        time.sleep(0.4)
    return None, "missing"


STATUS_RE = re.compile(r"\s{2,}(Available|Probable|Questionable|Doubtful|Out)(?=\s|$)(.*)$")


def parse(path):
    """-> list of (name 'First Last', status, reason-on-line). pypdf's layout mode keeps each player's
    'Last, First   Status   Reason' on one line (rows can come out of order; order isn't needed). The matchup / team
    columns can share the line: they sit 6+ spaces before the name (gaps inside a name or team are at most 4)."""
    out = []; seen = set()
    for page in pypdf.PdfReader(path).pages:
        for ln in page.extract_text(extraction_mode="layout").splitlines():
            m = STATUS_RE.search(ln)
            if not m:
                continue
            chunks = [c for c in re.split(r"\s{6,}", ln[:m.start()].strip()) if "," in c]
            if not chunks:
                continue
            last, first = chunks[-1].split(",", 1)
            last = " ".join(last.split()); first = " ".join(first.split())
            if not last or not first or re.search(r"\d", last + first):
                continue
            name = f"{first} {last}"; status = m.group(1); rest = " ".join(m.group(2).split())
            if (name, status) in seen:
                continue
            seen.add((name, status))
            out.append((name, status, rest))
    return out
