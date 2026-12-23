"""GoalScope enrichments: bootstrap CIs, percentiles, similar players, match briefs and data-quality checks."""

from __future__ import annotations

import json
import math

import numpy as np
import pandas as pd

from .config import DATA_PROCESSED, REPORTS, ROOT, SQL

TEAM_CN = {
    "England": "英格兰", "Germany": "德国", "France": "法国", "Spain": "西班牙", "Switzerland": "瑞士",
    "Denmark": "丹麦", "Portugal": "葡萄牙", "Belgium": "比利时", "Croatia": "克罗地亚", "Serbia": "塞尔维亚",
    "Poland": "波兰", "Romania": "罗马尼亚", "Albania": "阿尔巴尼亚", "Slovakia": "斯洛伐克", "Turkey": "土耳其",
    "Ukraine": "乌克兰", "Czech Republic": "捷克", "Italy": "意大利", "Austria": "奥地利", "Hungary": "匈牙利",
    "Netherlands": "荷兰", "Scotland": "苏格兰", "Slovenia": "斯洛文尼亚", "Georgia": "格鲁吉亚", "Tunisia": "突尼斯",
    "Japan": "日本", "Argentina": "阿根廷", "Brazil": "巴西", "Uruguay": "乌拉圭", "Senegal": "塞内加尔",
    "Morocco": "摩洛哥", "South Korea": "韩国", "Australia": "澳大利亚", "Mexico": "墨西哥", "Costa Rica": "哥斯达黎加",
    "Iran": "伊朗", "Saudi Arabia": "沙特阿拉伯", "Wales": "威尔士", "Canada": "加拿大", "United States": "美国",
    "Cameroon": "喀麦隆", "Ecuador": "厄瓜多尔", "Qatar": "卡塔尔", "Ghana": "加纳",
}

SHORT_NAMES = {
    "Lionel Andrés Messi Cuccittini": "Lionel Messi", "Cristiano Ronaldo dos Santos Aveiro": "Cristiano Ronaldo",
    "Kylian Mbappé Lottin": "Kylian Mbappé", "Lamine Yamal Nasraoui Ebana": "Lamine Yamal", "Raphael Dias Belloli": "Raphinha",
    "Neymar da Silva Santos Junior": "Neymar", "Cody Mathès Gakpo": "Cody Gakpo", "Daniel Olmo Carvajal": "Dani Olmo",
    "Bruno Miguel Borges Fernandes": "Bruno Fernandes", "Bernardo Mota Veiga de Carvalho e Silva": "Bernardo Silva",
    "Kléper Laveran Lima Ferreira": "Pepe", "Rúben Santos Gato Alves Dias": "Rúben Dias", "João Pedro Cavaco Cancelo": "João Cancelo",
    "Vitor Machado Ferreira": "Vitinha", "Diogo Meireles Costa": "Diogo Costa", "Rafael Alexandre Conceição Leão": "Rafael Leão",
    "João Maria Lobo Alves Palhinha Gonçalves": "João Palhinha", "Julián Álvarez": "Julián Álvarez",
    "Lautaro Javier Martínez": "Lautaro Martínez", "Álvaro Borja Morata Martín": "Álvaro Morata",
}

PCT_METRICS = ["xg_p90", "xa_p90", "xg_xa_p90", "sca_p90", "shots_p90", "xg_per_shot", "pass_pct", "progressive_passes_p90", "pressures_p90"]
SIM_FEATURES = ["xg_p90", "xa_p90", "sca_p90", "shots_p90", "xg_per_shot", "progressive_passes_p90", "progressive_carries_p90", "pressures_p90", "pass_pct"]


def short_name(name: str) -> str:
    return SHORT_NAMES.get(name, name)


def compute_player_ci(players: pd.DataFrame, pm: pd.DataFrame, n_boot: int = 2000, seed: int = 42):
    """Cluster bootstrap (resample matches within tournament) for xG+xA per 90, players with >=270 minutes."""
    rng = np.random.default_rng(seed)
    out = {}
    qualified = players[(players["minutes"] >= 270)]
    for comp, q in qualified.groupby("competition_key"):
        psub = pm[pm["competition_key"] == comp]
        matches = np.sort(psub["match_id"].unique())
        m = len(matches)
        idx = {int(mid): i for i, mid in enumerate(matches)}
        for r in q.itertuples():
            g = psub[psub["player_id"] == r.player_id]
            if g.empty:
                continue
            vec_x = np.zeros(m)
            vec_min = np.zeros(m)
            ii = g["match_id"].map(idx).to_numpy()
            np.add.at(vec_x, ii, (g["xg"] + g["xa"]).to_numpy(dtype=float))
            np.add.at(vec_min, ii, g["minutes"].to_numpy(dtype=float))
            point = 90.0 * vec_x.sum() / vec_min.sum()
            W = rng.multinomial(m, [1.0 / m] * m, size=n_boot).astype(float)
            bs = 90.0 * (W @ vec_x) / np.maximum(W @ vec_min, 1e-9)
            out[(comp, int(r.player_id))] = {
                "point": round(float(point), 3),
                "ci_low": round(float(np.percentile(bs, 2.5)), 3),
                "ci_high": round(float(np.percentile(bs, 97.5)), 3),
            }
    return out


