-- Staging views over committed processed CSV files.
CREATE OR REPLACE VIEW stg_shots AS SELECT * FROM read_csv_auto('data/processed/shots.csv');
CREATE OR REPLACE VIEW stg_players AS SELECT * FROM read_csv_auto('data/processed/player_stats.csv');
CREATE OR REPLACE VIEW stg_teams AS SELECT * FROM read_csv_auto('data/processed/team_stats.csv');
CREATE OR REPLACE VIEW stg_player_match AS SELECT * FROM read_csv_auto('data/processed/player_match_stats.csv');
CREATE OR REPLACE VIEW stg_matches AS SELECT * FROM read_csv_auto('data/processed/matches.csv');
CREATE OR REPLACE VIEW stg_team_match AS SELECT * FROM read_csv_auto('data/processed/team_match_stats.csv');

