"""Build GoalScope's searchable records from its own published data files."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote


BASE_URL = "https://qq3505671095-coder.github.io/goalscope/"
COMP_NAMES = {"euro2024": "欧洲杯 2024", "wc2022": "世界杯 2022"}
STAGES = {
    "Group Stage": "小组赛", "Round of 16": "16 强", "Quarter-finals": "八强",
    "Semi-finals": "半决赛", "Final": "决赛", "Third Place Play-off": "三四名决赛",
}


def _detail(label, value):
    return {"label": label, "value": str(value)}


def _record(record_id, kind, record_type, title, subtitle, tab, details, note, extra="", ctx=None):
    record_id = record_id.replace(" ", "_")
    url = f"{BASE_URL}?focus={quote(record_id, safe='')}&tab={quote(tab, safe='')}"
    search = " ".join([
        "GoalScope", kind, record_type, title, subtitle, note, extra,
        *[f"{item['label']} {item['value']}" for item in details],
    ])
    return {
        "id": record_id, "project": "goalscope", "projectName": "GoalScope",
        "kind": kind, "type": record_type, "title": title, "subtitle": subtitle,
        "tab": tab, "url": url, "details": details, "note": note,
        "search": search, "ctx": ctx or {},
    }


def build_records(docs_data_dir: Path):
    players = json.loads((docs_data_dir / "players.json").read_text(encoding="utf-8"))
    matches = json.loads((docs_data_dir / "matches.json").read_text(encoding="utf-8"))
    teams = json.loads((docs_data_dir / "teams.json").read_text(encoding="utf-8"))
    records = []
    for player in players:
        minutes = float(player.get("min") or 0)
        comp = COMP_NAMES.get(player["comp"], player["comp"])
        ci = (
            f"{float(player.get('xGxA90') or 0):.2f} /90 · 95% CI [{player['ciLow']:.2f}, {player['ciHigh']:.2f}]"
            if player.get("ciLow") is not None and player.get("ciHigh") is not None
            else "未计算区间"
        )
        records.append(_record(
            f"goalscope:player:{player['id']}", "球员", "球员球探", player["name"],
            f"{comp} · {player.get('teamCn', player['team'])} · {player.get('pos', '')} · xG+xA/90 {float(player.get('xGxA90') or 0):.2f} · {minutes:.0f} 分钟",
            "players",
            [
                _detail("赛事", comp),
                _detail("球队", f"{player.get('teamCn', '')} / {player.get('team', '')}"),
                _detail("位置", f"{player.get('pos', '')} / {player.get('position', '')}"),
                _detail("出场", f"{player.get('mp', 0)} 场 · {minutes:.0f} 分钟"),
                _detail("每 90", f"xG {float(player.get('xG90') or 0):.2f} · xA {float(player.get('xA90') or 0):.2f} · xG+xA {float(player.get('xGxA90') or 0):.2f}"),
                _detail("区间", ci),
            ],
            "同赛事同位置百分位；置信区间按比赛 bootstrap。" if minutes >= 270
            else "出场不足 270 分钟，不进入主要球探筛选；不要把低分钟样本当成稳定结论。",
            f"{player['id']} {player.get('team', '')} {player.get('position', '')} {comp}",
            {"playerId": player["id"], "comp": player["comp"], "name": player["name"]},
        ))
    for match in matches:
        score = f"{match.get('hs', 0)}–{match.get('as', 0)}"
        comp = match.get("compCn") or COMP_NAMES.get(match["comp"], match["comp"])
        stage = STAGES.get(match.get("stage", ""), match.get("stage", ""))
        records.append(_record(
            f"goalscope:match:{match['id']}", "比赛", "比赛复盘",
            f"{match.get('hc', '')} {score} {match.get('ac', '')}",
            f"{comp} · {match.get('date', '')} · {stage}", "matches",
            [
                _detail("赛事 / 阶段", f"{comp} · {stage}"), _detail("日期", match.get("date", "")),
                _detail("比分", f"{match.get('hc', '')} {score} {match.get('ac', '')}"),
                _detail("xG", f"{float(match.get('hx') or 0):.2f} – {float(match.get('ax') or 0):.2f}"),
                _detail("射门", f"{match.get('hsh', 0)} – {match.get('ash', 0)}"),
                _detail("球场", match.get("stadium", "")),
            ],
            "比赛复盘展示射门图、累计 xG 与自动简报；xG 是机会质量，不是必然结果。",
            f"{match.get('h', '')} {match.get('a', '')} {match.get('stadium', '')}",
            {"matchId": match["id"], "comp": match["comp"]},
        ))
    for team in teams:
        comp = COMP_NAMES.get(team["comp"], team["comp"])
        diff_key = next((key for key in team if "diff" in key.lower() and isinstance(team[key], (int, float))), None)
        diff = team[diff_key] if diff_key else float(team.get("xGPm") or 0) - float(team.get("xGAPm") or 0)
        records.append(_record(
            f"goalscope:team:{team['comp']}:{team['team']}", "球队", "球队风格",
            f"{team.get('cn', team['team'])} / {team['team']}",
            f"{comp} · {team.get('matches', 0)} 场 · xG 差/场 {float(diff):+.2f}", "teams",
            [
                _detail("赛事", comp),
                _detail("战绩", f"{team.get('wins', 0)} 胜 {team.get('draws', 0)} 平 {team.get('losses', 0)} 负"),
                _detail("xG / 场", f"{float(team.get('xGPm') or 0):.2f} 进攻 · {float(team.get('xGAPm') or 0):.2f} 防守"),
                _detail("xG 差/场", f"{float(diff):+.2f}"), _detail("PPDA", team.get("ppda", "—")),
                _detail("高位转换", team.get("highTO", "—")),
            ],
            "球队风格与 xG 差为公开赛事样本的描述；区间与样本量应同时查看。",
            f"{team.get('team', '')} {team.get('cn', '')} {comp}",
            {"comp": team["comp"], "team": team["team"]},
        ))
    records.append(_record(
        "goalscope:method:360-model", "指标", "模型方法", "360° 防守站位模型证据",
        "Δ log loss −0.0062 · 95% CI [−0.0115, −0.0015]", "model",
        [
            _detail("非点球射门", "2,734 次"), _detail("加入 360° 后 Δ log loss", "−0.0062"),
            _detail("95% CI", "[−0.0115, −0.0015]"), _detail("Brier", "改善区间跨 0"),
            _detail("证据判断", "中等：指标证据不一致"),
        ],
        "不能据单次射门的防守站位下因果结论，也不能据此给球员做确定排名。",
        "log loss Brier AUC xG 360 防守 站位 bootstrap",
    ))
    records.append(_record(
        "goalscope:topic:player-scouting", "主题", "分析专题", "球员球探：百分位、相似球员与对比",
        "同赛事同位置百分位 · 按比赛 bootstrap 区间 · 两球员对比", "players",
        [
            _detail("入口", "球员球探"), _detail("筛选", "赛事 / 球队 / 搜索 / 最少 270 分钟"),
            _detail("主要指标", "xG+xA/90、SCA/90、射门/90、推进传球/90、压迫/90"),
            _detail("方法", "每 90 指标标准化后余弦相似度；两球员同位置对比"),
        ],
        "球员结论必须连同区间、分钟数和位置语境阅读，不作为确定排名。",
        "球员 球探 百分位 相似球员 对比 前锋 中场 后卫 门将 报告",
    ))
    return records


def write_search_index(docs_data_dir: Path):
    records = sorted(build_records(docs_data_dir), key=lambda item: (item["kind"], item["title"].lower()))
    target = docs_data_dir / "search-index.json"
    target.write_text(json.dumps({
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "total": len(records),
        "records": records,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
