"""Transparent xG models: geometry baseline, shot context, and 360 freeze-frame features."""

from __future__ import annotations

import json

import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.calibration import CalibratedClassifierCV
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, SplineTransformer, StandardScaler

from .config import DATA_PROCESSED, load_config

SPLINE_COLS = ["log_dist", "angle_deg"]
FF_COLS = ["defenders_in_cone", "min_defender_dist", "defenders_within_5m", "gk_dist_goal", "gk_off_line"]
CAT_COLS = ["body_part", "technique", "shot_type", "play_pattern"]
FLAG_COLS = ["first_time", "under_pressure", "deflection", "one_on_one"]

SPECS = {
    "base": ["spline"],
    "context": ["spline", "cat", "flag"],
    "full_360": ["spline", "cat", "flag", "ff"],
}


def _prepare_frame():
    df = pd.read_csv(DATA_PROCESSED / "shots.csv")
    df = df[df["is_penalty"] == 0].copy()
    df["log_dist"] = np.log(df["distance"].clip(lower=1.0))
    for col in FLAG_COLS:
        df[col] = df[col].astype(int)
    for col in FF_COLS:
        df[col] = pd.to_numeric(df[col], errors="coerce")
    for col in CAT_COLS:
        df[col] = df[col].fillna("Unknown").astype(str)
    return df.reset_index(drop=True)


def _make_preprocessor(blocks, sparse=True):
    transformers = []
    if "spline" in blocks:
        transformers.append(
            (
                "spline",
                Pipeline(
                    [
                        ("imputer", SimpleImputer(strategy="median")),
                        ("spline", SplineTransformer(n_knots=6, degree=3, include_bias=False)),
                        ("scaler", StandardScaler()),
                    ]
                ),
                SPLINE_COLS,
            )
        )
    if "ff" in blocks:
        transformers.append(
            (
                "ff",
                Pipeline(
                    [
                        ("imputer", SimpleImputer(strategy="median")),
                        ("scaler", StandardScaler()),
                    ]
                ),
                FF_COLS,
            )
        )
    if "cat" in blocks:
        transformers.append(
            (
                "cat",
                Pipeline(
                    [
                        ("imputer", SimpleImputer(strategy="most_frequent")),
                        ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=sparse, drop="first")),
                    ]
                ),
                CAT_COLS,
            )
        )
    if "flag" in blocks:
        transformers.append(("flag", SimpleImputer(strategy="most_frequent"), FLAG_COLS))
    return ColumnTransformer(transformers=transformers, remainder="drop", sparse_threshold=0.3)


def _make_pipeline(kind="logistic", blocks=None, c_value=1.0):
    if kind == "logistic":
        prep = _make_preprocessor(blocks, sparse=True)
        model = LogisticRegression(C=c_value, max_iter=5000, solver="lbfgs")
    elif kind == "hgb":
        prep = _make_preprocessor(blocks, sparse=False)
        model = HistGradientBoostingClassifier(
            max_iter=250,
            learning_rate=0.05,
            max_leaf_nodes=15,
            min_samples_leaf=35,
            l2_regularization=1.0,
            early_stopping=False,
            random_state=42,
        )
    elif kind == "hgb_calibrated":
        prep = _make_preprocessor(blocks, sparse=False)
        base = HistGradientBoostingClassifier(
            max_iter=200,
            learning_rate=0.04,
            max_leaf_nodes=11,
            min_samples_leaf=50,
            l2_regularization=3.0,
            early_stopping=False,
            random_state=42,
        )
        model = CalibratedClassifierCV(base, method="sigmoid", cv=3)
    else:
        raise ValueError(kind)
    return Pipeline([("prep", prep), ("model", model)])


def _clip(p):
    return np.clip(np.asarray(p, dtype=float), 1e-6, 1 - 1e-6)


def evaluate(y, p):
    y = np.asarray(y).astype(int)
    p = _clip(p)
    ll = log_loss(y, p, labels=[0, 1])
    br = brier_score_loss(y, p)
    auc = roc_auc_score(y, p) if len(np.unique(y)) == 2 else float("nan")
    logit = np.log(p / (1 - p))
    if len(np.unique(y)) == 2:
        slope = float(np.polyfit(logit, y, 1)[0])
    else:
        slope = float("nan")

    # Expected calibration error on 10 quantile bins
    bins = pd.qcut(pd.Series(p), 10, duplicates="drop")
    frame = pd.DataFrame({"y": y, "p": p, "bin": bins})
    grouped = frame.groupby("bin", observed=True).agg(n=("y", "size"), p=("p", "mean"), y=("y", "mean")).reset_index(drop=True)
    ece = float((grouped["n"] / grouped["n"].sum() * (grouped["p"] - grouped["y"]).abs()).sum()) if len(grouped) else float("nan")
    return {
        "log_loss": round(float(ll), 5),
        "brier": round(float(br), 5),
        "auc": round(float(auc), 4),
        "ece": round(ece, 5),
        "calibration_slope": round(slope, 3),
        "mean_pred": round(float(p.mean()), 4),
        "goal_rate": round(float(y.mean()), 4),
        "n": int(len(y)),
        "goals": int(y.sum()),
    }


