"""Turn StatsBomb event JSON into analysis-ready shot, player and team datasets."""

from __future__ import annotations

import json
import math
from collections import defaultdict

import numpy as np
import pandas as pd

from .config import DATA_PROCESSED, DATA_RAW, load_config
from .features import freeze_features, parse_sb_time, shot_geometry


def _read_json(path):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def load_match_table():
    rows = []
    for comp in load_config()["competitions"]:
        path = DATA_RAW / "matches" / f"{comp['competition_id']}_{comp['season_id']}.json"
        for m in _read_json(path):
            score = m.get("score") or {}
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
    df = pd.DataFrame(rows)
    return df.sort_values(["competition_key", "match_date", "kick_off"]).reset_index(drop=True)


def position_group(position):
    if not position:
        return "Unknown"
    if position == "Goalkeeper":
        return "门将"
    if "Back" in position:
        return "后卫"
    if "Midfield" in position:
        return "中场"
    if any(word in position for word in ("Wing", "Forward", "Striker")):
        return "前锋"
    return "其他"


def _lineup_meta(lineup_doc):
    """player_id -> metadata from the match lineups (positions only, not minutes)."""
    out = {}
    for team in lineup_doc:
        for p in team.get("lineup", []):
            position = None
            stints = p.get("positions") or []
            if stints and stints[0].get("position"):
                position = stints[0]["position"]
            out[p["player_id"]] = {
                "position": position,
                "team_id": team["team_id"],
                "team": team["team_name"],
                "player": p["player_name"],
            }
    return out


def _minutes_from_events(events, lineup_doc, match_end):
    """Track on-pitch time through substitutions and red cards.

    StatsBomb's lineups `positions` list can contain non-chronological position
    changes (especially in extra time), so minutes are derived from events.
    """
    on_pitch = {}
    totals = defaultdict(float)
    for team in lineup_doc:
        tid = int(team["team_id"])
        for p in team.get("lineup", []):
            stints = p.get("positions") or []
            if any(s.get("start_reason") == "Starting XI" for s in stints) or any(s.get("from") == "00:00" for s in stints):
                on_pitch[(tid, int(p["player_id"]))] = 0.0

    for e in events:
        if e.get("period") == 5:
            continue
        etype = e["type"]["name"]
        team_id = int((e.get("team") or {}).get("id", 0))
        t = min(float(e.get("minute", 0)) + float(e.get("second", 0)) / 60.0, match_end)
        if etype == "Substitution":
            off = (e.get("player") or {}).get("id")
            repl = ((e.get("substitution") or {}).get("replacement") or {}).get("id")
            key_off = (team_id, int(off)) if off is not None else None
            if key_off and key_off in on_pitch:
                totals[key_off] += max(0.0, t - on_pitch.pop(key_off))
            if repl is not None:
                on_pitch[(team_id, int(repl))] = t
            continue
        card = ((e.get("foul_committed") or {}).get("card") or (e.get("bad_behaviour") or {}).get("card") or {})
        if etype in {"Foul Committed", "Bad Behaviour"} and (card.get("name") in {"Red Card", "Second Yellow"}):
            pid = (e.get("player") or {}).get("id")
            key = (team_id, int(pid)) if pid is not None else None
            if key and key in on_pitch:
                totals[key] += max(0.0, t - on_pitch.pop(key))
    for key, start in on_pitch.items():
        totals[key] += max(0.0, match_end - start)
    return totals


def _empty_player():
    return defaultdict(float)


