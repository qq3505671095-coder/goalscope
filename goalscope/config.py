import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_RAW = ROOT / "data" / "raw"
DATA_PROCESSED = ROOT / "data" / "processed"
DOCS = ROOT / "docs"
REPORTS = ROOT / "reports"
SQL = ROOT / "sql"


def load_config():
    with open(ROOT / "config.json", "r", encoding="utf-8") as fh:
        return json.load(fh)


def competition_by_key(key):
    for comp in load_config()["competitions"]:
        if comp["key"] == key:
            return comp
    raise KeyError(key)

