import json
import math
import unittest
from pathlib import Path

import pandas as pd

from goalscope.features import freeze_features, in_shot_cone, parse_sb_time, shot_geometry

ROOT = Path(__file__).resolve().parent.parent
PROCESSED = ROOT / "data" / "processed"


class GeometryTests(unittest.TestCase):
    def test_penalty_spot_geometry(self):
        dist, angle = shot_geometry(108.0, 40.0)
        self.assertAlmostEqual(dist, 12.0, places=5)
        self.assertAlmostEqual(angle, 2 * math.degrees(math.atan(4.0 / 12.0)), places=4)

    def test_shot_cone(self):
        self.assertTrue(in_shot_cone(100.0, 40.0, 110.0, 40.0))
        self.assertFalse(in_shot_cone(100.0, 40.0, 110.0, 60.0))
        self.assertFalse(in_shot_cone(110.0, 40.0, 105.0, 40.0))

    def test_parse_sb_time(self):
        self.assertEqual(parse_sb_time("00:00"), 0.0)
        self.assertAlmostEqual(parse_sb_time("45+2:00"), 47.0)
        self.assertAlmostEqual(parse_sb_time("90+5:30"), 95.5)
        self.assertIsNone(parse_sb_time(None))

    def test_freeze_features(self):
        event = {
            "location": [108.0, 40.0],
            "player": {"id": 9},
            "shot": {
                "freeze_frame": [
                    {"location": [107.0, 41.0], "player": {"id": 9}, "teammate": True, "position": {"name": "Striker"}},
                    {"location": [112.0, 40.0], "player": {"id": 1}, "teammate": False, "position": {"name": "Center Back"}},
                    {"location": [113.0, 45.0], "player": {"id": 2}, "teammate": False, "position": {"name": "Left Back"}},
                    {"location": [118.0, 40.0], "player": {"id": 3}, "teammate": False, "position": {"name": "Goalkeeper"}},
                ]
            },
        }
        ff = freeze_features(event)
        self.assertTrue(ff["has_freeze"])
        self.assertEqual(ff["ff_n_opponents"], 2)
        self.assertEqual(ff["defenders_in_cone"], 1)
        self.assertAlmostEqual(ff["min_defender_dist"], 4.0, places=5)
        self.assertEqual(ff["defenders_within_5m"], 1)
        self.assertAlmostEqual(ff["gk_dist_goal"], 2.0, places=5)
        self.assertAlmostEqual(ff["gk_off_line"], 2.0, places=5)


