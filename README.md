# GoalScope · 足球机会质量与 360° 防守分析

> 在距离、角度与射门情境之外，360° 防守站位究竟多解释了多少？这是一个基于公开数据的可复现预测研究，不是球员能力排行榜。

- 在线看板：https://qq3505671095-coder.github.io/goalscope/
- 一页决策简报：https://github.com/qq3505671095-coder/goalscope/blob/main/DECISION_BRIEF.md
- 代码仓库：https://github.com/qq3505671095-coder/goalscope

## 是什么 / 不是什么

**这是**一个检验 360° 防守站位是否改善 xG 预测的研究案例，附带比赛复盘与不确定的球探视图。**这不是**通用足球驾驶舱、球员确定排名或“防守站位导致进球概率变化”的因果实验。

## 研究范围与证据状态

证据范围：欧洲杯 2024 + 世界杯 2022，共 115 场比赛、422,561 条事件、2,769 次射门。项目从原始事件流重建比赛/球员/球队数据集，自建透明 xG 模型，并用 StatsBomb 360° 定格帧研究“射门锥内防守者、最近防守人、门将站位”到底能带来多少增量。核心判断是：log loss 改善得到区间支持，Brier 改善的区间跨 0，证据并不一致。

## 核心结果

- **样本**：115 场（欧洲杯 51 + 世界杯 64）、422,561 条事件、2,769 次射门、1,173 名有出场时间球员；2,734 次非点球射门全部带 360° 定格帧。

- **xG 模型（5 折按比赛分组）**：距离+角度 log loss 0.2791 → 加射门情境 0.2664 → 加 360° 防守站位 **0.2602**；AUC 0.729 → 0.765 → **0.788**。

- **360° 增量**：相对情境模型 log loss Δ -0.0062，按比赛配对 bootstrap 95% CI [-0.0115, -0.0015]；Brier 0.0737 → 0.0725（CI 跨 0，证据较弱）。

- **与 StatsBomb xG 的差距**：自建最佳 0.2602 vs StatsBomb 0.2468（参考基准，非同类交叉验证）；外部跨赛事验证方向一致（见报告）。

- **球员/球队洞察**：Lionel Messi 每 90 分钟 xG+xA 1.04（≥270 分钟）居首；欧洲杯 xG 差第一是葡萄牙（+1.00/场），冠军西班牙 +0.59/场。

## 交互证据页面

- **比赛复盘**：射门图（圆大小 = xG、实心 = 进球）、累计 xG 曲线、射门/大机会/传球数据对比。
- **自动比赛简报**：每场自动生成中文述评（结果 vs xG、大机会、最高质量射门、xG+xA 最高球员），支持浏览器打印/导出 PDF。
- **球员球探**：763 名有射门球员的搜索、筛选、排序；个人射门图、xG/xA/SCA/每 90、bootstrap 95% CI、同位置百分位、相似球员与两球员对比。
- **球队风格**：进攻/防守 xG 散点图 + 百分位雷达图（传球份额、PPDA、高位夺回、压迫、推进传球等）。
- **模型方法**：交叉验证/外部验证表、360 消融、校准曲线、赔率比与局限说明。
- **数据口径**：12 项数据质量对账、指标定义与 15 条 DuckDB SQL 校验结果。

![GoalScope 看板截图](docs/screenshot.png)

## 快速开始

```powershell
py -3 -m pip install -r requirements.txt
py -3 -m goalscope download --workers 4   # 约 350MB 原始 JSON，已 gitignore
py -3 -m goalscope build
py -3 -m goalscope model
py -3 -m goalscope sql
py -3 -m goalscope report
py -3 -m unittest discover -s tests -v
```

## 目录

```text
goalscope/
├─ config.json                # 赛事与建模配置
├─ goalscope/
│  ├─ download.py             # 可断点续传的 StatsBomb 下载器
│  ├─ build.py                # 事件 → 射门/球员/球队数据集
│  ├─ features.py             # 射门几何 + 360 特征 + 时间解析
│  ├─ model.py                # 三档 xG 模型、CV、外部验证、bootstrap
│  └─ report.py               # 看板数据、中文报告、README
├─ data/processed/            # 可供复现的派生数据（CSV/JSON）
├─ docs/                      # GitHub Pages 静态看板
├─ reports/analysis_report.md # 完整中文分析报告
└─ tests/                     # 单元测试 + 数据不变量检查
```

## 数据与方法要点

- **数据**：StatsBomb Open Data（Euro 2024：competition 55 / season 282；World Cup 2022：competition 43 / season 106）。360° 定格帧嵌在射门事件的 `shot.freeze_frame` 中，无需额外下载 three-sixty 文件。
- **坐标**：StatsBomb 事件坐标在持球方进攻方向下归一化（x=120 为对方球门）；防守事件同样按持球方方向记录，因此 PPDA/高位夺回需要换到“持球方半场”口径。
- **xG 建模**：排除点球（35 次）与点球大战（period 5）；建模样本 2,734 次射门、250 球。特征 = 距离/角度（样条）+ 部位/技术/类型/进攻来源 + 4 个射门标志 + 5 个 360 防守特征。
- **机会创造口径**：xA 为关键传球所助攻射门的 xG 之和；SCA 为同一次进攻中射门前的最后两个进攻动作（传球/成功过人/造犯规/前一次射门），同一球员对同一射门最多计一次，不含当前射门本身。
- **验证**：StratifiedGroupKFold(5) 按 match_id 分组；跨赛事外部验证（欧洲杯→世界杯 / 世界杯→欧洲杯）；按比赛的配对 bootstrap（2,000 次）给 log loss/Brier 差值置信区间。
- **指标说明**：StatsBomb xG 是专有模型、在同一批射门上直接评估，只作行业标尺；本项目不声称超过它。

## 局限

- 只覆盖两届国家队大赛，不能外推到俱乐部/联赛；球员每 90 数据以事件时间戳（含补时）计算。
- xG 与 360 变量是条件相关而非因果；射门锥内防守者、门将站位与射门结果在同时点测量；360 定格帧只包含镜头可见范围内的球员。
- 终结超额（进球−xG）在少量射门上噪声很大，只作线索。
- 数据版权归 StatsBomb 所有，本项目仅用于非商业研究/作品展示；再次分发或商用前请阅读其开放数据条款。


## 作品集导航

- [GamePulse · Steam 公开信号监测](https://github.com/qq3505671095-coder/gamepulse)
- [ShopOps · 电商履约与订单风险分析](https://github.com/qq3505671095-coder/shopops)
- [IncrementLab · 增量营销与预算策略评估](https://github.com/qq3505671095-coder/incrementlab)
- [作品集入口页](https://qq3505671095-coder.github.io/portfolio/)

---
作者：林存哲 · 上海对外经贸大学 · 2026
