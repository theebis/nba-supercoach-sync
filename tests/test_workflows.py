"""GitHub Actions workflow files must parse and have the expected shape (a broken one silently stops data syncs)."""
import glob
import os

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load(path):
    with open(path, encoding="utf-8") as f:
        doc = yaml.safe_load(f)
    # YAML 1.1 reads the bare key `on` as True
    if True in doc and "on" not in doc:
        doc["on"] = doc.pop(True)
    return doc


def test_every_workflow_parses_with_triggers_and_jobs():
    files = glob.glob(os.path.join(ROOT, ".github", "workflows", "*.yml"))
    assert files
    for path in files:
        doc = load(path)
        name = os.path.basename(path)
        assert isinstance(doc.get("on"), dict), f"{name}: 'on' must be a mapping of triggers"
        assert isinstance(doc.get("jobs"), dict) and doc["jobs"], f"{name}: no jobs"
        assert "name" in doc, f"{name}: missing name"


def test_data_sync_schedule_and_concurrency():
    doc = load(os.path.join(ROOT, ".github", "workflows", "weekly-sync.yml"))
    on = doc["on"]
    crons = [c["cron"] for c in on["schedule"]]
    assert len(crons) >= 8, "expected the 8-a-day refresh schedule"
    assert "workflow_dispatch" in on and "push" in on
    assert doc["concurrency"]["group"] == "data-sync"


def test_supercoach_read_only_at_the_weekly_rollover():
    """Owner, 2 Dec 2026: SuperCoach is contacted only at the weekly rollover (Monday hourly checks while it's due,
    plus 2 AM Tuesday); every other sync is ESPN-only."""
    path = os.path.join(ROOT, ".github", "workflows", "weekly-sync.yml")
    doc = load(path)
    crons = [c["cron"] for c in doc["on"]["schedule"]]
    for c in ("30 7 * * *", "30 11 * * *", "0 4-12 * * 1"):
        assert c in crons
    text = open(path, encoding="utf-8").read()
    assert '"0 15 * * 1")' in text
    assert "python scripts/rollover_due.py --not-in-progress" in text
    assert "python scripts/rollover_due.py" in text
    assert 'github.event_name }}" = "push" ]; then echo "args=--espn-only"' in text  # code pushes never read SuperCoach
    assert '"30 7 * * *"|' not in text  # the evening syncs no longer read SuperCoach
    assert "--espn-only" in text


def test_data_sync_commits_everything_the_scraper_writes():
    """The scraper also refits model/projection_params.json when a round finishes. If that file isn't staged,
    'git pull --rebase' refuses ("You have unstaged changes") and the new round never publishes (30 Nov, Round 7)."""
    text = open(os.path.join(ROOT, ".github", "workflows", "weekly-sync.yml"), encoding="utf-8").read()
    add = next(line for line in text.splitlines() if "git add supercoach_data.json" in line)
    for path in ("supercoach_data.json", "history/", "model/"):
        assert path in add
    assert "git pull --rebase --autostash" in text


def test_publish_safety_net_runs_even_when_the_save_fails():
    doc = load(os.path.join(ROOT, ".github", "workflows", "weekly-sync.yml"))
    steps = next(iter(doc["jobs"].values()))["steps"]
    net = next(s for s in steps if "check_rollover.py" in s.get("run", ""))
    assert net["if"].startswith("always()")
    assert net["env"]["CHECK_PUBLISHED"] == "1"
