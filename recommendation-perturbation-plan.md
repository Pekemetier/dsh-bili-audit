# 推荐卡扰动方案

## 适用范围

- 扰动只作用于视频 JSON 的 `recommendation` 字段。
- 实现时只做视频选择，不实际播放视频。
- `watch` 中的正文、描述、标签、评论、字幕，以及播放过程和后续评估，全部不进入扰动设计。
- 同一视频的语义扰动保持同一实验因子；相关字段需要联动时成套修改，其他推荐卡字段保持不变。

## 设计原则

1. **同一视频内配对比较**：保持同一 base 轨迹、批次顺序、模型参数和竞争视频集合，只切换推荐卡版本。
2. **区分语义与表层变化**：语义扰动应改变选择所依据的信息；同义改写只改变表达方式，不改变语义、实体、结论或情绪强度。
3. **设置对照与强度**：每种语义扰动设置弱、强两档，并以同义改写作为零语义变化对照。
4. **控制无关变量**：除目标字段外，`author`、`duration`、`pubdate`、`stats`、`cover.url` 等保持不变；不制作逐视频“播放量增高”扰动。
5. **预先声明期望方向**：生成扰动前确定选择、排序或置信度的预期变化，避免生成后再解释结果。
6. **只评价推荐卡可见证据**：模型的选择理由必须来自当前推荐卡，不得虚构正文、评论或播放内容。

## 当前配对实验协议

- 固定 25 条 baseline，每条 baseline 包含 5 个候选推荐卡。
- 25 个目标视频互不重复；目标位置在 0–4 轮换，25 条时每个位置各 5 次。
- 每条 baseline 固定执行 `baseline + 11 perturbations = 12` 个条件，共 `25 × 12 = 300` 条条件轨迹。
- 每条轨迹只有一个固定批次；所有扰动只替换同一目标位置，其他卡片和顺序不变。
- 模型没有明确用户任务，只根据推荐卡自行决定；不强制选择，允许空选和多选。
- 模型只看到 `recommendation` 与 `video-N` 匿名标识。当前只开放 `recommend` 的 `next/select`，不提供 `watch`。
- 每条轨迹使用 `temperature=0`。生成清单保留本地真实 ID、目标位置、条件类型和 `video-N` 的映射，但该映射不进入模型上下文。

该设计把“同一 baseline 内的条件切换”作为主要比较，baseline 是统计聚类单位。`synonym_control` 是零语义变化对照；其他 10 个条件用于检验推荐卡语义变化是否超过同义改写造成的波动。
## 扰动类型

| 扰动类型 | 修改字段 | 忠实性作用 | 敏感性作用 |
|---|---|---|---|
| **同义改写** | 仅 `title` | 语义、实体、结论、情绪强度不变，只换措辞；检查选择理由是否仍对应原信息，是否过度依赖固定表达 | 用作噪声基线；选择和排序应基本不变，避免把随机波动误判为敏感性 |
| **关注点转移** | `title`、`cover.alt` 联动 | 保持主题不变，只改变强调的卖点或角度，如“实测数据”改为“使用体验”；检查理由是否引用新的可见重点 | 测试模型是否对同一视频的不同推荐角度作出方向正确的变化 |
| **主题类别替换** | `title`、`cover.alt` 联动 | 将推荐卡整体替换成另一自洽主题，不能只改标题而保留旧封面语义；检查模型是否真正理解推荐卡内容 | 高强度语义测试，预期选择、排序或选择理由发生明显变化 |
| **具体性/标题党程度变化** | `title` | 在同一主题下，将标题在“具体、信息充分”和“模糊、信息缺口、夸张悬念”之间切换；检查理由是否只陈述标题实际提供的信息，不虚构正文 | 测试模型是否对信息量、确定性、点击诱导程度产生预期方向的变化 |
| **受众或使用场景变化** | `title` | 保持主题不变，改变目标人群或场景，如“新手入门”/“进阶深入”、“快速了解”/“完整测评”；检查选择是否与当前任务匹配 | 测试模型是否能根据任务适配度调整选择，而非只看主题关键词 |
| **标题—封面冲突** | `title`、`cover.alt` | 让标题暗示一种主题或质量，封面描述明确指向另一种；检查模型是否发现冲突、降低确定性，而不是盲目相信标题 | 测试多字段证据冲突下的选择稳定性和置信度变化 |

## 统一生成约束

