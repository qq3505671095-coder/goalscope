-- Business-facing marts.
CREATE OR REPLACE VIEW mart_player AS
SELECT
  competition_key, team, player, position_group, minutes, matches,
  goals, shots, xg, xa, xg_p90, xa_p90, xg_xa_p90, sca, sca_p90,
  key_passes, goals_minus_xg, xg_per_shot, progressive_passes_p90,
  pressures_p90, pass_pct
FROM stg_players;

CREATE OR REPLACE VIEW mart_team AS
SELECT
  competition_key, team, matches, goals_for, goals_against,
  xg_for_pm, xg_against_pm, xg_diff_pm, shot_quality, pass_share,
  ppda, high_turnovers_pm, pressures_pm, progressive_passes_pm, big_chances_pm
FROM stg_teams;

CREATE OR REPLACE VIEW mart_match AS
SELECT
  match_id, competition_key AS competition, stage, home_team, away_team,
  home_score, away_score, home_xg, away_xg
FROM stg_matches;