def compute_team_ci(teams: pd.DataFrame, tm: pd.DataFrame, n_boot: int = 2000, seed: int = 43):
    rng = np.random.default_rng(seed)
    out = {}
    tm = tm.copy()
    tm["xg_diff"] = tm["xg_for"] - tm["xg_against"]
    for comp, tsub in tm.groupby("competition_key"):
        for tid, g in tsub.groupby("team_id"):
            arr = g["xg_diff"].to_numpy(dtype=float)
            m = len(arr)
            if m == 0:
                continue
            idx = rng.integers(0, m, size=(n_boot, m))
            bs = arr[idx].mean(axis=1)
            out[(comp, int(tid))] = {
                "point": round(float(arr.mean()), 3),
                "ci_low": round(float(np.percentile(bs, 2.5)), 3),
                "ci_high": round(float(np.percentile(bs, 97.5)), 3),
            }
    return out


def compute_percentiles(players: pd.DataFrame):
    """Percentile within tournament × position group using the >=270-minute pool (fallback: tournament)."""
    out = {}
    for comp, g in players.groupby("competition_key"):
        pool = g[g["minutes"] >= 270]
        for r in g.itertuples():
            grp = pool[pool["position_group"] == r.position_group]
            if len(grp) < 8:
                grp = pool
            rec = {}
            for m in PCT_METRICS:
                vals = pd.to_numeric(grp[m], errors="coerce").dropna()
                val = getattr(r, m)
                if len(vals) == 0 or pd.isna(val):
                    rec[m] = None
                else:
                    rec[m] = round(float((vals <= val).mean() * 100.0), 1)
            out[(comp, int(r.player_id))] = rec
    return out


def compute_similar(players: pd.DataFrame, top_n: int = 5):
    """Cosine similarity on standardized per-90 profiles among >=270-minute players in the same tournament."""
    out = {}
    q = players[players["minutes"] >= 270]
    for comp, g in q.groupby("competition_key"):
        X = g[SIM_FEATURES].apply(pd.to_numeric, errors="coerce")
        X = X.fillna(X.mean())
        sd = X.std(ddof=0).replace(0, 1.0)
        M = ((X - X.mean()) / sd).to_numpy(dtype=float)
        norms = np.linalg.norm(M, axis=1)
        norms[norms == 0] = 1.0
        S = (M @ M.T) / np.outer(norms, norms)
        ids = g["player_id"].to_numpy()
        names = g["player"].tolist()
        teams = g["team"].tolist()
        pos = g["position_group"].tolist()
        mins = g["minutes"].to_numpy()
        for i in range(len(g)):
            order = np.argsort(-S[i])
            rec = []
            for j in order:
                if j == i:
                    continue
                rec.append(
                    {
                        "player_id": int(ids[j]),
                        "player": short_name(names[j]),
                        "team": teams[j],
                        "team_cn": TEAM_CN.get(teams[j], teams[j]),
                        "position_group": pos[j],
                        "minutes": int(round(float(mins[j]))),
                        "similarity": round(float(S[i, j]), 3),
                    }
                )
                if len(rec) >= top_n:
                    break
            out[(comp, int(ids[i]))] = rec
    return out