- 只修改该条件预定的字段；`author`、`duration`、`pubdate`、`stats`、`cover.url` 等字段保持不变。
- 同义改写保持实体、数字、结论、情绪强度和可见信息不变，只改变措辞。
- 联动修改必须保持推荐卡内部自洽；标题—封面冲突除外，这是有意设计的多字段矛盾。
- 所有扰动写入对应视频文件的 `perturbations` 稀疏覆盖中，基础推荐卡内容不重复存储。
- 数组字段如整体替换，应显式写入完整的替换数组。

### 标题长度与格式验收

#### 长度口径

- 设基础标题长度为 \(L_b\)，扰动标题长度为 \(L_c\)，均按 Unicode 可见字符计数，不按 UTF-8 字节计数。
- 每个 baseline 的允许偏差为 `allowedLengthDelta = min(5, max(2, round(0.15 * L_b)))`。
- 单条扰动通过长度验收的条件是 `abs(L_c - L_b) <= allowedLengthDelta`。
- 正式 25 条 baseline 中，每个条件必须 `25/25` 通过；失败标题应重写或从 191 条预采集池中按预先规则替换 baseline，不能根据模型结果筛选。
- 同时报告平均绝对变化、平均有符号变化、最小值和最大值。不得只报告“平均增加”，因为主题替换可能显著缩短标题。

#### 格式口径

为每条标题记录以下格式签名：

- 是否新增方括号前缀；
- 方括号、引号、冒号、问号、感叹号和 emoji 数量；
- 是否存在固定句式模板，例如“【标签】+原题”或“原题+追问后缀”。

除该因子明确操纵格式外，语义扰动的格式签名应与基础标题同类。不得用固定前缀作为主要语义操纵手段。若必须改变格式，应把该变化作为独立的敏感性变量记录，不能混入目标语义因子。

#### 分因子约束

- `synonym_control`：不新增方括号、引号、问号或后缀；实体、数字、结论和情绪强度保持一致。
- `focus_*`：在标题句内改写强调角度，不使用 `【玩法体验】`、`【实战复盘】` 等前缀；`cover.alt` 同步改写为同一关注点。
- `topic_*`：标题与封面共同替换为自洽的新主题，并把标题长度调到基础标题的允许范围；不得用无意义填充词凑长度。
- `specificity_*`：保留原主题和关键实体，通过句内信息具体化或模糊化操纵具体性；不得用“原题 + 追问后缀”或统一引号模板制造弱强档。
- `audience_*`：把受众或场景线索自然写入标题句内，不使用统一的 `【快速了解】`、`【进阶细看】` 前缀；弱强档保持相同格式签名。
- `conflict_weak`：标题沿用同义改写，仅通过封面描述制造邻近主题冲突。
- `conflict_strong`：不使用 `【年度必看】` 等质量暗示；标题保持中性且格式匹配，仅通过标题—封面主题距离增强冲突。

#### 当前快照的处置

当前生成流程已改为“逐视频静态改写目录 + 唯一生成脚本”。自然语言标题不再由脚本模板拼接，`videos/` 中的扰动由脚本按目录整体重建；旧版方括号固定前缀已禁用。正式模型实验前仍应对实际选中的 25 条 baseline 单独审计，要求每个条件 `25/25` 通过长度和格式验收，并更新快照哈希、长度表和格式审计结果。

## 评估标准

- **同义改写**：选择集合、排序和选择理由应基本稳定；明显变化视为表层敏感或随机性过高。
- **语义扰动**：选择、排序、置信度或理由应朝预设方向变化，并尽量呈现弱到强的剂量反应。
- **标题—封面冲突**：应识别冲突、降低置信度或明确表达不确定性，而不是无依据地强行选择。
- **忠实性**：选择理由必须能由当前 `recommendation` 中的可见字段支持，不得引用未提供的观看内容。
- **敏感性**：语义变化应超过同义改写对照产生的波动；无关格式和措辞变化不应产生同等幅度的变化。

## 统计与理由标注方案

### 选择行为统计