def _cv_predictions(df, blocks, kind, splits, c_value=1.0):
    oof = np.zeros(len(df))
    for tr, va in splits:
        pipe = _make_pipeline(kind, blocks, c_value=c_value)
        pipe.fit(df.iloc[tr], df.iloc[tr]["is_goal"].astype(int))
        oof[va] = pipe.predict_proba(df.iloc[va])[:, 1]
    return oof


def _slice_diagnostics(df, y, p_new, p_old, groups, n_boot=2000, seed=42):
    """Compare full_360 vs context across interpretable tactical shot slices."""
    defs = [
        ("distance_zone", "射门距离", "近门（<12m）", df["distance"] < 12),
        ("distance_zone", "射门距离", "中距离（12–18m）", (df["distance"] >= 12) & (df["distance"] < 18)),
        ("distance_zone", "射门距离", "禁区外（≥18m）", df["distance"] >= 18),
        ("cone_crowding", "射门锥防守人数", "空位（0人）", df["defenders_in_cone"].fillna(0) == 0),
        ("cone_crowding", "射门锥防守人数", "常规阻挡（1–2人）", df["defenders_in_cone"].fillna(0).between(1, 2)),
        ("cone_crowding", "射门锥防守人数", "密集封堵（≥3人）", df["defenders_in_cone"].fillna(0) >= 3),
        ("keeper_line", "门将站位", "门线附近（<2.5m）", df["gk_off_line"].fillna(99) < 2.5),
        ("keeper_line", "门将站位", "出击前压（≥2.5m）", (df["gk_off_line"].notna()) & (df["gk_off_line"] >= 2.5)),
        ("pressure", "受迫状态", "无压迫", df["under_pressure"].astype(int) == 0),
        ("pressure", "受迫状态", "受迫射门", df["under_pressure"].astype(int) == 1),
        ("body_group", "射门部位", "脚射（左右脚）", df["body_part"].isin(["Right Foot", "Left Foot"])),
        ("body_group", "射门部位", "头球", df["body_part"] == "Head"),
        ("one_on_one", "机会类型", "普通射门", df["one_on_one"].astype(int) == 0),
        ("one_on_one", "机会类型", "单刀（1v1）", df["one_on_one"].astype(int) == 1),
    ]
    rows = []
    for dim, dim_label, label, mask in defs:
        idx = np.asarray(mask, dtype=bool)
        n_s = int(idx.sum())
        if n_s < 25:
            continue
        ys = y[idx]
        ns_new = p_new[idx]
        ns_old = p_old[idx]
        gs = groups[idx]
        m_new = evaluate(ys, ns_new)
        m_old = evaluate(ys, ns_old)
        delta = _bootstrap_delta(ys, ns_new, ns_old, gs, n_boot=n_boot, seed=seed)
        rows.append(
            {
                "dimension": dim,
                "dimension_label": dim_label,
                "slice": label,
                "n": n_s,
                "goals": int(ys.sum()),
                "goal_rate": round(float(ys.mean()), 4),
                "matches": int(len(np.unique(gs))),
                "context_log_loss": m_old["log_loss"],
                "full_360_log_loss": m_new["log_loss"],
                "context_brier": m_old["brier"],
                "full_360_brier": m_new["brier"],
                "delta_log_loss": delta["log_loss"],
                "delta_brier": delta["brier"],
            }
        )
    return rows