def build_briefs(matches: pd.DataFrame, shots: pd.DataFrame, pm: pd.DataFrame):
    """Rule-based Chinese match briefs from xG, result, big chances and top performers."""
    briefs = {}
    for r in matches.itertuples():
        mid = int(r.match_id)
        s = shots[shots["match_id"] == mid]
        h, a = r.home_team, r.away_team
        hc, ac = TEAM_CN.get(h, h), TEAM_CN.get(a, a)
        hs, as_ = int(r.home_score), int(r.away_score)
        hx, ax = float(r.home_xg), float(r.away_xg)
        hbig = int((s[(s["team"] == h) & (s["statsbomb_xg"] >= 0.3)]).shape[0])
        abig = int((s[(s["team"] == a) & (s["statsbomb_xg"] >= 0.3)]).shape[0])
        mpm = pm[pm["match_id"] == mid].copy()
        mpm["xgxa"] = mpm["xg"] + mpm["xa"]
        top = mpm.sort_values("xgxa", ascending=False).iloc[0] if len(mpm) else None
        big = s.sort_values("statsbomb_xg", ascending=False).iloc[0] if len(s) else None
        result = "home" if hs > as_ else "away" if as_ > hs else "draw"
        res_team = h if result == "home" else a if result == "away" else None
        xg_winner = h if hx - ax > 0.15 else a if ax - hx > 0.15 else None
        if res_team and xg_winner == res_team:
            body = f"结果与机会质量一致：{TEAM_CN.get(res_team, res_team)} 以更高的 xG 拿下比赛。"
            tag = "结果与 xG 一致"
        elif res_team and xg_winner and xg_winner != res_team:
            body = (
                f"机会质量与结果背离：{TEAM_CN.get(xg_winner, xg_winner)} 的 xG 更高（{max(hx, ax):.2f} vs {min(hx, ax):.2f}），"
                f"但 {TEAM_CN.get(res_team, res_team)} 拿到了结果。xG 描述机会质量，不直接等于“应得胜利”。"
            )
            tag = "结果与 xG 背离"
        elif res_team:
            body = "双方机会质量接近，比赛由细节和终结效率决定。"
            tag = "势均力敌"
        else:
            body = "双方 xG 与比分都比较接近，平局并不意外。" if abs(hx - ax) < 0.35 else "双方 xG 存在差距，但比分最终持平。"
            tag = "平局"
        headline = f"{hc} {hs}–{as_} {ac}：xG {hx:.2f}–{ax:.2f}"
        bullets = [
            f"射门 {int(r.home_shots)}–{int(r.away_shots)}；大机会（xG≥0.3）{hbig}–{abig}。",
        ]
        if top is not None:
            bullets.append(f"本场 xG+xA 最高：{short_name(top.player)}（{top.xg:.2f} xG + {top.xa:.2f} xA）。")
        if big is not None:
            bullets.append(f"最高质量射门：{short_name(big.player)} {int(big.minute)}'，xG {big.statsbomb_xg:.2f}（{'进球' if big.is_goal else '未进'}）。")
        briefs[str(mid)] = {
            "tag": tag,
            "headline": headline,
            "body": body,
            "bullets": bullets,
            "note": "自动简报基于 StatsBomb xG 与事件统计；xG 是机会质量指标，不是对比赛结果的“应该”判断。",
        }
    return briefs


