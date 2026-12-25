"""Build the static GoalScope site data, Chinese report and README."""

from __future__ import annotations

import json
import math
import time
from collections import defaultdict

import numpy as np
import pandas as pd

from .config import DATA_PROCESSED, DOCS, REPORTS, ROOT, load_config
from .enrich import (
    build_briefs,
    build_data_quality,
    compute_percentiles,
    compute_player_ci,
    compute_similar,
    compute_team_ci,
)

TEAM_CN = {
    "England": "英格兰", "Germany": "德国", "France": "法国", "Spain": "西班牙",
    "Switzerland": "瑞士", "Denmark": "丹麦", "Portugal": "葡萄牙", "Belgium": "比利时",
    "Croatia": "克罗地亚", "Serbia": "塞尔维亚", "Poland": "波兰", "Romania": "罗马尼亚",
    "Albania": "阿尔巴尼亚", "Slovakia": "斯洛伐克", "Turkey": "土耳其", "Ukraine": "乌克兰",
    "Czech Republic": "捷克", "Italy": "意大利", "Austria": "奥地利", "Hungary": "匈牙利",
    "Netherlands": "荷兰", "Scotland": "苏格兰", "Slovenia": "斯洛文尼亚", "Georgia": "格鲁吉亚",
    "Tunisia": "突尼斯", "Japan": "日本", "Argentina": "阿根廷", "Brazil": "巴西",
    "Uruguay": "乌拉圭", "Senegal": "塞内加尔", "Morocco": "摩洛哥", "South Korea": "韩国",
    "Australia": "澳大利亚", "Mexico": "墨西哥", "Costa Rica": "哥斯达黎加", "Iran": "伊朗",
    "Saudi Arabia": "沙特阿拉伯", "Wales": "威尔士", "Canada": "加拿大", "United States": "美国",
    "Cameroon": "喀麦隆", "Ecuador": "厄瓜多尔", "Qatar": "卡塔尔", "Ghana": "加纳",
}

SHORT_NAMES = {
    "Lionel Andrés Messi Cuccittini": "Lionel Messi",
    "Cristiano Ronaldo dos Santos Aveiro": "Cristiano Ronaldo",
    "Kylian Mbappé Lottin": "Kylian Mbappé",
    "Lamine Yamal Nasraoui Ebana": "Lamine Yamal",
    "Raphael Dias Belloli": "Raphinha",
    "Neymar da Silva Santos Junior": "Neymar",
    "Cody Mathès Gakpo": "Cody Gakpo",
    "Daniel Olmo Carvajal": "Dani Olmo",
    "Bruno Miguel Borges Fernandes": "Bruno Fernandes",
    "Bernardo Mota Veiga de Carvalho e Silva": "Bernardo Silva",
    "Kléper Laveran Lima Ferreira": "Pepe",
    "Rúben Santos Gato Alves Dias": "Rúben Dias",
    "João Pedro Cavaco Cancelo": "João Cancelo",
    "Vitor Machado Ferreira": "Vitinha",
    "Diogo Meireles Costa": "Diogo Costa",
    "Rafael Alexandre Conceição Leão": "Rafael Leão",
    "João Maria Lobo Alves Palhinha Gonçalves": "João Palhinha",
    "Aurélien Djani Tchouaméni": "Aurélien Tchouaméni",
    "Julián Álvarez": "Julián Álvarez",
    "Lautaro Javier Martínez": "Lautaro Martínez",
    "Álvaro Borja Morata Martín": "Álvaro Morata",
    "Robert Lewandowski": "Robert Lewandowski",
    "Harry Kane": "Harry Kane",
    "Kai Havertz": "Kai Havertz",
    "Jamal Musiala": "Jamal Musiala",
    "Florian Wirtz": "Florian Wirtz",
    "Georges Mikautadze": "Georges Mikautadze",
    "Ousmane Dembélé": "Ousmane Dembélé",
    "Antoine Griezmann": "Antoine Griezmann",
    "Olivier Giroud": "Olivier Giroud",
    "Romelu Lukaku Menama": "Romelu Lukaku",
    "Andriy Shevchenko": "Andriy Shevchenko",
}

EFFECT_LABELS = {
    "defenders_in_cone": "射门锥内防守者（+1 SD）",
    "min_defender_dist": "最近防守者距离（+1 SD）",
    "defenders_within_5m": "5 码内防守者（+1 SD）",
    "gk_dist_goal": "门将离球门中心（+1 SD）",
    "gk_off_line": "门将离门线距离（+1 SD）",
    "first_time": "一脚触球",
    "under_pressure": "受到压迫",
    "deflection": "射门折射",
    "one_on_one": "单刀",
    "body_part_Left Foot": "左脚（相对头球）",
    "body_part_Right Foot": "右脚（相对头球）",
    "body_part_Other": "其他部位（相对头球）",
}


def short_name(name: str) -> str:
    return SHORT_NAMES.get(name, name)


def _round(value, ndigits=3):
    try:
        if pd.isna(value):
            return None
        return round(float(value), ndigits)
    except Exception:
        return value


def _effect_label(row):
    readable = str(row["readable"])
    if readable in EFFECT_LABELS:
        return EFFECT_LABELS[readable]
    if row["kind"] == "per_1sd":
        return readable
    if row["kind"] == "flag_vs_not":
        return readable
    return readable.replace("_", " ")


def _load():
    matches = pd.read_csv(DATA_PROCESSED / "matches.csv")
    shots = pd.read_csv(DATA_PROCESSED / "shots.csv")
    players = pd.read_csv(DATA_PROCESSED / "player_stats.csv")
    teams = pd.read_csv(DATA_PROCESSED / "team_stats.csv")
    tm = pd.read_csv(DATA_PROCESSED / "team_match_stats.csv")
    pm = pd.read_csv(DATA_PROCESSED / "player_match_stats.csv")
    diagnostics = json.loads((DATA_PROCESSED / "build_diagnostics.json").read_text(encoding="utf-8"))
    metrics = json.loads((DATA_PROCESSED / "model_metrics.json").read_text(encoding="utf-8"))
    effects = pd.read_csv(DATA_PROCESSED / "model_effects.csv")
    return matches, shots, players, teams, tm, pm, diagnostics, metrics, effects


