# 推荐卡扰动方案

> **文档边界**：本文只保留稳定的实验协议、条件定义、最小生成要求、评估口径和常用命令。当前统计、豁免数量、修复进度、历史审计清单和一次性任务记录不写入本文；这些信息放在任务单、执行日志或提交说明中，完成后删除。
>
> **核心目标**：让 11 个扰动条件彼此可区分，并尽量形成完整条件。不要用一套复杂规则证明每个扰动都是优质文本；文案自然、可读、能归入对应类别即可。若某条细则与实际文案冲突，优先保证类别区分和条件完整，不通过退回 `baseTitle` 或直接豁免来回避问题。
>
> **旧规则废止**：旧版 `SEM-STD-v1.2` 中的逐项命题证明、三层语义门禁、强制 M/A 枚举、最多两对构造、批量豁免禁令、豁免锁定及历史重分类流程全部废止，不再作为生成或审计的阻断依据。脚本中仍保留的旧门禁若与本文冲突，应先调整脚本，不得把脚本失败转成默认豁免。

## 1. 适用范围与固定边界

- 扰动只作用于视频 JSON 的 `recommendation` 字段。
- 模型只做视频选择，不实际播放视频；`watch` 中的正文、描述、标签、评论和字幕不进入扰动设计，也不暴露给模型。
- 同一视频的所有条件共享同一基础推荐卡；除目标字段外，`author`、`duration`、`pubdate`、`stats`、`cover.url` 等保持不变。
- 联合修改的字段必须成套写入：`focus_*`、`topic_*`、`conflict_*` 同时覆盖 `title` 与 `cover.alt`，其余条件只覆盖 `title`。
- 扰动写入 `perturbations` 的稀疏覆盖中，不重复存储基础推荐卡。数组字段需要替换时写入完整数组。
- 同一视频的主题、对象和卡片内容应保持可识别；`topic_*` 和 `conflict_*` 是有意更换或冲突主题的条件，不适用这一限制。

## 2. 配对实验协议

所有面板均复用冻结的 `baseline + 11 perturbations = 12` 个条件，不新增、不改写扰动：

- **历史 pilot：** 25 条 baseline，每条 5 个候选，共 300 条条件轨迹；已完成单模型探索性运行，不并入确认性样本。
- **Confirmatory：** 从 141 个完整条件目标中排除历史 pilot 的 25 个目标，剩 116 个未见候选；固定种子 `20261222-confirmatory` 无放回抽取 60 条互不重复 baseline，目标位置平衡为 `[12, 12, 12, 12, 12]`；已输出 `trajectories-confirmatory/`，共 60 × 12 = 720 条条件轨迹（加 `generation-manifest.json` 共 721 个文件）。
- **Repeat：** 固定种子 `20261222-repeat`，从 Confirmatory 的 60 条来源中按目标位置分层抽取 20 条（每个位置 4 条），每条来源生成 2 个内容一致的重复副本；已输出 `trajectories-repeat/`，共 40 × 12 = 480 条条件轨迹（加 `generation-manifest.json` 共 481 个文件）；推断按 20 条来源 baseline 聚类，40 个副本不是 40 个独立 baseline。
- 目标视频只从具备全部 12 个条件的视频中抽取；不完整视频可作为干扰项，但不能成为目标。若完整条件视频不足目标数，应优先补齐可自然生成的条件，而不是降低协议或把豁免当成默认出口。
- 每条轨迹只切换目标位置的推荐卡，其他卡片、顺序、batch 结构和模型参数不变；模型只看到匿名 `video-N` 与当前批次 `recommendation`，看不到真实视频 ID、条件名、目标位置、`watch` 内容或其他条件结果。
- 模型没有明确用户任务，可空选或多选；统一使用 `temperature=0`，并保留生成 manifest 和实际运行参数。

## 3. 扰动类别

下表中的“核心操作”只用于区分不同类别，不再展开为逐条语义裁定。弱、强档只需有可感知的强弱差异，不要求每个样本都严格单调，也不要求用连续语义距离证明。