@unittest.skipUnless((PROCESSED / "shots.csv").exists(), "processed data not built")
class DataInvariantTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.shots = pd.read_csv(PROCESSED / "shots.csv")
        cls.players = pd.read_csv(PROCESSED / "player_stats.csv")
        cls.teams = pd.read_csv(PROCESSED / "team_stats.csv")
        cls.matches = pd.read_csv(PROCESSED / "matches.csv")
        cls.tm = pd.read_csv(PROCESSED / "team_match_stats.csv")
        cls.pm = pd.read_csv(PROCESSED / "player_match_stats.csv")
        cls.model = json.loads((PROCESSED / "model_metrics.json").read_text(encoding="utf-8"))

    def test_shots_basic(self):
        self.assertEqual(len(self.matches), 115)
        self.assertEqual(self.shots["match_id"].nunique(), 115)
        self.assertEqual(int(self.shots["is_goal"].sum()), 276)
        self.assertTrue((self.shots["statsbomb_xg"].between(0, 1)).all())
        self.assertTrue((self.shots["distance"] > 0).all())
        self.assertTrue((self.shots["period"] <= 4).all(), "penalty shootouts must be excluded")
        self.assertEqual(sorted(self.shots["competition_key"].unique()), ["euro2024", "wc2022"])

    def test_freeze_coverage(self):
        non_pen = self.shots[self.shots["is_penalty"] == 0]
        self.assertEqual(len(non_pen), 2734)
        self.assertEqual(int(non_pen["has_freeze"].sum()), 2734)
        self.assertTrue(non_pen["defenders_in_cone"].notna().all())
        self.assertTrue(non_pen["gk_dist_goal"].notna().all())

    def test_players_consistent_with_shots(self):
        self.assertEqual(int(self.players["goals"].sum()), int(self.shots["is_goal"].sum()))
        self.assertAlmostEqual(float(self.players["xg"].sum()), float(self.shots["statsbomb_xg"].sum()), places=2)
        self.assertTrue((self.players["minutes"] > 0).all())
        self.assertFalse(self.players.duplicated(["competition_key", "team_id", "player_id"]).any())
        self.assertTrue(self.players["xg_xa_p90"].notna().all())

    def test_team_tables(self):
        counts = self.teams.groupby("competition_key").size().to_dict()
        self.assertEqual(counts, {"euro2024": 24, "wc2022": 32})
        self.assertEqual(int(self.teams["goals_for"].sum()), int(self.teams["goals_against"].sum()))
        self.assertAlmostEqual(float(self.teams["xg_for"].sum()), float(self.shots["statsbomb_xg"].sum()), places=2)
        diff = self.teams["xg_for_pm"] - self.teams["xg_against_pm"]
        self.assertLess((diff - self.teams["xg_diff_pm"]).abs().max(), 1e-9)
        self.assertEqual(len(self.tm), 230)

    def test_model_results(self):
        cv = self.model["cv"]["logistic"]
        self.assertLess(cv["full_360"]["log_loss"], cv["context"]["log_loss"])
        self.assertLess(cv["context"]["log_loss"], cv["base"]["log_loss"])
        self.assertGreater(cv["full_360"]["auc"], cv["base"]["auc"])
        delta = self.model["deltas"]["full_360_vs_context"]["log_loss"]
        self.assertLess(delta["delta"], 0)
        self.assertLess(delta["ci_high"], 0, "360 improvement CI should exclude zero for log loss")
        self.assertEqual(self.model["sample"]["shots_model"], 2734)
        self.assertEqual(self.model["sample"]["freeze_coverage"], 1.0)

    def test_site_data_present(self):
        docs = ROOT / "docs" / "data"
        for name in ["meta", "matches", "match_shots", "players", "player_shots", "teams", "model", "briefs", "dq"]:
            path = docs / f"{name}.json"
            self.assertTrue(path.exists(), f"missing {path.name}")
            with open(path, "r", encoding="utf-8") as fh:
                json.load(fh)
        meta = json.loads((docs / "meta.json").read_text(encoding="utf-8"))
        self.assertEqual(meta["stats"]["matches"], 115)
        self.assertEqual(meta["stats"]["modelShots"], 2734)
        briefs = json.loads((docs / "briefs.json").read_text(encoding="utf-8"))
        self.assertEqual(len(briefs), 115)
        dq = json.loads((docs / "dq.json").read_text(encoding="utf-8"))
        self.assertEqual(len(dq["checks"]), 12)
        self.assertTrue(all(c["ok"] for c in dq["checks"]))
        self.assertEqual(dq["sql"]["queryCount"], 15)

    def test_research_workbench_contract(self):
        html = (ROOT / "docs" / "index.html").read_text(encoding="utf-8")
        js = (ROOT / "docs" / "assets" / "scope.js").read_text(encoding="utf-8")
        for text in ["比赛与球探研究台", "比赛研究", "球探", "模型证据", "matchList", "playerDossier", "assets/scope.css"]:
            self.assertIn(text, html)
        self.assertIn("assets/scope.js", html)
        self.assertNotIn("decision-shell", html)
        self.assertNotIn("workbench.css", html)
        self.assertNotIn("workbench.js", html)
        self.assertNotIn("Ctrl K", html)
        self.assertNotIn("DECISION_BRIEF.md", html)
        self.assertNotIn("portfolio.github.io", html)
        for text in ["match_shots", "player_shots", "playerDossier", "compareSelect", "data-print", "printSheet", "goalscope.watchlist.v1", "renderSliceAndComparePanels", "buildShareHash"]:
            self.assertIn(text, js)
        self.assertNotIn("search-index.json", js)
        self.assertTrue((ROOT / "GLOSSARY.md").exists())
        self.assertTrue((ROOT / "docs" / "adr" / "0002-match-first-research-workbench.md").exists())

    def test_player_match_reconciliation(self):
        self.assertEqual(len(self.pm), 3584)
        self.assertAlmostEqual(float(self.pm["xg"].sum()), float(self.players["xg"].sum()), places=2)
        self.assertAlmostEqual(float(self.pm["xa"].sum()), float(self.players["xa"].sum()), places=2)
        self.assertLess(abs(float(self.pm["minutes"].sum()) - float(self.players["minutes"].sum())), 1.0)
        self.assertAlmostEqual(float(self.pm["xg"].sum()), float(self.shots["statsbomb_xg"].sum()), places=2)

    def test_enrichment_shapes(self):
        docs = ROOT / "docs" / "data"
        players = json.loads((docs / "players.json").read_text(encoding="utf-8"))
        messi = next(p for p in players if p["name"] == "Lionel Messi")
        self.assertIsNotNone(messi["ciLow"])
        self.assertLess(messi["ciLow"], messi["xGxA90"])
        self.assertGreater(messi["ciHigh"], messi["xGxA90"])
        self.assertEqual(len(messi["similar"]), 5)
        self.assertNotIn("Lionel Messi", [s["name"] for s in messi["similar"]])
        self.assertTrue(all(0 <= v <= 100 for v in messi["pct"].values() if v is not None))
        self.assertEqual(messi["pct"]["xg_xa_p90"], 100.0)
        teams = json.loads((docs / "teams.json").read_text(encoding="utf-8"))
        spain = next(t for t in teams if t["team"] == "Spain" and t["comp"] == "euro2024")
        self.assertLess(spain["ciLow"], spain["xGDiffPm"])
        self.assertGreater(spain["ciHigh"], spain["xGDiffPm"])
        checks = json.loads((ROOT / "reports" / "sql_checks.json").read_text(encoding="utf-8"))
        self.assertEqual(len(checks), 15)
        model = json.loads((docs / "model.json").read_text(encoding="utf-8"))
        self.assertGreaterEqual(len(model["slice_diagnostics"]), 14)
        self.assertTrue(any(r["slice"] == "头球" for r in model["slice_diagnostics"]))
        self.assertEqual(len(model["model_comparison"]), 6)


if __name__ == "__main__":
    unittest.main()

