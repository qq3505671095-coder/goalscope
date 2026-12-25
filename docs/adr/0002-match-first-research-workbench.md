# Match-first research workbench

GoalScope is a football research desk rather than a project landing page. The default view is a match dossier: a searchable match index, an automatic Chinese brief, the shot map, cumulative xG and the facts needed to read the match. Player scouting is a separate dossier with percentiles, similar players, confidence intervals and a two-player comparison.

Search is domain-specific: the match index searches fixtures, and the scouting view filters players. The previous global command palette and its search index were removed because they made four unrelated projects feel like one template.

## Consequences

- Match and player interactions are driven by the existing StatsBomb-derived JSON; no model result or metric definition changes.
- Match and scouting reports print through a dedicated print sheet, so browser PDF export does not include navigation or controls.
- Player percentiles and similarity remain descriptive; confidence intervals only appear where the minimum-minutes rule allows them.