def build_datasets():
    matches = load_match_table()
    config = load_config()
    comp_by_key = {c["key"]: c for c in config["competitions"]}

    players = {}  # (competition_key, team_id, player_id) -> defaultdict
    player_meta = {}
    team_match = {}  # (match_id, team_id) -> defaultdict
    team_match_meta = {}
    high_turnover_poss = defaultdict(set)  # (match_id, team_id) -> set(possession)
    shot_rows = []
    match_rows = []
    pm_dict = {}
    diagnostics = {"matches": 0, "events": 0, "freeze_shots": 0}

    for _, match in matches.iterrows():
        mid = int(match["match_id"])
        comp_key = match["competition_key"]
        events_path = DATA_RAW / "events" / f"{mid}.json"
        lineup_path = DATA_RAW / "lineups" / f"{mid}.json"
        if not events_path.exists() or not lineup_path.exists():
            continue
        events = _read_json(events_path)
        lineups = _read_json(lineup_path)
        diagnostics["matches"] += 1
        diagnostics["events"] += len(events)

        teams = {
            int(match["home_team_id"]): match["home_team"],
            int(match["away_team_id"]): match["away_team"],
        }
        for team_id, team_name in teams.items():
            team_match[(mid, team_id)] = defaultdict(float)
            team_match_meta[(mid, team_id)] = {"team": team_name, "opponent_id": None}
        team_match_meta[(mid, int(match["home_team_id"]))]["opponent_id"] = int(match["away_team_id"])
        team_match_meta[(mid, int(match["away_team_id"]))]["opponent_id"] = int(match["home_team_id"])

        match_end = max(
            (float(e.get("minute", 0)) + float(e.get("second", 0)) / 60.0 for e in events if e.get("period", 1) <= 4),
            default=90.0,
        )
        minutes_map = _minutes_from_events(events, lineups, match_end)
        lineup_meta = _lineup_meta(lineups)
        for (lineup_team_id, pid), minutes in minutes_map.items():
            if minutes <= 0:
                continue
            info = lineup_meta.get(pid, {"team_id": lineup_team_id, "team": teams.get(lineup_team_id, ""), "player": "", "position": None})
            key = (comp_key, int(lineup_team_id), int(pid))
            if key not in players:
                players[key] = _empty_player()
                player_meta[key] = {
                    "competition_key": comp_key,
                    "team_id": int(lineup_team_id),
                    "team": info["team"],
                    "player_id": int(pid),
                    "player": info["player"],
                    "position": info["position"],
                    "position_group": position_group(info["position"]),
                    "minutes": 0.0,
                    "matches": 0,
                }
            players[key]["minutes"] += minutes
            players[key]["matches"] += 1
            pm_key = (mid, int(lineup_team_id), int(pid))
            pm_rec = pm_dict.setdefault(
                pm_key,
                {
                    "match_id": mid,
                    "competition_key": comp_key,
                    "team_id": int(lineup_team_id),
                    "team": info["team"],
                    "player_id": int(pid),
                    "player": info["player"],
                    "position_group": position_group(info["position"]),
                    "minutes": 0.0,
                    "goals": 0.0,
                    "shots": 0.0,
                    "xg": 0.0,
                    "xa": 0.0,
                    "key_passes": 0.0,
                    "sca": 0.0,
                },
            )
            pm_rec["minutes"] += minutes

        def pstat(team_id, player_id, name=None):
            key = (comp_key, int(team_id), int(player_id))
            if key not in players:
                players[key] = _empty_player()
                player_meta[key] = {
                    "competition_key": comp_key,
                    "team_id": int(team_id),
                    "team": teams.get(int(team_id), ""),
                    "player_id": int(player_id),
                    "player": name or "",
                    "position": None,
                    "position_group": "Unknown",
                    "minutes": 0.0,
                    "matches": 0,
                }
            return players[key]

        assist_map = {}
        for e in events:
            if e["type"]["name"] == "Pass":
                assisted = (e.get("pass") or {}).get("assisted_shot_id")
                if assisted:
                    assist_map[assisted] = e

        by_possession = defaultdict(list)
        for e in events:
            if e.get("possession") is not None:
                by_possession[e["possession"]].append(e)

        def is_sca_action(ev):
            t = ev["type"]["name"]
            if t == "Pass":
                return (ev.get("pass") or {}).get("outcome") is None
            if t == "Dribble":
                return (ev.get("dribble") or {}).get("outcome") is None or (ev.get("dribble") or {}).get("outcome", {}).get("name") == "Complete"
            return t in {"Foul Won", "Shot"}

        for e in events:
            if e.get("period") == 5:
                continue
            etype = e["type"]["name"]
            team = e.get("team") or {}
            team_id = int(team.get("id", 0))
            possession_team = e.get("possession_team") or {}
            poss_id = int(possession_team.get("id", team_id))
            loc = e.get("location") or [None, None]
            x = loc[0] if loc and loc[0] is not None else None
            y = loc[1] if len(loc) > 1 else None

            if team_id in teams:
                tm = team_match[(mid, team_id)]
                tm["events"] += 1

            # Possession-based team counts (always in the possession team's attacking frame)
            if etype == "Pass" and team_id in teams:
                tm = team_match[(mid, team_id)]
                pdata = e.get("pass") or {}
                end = pdata.get("end_location")
                ex = end[0] if end else x
                tm["passes"] += 1
                if pdata.get("outcome") is None:
                    tm["passes_completed"] += 1
                    if ex is not None and x is not None and ex - x >= 10:
                        tm["progressive_passes"] += 1
                    if ex is not None and ex >= 80:
                        tm["final_third_passes"] += 1
                if x is not None and x <= 72 and poss_id == team_id:
                    # this pass was allowed in the passer's own defensive 60% -> opponent PPDA numerator
                    opp_id = team_match_meta[(mid, team_id)]["opponent_id"]
                    team_match[(mid, opp_id)]["ppda_passes"] += 1

            if etype == "Carry" and team_id in teams:
                cdata = e.get("carry") or {}
                end = cdata.get("end_location")
                ex = end[0] if end else x
                tm = team_match[(mid, team_id)]
                tm["carries"] += 1
                if ex is not None and x is not None and ex - x >= 10:
                    tm["progressive_carries"] += 1

            if etype == "Pressure" and team_id in teams:
                team_match[(mid, team_id)]["pressures"] += 1

            # Defensive actions happen while the opponent is in possession; coordinates are
            # still oriented to the possession team, so x <= 72 / x <= 40 mean the opponent's
            # defensive 60% / final 40 yards.
            if team_id in teams and poss_id != team_id:
                tm = team_match[(mid, team_id)]
                is_zone = x is not None and x <= 72
                is_high = x is not None and x <= 40
                is_tackle = etype == "Duel" and ((e.get("duel") or {}).get("type") or {}).get("name") == "Tackle"
                is_win = etype in {"Interception", "Ball Recovery"} or is_tackle
                if is_zone and (etype in {"Interception", "Foul Committed"} or is_tackle):
                    tm["ppda_actions"] += 1
                if is_high and is_win:
                    high_turnover_poss[(mid, team_id)].add(e.get("possession"))
                    tm["high_turnover_events"] += 1
                if etype == "Interception":
                    tm["interceptions"] += 1
                elif etype == "Ball Recovery":
                    tm["recoveries"] += 1
                elif etype == "Foul Committed":
                    tm["fouls_committed"] += 1

            if etype == "Shot":
                sdata = e.get("shot") or {}
                outcome = (sdata.get("outcome") or {}).get("name")
                is_goal = int(outcome == "Goal")
                xg = float(sdata.get("statsbomb_xg") or 0.0)
                sx, sy = loc[0], loc[1]
                dist, angle = shot_geometry(float(sx), float(sy))
                body = (sdata.get("body_part") or {}).get("name") or "Unknown"
                technique = (sdata.get("technique") or {}).get("name") or "Unknown"
                shot_type = (sdata.get("type") or {}).get("name") or "Unknown"
                play_pattern = (e.get("play_pattern") or {}).get("name") or "Unknown"
                ff = freeze_features(e)
                player = e.get("player") or {}
                position = (e.get("position") or {}).get("name")
                row = {
                    "match_id": mid,
                    "competition_key": comp_key,
                    "short_name": match["short_name"],
                    "match_date": match["match_date"],
                    "stage": match["stage"],
                    "home_team": match["home_team"],
                    "away_team": match["away_team"],
                    "event_id": e["id"],
                    "event_index": e["index"],
                    "period": e["period"],
                    "minute": e["minute"],
                    "second": e["second"],
                    "minute_float": float(e["minute"]) + float(e["second"]) / 60.0,
                    "team_id": team_id,
                    "team": team.get("name"),
                    "opponent_id": team_match_meta[(mid, team_id)]["opponent_id"],
                    "opponent": teams.get(team_match_meta[(mid, team_id)]["opponent_id"]),
                    "player_id": int(player.get("id", 0)),
                    "player": player.get("name"),
                    "position": position,
                    "x": float(sx),
                    "y": float(sy),
                    "end_x": (sdata.get("end_location") or [None])[0],
                    "end_y": (sdata.get("end_location") or [None, None])[1],
                    "distance": dist,
                    "angle_deg": angle,
                    "statsbomb_xg": xg,
                    "is_goal": is_goal,
                    "outcome": outcome,
                    "body_part": body,
                    "technique": technique,
                    "shot_type": shot_type,
                    "play_pattern": play_pattern,
                    "first_time": bool(sdata.get("first_time") or False),
                    "under_pressure": bool(e.get("under_pressure") or False),
                    "deflection": bool(sdata.get("deflection") or False),
                    "one_on_one": bool(sdata.get("one_on_one") or False),
                    "is_penalty": int(shot_type == "Penalty"),
                    "has_freeze": ff["has_freeze"],
                    "ff_n_players": ff["ff_n_players"],
                    "ff_n_opponents": ff["ff_n_opponents"],
                    "defenders_in_cone": ff["defenders_in_cone"],
                    "min_defender_dist": ff["min_defender_dist"],
                    "defenders_within_5m": ff["defenders_within_5m"],
                    "gk_dist_goal": ff["gk_dist_goal"],
                    "gk_off_line": ff["gk_off_line"],
                    "gk_y_dev": ff["gk_y_dev"],
                }
                shot_rows.append(row)
                tm = team_match[(mid, team_id)]
                tm["shots"] += 1
                tm["xg"] += xg
                tm["goals"] += is_goal
                if xg >= 0.3:
                    tm["big_chances"] += 1
                if not row["is_penalty"]:
                    tm["npxg"] += xg
                if ff["has_freeze"]:
                    diagnostics["freeze_shots"] += 1

                shooter = pstat(team_id, row["player_id"], row["player"])
                shooter["shots"] += 1
                shooter["xg"] += xg
                shooter["goals"] += is_goal
                if not row["is_penalty"]:
                    shooter["npxg"] += xg
                pm_shooter = pm_dict.get((mid, int(team_id), int(row["player_id"])))
                if pm_shooter is not None:
                    pm_shooter["shots"] += 1
                    pm_shooter["xg"] += xg
                    pm_shooter["goals"] += is_goal

                assister = assist_map.get(e["id"])
                if assister is not None:
                    ap = assister.get("player") or {}
                    astat = pstat(assister["team"]["id"], ap.get("id", 0), ap.get("name"))
                    astat["key_passes"] += 1
                    astat["xa"] += xg
                    if is_goal:
                        astat["xa_goals"] += xg
                    pm_assist = pm_dict.get((mid, int(assister["team"]["id"]), int(ap.get("id", 0))))
                    if pm_assist is not None:
                        pm_assist["key_passes"] += 1
                        pm_assist["xa"] += xg

                # Shot-creating actions: last two qualifying offensive actions in the same possession
                poss_events = by_possession.get(e.get("possession"), [])
                prior = [pe for pe in poss_events if pe["index"] < e["index"] and pe.get("period") == e.get("period") and is_sca_action(pe)]
                credited = set()
                for pe in prior[-2:]:
                    p = (pe.get("player") or {})
                    pid = p.get("id")
                    if pid is not None and pid not in credited:
                        credited.add(pid)
                        st = pstat(pe["team"]["id"], pid, p.get("name"))
                        st["sca"] += 1
                        if is_goal:
                            st["gca"] += 1
                        pm_sca = pm_dict.get((mid, int(pe["team"]["id"]), int(pid)))
                        if pm_sca is not None:
                            pm_sca["sca"] += 1

            if etype in {"Pass", "Carry", "Dribble", "Pressure", "Interception", "Ball Recovery", "Foul Won", "Duel"}:
                p = e.get("player") or {}
                pid = p.get("id")
                if pid is not None and team_id in teams:
                    st = pstat(team_id, pid, p.get("name"))
                    if etype == "Pass":
                        pdata = e.get("pass") or {}
                        end = pdata.get("end_location")
                        ex = end[0] if end else x
                        completed = pdata.get("outcome") is None
                        st["passes"] += 1
                        if completed:
                            st["passes_completed"] += 1
                            if ex is not None and x is not None and ex - x >= 10:
                                st["progressive_passes"] += 1
                            if ex is not None and ex >= 80:
                                st["final_third_passes"] += 1
                    elif etype == "Carry":
                        cdata = e.get("carry") or {}
                        end = cdata.get("end_location")
                        ex = end[0] if end else x
                        st["carries"] += 1
                        if ex is not None and x is not None and ex - x >= 10:
                            st["progressive_carries"] += 1
                    elif etype == "Dribble":
                        d = e.get("dribble") or {}
                        if (d.get("outcome") or {}).get("name") == "Complete" or d.get("outcome") is None:
                            st["dribbles_completed"] += 1
                    elif etype == "Pressure":
                        st["pressures"] += 1
                    elif etype == "Interception":
                        st["interceptions"] += 1
                    elif etype == "Ball Recovery":
                        st["ball_recoveries"] += 1
                    elif etype == "Foul Won":
                        st["fouls_won"] += 1
                    elif etype == "Duel" and ((e.get("duel") or {}).get("type") or {}).get("name") == "Tackle":
                        st["tackles"] += 1

        # Team-level match summary
        home_id, away_id = int(match["home_team_id"]), int(match["away_team_id"])
        ht, at = team_match[(mid, home_id)], team_match[(mid, away_id)]
        match_rows.append(
            {
                "match_id": mid,
                "competition_key": comp_key,
                "short_name": match["short_name"],
                "match_date": match["match_date"],
                "stage": match["stage"],
                "stadium": match["stadium"],
                "home_team": match["home_team"],
                "away_team": match["away_team"],
                "home_score": int(match["home_score"]),
                "away_score": int(match["away_score"]),
                "home_xg": round(ht.get("xg", 0.0), 4),
                "away_xg": round(at.get("xg", 0.0), 4),
                "home_shots": int(ht.get("shots", 0)),
                "away_shots": int(at.get("shots", 0)),
                "home_big_chances": int(ht.get("big_chances", 0)),
                "away_big_chances": int(at.get("big_chances", 0)),
            }
        )

    shots = pd.DataFrame(shot_rows).sort_values(["competition_key", "match_date", "match_id", "event_index"]).reset_index(drop=True)

    # Player table
    player_rows = []
    for key, st in players.items():
        meta = player_meta[key]
        minutes = float(st.get("minutes", 0.0))
        if minutes <= 0:
            continue
        row = dict(meta)
        row["minutes"] = round(minutes, 2)
        row["matches"] = int(st.get("matches", 0))
        for col in [
            "goals",
            "shots",
            "xg",
            "npxg",
            "key_passes",
            "xa",
            "xa_goals",
            "sca",
            "gca",
            "passes",
            "passes_completed",
            "progressive_passes",
            "final_third_passes",
            "carries",
            "progressive_carries",
            "dribbles_completed",
            "pressures",
            "interceptions",
            "ball_recoveries",
            "tackles",
            "fouls_won",
        ]:
            row[col] = float(st.get(col, 0.0))
        row["xg_per_shot"] = row["xg"] / row["shots"] if row["shots"] else np.nan
        row["goals_minus_xg"] = row["goals"] - row["xg"]
        row["pass_pct"] = 100.0 * row["passes_completed"] / row["passes"] if row["passes"] else np.nan
        per90 = 90.0 / minutes
        for col in ["xg", "xa", "shots", "key_passes", "sca", "gca", "progressive_passes", "final_third_passes", "progressive_carries", "pressures", "interceptions"]:
            row[f"{col}_p90"] = row[col] * per90 if col != "minutes" else np.nan
        row["xg_xa_p90"] = (row["xg"] + row["xa"]) * per90
        player_rows.append(row)
    players_df = pd.DataFrame(player_rows).sort_values(["competition_key", "xg_xa_p90"], ascending=[True, False]).reset_index(drop=True)

    # Team table
    team_rows = []
    for _, mm in matches.iterrows():
        mid = int(mm["match_id"])
        for team_id in (int(mm["home_team_id"]), int(mm["away_team_id"])):
            if (mid, team_id) not in team_match:
                continue
            tm = team_match[(mid, team_id)]
            opp_id = team_match_meta[(mid, team_id)]["opponent_id"]
            opp = team_match[(mid, opp_id)]
            gf = int(mm["home_score"] if team_id == int(mm["home_team_id"]) else mm["away_score"])
            ga = int(mm["away_score"] if team_id == int(mm["home_team_id"]) else mm["home_score"])
            team_rows.append(
                {
                    "match_id": mid,
                    "competition_key": mm["competition_key"],
                    "team_id": team_id,
                    "team": mm["home_team"] if team_id == int(mm["home_team_id"]) else mm["away_team"],
                    "opponent_id": opp_id,
                    "goals_for": gf,
                    "goals_against": ga,
                    "result": "W" if gf > ga else ("D" if gf == ga else "L"),
                    "xg_for": tm.get("xg", 0.0),
                    "xg_against": opp.get("xg", 0.0),
                    "shots_for": tm.get("shots", 0.0),
                    "shots_against": opp.get("shots", 0.0),
                    "npxg_for": tm.get("npxg", 0.0),
                    "big_chances_for": tm.get("big_chances", 0.0),
                    "passes": tm.get("passes", 0.0),
                    "passes_completed": tm.get("passes_completed", 0.0),
                    "passes_against": opp.get("passes", 0.0),
                    "progressive_passes": tm.get("progressive_passes", 0.0),
                    "final_third_passes": tm.get("final_third_passes", 0.0),
                    "progressive_carries": tm.get("progressive_carries", 0.0),
                    "pressures": tm.get("pressures", 0.0),
                    "ppda_passes": tm.get("ppda_passes", 0.0),
                    "ppda_actions": tm.get("ppda_actions", 0.0),
                    "high_turnovers": len(high_turnover_poss.get((mid, team_id), set())),
                }
            )
    tm_df = pd.DataFrame(team_rows)
    agg = {
        "matches": ("match_id", "count"),
        "wins": ("result", lambda s: int((s == "W").sum())),
        "draws": ("result", lambda s: int((s == "D").sum())),
        "losses": ("result", lambda s: int((s == "L").sum())),
        "goals_for": ("goals_for", "sum"),
        "goals_against": ("goals_against", "sum"),
        "xg_for": ("xg_for", "sum"),
        "xg_against": ("xg_against", "sum"),
        "shots_for": ("shots_for", "sum"),
        "shots_against": ("shots_against", "sum"),
        "npxg_for": ("npxg_for", "sum"),
        "big_chances_for": ("big_chances_for", "sum"),
        "passes": ("passes", "sum"),
        "passes_completed": ("passes_completed", "sum"),
        "passes_against": ("passes_against", "sum"),
        "progressive_passes": ("progressive_passes", "sum"),
        "final_third_passes": ("final_third_passes", "sum"),
        "progressive_carries": ("progressive_carries", "sum"),
        "pressures": ("pressures", "sum"),
        "ppda_passes": ("ppda_passes", "sum"),
        "ppda_actions": ("ppda_actions", "sum"),
        "high_turnovers": ("high_turnovers", "sum"),
    }
    team_stats = tm_df.groupby(["competition_key", "team_id", "team"], as_index=False).agg(**agg)
    team_stats["xg_for_pm"] = team_stats["xg_for"] / team_stats["matches"]
    team_stats["xg_against_pm"] = team_stats["xg_against"] / team_stats["matches"]
    team_stats["xg_diff_pm"] = team_stats["xg_for_pm"] - team_stats["xg_against_pm"]
    team_stats["goals_minus_xg"] = team_stats["goals_for"] - team_stats["xg_for"]
    team_stats["shots_pm"] = team_stats["shots_for"] / team_stats["matches"]
    team_stats["shot_quality"] = team_stats["xg_for"] / team_stats["shots_for"]
    team_stats["pass_pct"] = 100.0 * team_stats["passes_completed"] / team_stats["passes"]
    team_stats["pass_share"] = team_stats["passes"] / (team_stats["passes"] + team_stats["passes_against"])
    team_stats["ppda"] = team_stats["ppda_passes"] / team_stats["ppda_actions"].replace(0, np.nan)
    team_stats["pressures_pm"] = team_stats["pressures"] / team_stats["matches"]
    team_stats["high_turnovers_pm"] = team_stats["high_turnovers"] / team_stats["matches"]
    team_stats["progressive_passes_pm"] = team_stats["progressive_passes"] / team_stats["matches"]
    team_stats["final_third_passes_pm"] = team_stats["final_third_passes"] / team_stats["matches"]
    team_stats["progressive_carries_pm"] = team_stats["progressive_carries"] / team_stats["matches"]
    team_stats["big_chances_pm"] = team_stats["big_chances_for"] / team_stats["matches"]

    # Percentile ranks within each tournament (higher = stronger / more intense)
    pct_metrics = {
        "xg_for_pm": False,
        "xg_against_pm": True,
        "xg_diff_pm": False,
        "shot_quality": False,
        "pass_share": False,
        "ppda": True,
        "high_turnovers_pm": False,
        "pressures_pm": False,
        "progressive_passes_pm": False,
        "final_third_passes_pm": False,
        "progressive_carries_pm": False,
        "big_chances_pm": False,
    }
    for col, invert in pct_metrics.items():
        series = team_stats.groupby("competition_key")[col]
        if invert:
            team_stats[f"{col}_pct"] = series.rank(pct=True, ascending=False).mul(100).round(1)
        else:
            team_stats[f"{col}_pct"] = series.rank(pct=True, ascending=True).mul(100).round(1)

    # Save
    DATA_PROCESSED.mkdir(parents=True, exist_ok=True)
    shots.to_csv(DATA_PROCESSED / "shots.csv", index=False, encoding="utf-8")
    players_df.to_csv(DATA_PROCESSED / "player_stats.csv", index=False, encoding="utf-8")
    team_stats.to_csv(DATA_PROCESSED / "team_stats.csv", index=False, encoding="utf-8")
    tm_df.to_csv(DATA_PROCESSED / "team_match_stats.csv", index=False, encoding="utf-8")
    match_df = pd.DataFrame(match_rows)
    match_df.to_csv(DATA_PROCESSED / "matches.csv", index=False, encoding="utf-8")
    pm_df = pd.DataFrame(pm_dict.values()).sort_values(["competition_key", "match_id", "team_id", "player_id"]).reset_index(drop=True)
    pm_df.to_csv(DATA_PROCESSED / "player_match_stats.csv", index=False, encoding="utf-8")
    diagnostics.update(
        {
            "shots": int(len(shots)),
            "penalties": int(shots["is_penalty"].sum()),
            "goals_from_shots": int(shots["is_goal"].sum()),
            "players_with_minutes": int(len(players_df)),
            "teams": int(team_stats["team_id"].nunique()),
            "freeze_coverage_by_comp": {
                k: round(float(v), 4) for k, v in shots.groupby("competition_key")["has_freeze"].mean().items()
            },
            "xg_total": round(float(shots["statsbomb_xg"].sum()), 2),
            "player_match_rows": int(len(pm_df)),
            "player_match_xg": round(float(pm_df["xg"].sum()), 2),
            "player_match_xa": round(float(pm_df["xa"].sum()), 2),
        }
    )
    with open(DATA_PROCESSED / "build_diagnostics.json", "w", encoding="utf-8") as fh:
        json.dump(diagnostics, fh, ensure_ascii=False, indent=2)
    print(json.dumps(diagnostics, ensure_ascii=False, indent=2))
    return diagnostics