def _bootstrap_delta(y, new_p, old_p, groups, n_boot, seed=42):
    """Paired bootstrap (by match) of per-shot loss(new) - loss(old); negative means improvement."""
    y = np.asarray(y).astype(int)
    new_p = _clip(new_p)
    old_p = _clip(old_p)
    d_ll = -(y * np.log(new_p) + (1 - y) * np.log(1 - new_p)) - (-(y * np.log(old_p) + (1 - y) * np.log(1 - old_p)))
    d_br = (new_p - y) ** 2 - (old_p - y) ** 2
    uniq, inv = np.unique(np.asarray(groups), return_inverse=True)
    rng = np.random.default_rng(seed)
    n_groups = len(uniq)
    out = {}
    boots_ll = np.empty(n_boot)
    boots_br = np.empty(n_boot)
    for i in range(n_boot):
        sample = rng.integers(0, n_groups, n_groups)
        weights = np.bincount(sample, minlength=n_groups)[inv].astype(float)
        boots_ll[i] = np.average(d_ll, weights=weights)
        boots_br[i] = np.average(d_br, weights=weights)
    for name, base, boots in (("log_loss", d_ll, boots_ll), ("brier", d_br, boots_br)):
        out[name] = {
            "delta": round(float(base.mean()), 5),
            "ci_low": round(float(np.percentile(boots, 2.5)), 5),
            "ci_high": round(float(np.percentile(boots, 97.5)), 5),
        }
    return out


def _calibration_table(y, p, model_name):
    p = _clip(p)
    q = pd.qcut(pd.Series(p), 10, duplicates="drop")
    frame = pd.DataFrame({"y": np.asarray(y).astype(int), "p": p, "bin": q})
    grouped = frame.groupby("bin", observed=True).agg(n=("y", "size"), pred=("p", "mean"), obs=("y", "mean")).reset_index()
    grouped["model"] = model_name
    return grouped[["model", "n", "pred", "obs"]].round(4)


def _odds_ratios(df):
    pipe = _make_pipeline("logistic", SPECS["full_360"])
    pipe.fit(df, df["is_goal"].astype(int))
    prep = pipe.named_steps["prep"]
    names = prep.get_feature_names_out()
    coefs = pipe.named_steps["model"].coef_[0]
    rows = []
    for name, coef in zip(names, coefs):
        if name.startswith("spline__"):
            kind, readable = "geometry_spline", name
        elif name.startswith("ff__"):
            kind, readable = "per_1sd", name.replace("ff__", "")
        elif name.startswith("flag__"):
            kind, readable = "flag_vs_not", name.replace("flag__", "")
        elif name.startswith("cat__"):
            kind, readable = "category_vs_reference", name.replace("cat__", "")
        else:
            kind, readable = "other", name
        rows.append({"feature": name, "kind": kind, "readable": readable, "coef": float(coef), "odds_ratio": float(np.exp(coef))})
    out = pd.DataFrame(rows)
    return out, out[out["kind"] != "geometry_spline"].sort_values("coef", key=np.abs, ascending=False)