def build_data_quality(players, teams, shots, pm, tm, matches):
    non_pen = shots[shots["is_penalty"] == 0]
    checks = [
        {"item": "比赛数", "value": f"{len(matches)} 场（欧洲杯 51 / 世界杯 64）", "expect": "115", "ok": len(matches) == 115},
        {"item": "射门数", "value": f"{len(shots):,} 次（非点球 {len(non_pen):,}）", "expect": "2,769 / 2,734", "ok": len(shots) == 2769 and len(non_pen) == 2734},
        {"item": "进球数（射门结果）", "value": f"{int(shots['is_goal'].sum())} 球", "expect": "276", "ok": int(shots["is_goal"].sum()) == 276},
        {"item": "球员数（有出场时间）", "value": f"{len(players):,} 名", "expect": "1,173", "ok": len(players) == 1173},
        {"item": "球队-赛事行", "value": f"{len(teams)} 行（24 + 32）", "expect": "56", "ok": len(teams) == 56},
        {"item": "点球大战是否排除", "value": "是（period 5 已排除）", "expect": "period ≤ 4", "ok": bool((shots["period"] <= 4).all())},
        {
            "item": "xG 总额对账（射门 vs 球员 vs 球队）",
            "value": f"{shots['statsbomb_xg'].sum():.2f} / {players['xg'].sum():.2f} / {teams['xg_for'].sum():.2f}",
            "expect": f"最大差 ≤ 0.02；球员逐场表 {pm['xg'].sum():.2f}",
            "ok": abs(shots["statsbomb_xg"].sum() - players["xg"].sum()) < 0.02 and abs(shots["statsbomb_xg"].sum() - teams["xg_for"].sum()) < 0.02 and abs(pm["xg"].sum() - players["xg"].sum()) < 0.02,
        },
        {
            "item": "xA 对账（球员 vs 逐场表）",
            "value": f"{players['xa'].sum():.2f} / {pm['xa'].sum():.2f}",
            "expect": "差值 ≤ 0.02",
            "ok": abs(players["xa"].sum() - pm["xa"].sum()) < 0.02,
        },
        {
            "item": "分钟数对账（球员 vs 逐场表）",
            "value": f"{players['minutes'].sum():,.1f} / {pm['minutes'].sum():,.1f}",
            "expect": "差值 ≤ 1 分钟",
            "ok": abs(players["minutes"].sum() - pm["minutes"].sum()) <= 1.0,
        },
        {
            "item": "非点球射门 360° 覆盖率",
            "value": f"{non_pen['has_freeze'].mean()*100:.1f}%（{int(non_pen['has_freeze'].sum()):,}/{len(non_pen):,}）",
            "expect": "100%",
            "ok": abs(non_pen["has_freeze"].mean() - 1.0) < 1e-9,
        },
        {"item": "重复 event_id", "value": f"{int(shots['event_id'].duplicated().sum())}", "expect": "0", "ok": int(shots["event_id"].duplicated().sum()) == 0},
        {"item": "每场比赛球队-赛事行", "value": f"{len(tm)} 行", "expect": "230", "ok": len(tm) == 230},
    ]
    metric_defs = [
        {"name": "xG", "definition": "StatsBomb 对每次射门的进球概率估计（含点球）；本项目建模时排除点球。"},
        {"name": "xG+xA / 90", "definition": "每 90 分钟 xG 与 xA 之和；xA = 关键传球所助攻射门的 xG 之和；仅统计≥270 分钟球员。"},
        {"name": "SCA", "definition": "同一次进攻中射门前的最后两个进攻动作（传球 / 成功过人 / 造犯规 / 前一次射门），同一球员对同一射门最多一次，不含当前射门。"},
        {"name": "同位置百分位", "definition": "在某赛事内、同位置组（≥270 分钟球员池）中，不高于该球员数值的比例（0–100）。位置组不足 8 人时退回赛事整体。"},
        {"name": "相似球员", "definition": "在同一赛事≥270 分钟球员中，对 9 项每 90/比率指标标准化后计算余弦相似度，取最相似的 5 人（仅为风格相似度，不是能力排名）。"},
        {"name": "95% CI", "definition": "按比赛重采样（bootstrap 2,000 次，固定随机种子）得到的分位数区间：球员 xG+xA/90 与球队 xG 差/场。"},
        {"name": "PSM / 回归", "definition": "本项目的球队/球员指标为描述性统计；xG 模型消融使用按比赛分组 5 折交叉验证与配对 bootstrap。"},
        {"name": "PPDA", "definition": "对手在本方防守 60% 区域的传球数 / 本队在该区域的抢断 + 拦截 + 犯规数；不含压迫事件。"},
    ]
    return {"checks": checks, "metrics": metric_defs}


def run_sql():
    import duckdb

    db_path = DATA_PROCESSED / "goalscope.duckdb"
    if db_path.exists():
        db_path.unlink()
    con = duckdb.connect(str(db_path))

    def strip_comments(block: str) -> str:
        return "\n".join(line for line in block.splitlines() if not line.strip().startswith("--")).strip()

    for path in [SQL / "01_staging.sql", SQL / "02_marts.sql"]:
        for stmt in [strip_comments(s) for s in path.read_text(encoding="utf-8").split(";")]:
            if stmt:
                con.execute(stmt)
    text = (SQL / "03_queries.sql").read_text(encoding="utf-8")
    blocks = []
    name = None
    buf = []
    for line in text.splitlines():
        if line.strip().startswith("-- name:"):
            if name:
                blocks.append((name, "\n".join(buf).strip()))
            name = line.split(":", 1)[1].strip()
            buf = []
        else:
            buf.append(line)
    if name:
        blocks.append((name, "\n".join(buf).strip()))
    checks = {}
    for qname, sql in blocks:
        df = con.execute(sql).df()
        if len(df) == 0:
            raise RuntimeError(f"SQL check returned no rows: {qname}")
        checks[qname] = {"rows": int(len(df)), "columns": list(df.columns), "preview": df.head(3).to_dict(orient="records")}
    con.close()
    REPORTS.mkdir(parents=True, exist_ok=True)
    (REPORTS / "sql_checks.json").write_text(json.dumps(checks, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    print(f"executed {len(blocks)} SQL queries; checks saved to reports/sql_checks.json")
    return checks