def _insights(matches, players, teams, metrics):
    euro = teams[teams["competition_key"] == "euro2024"].sort_values("xg_diff_pm", ascending=False).reset_index(drop=True)
    top_team = euro.iloc[0]
    spain_rank = int(euro.index[euro["team"] == "Spain"][0]) + 1 if "Spain" in euro["team"].values else None
    spain = euro[euro["team"] == "Spain"].iloc[0]
    final = matches[(matches["competition_key"] == "euro2024") & (matches["stage"] == "Final")].iloc[0]
    champion = final["home_team"] if final["home_score"] > final["away_score"] else final["away_team"]

    best_p = players[players["minutes"] >= 270].sort_values("xg_xa_p90", ascending=False).iloc[0]
    euro_p = players[(players["competition_key"] == "euro2024") & (players["minutes"] >= 270)].sort_values("xg_xa_p90", ascending=False).iloc[0]
    ronaldo = players[(players["competition_key"] == "euro2024") & (players["player"].str.contains("Cristiano Ronaldo", na=False))]
    ronaldo = ronaldo.iloc[0] if len(ronaldo) else None
    under = players[(players["competition_key"] == "euro2024") & (players["shots"] >= 8)].assign(gap=lambda d: d["xg"] - d["goals"]).sort_values("gap", ascending=False).iloc[0]

    m = metrics
    ctx = m["cv"]["logistic"]["context"]
    full = m["cv"]["logistic"]["full_360"]
    sb = m["cv"]["statsbomb_xg"]
    d = m["deltas"]["full_360_vs_context"]["log_loss"]
    ci = f"[{d['ci_low']:.4f}, {d['ci_high']:.4f}]"
    model_body = (
        f"在同一批 {m['sample']['shots_model']:,} 次非点球射门上，加入 360° 防守站位后，"
        f"交叉验证 log loss 从 {ctx['log_loss']:.4f} 降到 {full['log_loss']:.4f}"
        f"（Δ {d['delta']:.4f}，按比赛配对 bootstrap 95% CI {ci}）。"
        f"AUC 从 {ctx['auc']:.3f} 升到 {full['auc']:.3f}；"
        f"与 StatsBomb 专有 xG（log loss {sb['log_loss']:.4f}）的差距缩小到 {full['log_loss'] - sb['log_loss']:.4f}。"
    )
    team_body = (
        f"欧洲杯 xG 差（每场）第一是{TEAM_CN.get(top_team['team'], top_team['team'])}（+{top_team['xg_diff_pm']:.2f}），"
        f"冠军{TEAM_CN.get(champion, champion)}为 +{spain['xg_diff_pm']:.2f}、排第 {spain_rank}。"
        f"西班牙 7 场进 {int(spain['goals_for'])} 球、只丢 {int(spain['goals_against'])} 球——"
        f"xG 描述机会质量，不直接等于奖杯。"
    )
    creator_body = (
        f"按每 90 分钟 xG + xA（至少 270 分钟）排序，{short_name(best_p['player'])} 以 "
        f"{best_p['xg_xa_p90']:.2f} 居首（{best_p['goals']:.0f} 球，xG {best_p['xg']:.2f}，xA {best_p['xa']:.2f}）；"
        f"欧洲杯范围内第一是 {short_name(euro_p['player'])}（{euro_p['xg_xa_p90']:.2f}）。"
    )
    if ronaldo is not None:
        finishing_body = (
            f"{short_name(ronaldo['player'])} 在欧洲杯 5 场里完成 {int(ronaldo['shots'])} 次射门、累计 xG {ronaldo['xg']:.2f} 却 0 进球，"
            f"同时送出 {ronaldo['xa']:.2f} xA。xG 衡量的是机会平均质量，不是对个人能力的判决书。"
        )
    else:
        finishing_body = (
            f"欧洲杯 xG 与实际进球差距最大的是 {short_name(under['player'])}（{under['xg']:.2f} xG，{int(under['goals'])} 球）。"
        )
    return [
        {"kicker": "模型发现", "stat": f"−{abs(d['delta']):.4f}", "unit": "log loss", "title": "360° 的防守站位，值多少？", "body": model_body},
        {"kicker": "机会创造", "stat": f"{best_p['xg_xa_p90']:.2f}", "unit": "xG+xA / 90", "title": "谁在把机会变成数字？", "body": creator_body},
        {"kicker": "球队洞察", "stat": f"+{spain['xg_diff_pm']:.2f}", "unit": "西班牙 xG 差 / 场", "title": "xG 第一，不等于冠军", "body": team_body},
        {
            "kicker": "终结追问",
            "stat": f"{ronaldo['xg']:.2f}" if ronaldo is not None else "—",
            "unit": f"xG · {int(ronaldo['goals'])} 球" if ronaldo is not None else "xG",
            "title": f"{int(ronaldo['shots'])} 脚射门，换不回一个进球" if ronaldo is not None else "xG 与进球之间的缝隙",
            "body": finishing_body,
        },
    ]