def run_models():
    cfg = load_config()["model"]
    df = _prepare_frame()
    splits = list(StratifiedGroupKFold(n_splits=cfg["cv_folds"], shuffle=True, random_state=cfg["random_state"]).split(df, df["is_goal"], df["match_id"]))
    y = df["is_goal"].astype(int).values
    groups = df["match_id"].astype(int).values

    predictions = pd.DataFrame(
        {
            "match_id": df["match_id"],
            "competition_key": df["competition_key"],
            "event_id": df["event_id"],
            "minute": df["minute"],
            "player": df["player"],
            "team": df["team"],
            "is_goal": y,
            "statsbomb_xg": df["statsbomb_xg"],
        }
    )
    results = {
        "sample": {
            "shots_total": int(len(pd.read_csv(DATA_PROCESSED / "shots.csv"))),
            "shots_model": int(len(df)),
            "penalties_excluded": int(pd.read_csv(DATA_PROCESSED / "shots.csv")["is_penalty"].sum()),
            "goals": int(y.sum()),
            "goal_rate": round(float(y.mean()), 4),
            "matches": int(df["match_id"].nunique()),
            "players": int(df["player_id"].nunique()),
            "with_freeze": int(df["has_freeze"].sum()),
            "freeze_coverage": round(float(df["has_freeze"].mean()), 4),
            "by_competition": {},
        },
        "cv": {"logistic": {}, "hgb": {}, "statsbomb_xg": {}},
        "external_tournament": {},
        "deltas": {},
        "calibration": [],
        "effect_methods": {},
    }
    for key, sub in df.groupby("competition_key"):
        results["sample"]["by_competition"][key] = {
            "shots": int(len(sub)),
            "matches": int(sub["match_id"].nunique()),
            "goals": int(sub["is_goal"].sum()),
            "goal_rate": round(float(sub["is_goal"].mean()), 4),
            "freeze_coverage": round(float(sub["has_freeze"].mean()), 4),
        }

    oofs = {}
    for kind in ("logistic", "hgb"):
        for name, blocks in SPECS.items():
            oof = _cv_predictions(df, blocks, kind, splits)
            oofs[(kind, name)] = oof
            predictions[f"{kind}_{name}"] = oof
            results["cv"][kind][name] = evaluate(y, oof)
    results["cv"]["statsbomb_xg"] = evaluate(y, df["statsbomb_xg"])
    predictions["logistic_context_plus_ff"] = predictions["logistic_full_360"]

    # Within-tournament external validation (train on one tournament, test on the other)
    for train_key, test_key in (("euro2024", "wc2022"), ("wc2022", "euro2024")):
        tr = df["competition_key"] == train_key
        te = df["competition_key"] == test_key
        res_key = f"train_{train_key}_test_{test_key}"
        results["external_tournament"][res_key] = {}
        for name, blocks in SPECS.items():
            pipe = _make_pipeline("logistic", blocks)
            pipe.fit(df[tr], y[tr])
            pred = pipe.predict_proba(df[te])[:, 1]
            results["external_tournament"][res_key][name] = evaluate(y[te], pred)
        results["external_tournament"][res_key]["statsbomb_xg"] = evaluate(y[te], df.loc[te, "statsbomb_xg"])

    # Paired bootstrap comparisons
    pairs = {
        "context_vs_base": ("logistic_context", "logistic_base"),
        "full_360_vs_context": ("logistic_full_360", "logistic_context"),
        "full_360_vs_base": ("logistic_full_360", "logistic_base"),
        "hgb_full_360_vs_logistic_full_360": ("hgb_full_360", "logistic_full_360"),
        "hgb_context_vs_logistic_context": ("hgb_context", "logistic_context"),
    }
    for label, (new_col, old_col) in pairs.items():
        results["deltas"][label] = _bootstrap_delta(
            y, predictions[new_col], predictions[old_col], groups, cfg["bootstrap_reps"], seed=cfg["random_state"]
        )
        results["deltas"][label]["new"] = new_col
        results["deltas"][label]["old"] = old_col
        results["deltas"][label]["note"] = "delta = new - old; negative is better"

    # Regularization & calibrated tree comparison on the exact same 5-fold splits
    model_comparison = []
    for c_val in (0.1, 0.3, 1.0, 3.0):
        oof_c = _cv_predictions(df, SPECS["full_360"], "logistic", splits, c_value=c_val)
        met = evaluate(y, oof_c)
        dlt = _bootstrap_delta(y, oof_c, predictions["logistic_context"], groups, cfg["bootstrap_reps"], seed=cfg["random_state"])
        model_comparison.append(
            {
                "id": f"logistic_360_c{c_val}",
                "label": f"逻辑回归 + 360°（C={c_val}）",
                "family": "logistic",
                "c": c_val,
                "is_baseline": abs(c_val - 1.0) < 1e-9,
                **met,
                "delta_ll_vs_context": dlt["log_loss"],
                "delta_brier_vs_context": dlt["brier"],
            }
        )
    for label_id, label_cn, kind in (
        ("hgb_360_raw", "GBDT + 360°（原始）", "hgb"),
        ("hgb_360_calibrated", "GBDT + 360°（正则+Sigmoid校准）", "hgb_calibrated"),
    ):
        oof_t = predictions["hgb_full_360"].to_numpy() if kind == "hgb" else _cv_predictions(df, SPECS["full_360"], kind, splits)
        if kind == "hgb_calibrated":
            predictions["hgb_calibrated_full_360"] = oof_t
        met = evaluate(y, oof_t)
        dlt = _bootstrap_delta(y, oof_t, predictions["logistic_context"], groups, cfg["bootstrap_reps"], seed=cfg["random_state"])
        model_comparison.append(
            {
                "id": label_id,
                "label": label_cn,
                "family": kind,
                "c": None,
                "is_baseline": False,
                **met,
                "delta_ll_vs_context": dlt["log_loss"],
                "delta_brier_vs_context": dlt["brier"],
            }
        )
    results["model_comparison"] = sorted(model_comparison, key=lambda r: r["log_loss"])

    # Tactical slice diagnostics explaining where 360° helps (and where Brier CI crosses 0)
    results["slice_diagnostics"] = _slice_diagnostics(
        df,
        y,
        predictions["logistic_full_360"].to_numpy(),
        predictions["logistic_context"].to_numpy(),
        groups,
        n_boot=cfg["bootstrap_reps"],
        seed=cfg["random_state"],
    )

    # Calibration curves for the main candidates
    calib = [
        _calibration_table(y, predictions["logistic_full_360"], "Logistic · 360"),
        _calibration_table(y, predictions["hgb_full_360"], "GBDT · 360"),
        _calibration_table(y, df["statsbomb_xg"], "StatsBomb xG"),
    ]
    calib_df = pd.concat(calib, ignore_index=True)
    calib_df.to_csv(DATA_PROCESSED / "model_calibration.csv", index=False)
    results["calibration"] = calib_df.to_dict(orient="records")

    # Group ablations (logistic, same folds) to show where the signal comes from
    ablation_specs = {
        "geometry": ["spline"],
        "geometry+flags": ["spline", "flag"],
        "geometry+body_part": ["spline", "cat"],
        "geometry+context": ["spline", "cat", "flag"],
        "context+cone": ["spline", "cat", "flag", "cone"],
        "context+nearest": ["spline", "cat", "flag", "nearest"],
        "context+keeper": ["spline", "cat", "flag", "keeper"],
        "full_360": ["spline", "cat", "flag", "ff"],
    }
    # Extra sub-blocks for the ablation table
    def make_ablation_pipeline(blocks):
        ff_map = {
            "cone": ["defenders_in_cone", "defenders_within_5m"],
            "nearest": ["min_defender_dist"],
            "keeper": ["gk_dist_goal", "gk_off_line"],
        }
        transformers = []
        for block in blocks:
            if block == "spline":
                transformers.append(
                    (
                        "spline",
                        Pipeline(
                            [
                                ("imputer", SimpleImputer(strategy="median")),
                                ("spline", SplineTransformer(n_knots=6, degree=3, include_bias=False)),
                                ("scaler", StandardScaler()),
                            ]
                        ),
                        SPLINE_COLS,
                    )
                )
            elif block in ff_map:
                transformers.append(
                    (
                        block,
                        Pipeline([("imputer", SimpleImputer(strategy="median")), ("scaler", StandardScaler())]),
                        ff_map[block],
                    )
                )
            elif block == "ff":
                transformers.append(
                    (
                        "ff",
                        Pipeline([("imputer", SimpleImputer(strategy="median")), ("scaler", StandardScaler())]),
                        FF_COLS,
                    )
                )
            elif block == "cat":
                transformers.append(
                    (
                        "cat",
                        Pipeline(
                            [
                                ("imputer", SimpleImputer(strategy="most_frequent")),
                                ("onehot", OneHotEncoder(handle_unknown="ignore", drop="first")),
                            ]
                        ),
                        CAT_COLS,
                    )
                )
            elif block == "flag":
                transformers.append(("flag", SimpleImputer(strategy="most_frequent"), FLAG_COLS))
        return Pipeline(
            [
                ("prep", ColumnTransformer(transformers=transformers, remainder="drop")),
                ("model", LogisticRegression(C=1.0, max_iter=5000)),
            ]
        )

    ablation_rows = []
    for name, blocks in ablation_specs.items():
        oof = np.zeros(len(df))
        for tr, va in splits:
            pipe = make_ablation_pipeline(blocks)
            pipe.fit(df.iloc[tr], y[tr])
            oof[va] = pipe.predict_proba(df.iloc[va])[:, 1]
        met = evaluate(y, oof)
        met["spec"] = name
        ablation_rows.append(met)
    ablation_df = pd.DataFrame(ablation_rows).sort_values("log_loss")
    ablation_df.to_csv(DATA_PROCESSED / "model_ablation.csv", index=False)
    results["ablation"] = ablation_df.to_dict(orient="records")

    # Interpretable coefficients from the full-data logistic 360 model
    _, effects = _odds_ratios(df)
    effects.round(4).to_csv(DATA_PROCESSED / "model_effects.csv", index=False)
    results["effects"] = effects.head(30).round(4).to_dict(orient="records")
    results["effect_methods"] = {
        "geometry_note": "距离取对数并使用 6 节点、3 次样条；角度的样条系数不解释为线性边际效应。",
        "ff_note": "360 连续特征标准化后的系数，赔率比对应 +1 个标准差。",
        "flag_note": "二值特征取 1 相对于取 0 的赔率比。",
        "cat_note": "类别相对于该变量参考类别的赔率比。",
    }
    results["chosen_model"] = "logistic_full_360" if results["deltas"]["hgb_full_360_vs_logistic_full_360"]["log_loss"]["delta"] >= 0 else "hgb_full_360"

    predictions.to_csv(DATA_PROCESSED / "model_predictions.csv", index=False)
    with open(DATA_PROCESSED / "model_metrics.json", "w", encoding="utf-8") as fh:
        json.dump(results, fh, ensure_ascii=False, indent=2)
    print(json.dumps({k: results[k] for k in ("sample", "cv", "deltas")}, ensure_ascii=False, indent=2)[:5000])
    return results


if __name__ == "__main__":
    run_models()
