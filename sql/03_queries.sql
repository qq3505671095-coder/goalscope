-- name: top_scorers
SELECT player, team, competition_key, goals, ROUND(xg, 2) AS xg, ROUND(xa, 2) AS xa
FROM mart_player ORDER BY goals DESC, xg DESC LIMIT 10;

-- name: biggest_xg_overperformance
SELECT player, team, competition_key, goals, ROUND(xg, 2) AS xg, ROUND(goals_minus_xg, 2) AS goals_minus_xg
FROM mart_player WHERE shots >= 8 ORDER BY goals_minus_xg DESC LIMIT 10;

-- name: biggest_xg_underperformance
SELECT player, team, competition_key, shots, goals, ROUND(xg, 2) AS xg, ROUND(xg - goals, 2) AS xg_minus_goals
FROM mart_player WHERE shots >= 8 ORDER BY xg_minus_goals DESC LIMIT 10;

-- name: top_creators_per90
SELECT player, team, competition_key, ROUND(minutes, 0) AS minutes, goals,
       ROUND(xg, 2) AS xg, ROUND(xa, 2) AS xa, ROUND(xg_xa_p90, 3) AS xg_xa_p90
FROM mart_player WHERE minutes >= 270 ORDER BY xg_xa_p90 DESC LIMIT 10;

-- name: top_sca_per90
SELECT player, team, competition_key, ROUND(sca_p90, 2) AS sca_per90, sca, ROUND(xg_xa_p90, 2) AS xg_xa_p90
FROM mart_player WHERE minutes >= 270 ORDER BY sca_p90 DESC LIMIT 10;

-- name: team_xg_difference_ranking
SELECT team, competition_key, matches, ROUND(xg_for_pm, 2) AS xg_for_pm, ROUND(xg_against_pm, 2) AS xg_against_pm, ROUND(xg_diff_pm, 2) AS xg_diff_pm
FROM mart_team ORDER BY competition_key, xg_diff_pm DESC;

-- name: best_pressing_teams_lowest_ppda
SELECT team, competition_key, ROUND(ppda, 1) AS ppda, ROUND(high_turnovers_pm, 1) AS high_turnovers_pm, ROUND(pressures_pm, 1) AS pressures_pm
FROM mart_team ORDER BY ppda ASC LIMIT 10;

-- name: highest_high_turnovers
SELECT team, competition_key, ROUND(high_turnovers_pm, 1) AS high_turnovers_pm, ROUND(ppda, 1) AS ppda
FROM mart_team ORDER BY high_turnovers_pm DESC LIMIT 10;

-- name: biggest_result_xg_mismatches
WITH m AS (
  SELECT *, (home_xg - away_xg) AS xg_diff, (home_score - away_score) AS score_diff,
         CASE WHEN (home_xg - away_xg) * (home_score - away_score) < 0 THEN 1 ELSE 0 END AS mismatch
  FROM mart_match
)
SELECT competition, stage, home_team, away_team, home_score, away_score,
       ROUND(home_xg, 2) AS home_xg, ROUND(away_xg, 2) AS away_xg
FROM m WHERE mismatch = 1 ORDER BY ABS(xg_diff) DESC LIMIT 10;

-- name: finishing_by_body_part
SELECT body_part, COUNT(*) AS shots, SUM(is_goal) AS goals, ROUND(AVG(statsbomb_xg), 4) AS avg_xg,
       ROUND(AVG(is_goal), 4) AS goal_rate, ROUND(AVG(is_goal) - AVG(statsbomb_xg), 4) AS finish_minus_xg
FROM stg_shots WHERE is_penalty = 0 GROUP BY 1 ORDER BY shots DESC;

-- name: xg_by_play_pattern
SELECT shot_type, COUNT(*) AS shots, SUM(is_goal) AS goals, ROUND(AVG(statsbomb_xg), 4) AS avg_xg
FROM stg_shots WHERE is_penalty = 0 GROUP BY 1 ORDER BY shots DESC;

-- name: defenders_in_cone_vs_conversion
SELECT defenders_in_cone, COUNT(*) AS shots, SUM(is_goal) AS goals,
       ROUND(AVG(is_goal), 4) AS goal_rate, ROUND(AVG(statsbomb_xg), 4) AS avg_xg
FROM stg_shots WHERE is_penalty = 0 AND has_freeze = true GROUP BY 1 ORDER BY 1;

-- name: keeper_off_line_vs_conversion
SELECT CASE WHEN gk_off_line < 1.5 THEN '<1.5 yd' WHEN gk_off_line < 2.5 THEN '1.5-2.5 yd' ELSE '>=2.5 yd' END AS gk_off_line_band,
       COUNT(*) AS shots, ROUND(AVG(is_goal), 4) AS goal_rate, ROUND(AVG(statsbomb_xg), 4) AS avg_xg
FROM stg_shots WHERE is_penalty = 0 AND has_freeze = true GROUP BY 1 ORDER BY MIN(gk_off_line);

-- name: team_pass_share_vs_xg_diff
SELECT team, competition_key, ROUND(pass_share, 3) AS pass_share, ROUND(xg_diff_pm, 2) AS xg_diff_pm
FROM mart_team ORDER BY pass_share DESC LIMIT 12;

-- name: player_minutes_workhorses
SELECT player, team, competition_key, ROUND(minutes, 0) AS minutes, matches, ROUND(xg_xa_p90, 2) AS xg_xa_p90
FROM mart_player ORDER BY minutes DESC LIMIT 15;

