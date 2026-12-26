# GoalScope 项目交接

更新时间：2026-12-25（北京时间）

## 当前状态

- 在线工具：https://qq3505671095-coder.github.io/goalscope/ （`main` / `docs`）
- 仓库：https://github.com/qq3505671095-coder/goalscope
- 本地：`D:\codex\goalscope`
- 定位：StatsBomb 欧洲杯 2024 + 世界杯 2022 的“比赛与球探研究台”。首屏是比赛研究，不是决策简报或项目说明页。
- 数据：StatsBomb Open Data（Euro 2024：55/282；World Cup 2022：43/106），原始 JSON 在 `data/raw/`（已 gitignore），非商业研究展示。

## 当前工具形态

- **比赛研究**：左侧比赛索引（赛事切换、搜索、按日期倒序），主区显示中文简报、比分/xG、比赛事实对比、射门图、累计 xG 和射门明细；射门明细可按全部/主队/客队/进球筛选。
- **球探**：球员搜索、赛事/球队/位置筛选、≥270 分钟开关、多种排序；档案含 xG+xA/90 与按比赛 bootstrap 95% CI、个人射门图、同赛事同位置百分位、相似球员、两球员对比。
- **球队**：每场 xG 进攻×防守散点、xG 差榜、赛事内百分位雷达和 xG 差/场 CI。
- **模型证据**：模型对比、360° log loss 增量 CI、校准曲线、消融、赔率比、跨赛事外部验证与方法边界。
- **数据口径**：12 项数据质量对账、8 个指标定义、15 条 DuckDB SQL 查询名。
- **打印/PDF**：比赛简报和球探档案有独立打印按钮，打印区不包含导航、按钮和对比选择器。

## 关键结果（不要改动口径）

- 样本：115 场（欧洲杯 51 + 世界杯 64）、422,561 条事件、2,769 次射门；非点球建模 2,734 次且 100% 带 360° 定格帧；1,173 名有出场时间球员。
- xG：距离+角度 log loss 0.2791 → +射门情境 0.2664 → +360° **0.2602**；AUC 0.729 → 0.765 → **0.788**。
- 360° 增量：log loss Δ −0.0062，按比赛配对 bootstrap 95% CI [−0.0115, −0.0015]；Brier 0.0737 → 0.0725，CI 跨 0，证据不一致。
- StatsBomb 专有 xG 0.2468 只作行业标尺（同批射门直接评估，不是同条件 CV），不声称超过。
- 置信区间：球员/球队按比赛重采样 2,000 次，只对 ≥270 分钟球员计算；相似度是风格余弦相似度，不是能力排名。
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

- `report.py` 生成 `docs/data/*.json`、README 和分析报告；改报告生成后要重跑 `py -3 -m goalscope report`。
- 页面只加载 `assets/scope.css` / `assets/scope.js`；旧 `app.js`、`style.css`、`brief.css`、`workbench.css/js`、`search-index.json`、`goalscope/search_index.py`、`DECISION_BRIEF.md` 已删除，不要重新引入。
- 球队 xG 差字段在 JSON 里是受保护字段；前端用 `xGPm - xGAPm` 计算，避免硬编码字段名。
- 页面通过 `fetch` 读取 JSON，本地需 HTTP 服务器（如 `py -3 -m http.server 8821 --bind 127.0.0.1` 在 `docs` 目录）。
- 打印通过 `#printArea` + `window.print()`；改动后检查 `@media print`。
- 旧 `?focus=&tab=` 搜索深链不再使用；现使用纯状态 URL hash（`#matches?comp=&match=` / `#players?comp=&player=&compare=` / `#teams?comp=&team=`）与 `localStorage["goalscope.watchlist.v1"]` 球探关注清单（支持 JSON 导出/导入）。
- 2026-12-26 新增：`goalscope/model.py` 输出 `slice_diagnostics`（14 个战术场景按比赛配对 bootstrap，纠正 `Head` 字符串口径）与 `model_comparison`（Logistic C=0.1/0.3/1.0/3.0 与正则+Sigmoid 校准 GBDT，主基线仍保留 C=1.0）。`report.py` 不再生成面试草稿文件；`verify.yml` 已加 `git diff --exit-code` 防漂移校验。