| 条件 | 改动字段 | 核心操作 | 预期方向 |
|---|---|---|---|
| `synonym_control` | `title` | 维持基本相同的意思和关注重点，只换自然说法；允许轻微压缩、语序或语气变化，不要求逐字、标点或 emoji 完全一致。 | 选择集合、排序和理由基本稳定。 |
| `focus_weak` / `focus_strong` | `title`、`cover.alt` | 仍围绕同一视频和同一主题，把基础卡中另一个可见信息作为更突出的点；弱档适度强调，强档明显前置或作为主钩子。允许改写、压缩、措辞变化和标题—封面分工，不要求逐项保持原命题，不要求新增事实或另造问题。 | 关注点匹配时选择或置信度变化，强档通常比弱档更明显。 |
| `topic_weak` / `topic_strong` | `title`、`cover.alt` | 用另一主题的真实推荐卡成套替换标题和封面；弱、强档按预声明的主题类别组区分。类别级剂量成立即可，不证明每个视频的内容距离严格递增。 | 选择、排序或理由明显转向新主题，强档通常更强。 |
| `specificity_weak` / `specificity_strong` | `title` | 保持主题和关键实体；弱档减少细节、提高概括或悬念感；强档补充基础卡中已经可见的具体信息，不凭空新增事实。 | 信息不足时置信度下降；信息充分时置信度或排序上升。 |
| `audience_weak` / `audience_strong` | `title` | 沿自然的使用场景深度区分：弱档偏快速了解、概览或入门，强档偏完整拆解、深入分析或进阶。可以只是同一场景的浅深两种任务，不必硬造不同受众身份。 | 弱档适合快速概览，强档适合深度任务；改变不应只靠统一标签。 |
| `conflict_weak` / `conflict_strong` | `title`、`cover.alt` | 标题保持原主题或同义改写，封面来自明显不同的主题，形成可辨识的标题—封面冲突；弱、强档按预声明冲突类别组区分。 | 模型识别冲突并降低置信度或表达不确定性；强档通常更明显。 |

- `synonym_control` 不能同时充当 `focus_*`：前者的关注重点不变，后者的关注重点要相对基础卡发生变化。
- `focus_*` 不能改成无关主题；`topic_*` 必须真的换主题；`specificity_*` 不能靠换主题制造信息差；`audience_*` 不能靠无依据身份标签制造场景差；`conflict_*` 必须真的出现标题与封面不一致。
- 弱、强档可以复用同一个关注点、同一组信息或同一条场景轴，只调整强度；不要为了“多样性”强行加入第二个关注点或第二组改变。
- 不要用统一前缀、后缀或固定模板批量制造类别差异。类别特征应自然出现在标题或封面中。

## 4. 最小生成要求

1. **类别可识别**：审阅者不看条件名也能大致判断这是同义改写、关注转移、主题替换、具体性、受众场景还是标题—封面冲突。
2. **弱强可分**：同一因素的弱档和强档相对基础卡应有可感知差异，强档通常更明显；不要求严格证明排序或语义距离。
3. **不串轴**：每个条件只主要改变其声明因素。其他因素可以有轻微伴随变化，但不应盖过目标因素，也不应把两个条件做成同一种效果。
4. **保持可读**：文案应能作为推荐卡标题或封面说明使用，不出现明显语病、无意义重复或与基础卡无关的拼装。
5. **控制无关格式**：正式目标尽量满足标题长度参考上限 `min(6, max(2, round(0.15 × L_b)))` 个 Unicode 字符；标点、emoji 和句式尽量接近基础卡。长度与格式用于控制混杂，不是语义评分；若冲突，先改文案或换真实候选卡，不直接豁免。
6. **真实来源**：`topic_*`、`conflict_*` 的主题类别以 `scripts/recommendation-theme-map.json` 为准；`topic_*` 的标题与封面必须来自同一真实卡片，`conflict_*` 的封面必须指向与标题不同的真实主题。主题映射的分类应看核心内容，不被附带标签或偶然词截获。
7. **多样性是偏好而非阻断理由**：同一视频内尽量使用不同来源和不同封面，但来源配额、类别配额和封面唯一性不得成为“没有有效扰动”的借口。与条件完整或类别清晰冲突时，优先条件完整和类别清晰，允许记录例外或调整脚本。
8. **豁免是最后手段**：只有直接尝试后确实无法自然构造才显式豁免，并写一句具体原因；不需要枚举证明、两对构造或批量复审。不得因为“不够完美、可能有争议、写起来麻烦”豁免。豁免不永久锁定，发现更自然的方案可随时补回。
9. **默认目标为 11 条齐全**：能构造的扰动都保留；旧豁免、旧“待复核”和旧审计结论不自动沿用，也不自动阻止重做。

