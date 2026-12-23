"""Geometry and time helpers shared by data building and tests."""

from __future__ import annotations

import math

GOAL_X = 120.0
GOAL_Y = 40.0
POST_LOW = (120.0, 36.0)
POST_HIGH = (120.0, 44.0)


def shot_geometry(x: float, y: float):
    """Distance to goal centre and the visible goal-mouth angle in degrees."""
    dist = math.hypot(GOAL_X - x, GOAL_Y - y)
    v1 = (POST_LOW[0] - x, POST_LOW[1] - y)
    v2 = (POST_HIGH[0] - x, POST_HIGH[1] - y)
    dot = v1[0] * v2[0] + v1[1] * v2[1]
    cross = abs(v1[0] * v2[1] - v1[1] * v2[0])
    angle = math.degrees(math.atan2(cross, dot))
    return dist, angle


def point_in_triangle(px, py, ax, ay, bx, by, cx, cy):
    def sign(x1, y1, x2, y2, x3, y3):
        return (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3)

    d1 = sign(px, py, ax, ay, bx, by)
    d2 = sign(px, py, bx, by, cx, cy)
    d3 = sign(px, py, cx, cy, ax, ay)
    has_neg = (d1 < -1e-9) or (d2 < -1e-9) or (d3 < -1e-9)
    has_pos = (d1 > 1e-9) or (d2 > 1e-9) or (d3 > 1e-9)
    return not (has_neg and has_pos)


def in_shot_cone(x, y, defender_x, defender_y):
    """True when a defender stands in the triangle between shot and both posts."""
    if defender_x < x - 1e-9:
        return False
    return point_in_triangle(
        defender_x,
        defender_y,
        x,
        y,
        POST_LOW[0],
        POST_LOW[1],
        POST_HIGH[0],
        POST_HIGH[1],
    )


def parse_sb_time(label):
    """Parse StatsBomb minute labels such as 00:00, 45+2:00 or 90+5:30."""
    if label is None:
        return None
    text = str(label).strip()
    if not text:
        return None
    if "+" in text:
        base, rest = text.split("+", 1)
        minutes, seconds = rest.split(":", 1)
        return int(base) + int(minutes) + float(seconds) / 60.0
    minutes, seconds = text.split(":", 1)
    return int(minutes) + float(seconds) / 60.0


def freeze_features(shot_event: dict) -> dict:
    """Summarise the 360 freeze frame attached to a shot event."""
    frame = (shot_event.get("shot") or {}).get("freeze_frame")
    out = {
        "has_freeze": bool(frame),
        "ff_n_players": math.nan,
        "ff_n_opponents": math.nan,
        "defenders_in_cone": math.nan,
        "min_defender_dist": math.nan,
        "defenders_within_5m": math.nan,
        "gk_dist_goal": math.nan,
        "gk_off_line": math.nan,
        "gk_y_dev": math.nan,
    }
    if not frame:
        return out

    sx, sy = shot_event["location"][:2]
    shooter_id = (shot_event.get("player") or {}).get("id")
    opponents = []
    goalkeeper = None
    for entry in frame:
        loc = entry.get("location")
        if not loc:
            continue
        player = entry.get("player") or {}
        pid = player.get("id")
        is_teammate = bool(entry.get("teammate"))
        position = ((entry.get("position") or {}).get("name")) or ""
        is_keeper = position == "Goalkeeper"
        if not is_teammate and is_keeper:
            goalkeeper = (float(loc[0]), float(loc[1]))
        if not is_teammate and not is_keeper and pid != shooter_id:
            opponents.append((float(loc[0]), float(loc[1])))

    out["ff_n_players"] = len(frame)
    out["ff_n_opponents"] = len(opponents)
    if opponents:
        out["defenders_in_cone"] = sum(1 for dx, dy in opponents if in_shot_cone(sx, sy, dx, dy))
        out["min_defender_dist"] = min(math.hypot(dx - sx, dy - sy) for dx, dy in opponents)
        out["defenders_within_5m"] = sum(1 for dx, dy in opponents if math.hypot(dx - sx, dy - sy) <= 5.0)
    if goalkeeper is not None:
        gx, gy = goalkeeper
        out["gk_dist_goal"] = math.hypot(GOAL_X - gx, GOAL_Y - gy)
        out["gk_off_line"] = GOAL_X - gx
        out["gk_y_dev"] = abs(gy - GOAL_Y)
    return out


def normalize_team_name(name: str) -> str:
    aliases = {
        "Korea Republic": "South Korea",
        "IR Iran": "Iran",
        "United States": "USA",
        "Côte d'Ivoire": "Ivory Coast",
        "Türkiye": "Turkey",
    }
    return aliases.get(name, name)