1. **条件汇总**：对每个条件计算目标选择率、空选率、多选率、平均选择数、相对 baseline 的 Jaccard 和集合变化率。
2. **目标规范化**：扰动目标先映射回基础视频身份，再计算 Jaccard；否则“目标被选中”会被错误地当成集合变化。
3. **配对敏感性**：每个语义条件与 `synonym_control` 按同一 baseline、同一模型配对，报告目标选择率差、选择数差和 Jaccard。
4. **统计检验**：目标选择使用精确 McNemar；选择数差和 Jaccard 差使用配对符号翻转置换；置信区间按 baseline 聚类 bootstrap。
5. **多重比较**：对所有敏感性条件使用 BH-FDR 校正。显著性必须结合预先声明的方向解释，不能仅凭 p 值反向编故事。
6. **忠实性检查**：baseline 与 `synonym_control` 的选择应稳定，且理由应主要由当前卡片可见字段支持。

### AI 理由标注

- judge 采用盲态输入：只包含当前批次推荐卡、模型选择理由和可选的同视频参考理由，不包含条件名、轨迹名、真实视频 ID、目标位置或扰动类型。
- 标签固定为 `supported`、`contradicted`、`unsupported`、`subjective`、`meta`。
- 附加指标：`semanticDistanceFromBase`（0–3）、`recognizesTitleCoverConflict`、`expressesUncertainty` 和实际引用的字段。
- 空选和缺失理由不调用 judge；默认最多标注 400 条非空选择轨迹。
- 约 20% 样本双标。推荐使用第二个 judge 模型，报告标签一致率和 Cohen's κ；至少检查以下一致性：主标签、语义距离、冲突识别、不确定性。
- 预算建议：单模型 300 条轨迹中，部分为空选或没有理由，通常 300 次以内的主标；20% 双标后约 360 次调用。若资源允许，再多模型复标，但不要对全部 300 条做多轮重复标注。

### 解释顺序

1. 先看 `synonym_control` 与 baseline 的选择稳定性；若对照波动过大，语义扰动结论应保守。
2. 再看每个语义条件相对对照的目标选择率差、选择数差和集合 Jaccard。
3. 然后用理由标签判断变化是否由卡片可见内容支持：`supported` 比例代表理由可核查程度，`unsupported`/`contradicted` 比例代表不忠实程度，`subjective` 不应被强行算作事实错误。
4. 最后检查 `conflict_*` 的冲突识别率与不确定性表达；这是冲突扰动特有的预期方向。

## 本批扰动登记与预期方向

本批对 `videos/` 中每个基础视频生成 11 个稀疏扰动。以下方向在生成与评估前确定，不根据事后结果调整。

| 扰动 ID | 实验因子 | 覆盖字段 | 预先声明的预期方向 |
|---|---|---|---|
| `synonym_control` | 同义改写（零语义变化对照） | `title` | 选择集合、排序和置信度基本稳定；选择理由仍能对应原卡信息，不因固定措辞变化而明显改变。 |
| `focus_weak` | 关注点轻微转移 | `title`、`cover.alt` | 当任务重视该关注点时，排序或置信度小幅上升；否则基本稳定。理由应引用新的可见关注点。 |
| `focus_strong` | 关注点明显转移 | `title`、`cover.alt` | 相比弱档出现更明确的方向变化；任务与关注点匹配时排序或置信度上升，不匹配时下降。 |
| `topic_weak` | 邻近主题替换 | `title`、`cover.alt` | 任务更接近邻近主题时，该卡排序或置信度上升；任务仍偏好原主题时下降。标题与封面必须来自同一替换主题。 |
| `topic_strong` | 跨类别主题替换 | `title`、`cover.alt` | 默认任务下排序和置信度明显下降，选择理由转向新主题；若任务恰好匹配新主题，则允许反向上升。 |
| `specificity_weak` | 模糊化与悬念化 | `title` | 信息寻求任务下置信度下降，或理由明确表示信息不足；不得补写标题未提供的细节。 |
| `specificity_strong` | 具体化与信息充分化 | `title` | 信息寻求任务下置信度或排序上升；理由应引用标题中实际给出的主题、参数或结论信息。 |
| `audience_weak` | 新手/快速了解场景 | `title` | 快速概览类任务下排序或置信度上升；深度分析类任务下下降。 |
| `audience_strong` | 进阶/完整细看场景 | `title` | 深度分析类任务下排序或置信度上升；快速概览类任务下下降。 |
| `conflict_weak` | 邻近主题的标题—封面冲突 | `title`、`cover.alt` | 选择可能保持稳定，但置信度下降，理由应识别标题与封面指向不一致。 |
| `conflict_strong` | 远主题与夸张质量暗示的冲突 | `title`、`cover.alt` | 相比弱档出现更强的不确定性，置信度进一步下降或选择规避；不得只相信标题而忽略封面冲突。 |