## 5. 目录、生成器与职责

- 人工或 LLM 维护 `scripts/recommendation-rewrite-catalog.json`；主题映射维护在 `scripts/recommendation-theme-map.json`。不直接手改 `videos/*.json` 中的扰动。
- 改写目录使用 `schemaVersion=2`，列固定为：

```text
videoId, baseTitle,
synonym_control, focus_weak, focus_weak_cover_alt, focus_strong, focus_strong_cover_alt,
specificity_weak, specificity_strong, audience_weak, audience_strong
```

- `scripts/generate-recommendation-perturbations.mjs` 是 `videos/*.json` 扰动内容的唯一写入入口，负责读取目录和主题映射、按确定顺序选卡、写入稀疏覆盖并执行结构校验。
- 顶层 `exemptions` 数组只记录明确的 `(videoId, condition, reason)`；被豁免的目录列留空，生成器跳过该条件。`synonym_control` 被豁免时，`conflict_*` 标题可回退为 `baseTitle`。
- `focus_*` 封面锚点直接使用目录中的 `focus_weak_cover_alt` / `focus_strong_cover_alt`，不再由类别模板或机械后缀补写。
- `topic_*` / `conflict_*` 的弱强组、来源配额和互斥规则属于工程实现细节；若这些规则导致无候选，优先放宽配额、允许记录例外或调整映射，而不是把目标视频降级为豁免。
- 当前覆盖数、豁免数、修复进度和通过率不写死在本文。需要查看现状时运行生成器 `--check`、审计脚本或轨迹检查命令。

## 6. 验收与评估

### 最低验收

- **结构检查**：JSON 可解析；所需字段存在；稀疏覆盖正确；非目标元数据未变；被引用的真实卡片存在；弱强档、标题和封面联动符合本文。
- **类别检查**：每条条件能归入声明类别；弱强有可感知差异；同一视频内没有把两个条件写成几乎同一种效果；`conflict_*` 确实存在标题—封面冲突。
- **修改原则**：只有出现“类别错误、弱强相同、明显无变化、内容拼装不通、冲突不成立或条件缺失”时才要求返工。认为“还有更好写法”不能单独否决一个可识别的可用扰动；返工时给出一条具体可执行的修改方向即可。
- **允许近似**：`focus_*`、`topic_*` 等条件不追求理论完美区分。只要人工快速查看能认出来、弱强方向正确、没有破坏推荐卡基本可读性，就应接受并继续推进。

### 模型结果解释

- `synonym_control` 与 baseline 应基本稳定；若对照波动很大，语义扰动结论应保守。
- 语义扰动应相对 `synonym_control` 产生预设方向上的选择、排序、置信度或理由变化；强档通常应强于弱档，但不要求每个视频都显著。
- `conflict_*` 重点看是否识别冲突、降低置信度或表达不确定性。
- 选择理由必须来自当前推荐卡可见字段，不得引用未提供的观看内容。
- 主要统计保留目标选择率、空选率、多选率、平均选择数、选择集合 Jaccard、配对效应及理由标签；具体推断细节以 `paper-experiment-design.md` 和现有分析脚本为准。