def _write_site_data(matches, shots, players, teams, tm, pm, diagnostics, metrics, effects):
    data_dir = DOCS / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    comp_names = {"euro2024": "欧洲杯 2024", "wc2022": "世界杯 2022"}
    comp_order = {k: i for i, k in enumerate(["euro2024", "wc2022"])}
    player_ci = compute_player_ci(players, pm)
    team_ci = compute_team_ci(teams, tm)
    player_pcts = compute_percentiles(players)
    player_sims = compute_similar(players)
    briefs = build_briefs(matches, shots, pm)
    dq = build_data_quality(players, teams, shots, pm, tm, matches)

    # matches.json
    matches_sorted = matches.copy()
    matches_sorted["_order"] = matches_sorted["competition_key"].map(comp_order).fillna(9)
    matches_sorted = matches_sorted.sort_values(["_order", "match_date", "match_id"]).reset_index(drop=True)
    match_list = []
    for r in matches_sorted.itertuples():
        match_list.append(
            {
                "id": int(r.match_id),
                "comp": r.competition_key,
                "compCn": comp_names.get(r.competition_key, r.competition_key),
                "date": r.match_date,
                "stage": r.stage,
                "h": r.home_team,
                "a": r.away_team,
                "hc": TEAM_CN.get(r.home_team, r.home_team),
                "ac": TEAM_CN.get(r.away_team, r.away_team),
                "hs": int(r.home_score),
                "as": int(r.away_score),
                "hx": _round(r.home_xg, 2),
                "ax": _round(r.away_xg, 2),
                "hsh": int(r.home_shots),
                "ash": int(r.away_shots),
                "hb": int(r.home_big_chances),
                "ab": int(r.away_big_chances),
                "stadium": r.stadium,
            }
        )
    (data_dir / "matches.json").write_text(json.dumps(match_list, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # match_shots.json
    tm_idx = {(int(r.match_id), r.team): r for r in tm.itertuples()}
    match_shots = {}
    for r in matches_sorted.itertuples():
        mid = int(r.match_id)
        ms = shots[shots["match_id"] == mid].sort_values("event_index")
        home_team = r.home_team
        shots_arr = []
        cum = [[0.0, 0.0, 0.0]]
        prev_t = 0.0
        hx = ax = 0.0
        for s in ms.itertuples():
            t = max(prev_t, float(s.minute_float))
            prev_t = t
            side = 0 if s.team == home_team else 1
            if side == 0:
                hx += float(s.statsbomb_xg)
            else:
                ax += float(s.statsbomb_xg)
            shots_arr.append(
                [
                    round(t, 1),
                    _round(s.x, 1),
                    _round(s.y, 1),
                    _round(s.statsbomb_xg, 3),
                    int(s.is_goal),
                    short_name(s.player),
                    side,
                    s.body_part,
                ]
            )
            cum.append([round(t, 1), round(hx, 3), round(ax, 3)])
        homet = tm_idx.get((mid, r.home_team))
        awayt = tm_idx.get((mid, r.away_team))
        def _team_stat(rec):
            if rec is None:
                return {}
            pp = 100 * rec.passes_completed / rec.passes if rec.passes else None
            ps = rec.passes / (rec.passes + rec.passes_against) if (rec.passes + rec.passes_against) else None
            return {
                "pp": _round(pp, 1),
                "ps": _round(ps, 3),
                "ht": int(rec.high_turnovers),
                "ppda": _round(rec.ppda_passes / rec.ppda_actions if rec.ppda_actions else None, 1),
            }
        match_shots[str(mid)] = {
            "h": r.home_team, "a": r.away_team,
            "hc": TEAM_CN.get(r.home_team, r.home_team), "ac": TEAM_CN.get(r.away_team, r.away_team),
            "hs": int(r.home_score), "as": int(r.away_score),
            "hx": _round(r.home_xg, 2), "ax": _round(r.away_xg, 2),
            "shots": shots_arr,
            "cum": cum,
            "hsT": _team_stat(homet), "asT": _team_stat(awayt),
        }
    (data_dir / "match_shots.json").write_text(json.dumps(match_shots, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # players.json
    player_records = []
    player_shots = defaultdict(list)
    for r in players.sort_values(["competition_key", "xg_xa_p90"], ascending=[True, False]).itertuples():
        key = f"{r.competition_key}:{int(r.player_id)}"
        player_records.append(
            {
                "id": key,
                "comp": r.competition_key,
                "team": r.team,
                "teamCn": TEAM_CN.get(r.team, r.team),
                "name": short_name(r.player),
                "pos": r.position_group,
                "position": r.position,
                "min": _round(r.minutes, 0),
                "mp": int(r.matches),
                "G": int(r.goals),
                "S": int(r.shots),
                "xG": _round(r.xg, 2),
                "xA": _round(r.xa, 2),
                "xGxA": _round(r.xg + r.xa, 2),
                "xGxA90": _round(r.xg_xa_p90, 2),
                "xG90": _round(r.xg_p90, 2),
                "xA90": _round(r.xa_p90, 2),
                "SCA": int(r.sca),
                "SCA90": _round(r.sca_p90, 2),
                "KP": int(r.key_passes),
                "GmxG": _round(r.goals_minus_xg, 2),
                "xGperS": _round(r.xg_per_shot, 3),
                "progP90": _round(r.progressive_passes_p90, 2),
                "press90": _round(r.pressures_p90, 2),
                "ciLow": (player_ci.get((r.competition_key, int(r.player_id))) or {}).get("ci_low"),
                "ciHigh": (player_ci.get((r.competition_key, int(r.player_id))) or {}).get("ci_high"),
                "pct": player_pcts.get((r.competition_key, int(r.player_id))),
                "similar": [
                    {
                        "id": f"{r.competition_key}:{s['player_id']}",
                        "name": s["player"],
                        "teamCn": s["team_cn"],
                        "pos": s["position_group"],
                        "min": s["minutes"],
                        "similarity": s["similarity"],
                    }
                    for s in player_sims.get((r.competition_key, int(r.player_id)), [])
                ],
            }
        )
    player_id_set = {p["id"] for p in player_records}
    for r in shots.itertuples():
        key = f"{r.competition_key}:{int(r.player_id)}"
        if key in player_id_set:
            player_shots[key].append(
                [round(float(r.minute_float), 1), _round(r.x, 1), _round(r.y, 1), _round(r.statsbomb_xg, 3), int(r.is_goal), int(r.match_id)]
            )
    (data_dir / "players.json").write_text(json.dumps(player_records, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (data_dir / "player_shots.json").write_text(json.dumps(player_shots, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # teams.json
    team_records = []
    pct_cols = [c for c in teams.columns if c.endswith("_pct")]
    for r in teams.sort_values(["competition_key", "xg_diff_pm"], ascending=[True, False]).itertuples():
        rec = {
            "comp": r.competition_key,
            "team": r.team,
            "cn": TEAM_CN.get(r.team, r.team),
            "matches": int(r.matches),
            "wins": int(r.wins), "draws": int(r.draws), "losses": int(r.losses),
            "GF": int(r.goals_for), "GA": int(r.goals_against),
            "xGF": _round(r.xg_for, 2), "xGA": _round(r.xg_against, 2),
            "xGPm": _round(r.xg_for_pm, 2), "xGAPm": _round(r.xg_against_pm, 2), "xGDiffPm": _round(r.xg_diff_pm, 2),
            "gmxg": _round(r.goals_minus_xg, 2),
            "shotQ": _round(r.shot_quality, 3),
            "passShare": _round(r.pass_share, 3),
            "passPct": _round(r.pass_pct, 1),
            "ppda": _round(r.ppda, 1),
            "highTO": _round(r.high_turnovers_pm, 1),
            "pressPm": _round(r.pressures_pm, 1),
            "progPm": _round(r.progressive_passes_pm, 1),
            "final3Pm": _round(r.final_third_passes_pm, 1),
            "bigPm": _round(r.big_chances_pm, 1),
            "ciLow": (team_ci.get((r.competition_key, int(r.team_id))) or {}).get("ci_low"),
            "ciHigh": (team_ci.get((r.competition_key, int(r.team_id))) or {}).get("ci_high"),
        }
        for c in pct_cols:
            short = c.replace("_pct", "")
            rec[f"{short}Pct"] = _round(getattr(r, c), 0)
        team_records.append(rec)
    (data_dir / "teams.json").write_text(json.dumps(team_records, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # model.json
    model_out = json.loads(json.dumps(metrics, ensure_ascii=False))
    effects_out = []
    for r in effects.itertuples():
        if r.kind == "geometry_spline":
            continue
        effects_out.append(
            {
                "kind": r.kind,
                "feature": r.readable,
                "label": _effect_label({"readable": r.readable, "kind": r.kind}),
                "coef": _round(r.coef, 3),
                "or": _round(r.odds_ratio, 3),
            }
        )
    model_out["effects_full"] = effects_out
    (data_dir / "model.json").write_text(json.dumps(model_out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # meta.json
    insights = _insights(matches, players, teams, metrics)
    meta = {
        "generatedAt": time.strftime("%Y-%m-%d", time.localtime()),
        "title": "GoalScope · 球门视角",
        "stats": {
            "matches": int(diagnostics["matches"]),
            "events": int(diagnostics["events"]),
            "shots": int(diagnostics["shots"]),
            "players": int(len(players)),
            "teams": int(len(teams)),
            "tournaments": 2,
            "modelShots": int(metrics["sample"]["shots_model"]),
            "modelGoals": int(metrics["sample"]["goals"]),
        },
        "model": {
            "logLoss": metrics["cv"]["logistic"]["full_360"]["log_loss"],
            "logLossBase": metrics["cv"]["logistic"]["base"]["log_loss"],
            "logLossContext": metrics["cv"]["logistic"]["context"]["log_loss"],
            "logLossSB": metrics["cv"]["statsbomb_xg"]["log_loss"],
            "auc": metrics["cv"]["logistic"]["full_360"]["auc"],
            "aucSB": metrics["cv"]["statsbomb_xg"]["auc"],
            "brier": metrics["cv"]["logistic"]["full_360"]["brier"],
            "brierSB": metrics["cv"]["statsbomb_xg"]["brier"],
            "delta360": metrics["deltas"]["full_360_vs_context"]["log_loss"],
        },
        "insights": insights,
    }
    (data_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    (data_dir / "briefs.json").write_text(json.dumps(briefs, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    sql_checks_path = REPORTS / "sql_checks.json"
    sql_summary = {"queryCount": 0, "names": []}
    if sql_checks_path.exists():
        sc = json.loads(sql_checks_path.read_text(encoding="utf-8"))
        sql_summary = {"queryCount": len(sc), "names": list(sc.keys())}
    dq["sql"] = sql_summary
    (data_dir / "dq.json").write_text(
        json.dumps(dq, ensure_ascii=False, separators=(",", ":"), default=lambda o: bool(o) if str(type(o)) == "<class 'numpy.bool'>" else (float(o) if hasattr(o, "item") and not isinstance(o, str) else str(o))),
        encoding="utf-8",
    )
    # markdown data-quality report
    dql = ["# GoalScope 数据质量与口径报告\n", f"生成日期：{meta['generatedAt']}\n", "| 检查项 | 当前值 | 期望 / 备注 | 结果 |", "|---|---|---|---|"]
    for ch in dq["checks"]:
        dql.append(f"| {ch['item']} | {ch['value']} | {ch['expect']} | {'PASS' if ch['ok'] else 'FAIL'} |")
    dql.append("\n## 指标口径\n")
    for d in dq["metrics"]:
        dql.append(f"- **{d['name']}**：{d['definition']}")
    dql.append(f"\n## SQL\n\n已通过 DuckDB 校验 {sql_summary['queryCount']} 条业务查询，结果摘要见 `reports/sql_checks.json`。\n")
    (REPORTS / "data_quality.md").write_text("\n".join(dql), encoding="utf-8")
    return meta, insights


def _write_report(meta, insights, matches, players, teams, metrics, effects):
    euro = teams[teams["competition_key"] == "euro2024"].sort_values("xg_diff_pm", ascending=False).reset_index(drop=True)
    wc = teams[teams["competition_key"] == "wc2022"].sort_values("xg_diff_pm", ascending=False).reset_index(drop=True)
    euro_top = euro.iloc[0]
    wc_top = wc.iloc[0]
    best_players = players[players["minutes"] >= 270].sort_values("xg_xa_p90", ascending=False).head(8)
    euro_players = players[(players["competition_key"] == "euro2024") & (players["minutes"] >= 270)].sort_values("xg_xa_p90", ascending=False).head(6)
    top_finish = players[players["shots"] >= 8].assign(g=lambda d: d["goals"] - d["xg"]).sort_values("g", ascending=False).head(5)
    worst_finish = players[players["shots"] >= 8].assign(g=lambda d: d["xg"] - d["goals"]).sort_values("g", ascending=False).head(5)

    cv = metrics["cv"]["logistic"]
    sb = metrics["cv"]["statsbomb_xg"]
    hgb = metrics["cv"]["hgb"]
    d360 = metrics["deltas"]["full_360_vs_context"]["log_loss"]
    dctx = metrics["deltas"]["context_vs_base"]["log_loss"]
    ext = metrics["external_tournament"]
    ab = pd.DataFrame(metrics["ablation"]).sort_values("log_loss")
    fx = effects[effects["kind"] != "geometry_spline"].copy()
    fx["label"] = [_effect_label(r) for _, r in fx.iterrows()]
    show_effect_kinds = ["per_1sd", "flag_vs_not"]
    fx_show = fx[fx["kind"].isin(show_effect_kinds)].sort_values("coef", key=np.abs, ascending=False)

    lines = []
    lines.append("# GoalScope：把一次射门拆成 360 度\n")
    lines.append("**欧洲杯 2024 × 世界杯 2022｜自建 xG、360° 防守站位消融与比赛/球员/球队分析**\n")
    lines.append(f"生成日期：{meta['generatedAt']} · 在线工作台：https://qq3505671095-coder.github.io/goalscope/\n")
    lines.append("## 一页摘要\n")
    for ins in insights:
        lines.append(f"- **{ins['title']}**：{ins['body']}")
    lines.append("")
    lines.append("## 1. 项目定位与数据\n")
    lines.append(
        "这不是一篇论文，而是一个可复现、可交互、可对外展示的足球数据分析产品：从 StatsBomb Open Data 拉取 "
        f"**{meta['stats']['matches']} 场比赛、{meta['stats']['events']:,} 条事件**，清洗出 **{meta['stats']['shots']:,} 次射门** 与 "
        f"**{meta['stats']['players']:,} 名有出场时间的球员**，训练透明的 xG 模型，并把结果做成静态看板。\n"
    )
    lines.append(
        "- **欧洲杯 2024**：51 场，全部非点球射门都带 360° 定格帧（含点球时覆盖率 99.1%）。\n"
        "- **世界杯 2022**：64 场，全部非点球射门都带 360° 定格帧（含点球时覆盖率 98.5%）。\n"
        "- 点球与点球大战被排除在 xG 建模之外（点球是另一类固定赔率事件）；点球仍保留在比赛的累计 xG 与射门图中。\n"
        "- 全部事件均在持球球队的进攻方向坐标系中（x=120 为对方球门）；防守事件同样如此，因此 PPDA 与高位夺回按“持球方半场”口径换算。\n"
    )
    lines.append("## 2. 方法与工程实现\n")
    lines.append(
        "### 2.1 特征工程\n\n"
        "- **位置基线**：射门点到球门中心 (120, 40) 的距离、对两根门柱 (120, 36)/(120, 44) 的张角。\n"
        "- **射门情境**：部位、技术动作、射门类型、进攻来源、是否一脚触球、是否受压迫、是否折射、是否单刀。\n"
        "- **360° 防守站位**：射门锥（射门点—两根门柱构成的三角形）内防守者数、最近防守者距离、5 码内防守者数、门将离球门中心距离、门将离门线距离。\n"
        "- 位置与情境变量用样条 + one-hot 进入逻辑回归；梯度提升树作为稳健性对照，但交叉验证表现更差，因此最终采用逻辑回归。\n"
        "- **机会创造口径**：xA = 关键传球所助攻射门的 xG 之和；SCA = 同一次进攻中射门前的最后两个进攻动作（传球 / 成功过人 / 造犯规 / 前一次射门），同一球员对同一射门最多计一次，不把当前射门本身计入。\n"
    )
    lines.append(
        "### 2.2 验证设计\n\n"
        "- **按比赛分组的 5 折交叉验证**（StratifiedGroupKFold）：同一场比赛的射门不会同时出现在训练与验证折，避免“同场泄漏”。\n"
        "- **跨赛事外部验证**：欧洲杯训练 → 世界杯测试，以及反向；同一套特征、同一套缺失值处理。\n"
        "- **配对 bootstrap**：以比赛为重采样单位，对模型间逐射门损失差做 2,000 次重采样，给出 95% 置信区间。\n"
        "- **指标**：log loss、Brier score、AUC、ECE（10 个分位箱）与校准斜率；StatsBomb 自有 xG 作为参考基准（不是我们训练出来的，且在同一批射门上直接评估，因此只作标尺）。\n"
    )
    lines.append("## 3. xG 模型结果\n")
    lines.append(f"建模样本：{metrics['sample']['shots_model']:,} 次非点球射门（欧洲杯 {metrics['sample']['by_competition']['euro2024']['shots']:,}、世界杯 {metrics['sample']['by_competition']['wc2022']['shots']:,}），{metrics['sample']['goals']} 粒进球，进球率 {metrics['sample']['goal_rate']*100:.2f}%。\n")
    lines.append("| 模型（5 折 OOF） | Log loss | Brier | AUC | ECE |\n|---|---:|---:|---:|---:|")
    rows = [
        ("逻辑回归 · 距离+角度", cv["base"]),
        ("逻辑回归 + 射门情境", cv["context"]),
        ("逻辑回归 + 射门情境 + 360", cv["full_360"]),
        ("GBDT + 360（对照）", hgb["full_360"]),
        ("StatsBomb xG（参考）", sb),
    ]
    for name, met in rows:
        lines.append(f"| {name} | {met['log_loss']:.4f} | {met['brier']:.4f} | {met['auc']:.3f} | {met['ece']:.4f} |")
    lines.append("")
    lines.append(
        f"- 射门情境相对位置基线：log loss Δ {dctx['delta']:.4f}（95% CI [{dctx['ci_low']:.4f}, {dctx['ci_high']:.4f}]）。\n"
        f"- 360° 相对射门情境：log loss Δ {d360['delta']:.4f}（95% CI [{d360['ci_low']:.4f}, {d360['ci_high']:.4f}]）；Brier 同步下降 {abs(metrics['deltas']['full_360_vs_context']['brier']['delta']):.4f}，但 Brier 的 95% CI 刚好跨 0，证据不如 log loss 稳健。\n"
        f"- AUC 从 {cv['context']['auc']:.3f} 升至 {cv['full_360']['auc']:.3f}；距离+角度基线只有 {cv['base']['auc']:.3f}。\n"
        "- GBDT 的 log loss 明显劣于逻辑回归，样本量（2,734 次射门）不足以支撑高方差树模型；这也提醒我们不要盲目上复杂模型。\n"
    )
    lines.append("### 3.1 跨赛事外部验证\n")
    lines.append("| 训练 → 测试 | 基线 | +情境 | +360 | StatsBomb xG |\n|---|---:|---:|---:|---:|")
    for key, label in [("train_euro2024_test_wc2022", "欧洲杯 → 世界杯"), ("train_wc2022_test_euro2024", "世界杯 → 欧洲杯")]:
        e = ext[key]
        lines.append(f"| {label} | {e['base']['log_loss']:.4f} | {e['context']['log_loss']:.4f} | {e['full_360']['log_loss']:.4f} | {e['statsbomb_xg']['log_loss']:.4f} |")
    lines.append("\n表中为 log loss（越低越好）。两个方向都呈现“基线 > +情境 > +360”的排序，但跨赛事后与 StatsBomb xG 的差距会扩大——这正是外部验证应该暴露的东西。\n")
    lines.append("### 3.2 360° 各组特征的消融\n")
    lines.append("| 规格 | Log loss | Brier | AUC |\n|---|---:|---:|---:|")
    name_map = {"geometry": "距离+角度", "geometry+flags": "+ 射门标志", "geometry+body_part": "+ 部位/技术/来源", "geometry+context": "+ 全部情境", "context+cone": "+ 锥内/5码防守者", "context+nearest": "+ 最近防守者距离", "context+keeper": "+ 门将位置", "full_360": "+ 全部 360"}
    for r in ab.itertuples():
        lines.append(f"| {name_map.get(r.spec, r.spec)} | {r.log_loss:.4f} | {r.brier:.4f} | {r.auc:.3f} |")
    lines.append("")
    lines.append("单看每组 360 特征，门将位置带来的增益最大；合并后比任何单一组都好，说明“谁在射、谁在挡、门将站哪”是互补信息。\n")
    lines.append("### 3.3 怎么解释这些系数\n")
    lines.append("| 变量 | 赔率比（OR） | 方向 |\n|---|---:|---|")
    for r in fx_show.itertuples():
        direction = "提高进球概率" if r.coef > 0 else "降低进球概率"
        lines.append(f"| {r.label} | {r.odds_ratio:.2f} | {direction} |")
    lines.append(
        "\n- 门将每离门线远 1 个标准差，进球赔率约 ×1.63；被射门锥内防守者数每多 1 个标准差，约 ×0.68；最近防守者每远 1 个标准差，约 ×1.47。\n"
        "- 这些是条件相关，不是因果：出击的门将往往面对的是被打穿后的单刀，而不是“出击导致丢球”。\n"
    )
    lines.append("## 4. 比赛、球员与球队洞察\n")
    lines.append("### 4.1 球队：xG 差与结果\n")
    lines.append(f"- 欧洲杯 xG 差第一：{TEAM_CN.get(euro_top['team'], euro_top['team'])} +{euro_top['xg_diff_pm']:.2f}/场（{int(euro_top['matches'])} 场），最终成绩 {int(euro_top['wins'])} 胜 {int(euro_top['draws'])} 平 {int(euro_top['losses'])} 负。\n")
    lines.append(f"- 世界杯 xG 差第一：{TEAM_CN.get(wc_top['team'], wc_top['team'])} +{wc_top['xg_diff_pm']:.2f}/场（{int(wc_top['matches'])} 场），最终成绩 {int(wc_top['wins'])} 胜 {int(wc_top['draws'])} 平 {int(wc_top['losses'])} 负。\n")
    lines.append("- 冠军不是 xG 差的自动函数：门前终结、门将表现、定位球、比赛管理和签表都在叙事里。\n")
    lines.append("### 4.2 机会创造（≥270 分钟）\n")
    lines.append("| 球员 | 赛事 | 球队 | 分钟 | 进球 | xG | xA | xG+xA/90 |\n|---|---|---|---:|---:|---:|---:|---:|")
    for r in best_players.itertuples():
        lines.append(f"| {short_name(r.player)} | {meta_short(r.competition_key)} | {TEAM_CN.get(r.team, r.team)} | {r.minutes:.0f} | {int(r.goals)} | {r.xg:.2f} | {r.xa:.2f} | {r.xg_xa_p90:.2f} |")
    lines.append("")
    lines.append("### 4.3 终结：超额与低迷（≥8 次射门）\n")
    lines.append("| 球员 | 球队 | 射门 | 进球 | xG | 进球−xG |\n|---|---|---:|---:|---:|---:|")
    for r in top_finish.itertuples():
        lines.append(f"| {short_name(r.player)} | {TEAM_CN.get(r.team, r.team)} | {int(r.shots)} | {int(r.goals)} | {r.xg:.2f} | {r.goals - r.xg:+.2f} |")
    lines.append("\n低迷组（xG−进球最大）：\n")
    lines.append("| 球员 | 球队 | 射门 | 进球 | xG | xG−进球 |\n|---|---|---:|---:|---:|---:|")
    for r in worst_finish.itertuples():
        lines.append(f"| {short_name(r.player)} | {TEAM_CN.get(r.team, r.team)} | {int(r.shots)} | {int(r.goals)} | {r.xg:.2f} | {r.xg - r.goals:+.2f} |")
    lines.append("\n> 终结超额在少量射门上噪声很大，这张表只能作为“下一次内容选题/球探讨论”的线索，不能直接推断球员真实终结能力。\n")
    lines.append("## 5. 产品：在线研究工作台能做什么\n")
    lines.append(
        "1. **比赛复盘**：选赛事与比赛，查看自动生成的中文简报、双方射门图（圆大小 = xG、实心 = 进球）、累计 xG 曲线与关键数据对比；可打印/导出 PDF。\n"
        "2. **球员球探**：按赛事/球队/分钟筛选与多种指标排序；点击球员查看个人射门图、xG/xA/SCA/每 90、bootstrap 95% CI、同赛事同位置百分位、相似球员与两球员对比；可打印球探报告。\n"
        "3. **球队风格**：xG 进攻/防守散点图 + 基于赛事内百分位的雷达图；xG 差/场附带按比赛 bootstrap 95% CI。\n"
        "4. **模型方法**：交叉验证与外部验证指标、360 消融、校准曲线、赔率比与局限说明。\n"
        "5. **数据口径**：12 项数据质量对账（xG/xA/分钟/360 覆盖率）、指标定义与 15 条 DuckDB SQL 校验结果。\n"
    )
    lines.append("## 6. 必须写清的局限\n")
    lines.append(
        "1. 只覆盖两届国家队大赛，结论不能外推到俱乐部/联赛；球队风格与球员角色也受赛程与对手影响。\n"
        "2. xG 模型不是因果模型；360 变量与射门结果是同时点测量，且 StatsBomb 360 定格帧只包含镜头可见范围内的球员，系数只能解释为条件相关。\n"
        "3. StatsBomb xG 是专有模型，且使用方数据同一批射门直接评估（未做交叉验证），这里只把它当行业标尺，不宣称“超越了 StatsBomb”。\n"
        "4. 点球大战（period 5）按常规统计口径排除，淘汰赛加时赛已计入；比赛累计 xG 使用 StatsBomb xG，建模与消融使用自建 xG。\n"
        "5. 分钟数由事件时间戳（含补时）计算；换人/红牌按事件处理，与官方公布的“90 分钟口径”可能差几分钟。\n"
        "6. PPDA 的分母只含抢断、拦截、犯规，不含压迫事件，且未做比分领先/落后调整；高位夺回定义为对手持球时在对手球门 40 码区域内（持球方坐标 x≤40）夺回球权。\n"
        "7. 数据来自 StatsBomb Open Data，非商业研究展示使用；再次分发/商用前需阅读其条款。\n"
    )
    lines.append("## 7. 复现\n")
    lines.append(
        "```powershell\npy -3 -m pip install -r requirements.txt\n"
        "py -3 -m goalscope download --workers 4\n"
        "py -3 -m goalscope build\n"
        "py -3 -m goalscope model\n"
        "py -3 -m goalscope sql\n"
        "py -3 -m goalscope report\n"
        "```\n"
        "\n原始 JSON 约 350MB，保存在 `data/raw/`（已 gitignore）；处理后的 CSV 与看板 JSON 可复现。\n"
    )
    lines.append("---\n数据：StatsBomb Open Data · 分析、建模、工作台与报告：林存哲 / GoalScope\n")
    (REPORTS / "analysis_report.md").write_text("\n".join(lines), encoding="utf-8")

    # README (kept in sync with numbers)
    best_p = players[players["minutes"] >= 270].sort_values("xg_xa_p90", ascending=False).iloc[0]
    readme = []
    readme.append("# GoalScope · 比赛与球探研究台\n")
    readme.append("> 用 StatsBomb 欧洲杯 2024 与世界杯 2022 的 115 场比赛，读比赛简报、看射门图、做球员球探，并把 xG 模型的增量证据讲清楚。\n")
    readme.append(
        "- 在线工具：https://qq3505671095-coder.github.io/goalscope/\n"
        "- 代码仓库：https://github.com/qq3505671095-coder/goalscope\n"
    )
    readme.append("## 工具做什么\n")
    readme.append(
        "- **比赛研究**：左侧比赛索引 + 右侧比赛简报；支持赛事切换、比赛搜索、射门图、累计 xG、关键事实对比和射门明细筛选；可打印/导出比赛简报。\n"
        "- **球探**：按赛事、球队、位置、分钟门槛、指标排序和文本搜索找球员；打开球探档案看个人射门图、每 90 指标、同赛事同位置百分位、相似球员和两球员对比；可打印球探报告。\n"
        "- **球队**：每场 xG 进攻×防守散点、xG 差榜、赛事内百分位雷达与按比赛 bootstrap 区间。\n"
        "- **模型证据 / 数据口径**：把 xG 模型、360° 消融、校准、外部验证、赔率比、数据质量与 SQL 查询放在可查页面。\n"
    )
    readme.append("## 证据范围与核心结果\n")
    readme.append(
        "证据范围：欧洲杯 2024 + 世界杯 2022，共 115 场比赛、422,561 条事件、2,769 次射门。"
        "项目从原始事件流重建比赛/球员/球队数据集，自建透明 xG 模型，并用 StatsBomb 360° 定格帧研究"
        "“射门锥内防守者、最近防守人、门将站位”到底能带来多少增量。核心判断是：log loss 改善得到区间支持，Brier 改善的区间跨 0，证据并不一致。\n"
    )
    readme.append("## 核心结果\n")
    readme.append(f"- **样本**：115 场（欧洲杯 51 + 世界杯 64）、422,561 条事件、2,769 次射门、{meta['stats']['players']:,} 名有出场时间球员；2,734 次非点球射门全部带 360° 定格帧。\n")
    readme.append(f"- **xG 模型（5 折按比赛分组）**：距离+角度 log loss {cv['base']['log_loss']:.4f} → 加射门情境 {cv['context']['log_loss']:.4f} → 加 360° 防守站位 **{cv['full_360']['log_loss']:.4f}**；AUC {cv['base']['auc']:.3f} → {cv['context']['auc']:.3f} → **{cv['full_360']['auc']:.3f}**。\n")
    readme.append(f"- **360° 增量**：相对情境模型 log loss Δ {d360['delta']:.4f}，按比赛配对 bootstrap 95% CI [{d360['ci_low']:.4f}, {d360['ci_high']:.4f}]；Brier {cv['context']['brier']:.4f} → {cv['full_360']['brier']:.4f}（CI 跨 0，证据较弱）。\n")
    readme.append(f"- **与 StatsBomb xG 的差距**：自建最佳 {cv['full_360']['log_loss']:.4f} vs StatsBomb {sb['log_loss']:.4f}（参考基准，非同类交叉验证）；外部跨赛事验证方向一致（见报告）。\n")
    readme.append(f"- **球员/球队洞察**：{short_name(best_p['player'])} 每 90 分钟 xG+xA {best_p['xg_xa_p90']:.2f}（≥270 分钟）居首；欧洲杯 xG 差第一是葡萄牙（+{euro_top['xg_diff_pm']:.2f}/场），冠军西班牙 +{euro[euro['team'] == 'Spain']['xg_diff_pm'].iloc[0]:.2f}/场。\n")
    readme.append("## 工作台入口\n")
    readme.append(
        "- **比赛复盘**：射门图（圆大小 = xG、实心 = 进球）、累计 xG 曲线、射门/大机会/传球数据对比。\n"
        "- **自动比赛简报**：每场自动生成中文述评（结果 vs xG、大机会、最高质量射门、xG+xA 最高球员），支持浏览器打印/导出 PDF。\n"
        f"- **球员球探**：{int((players['shots'] > 0).sum())} 名有射门球员的搜索、筛选、排序；个人射门图、xG/xA/SCA/每 90、bootstrap 95% CI、同位置百分位、相似球员与两球员对比。\n"
        "- **球队风格**：进攻/防守 xG 散点图 + 百分位雷达图（传球份额、PPDA、高位夺回、压迫、推进传球等）。\n"
        "- **模型方法**：交叉验证/外部验证表、360 消融、校准曲线、赔率比与局限说明。\n"
        "- **数据口径**：12 项数据质量对账、指标定义与 15 条 DuckDB SQL 校验结果。\n"
    )
    readme.append("![GoalScope 比赛与球探研究台截图](docs/screenshot.png)\n")
    readme.append("## 文档与术语\n")
    readme.append(
        "- [GLOSSARY.md](GLOSSARY.md)：xG、xA、SCA、360° Context、百分位池与球探术语。\n"
        "- [docs/adr/0001-match-cluster-uncertainty.md](docs/adr/0001-match-cluster-uncertainty.md)：按比赛簇做 bootstrap 的原因。\n"
        "- [docs/adr/0002-match-first-research-workbench.md](docs/adr/0002-match-first-research-workbench.md)：比赛优先的研究工作台与领域内搜索。\n"
    )
    readme.append("## 快速开始\n")
    readme.append(
        "```powershell\npy -3 -m pip install -r requirements.txt\n"
        "py -3 -m goalscope download --workers 4   # 约 350MB 原始 JSON，已 gitignore\n"
        "py -3 -m goalscope build\n"
        "py -3 -m goalscope model\n"
        "py -3 -m goalscope sql\n"
        "py -3 -m goalscope report\n"
        "py -3 -m unittest discover -s tests -v\n```\n"
    )
    readme.append("## 目录\n")
    readme.append(
        "```text\ngoalscope/\n├─ config.json                # 赛事与建模配置\n├─ goalscope/\n│  ├─ download.py             # 可断点续传的 StatsBomb 下载器\n│  ├─ build.py                # 事件 → 射门/球员/球队数据集\n│  ├─ features.py             # 射门几何 + 360 特征 + 时间解析\n│  ├─ model.py                # 三档 xG 模型、CV、外部验证、bootstrap\n│  └─ report.py               # 看板数据、中文报告、README\n├─ data/processed/            # 可供复现的派生数据（CSV/JSON）\n├─ docs/                      # GitHub Pages 静态看板\n├─ reports/analysis_report.md # 完整中文分析报告\n└─ tests/                     # 单元测试 + 数据不变量检查\n```\n"
    )
    readme.append("## 数据与方法要点\n")
    readme.append(
        "- **数据**：StatsBomb Open Data（Euro 2024：competition 55 / season 282；World Cup 2022：competition 43 / season 106）。360° 定格帧嵌在射门事件的 `shot.freeze_frame` 中，无需额外下载 three-sixty 文件。\n"
        "- **坐标**：StatsBomb 事件坐标在持球方进攻方向下归一化（x=120 为对方球门）；防守事件同样按持球方方向记录，因此 PPDA/高位夺回需要换到“持球方半场”口径。\n"
        "- **xG 建模**：排除点球（35 次）与点球大战（period 5）；建模样本 2,734 次射门、250 球。特征 = 距离/角度（样条）+ 部位/技术/类型/进攻来源 + 4 个射门标志 + 5 个 360 防守特征。\n"
        "- **机会创造口径**：xA 为关键传球所助攻射门的 xG 之和；SCA 为同一次进攻中射门前的最后两个进攻动作（传球/成功过人/造犯规/前一次射门），同一球员对同一射门最多计一次，不含当前射门本身。\n"
        "- **验证**：StratifiedGroupKFold(5) 按 match_id 分组；跨赛事外部验证（欧洲杯→世界杯 / 世界杯→欧洲杯）；按比赛的配对 bootstrap（2,000 次）给 log loss/Brier 差值置信区间。\n"
        "- **指标说明**：StatsBomb xG 是专有模型、在同一批射门上直接评估，只作行业标尺；本项目不声称超过它。\n"
    )
    readme.append("## 局限\n")
    readme.append(
        "- 只覆盖两届国家队大赛，不能外推到俱乐部/联赛；球员每 90 数据以事件时间戳（含补时）计算。\n"
        "- xG 与 360 变量是条件相关而非因果；射门锥内防守者、门将站位与射门结果在同时点测量；360 定格帧只包含镜头可见范围内的球员。\n"
        "- 终结超额（进球−xG）在少量射门上噪声很大，只作线索。\n"
        "- 数据版权归 StatsBomb 所有，本项目仅用于非商业研究/作品展示；再次分发或商用前请阅读其开放数据条款。\n"
    )
    career = ["# GoalScope 面试准备材料\n", "> 本地材料，不进入公开仓库。\n"]
    career.append("## 简历写法（3 条）\n")
    career.append(
        f"- 基于 StatsBomb 115 场欧洲杯/世界杯事件流（42.3 万条事件、2,769 次射门）搭建可复现分析管线：Python 清洗、SQLite/DuckDB 指标层、15 条 SQL 校验与数据质量对账，产出在线交互看板与中文报告。\n"
        f"- 自建透明 xG 模型：距离/角度 → 射门情境 → 360° 防守站位三档递进；按比赛分组 5 折交叉验证下 log loss {cv['base']['log_loss']:.3f} → {cv['context']['log_loss']:.3f} → **{cv['full_360']['log_loss']:.3f}**，AUC {cv['base']['auc']:.3f} → **{cv['full_360']['auc']:.3f}**；360° 增量经按比赛配对 bootstrap（2,000 次）检验。\n"
        f"- 把模型/指标产品化：输出 115 场自动比赛简报、球员同位置百分位 + 相似球员 + bootstrap 置信区间 + 两球员对比，支持打印/导出 PDF；识别出 {short_name(best_p['player'])} 等机会创造者与欧洲杯冠军西班牙的 xG 特征。\n"
    )
    career.append("\n## 60–90 秒演示稿\n")
    career.append(
        "“GoalScope 用 StatsBomb 的 115 场欧洲杯和世界杯数据做足球数据分析。我先从 42 万条事件流重建射门、球员和球队数据集，做了一个透明的 xG 模型：只用距离和角度 log loss 是 0.279，加入射门情境后降到 0.266，再加入 360° 的防守者位置、最近防守人和门将站位降到 0.260，AUC 从 0.729 升到 0.788；这个增量我用按比赛的 bootstrap 检验过，Brier 的证据则弱一些。"
        "产品侧有比赛复盘、球员球探和球队风格三个视角：比赛页能看射门图和累计 xG 曲线，球员页有同位置百分位、相似球员、对比和置信区间，还能一键生成可打印的简报。全部数据和 SQL 口径都在报告里写清楚，我也明确标注了 StatsBomb 专有 xG 作为参考基准，不声称超过它。”\n"
    )
    career.append("\n## 面试高频 10 问\n")
    qa = [
        ("为什么用 xG，而不是只看进球/射门？", "进球受门将发挥和随机性影响大；xG 用射门位置、方式、防守站位等估计机会平均质量，更适合评价机会创造与过程。"),
        ("xG 模型的三档特征分别是什么？", "距离+角度（样条）；部位/技术/射门类型/进攻来源 + 一脚触球/受迫/折射/单刀；再加 360° 的射门锥内防守者、最近防守者距离、5 码内防守者、门将离球门中心与离门线距离。"),
        ("怎么防止同场比赛泄漏？", "StratifiedGroupKFold 按 match_id 分组，同一场比赛的射门不会同时出现在训练和验证；另做欧洲杯↔世界杯的跨赛事外部验证。"),
        ("360° 到底提升了多少？", "相对射门情境模型，log loss 从 0.2664 降到 0.2602，Δ −0.0062，按比赛配对 bootstrap 95% CI [−0.0115, −0.0015]；AUC 0.765 → 0.788；Brier 的 CI 跨 0，证据较弱。"),
        ("为什么自建模型没有超过 StatsBomb xG？", "StatsBomb 是专有模型，开放数据里它可能用了更多信息；我们只用 12 个可解释特征，目标是把增量和解释讲清楚。且它是在同一批射门上直接评估，不是同条件的交叉验证。"),
        ("为什么不用 GBDT？", "2,734 次射门、250 粒进球的样本量下，GBDT 交叉验证 log loss 反而更差（0.287），逻辑回归更稳且可解释。"),
        ("相似球员怎么算？", "在同赛事 ≥270 分钟的球员里，对 9 项每 90/比率指标标准化后计算余弦相似度，取最相似的 5 人；它是风格相似度，不是能力排名。"),
        ("置信区间怎么来的？", "按比赛重采样 2,000 次（固定种子）：球员 xG+xA/90、球队 xG 差/场都给出 2.5%–97.5% 分位区间；反映“换一批对手/比赛”的抽样不确定性。"),
        ("自动比赛简报会不会过度解读？", "简报只陈述 xG、比分、大机会、最高质量射门等事实，并固定附上“xG 不是应得胜利判断”的提醒；结论用“结果与机会质量一致/背离”的标签，而不是断言谁该赢。"),
        ("数据和代码有什么局限？", "只覆盖两届国家队大赛；360 帧只包含镜头可见球员；分钟按事件时间戳含补时；PPDA 不含压迫事件；StatsBomb xG 仅作标尺；全部数据仅非商业展示。"),
    ]
    for i, (question, answer) in enumerate(qa, 1):
        career.append(f"{i}. **{question}** {answer}")
    (ROOT / "CAREER_PREP.md").write_text("\n".join(career), encoding="utf-8")
    readme.append("---\n作者：林存哲 · 上海对外经贸大学 · 2026\n")
    (ROOT / "README.md").write_text("\n".join(readme), encoding="utf-8")


def meta_short(key):
    return {"euro2024": "欧洲杯", "wc2022": "世界杯"}.get(key, key)


def build_report_and_site():
    matches, shots, players, teams, tm, pm, diagnostics, metrics, effects = _load()
    meta, insights = _write_site_data(matches, shots, players, teams, tm, pm, diagnostics, metrics, effects)
    _write_report(meta, insights, matches, players, teams, metrics, effects)
    sizes = {p.name: round(p.stat().st_size / 1024, 1) for p in sorted((DOCS / "data").glob("*.json"))}
    print("site data (KB):", json.dumps(sizes, ensure_ascii=False))
    print("report: reports/analysis_report.md; README.md updated")
    return meta


if __name__ == "__main__":
    build_report_and_site()
