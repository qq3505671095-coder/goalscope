# GoalScope 项目交接

更新时间：2026-12-23（北京时间）

## 当前状态

- 在线看板：https://qq3505671095-coder.github.io/goalscope/ （GitHub Pages，`main` / `docs`）
- 仓库：https://github.com/qq3505671095-coder/goalscope
- 本地：`D:\codex\goalscope`
- 数据：StatsBomb Open Data（Euro 2024：55/282；World Cup 2022：43/106），非商业作品展示；原始 JSON 在 `data/raw/`（已 gitignore）。

## 最新版本（2026-12-23 升级）

- 自动比赛简报：115 场中文述评（结果 vs xG、大机会、最高质量射门、xG+xA 最高球员），看板支持打印/导出 PDF。
- 球员球探升级：同赛事同位置百分位、同赛事相似球员（9 项每 90 指标余弦相似度）、两球员对比、按比赛 bootstrap 2,000 次的 xG+xA/90 95% CI；球队 xG 差/场也有 CI。
- 数据工程：`player_match_stats.csv` 逐场对账（xG/xA/分钟）；DuckDB `sql/` 分层 + 15 条查询（`reports/sql_checks.json`）；`reports/data_quality.md` 12 项对账全部 PASS；看板新增“数据口径”页。
- 测试：13 个测试全过（含逐场对账、briefs/dq 契约、相似球员与 CI、决策首屏契约）；GitHub Actions 增加 `python -m goalscope sql`。
- 文档：README 改为“是什么/不是什么、证据、复现、边界”；`DECISION_BRIEF.md` 汇总可做与不可做的判断；术语见 `GLOSSARY.md`，按比赛重采样的取舍见 `docs/adr/0001-match-cluster-uncertainty.md`。
- 求职材料：简历 3 条、演示稿与 10 问已移到本地 `CAREER_PREP.md`（已 gitignore），不再放入公开 README 或提交。
- 2026-12-23 工作区视觉/交互：默认进入 `#matches` 比赛复盘，首屏可见赛事/比赛切换、自动简报与射门图；桌面改为应用顶栏 + 侧边 Explorer + 分析上下文，移动端改为横向视图导航；加入 `Ctrl/Cmd+K` 快速跳转和独立 `workbench.css` / `workbench.js`。数据 JSON、模型结果、旧 URL 与字段不变；`brief.css` 保留但不再加载。
- 2026-12-23 数据搜索：`goalscope/search_index.py` 在 `report` 时从本项目 `docs/data/*.json` 重建索引（1,346 条）；主界面常驻数据探索区，顶栏与 `Ctrl/Cmd+K` 聚焦该区域，可搜球员、球队、比赛和指标并定位具体对象。公开界面不链接其他项目、作品集入口或 `DECISION_BRIEF.md`。
- 2026-12-24 独立化收尾：顶栏移除 `Project / GoalScope` 外壳；项目作为独立数据产品维护，不设作品集总入口或跨项目链接。

## 关键结果（不要改动口径）

- 样本：115 场、422,561 条事件、2,769 次射门；非点球 2,734 次且 100% 带 360° 定格帧。
- xG：距离+角度 log loss 0.2791 → +射门情境 0.2664 → +360° **0.2602**；AUC 0.729 → 0.765 → **0.788**；360° 增量 Δ −0.0062（95% CI [−0.0115, −0.0015]）；Brier CI 跨 0。
- StatsBomb 专有 xG 0.2468 作为参考基准（同批射门直接评估，不是同条件 CV），不声称超越。
- 置信区间：球员/球队按比赛重采样 2,000 次（种子 42/43），只对 ≥270 分钟球员计算；区间较宽要如实展示。
- 坐标口径：StatsBomb 事件坐标在持球方进攻方向下归一化；PPDA 不含压迫事件；点球大战 period 5 已排除。

## 常用命令

```powershell
cd D:\codex\goalscope
py -3 -m goalscope download --workers 4
py -3 -m goalscope build
py -3 -m goalscope model
py -3 -m goalscope sql
py -3 -m goalscope report
py -3 -m unittest discover -s tests -v
```

## 已知坑

- 修改 `report.py` 后要重跑 `python -m goalscope report`；`docs/data/*.json` 与 README 都是生成的。
- `docs/assets/app.js` 中球队字段名是 `xgDiffPm`（大写 G/D），不要写成 `xg_diff_pm`。
- 页面用 `fetch` 加载 JSON，本地预览需 HTTP 服务器，不能直接双击 `docs/index.html`。
- 打印按钮通过 `window.print()` + `#printArea` 实现，改动后检查 `@media print` 规则。