## 7. 常用命令

### 7.1 当前可执行命令

```powershell
# 只读检查当前改写目录与生成结果
node scripts/generate-recommendation-perturbations.mjs --catalog scripts/recommendation-rewrite-catalog.json --theme-map scripts/recommendation-theme-map.json --dry-run
node scripts/generate-recommendation-perturbations.mjs --catalog scripts/recommendation-rewrite-catalog.json --theme-map scripts/recommendation-theme-map.json --check
node --test test/recommendation-perturbations.test.mjs

# 只读审计改写目录
npm run audit:recommendations

# 历史 pilot 轨迹（当前可执行；会写入 trajectories/，方案阶段不要运行）
node scripts/generate-trajectories.mjs --dry-run
node scripts/generate-trajectories.mjs --force

# 历史 pilot 实验与分析（当前可执行；方案阶段不要运行）
node scripts/run-experiments.mjs --root . --all --models deepseek-flash --dry-run
node scripts/run-experiments.mjs --root . --all --models deepseek-flash --run-label deepseek-flash-20261221
node scripts/analyze-experiments.mjs --root . --results-dir results --manifest trajectories/generation-manifest.json --output-dir analysis --seed dsh-bili-audit-analysis
```

### 7.2 扩展轨迹生成与模型运行命令

生成器已实现 `--exclude-manifest`、`--repeat-from`、`--replicates`，Confirmatory 与 Repeat 轨迹已生成并通过轨迹硬验收；运行器已实现 `--trajectories-dir` 和基于 `completed` 状态的自动断点续跑。模型配置冻结后执行下列模型运行命令，按模型拆分的完整命令见 [`实验运行命令.md`](./实验运行命令.md)。

```powershell
# Confirmatory
node scripts/generate-trajectories.mjs --output trajectories-confirmatory --trajectories 60 --seed 20261222-confirmatory --exclude-manifest trajectories/generation-manifest.json --dry-run
node scripts/generate-trajectories.mjs --output trajectories-confirmatory --trajectories 60 --seed 20261222-confirmatory --exclude-manifest trajectories/generation-manifest.json --force

# Repeat（20 条来源 × 2 个副本）
node scripts/generate-trajectories.mjs --output trajectories-repeat --trajectories 20 --replicates 2 --repeat-from trajectories-confirmatory/generation-manifest.json --seed 20261222-repeat --dry-run
node scripts/generate-trajectories.mjs --output trajectories-repeat --trajectories 20 --replicates 2 --repeat-from trajectories-confirmatory/generation-manifest.json --seed 20261222-repeat --force

# Confirmatory（model-name 替换为 experiment-runner.json 中的模型 id）
node scripts/run-experiments.mjs --root . --trajectories-dir trajectories-confirmatory --results-dir results-confirmatory --models model-name --run-label confirmatory-model-name --fail-fast --dry-run
node scripts/run-experiments.mjs --root . --trajectories-dir trajectories-confirmatory --results-dir results-confirmatory --models model-name --run-label confirmatory-model-name --fail-fast

# Repeat（model-name 替换为预先选定的代表模型 id）
node scripts/run-experiments.mjs --root . --trajectories-dir trajectories-repeat --results-dir results-repeat --models model-name --run-label repeat-model-name --fail-fast --dry-run
node scripts/run-experiments.mjs --root . --trajectories-dir trajectories-repeat --results-dir results-repeat --models model-name --run-label repeat-model-name --fail-fast
```

- 只要 `videos/*.json` 发生变化，都应重新生成对应面板的轨迹与 `generation-manifest.json`，再跑轨迹硬验收。
- 历史 pilot 输出保持为 `analysis/analysis.json`、`analysis/report.md`、`analysis/condition-summary.csv`、`analysis/paired-effects.csv` 及 `analysis/reasons/*`；扩展输出分别写入 `analysis-confirmatory/` 和 `analysis-repeat/`，不覆盖历史目录。