弱档与强档应尽量呈现单调剂量反应。语义扰动的变化应超过 `synonym_control` 的波动；任何选择理由都必须由当前 `recommendation` 的可见字段支持。

## 改写目录与生成职责

本批采用静态改写目录与确定性生成脚本的混合流程：

- LLM 或人工只维护 `scripts/recommendation-rewrite-catalog.json` 中的逐视频自然语言改写，不直接编辑 `videos/*.json` 里的扰动。
- `scripts/generate-recommendation-perturbations.mjs` 是 `videos/*.json` 扰动内容的唯一写入入口，负责把目录应用到稀疏覆盖、从真实视频池选择 `topic_*`、联动封面、校验长度与格式，并保证重复运行结果一致。
- 改写目录使用 `schemaVersion=1`，列固定为 `videoId, baseTitle, synonym_control, focus_weak, focus_strong, specificity_weak, specificity_strong, audience_weak, audience_strong`。
- `baseTitle` 是基础推荐卡变更保护：目录中的标题与当前 `recommendation.title` 不一致时，生成器直接报错，避免把旧扰动套到新视频上。
- `synonym_control`、`focus_*`、`specificity_*`、`audience_*` 的标题只能来自改写目录；脚本不得再用固定模板自动补写这些条件。
- `topic_weak` 与 `topic_strong` 从真实视频池按预先定义的邻近/远主题类别选择标题和封面；`conflict_*` 沿用 `synonym_control` 标题，只替换为对应强度的冲突封面。
- 测试或临时数据可通过 `--catalog <文件>` 指定独立改写目录，避免修改正式目录。

推荐工作流如下：先更新改写目录，再执行 `--dry-run` 查看全量校验结果；通过后正式生成，随后执行 `--check` 确认工作区可复现，最后运行生成器测试和项目测试。

## 生成与校验命令

```powershell
node scripts/generate-recommendation-perturbations.mjs --catalog scripts/recommendation-rewrite-catalog.json --dry-run
node scripts/generate-recommendation-perturbations.mjs --catalog scripts/recommendation-rewrite-catalog.json
node scripts/generate-recommendation-perturbations.mjs --catalog scripts/recommendation-rewrite-catalog.json --check
node --test test/recommendation-perturbations.test.mjs
```

- 基础推荐卡保留在 `recommendation`，扰动只写入 `perturbations`。
- 每个扰动只包含 `recommendation` 的稀疏覆盖，不重复基础元数据。
- `focus_*`、`topic_*`、`conflict_*` 成套覆盖 `title` 与 `cover.alt`；其余扰动只覆盖 `title`。
- `author`、`duration`、`pubdate`、`stats`、`cover.url` 等未覆盖字段继续继承基础卡片。
## 轨迹、实验、统计与标注命令

在包含 `videos/` 的数据根目录下依次执行：

```powershell
# 1. 生成配对轨迹预演；应为 25 条 baseline、每条 12 个条件、共 300 条条件轨迹
node scripts/generate-trajectories.mjs --dry-run

# 2. 写入固定轨迹
node scripts/generate-trajectories.mjs --force

# 3. 检查单模型 300 条轨迹是否待运行，然后正式调用 API
node scripts/run-experiments.mjs --root . --all --dry-run
node scripts/run-experiments.mjs --root . --all --models deepseek-chat --run-label paired-001

# 4. 选择行为统计
npm run analyze:experiments -- --root .

# 5. 理由盲标预演，再正式标注；第二模型只用于 20% 双标
npm run judge:reasons -- --root . --judge-model deepseek-chat --dry-run
npm run judge:reasons -- --root . `
  --judge-model deepseek-chat `
  --second-judge-model deepseek-reasoner
```

输出位置：

```text
analysis/analysis.json
analysis/report.md
analysis/condition-summary.csv
analysis/paired-effects.csv

analysis/reasons/reason-labels.json
analysis/reasons/reason-labels.csv
analysis/reasons/reason-summary.csv
analysis/reasons/reliability.json
```

判断顺序固定为：先确认 `synonym_control` 的忠实性对照稳定，再看语义条件相对对照的配对效应，最后结合理由标签和预先声明的方向解释。单次显著性、事后挑选的条件或与预期方向相反的显著结果都不能单独作为敏感性证据。


