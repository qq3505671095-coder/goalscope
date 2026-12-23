# GoalScope

GoalScope 研究公开足球事件数据中的机会质量，并检验 360° 射门时防守位置是否带来额外预测信息。

## Language

**Non-penalty Shot**:
一次不是点球、也不是点球大战尝试的射门，是主要预测与评估单位。
_Avoid_: 所有射门、普通射门

**Self-built xG**:
本项目根据射门特征估计的进球概率；它不等同于 StatsBomb 的专有 xG。
_Avoid_: xG（未注明来源时）

**StatsBomb xG**:
StatsBomb 在开放数据中提供的专有进球概率，在本项目中只作外部行业标尺。
_Avoid_: 标准答案、真值

**xA**:
一次关键传球所助攻射门的 **Self-built xG** 之和，用于描述机会创造。
_Avoid_: 助攻、预期助攻价值

**SCA**:
同一次进攻中射门前最后两个动作所关联的射门机会次数；同一球员对同一射门最多计一次，且不含当前射门。
_Avoid_: 关键传球数、触球数

**360° Context**:
射门发生时镜头可见范围内球员与门将的位置快照。
_Avoid_: 完整球场位置、追踪数据

**Conditional Predictive Gain**:
在射门情境模型上加入 **360° Context** 后，留出样本预测指标的变化；它不代表因果效应。
_Avoid_: 防守价值、360° 因果影响

**Match-cluster Bootstrap CI**:
以整场比赛为重采样单位得到的区间，用于吸收同场射门、对手与比赛环境造成的相依性。
_Avoid_: 射门级独立置信区间

**Percentile Pool**:
球员同赛事、同位置且达到最低分钟门槛的比较样本；不足门槛时回退到同赛事范围。
_Avoid_: 全样本排名

**Style Similarity**:
两名球员在标准化每 90 分钟与比率指标上的剖面接近程度，只表示比赛风格相似，不表示能力相同。
_Avoid_: 能力排名、同类型球员结论

**Finishing Overperformance**:
进球数减去 **Self-built xG** 的差值；小样本下噪声很大，只能作为线索。
_Avoid_: 终结能力、把握机会能力
