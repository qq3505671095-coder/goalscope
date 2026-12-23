"""Polite, resumable downloader for StatsBomb open data."""

from __future__ import annotations

import json
import os
import random
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from .config import DATA_RAW, load_config

BASE = "https://raw.githubusercontent.com/statsbomb/open-data/master/data"
UA = "GoalScope/0.1 (+https://github.com/qq3505671095-coder/goalscope; open-data research)"


def fetch_bytes(url: str, retries: int = 5, timeout: int = 120) -> bytes:
    last_error = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read()
            if not data:
                raise ValueError("empty response")
            return data
        except Exception as exc:  # network errors, incomplete reads, 5xx
            last_error = exc
            time.sleep(1.5 * (attempt + 1) + random.random())
    raise last_error


def valid_json_file(path: Path) -> bool:
    if not path.exists() or path.stat().st_size == 0:
        return False
    try:
        with open(path, "r", encoding="utf-8") as fh:
            json.load(fh)
        return True
    except Exception:
        return False


def ensure_json(url: str, dest: Path) -> str:
    if dest.exists() and dest.stat().st_size > 40:
        try:
            json.loads(dest.read_text(encoding="utf-8"))
            return "cached"
        except Exception:
            pass
    dest.parent.mkdir(parents=True, exist_ok=True)
    data = fetch_bytes(url)
    json.loads(data.decode("utf-8"))
    tmp = dest.with_suffix(dest.suffix + f".{os.getpid()}.part")
    tmp.write_bytes(data)
    os.replace(tmp, dest)
    return "downloaded"


def match_meta(comp: dict, matches: list) -> list:
    rows = []
    for m in matches:
        rows.append(
            {
                "match_id": m["match_id"],
                "competition_key": comp["key"],
                "competition": comp["name"],
                "short_name": comp["short_name"],
                "season": comp["season_id"],
                "match_date": m.get("match_date"),
                "kick_off": m.get("kick_off"),
                "stage": (m.get("competition_stage") or {}).get("name"),
                "home_team": m["home_team"]["home_team_name"],
                "home_team_id": m["home_team"]["home_team_id"],
                "away_team": m["away_team"]["away_team_name"],
                "away_team_id": m["away_team"]["away_team_id"],
                "home_score": m.get("home_score"),
                "away_score": m.get("away_score"),
                "stadium": (m.get("stadium") or {}).get("name"),
            }
        )
    return rows


def _task(url: str, dest: Path):
    try:
        state = ensure_json(url, dest)
        return dest.name, state, None
    except Exception as exc:
        return dest.name, "failed", repr(exc)[:200]


def download_all(only: str | None = None, workers: int = 4, skip_360: bool = False, dry_run: bool = False) -> int:
    config = load_config()
    comps = [c for c in config["competitions"] if not only or c["key"] == only]
    if not comps:
        raise SystemExit(f"unknown competition key: {only}")

    tasks = []
    index = {"competitions": [], "downloaded_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    for comp in comps:
        mpath = DATA_RAW / "matches" / f"{comp['competition_id']}_{comp['season_id']}.json"
        url = f"{BASE}/matches/{comp['competition_id']}/{comp['season_id']}.json"
        if dry_run:
            print(("cached" if valid_json_file(mpath) else "missing"), mpath.relative_to(DATA_RAW.parent.parent))
            continue
        state = ensure_json(url, mpath)
        matches = json.loads(mpath.read_text(encoding="utf-8"))
        rows = match_meta(comp, matches)
        index["competitions"].append(
            {
                "key": comp["key"],
                "name": comp["name"],
                "matches": len(rows),
                "with_360": comp["with_360"] and not skip_360,
                "match_ids": [r["match_id"] for r in rows],
            }
        )
        for m in matches:
            mid = m["match_id"]
            tasks.append((f"{BASE}/events/{mid}.json", DATA_RAW / "events" / f"{mid}.json"))
            tasks.append((f"{BASE}/lineups/{mid}.json", DATA_RAW / "lineups" / f"{mid}.json"))
        print(f"{comp['name']}: {len(rows)} matches, metadata {state}")

    if dry_run:
        for label, sub in (("events", "events"), ("lineups", "lineups")):
            d = DATA_RAW / sub
            n = len(list(d.glob("*.json"))) if d.exists() else 0
            print(f"{label}: {n} files cached")
        return 0

    started = time.time()
    done = 0
    failed = []
    states = {"downloaded": 0, "cached": 0}
    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futures = [pool.submit(_task, url, dest) for url, dest in tasks]
        for fut in as_completed(futures):
            name, state, err = fut.result()
            done += 1
            if state in states:
                states[state] += 1
            if state == "failed":
                failed.append((name, err))
            if done % 25 == 0 or done == len(tasks):
                elapsed = time.time() - started
                print(f"[{done}/{len(tasks)}] downloaded={states['downloaded']} cached={states['cached']} failed={len(failed)} elapsed={elapsed:.0f}s")

    (DATA_RAW / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=2), encoding="utf-8")
    if failed:
        print("failures:")
        for name, err in failed[:10]:
            print(" ", name, err)
        return 1
    print("done", states)
    return 0
