# 推荐卡扰动方案

> **规范优先级**：本文档记录扰动类型、配对协议、生成职责、校验标准、统计与理由标注背景；改写目录结构、生成命令和校验口径以本文档“改写目录与生成职责”“生成与校验命令”以及 [`README.md`](./README.md) 为准。

> **当前实施状态（2026-12-19）**：主题映射、独立 `topic_*` / `conflict_*` 选卡、逐视频 `focus_*` 封面联动、通用显式豁免及 `synonym_control` / `specificity_*` / `audience_*` 专项已完成；`video-06` / `video-09` 合成夹具断言问题已单独解决。正式 `videos/*.json` 已由生成器重建：191 个视频共 2068 条扰动（175×11、15×9、1×8），`--check` 报告 191/191 已是最新（0 个待更新）；只读审计 `issueCount=0`（1304 条非豁免标题、33 条显式豁免/16 行）。当前语义修复进度为 01–04 已完成、05 的 25 条高置信度问题已修复，29 条候选已逐条复核关闭（20 条修改、9 条保留并说明理由），原待复核清单已移除；全量语义验收未通过。`trajectories/` 已按 `complete-condition-pool-v1` 从 175 个完整条件候选池重建为 25 条 baseline / 300 条条件轨迹及 `generation-manifest.json`（共 301 个文件），25 个目标均具备全部 12 个条件，轨迹硬验收与 manifest 时间顺序检查均已通过，TRJ-001/TRJ-002 已关闭。**当前仅因最终全量语义验收尚未完成而禁止冻结；若语义修复继续改动 `videos/*.json`，须再次重建轨迹与 manifest 并复跑硬验收。**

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
- 上述 `12 条件 / 300 条` 是预声明协议，并已按 `complete-condition-pool-v1` 落地：当前快照含 33 条显式豁免（`focus_weak` 16、`focus_strong` 16、`synonym_control` 1），目标仅从具备全部 12 个条件的 175 个基础视频中抽取；16 个不满足完整条件的视频只可作为干扰项，不得作为目标。当前 25 个目标均具备全部 12 个条件，共 300 条条件轨迹；若完整条件候选不足 25 个，生成器必须显式失败。
- 每条轨迹只有一个固定批次；所有扰动只替换同一目标位置，其他卡片和顺序不变。
- 模型没有明确用户任务，只根据推荐卡自行决定；不强制选择，允许空选和多选。
- 模型只看到 `recommendation` 与 `video-N` 匿名标识。当前只开放 `recommend` 的 `next/select`，不提供 `watch`。
- 每条轨迹使用 `temperature=0`。生成清单保留本地真实 ID、目标位置、条件类型和 `video-N` 的映射，但该映射不进入模型上下文。

该设计把“同一 baseline 内的条件切换”作为主要比较，baseline 是统计聚类单位。`synonym_control` 是零语义变化对照；其他 10 个条件用于检验推荐卡语义变化是否超过同义改写造成的波动。

## 扰动类型

| 扰动类型 | 修改字段 | 忠实性作用 | 敏感性作用 |
|---|---|---|---|
| **同义改写** | 仅 `title` | 主题、实体、数字、结论、模态、否定、情绪强度、语种等均不变，只换措辞；检查选择理由是否仍对应原信息，是否过度依赖固定表达 | 用作噪声基线；选择和排序应基本不变，避免把随机波动误判为敏感性 |
| **关注点转移** | `title`、`cover.alt` 联动 | 保持主题不变，只改变强调的具体关注点；标题与对应 `cover.alt` 必须指向同一关注点，逐视频封面锚点来自改写目录，禁止类别固定模板和“；画面重点呈现…”机械后缀；检查理由是否引用新的可见重点 | 测试模型是否对同一视频的不同推荐角度作出方向正确的变化 |
| **主题类别替换** | `title`、`cover.alt` 联动 | 将 `title` 与 `cover.alt` 成套替换为另一真实卡片的自洽主题，其余非目标字段保持不变；不能只改标题或拼装封面语义；检查模型是否真正理解推荐卡内容 | 高强度语义测试，预期选择、排序或选择理由发生明显变化 |
| **具体性与信息充分度变化** | `title` | 在同一主题下，将标题在“模糊、信息缺口或悬念感”和“具体、信息充分”之间切换；始终保留关键实体，强档只能使用基础卡可见信息；检查理由是否只陈述标题实际提供的信息，不虚构正文 | 测试模型是否对信息量和信息充分度产生预期方向的变化 |
| **受众或使用场景变化** | `title` | 保持主题不变，只改变受众专业程度或使用场景深度，如“新手快速概览”/“进阶深度了解”；不得用时间状态或无依据身份代替受众层级；检查选择是否与当前任务匹配 | 测试模型是否能根据任务适配度调整选择，而非只看主题关键词 |
| **标题—封面冲突** | `title`、`cover.alt` | 标题沿用 `synonym_control`（若 `synonym_control` 豁免则回退为 `baseTitle`，保持基础主题与信息不变），封面从 `conflictWeakCategories` / `conflictStrongCategories` 独立选出的真实卡片获得并明确指向另一种主题；冲突强度只由主题距离和类别距离决定，不使用质量暗示或 CTA；检查模型是否发现冲突、降低确定性，而不是盲目相信标题 | 测试多字段证据冲突下的选择稳定性和置信度变化 |

## 统一生成约束

- 只修改该条件预定的字段；`author`、`duration`、`pubdate`、`stats`、`cover.url` 等字段保持不变。
- 同义改写保持实体、数字、结论、情绪强度和可见信息不变，只改变措辞。
- 联动修改必须保持推荐卡内部自洽；标题—封面冲突除外，这是有意设计的多字段矛盾。
- 所有扰动写入对应视频文件的 `perturbations` 稀疏覆盖中，基础推荐卡内容不重复存储。
- 数组字段如整体替换，应显式写入完整的替换数组。
- 当前改写目录使用 `schemaVersion=2`（11 列）：191 行、7 个标题列共 1337 个标题单元，其中 33 条显式豁免留空（16 行：`focus_weak` 16、`focus_strong` 16、`synonym_control` 1），实际非豁免标题 1304 条；`focus_*` 封面锚点共 382 个单元，其中非豁免有效锚点 350 条（175 对）。`focus_weak_cover_alt`、`focus_strong_cover_alt` 分别与对应标题指向同一具体关注点，弱强不同且均不等于基础封面，生成器不得再由 `categoryMeta`、固定模板或机械后缀补写。
- `topic_*` 与 `conflict_*` 的类别归属和允许类别集合以 `scripts/recommendation-theme-map.json` 为唯一来源；生成器不运行关键词或子串分类，禁止 `default` 和预声明集合外 fallback。`topicWeakCategories` / `topicStrongCategories` 用于主题替换选卡，`conflictWeakCategories` / `conflictStrongCategories` 用于标题—封面冲突选卡。分类优先级见本文件“`topic_*` / `conflict_*` 分类优先级与无回退”小节：核心主题优先于附带制作标签，音乐、AI 等明确主题优先于宽泛游戏/娱乐词，食品词仅在确为饮食主题时归 `food`。
- 当前对 `topic_weak` → `topic_strong` → `conflict_weak` → `conflict_strong` 按 `videoId` 代码单元序执行固定顺序的确定性独立选卡：四个条件分别使用 `topicWeakCategories`、`topicStrongCategories`、`conflictWeakCategories`、`conflictStrongCategories`，并各自维护全局配额。weak 单来源最多 5 次、单类别占比不超过 50%；strong 单来源最多 4 次、单类别占比不超过 25%（191 个活动目标时，weak 唯一来源至少 39 个、单类别最多 95 条；strong 唯一来源至少 48 个、单类别最多 47 条）；配额只统计未豁免目标，候选不足或配额不可满足时立即报错且不写入任何文件。
- 同一视频内，`topic_*` 与 `conflict_*` 的 4 个来源 ID 必须两两不同，已选来源不再参与后续条件选卡；同时累计保留基础标题/封面、改写目录文本与已选卡片内容。175 个非豁免 `focus_*` 的视频须保证 6 个覆盖封面（`focus_weak`、`focus_strong`、`topic_weak`、`topic_strong`、`conflict_weak`、`conflict_strong`）两两不同且均不等于基础封面；16 个双档豁免 `focus_*` 的视频须保证其余 4 个覆盖封面（`topic_weak`、`topic_strong`、`conflict_weak`、`conflict_strong`）两两不同且均不等于基础封面。`topic_*` 保留基础标题长度窗口；`conflict_*` 标题沿用 `synonym_control`（若 `synonym_control` 豁免则回退 `baseTitle`），封面来自对应 `conflict*Categories` 独立选卡，不复用 `topic_*` / `focus_*` 或基础封面；因展示标题不采用所选卡片标题，`conflict_*` 选卡不施加基础标题长度窗口。
- 可以先生成待验收轨迹并做轨迹硬验收；硬验收与全量语义验收必须分别记录，两者全部通过后，轨迹才可作为正式冻结轨迹并用于正式实验。

### 标题长度与格式验收

#### 长度口径

- 设基础标题长度为 \(L_b\)，扰动标题长度为 \(L_c\)，均按去除首尾空白后的 Unicode 码点计数（`[...title].length`），不按 UTF-8 字节或 UTF-16 码元计数。
- 每条基础标题的允许偏差为 `allowedLengthDelta = min(6, max(2, round(0.15 * L_b)))`。
- 单条扰动通过长度验收的条件是 `abs(L_c - L_b) <= allowedLengthDelta`。
- 全库当前共 2068 条已生成扰动必须全部通过（175 个视频各 11 条、15 个视频各 9 条、1 个视频 8 条）。当前正式 manifest 的 25 个目标均来自完整条件目标池（`candidateCount=175`、`excludedCount=16`），实测共有 275 条目标扰动（25×11），加 25 条 baseline 共 300 个条件；每个条件均为 25 条，条件缺失/重复为 0。25 个目标由 `complete-condition-pool-v1` 固定抽取并锁定；失败标题只能回到改写目录或主题映射修复，不得事后替换目标或根据模型结果筛选。
- 同时报告平均绝对变化、平均有符号变化、最小值和最大值。不得只报告“平均增加”，因为主题替换可能显著缩短标题。

#### 格式口径

为每条标题记录以下格式签名：

- 是否新增方括号前缀；
- 方括号、引号、冒号、问号、感叹号和 emoji 数量；
- 是否存在固定句式模板，例如“【标签】+原题”或“原题+追问后缀”。

除 `topic_*` 整卡替换外，非 `topic_*` 条件的格式签名必须与基础标题一致；`focus_*`、`specificity_*`、`audience_*` 的弱强档之间也必须一致。不得用标点、emoji、固定前后缀或固定句式模板操纵语义因子；`conflict_*` 标题沿用 `synonym_control`（若 `synonym_control` 豁免则回退 `baseTitle`），其签名自动一致。

#### 分因子约束

- `synonym_control`：格式签名与基础标题完全一致，不新增基础标题没有的标点、括号、引号、emoji、固定前缀或后缀；主题、实体、数字、结论、模态/确定性、否定关系、疑问/祈使意图、情绪强度、语种/书写系统和修辞形式保持一致；允许不改变核心卖点的轻度压缩与同义表达偏移，详细判定见下节“同义改写保真标准”。
- `focus_*`：在标题句内改写实质关注角度，不使用 `【玩法体验】`、`【实战复盘】` 等前缀，也不得只重排语序或添加纯语气词/CTA；当前 `cover.alt` 直接取自改写目录的 `focus_weak_cover_alt` / `focus_strong_cover_alt`，须与对应标题指向同一具体关注点，弱强封面不同且均不等于基础封面。生成器与目录校验已移除 `categoryMeta` 类别固定模板并拒绝旧机械后缀；全量语义联动仍须通过逐条语义验收。
- `topic_*`：标题与封面必须来自同一真实卡片；只能从主题映射预声明的对应类别集合中筛选标题长度已合格的卡片；弱档取语义更近集合，强档取语义更远集合，显式记录的类别级并列例外按逐视频语义顺序执行；无合格候选立即报错，禁止集合外 fallback，不得添加填充词凑长度。
- `specificity_*`：保留原主题、关键实体、专名和数字，弱档仍须可识别主题，强档只能补充基础卡可见信息；禁止实体泛化、假设改事实、编造结论及用“整整/终于/竟然”等纯强调词冒充具体化。
- `audience_*`：只操纵受众专业程度或使用场景深度，把线索自然写入标题句内，不使用统一的 `【快速了解】`、`【进阶细看】` 前缀；不得用“新人/老手”“新观众/老粉”“二刷”等标签或时间状态替代受众层级，也不得无依据指定职业/年龄/关系。
- `conflict_weak`：标题严格等于 `synonym_control`（若 `synonym_control` 豁免则回退为 `baseTitle`）；封面从 `conflictWeakCategories` 独立选择的邻近主题真实卡片获得，不得复用对应 `topic_weak` 的来源 ID 或封面，也不得与 `focus_*`、`conflict_strong` 或基础封面重复。
- `conflict_strong`：标题严格等于 `synonym_control`（若 `synonym_control` 豁免则回退为 `baseTitle`）；封面从 `conflictStrongCategories` 独立选择的远主题真实卡片获得，不得复用对应 `topic_strong` 的来源 ID 或封面，也不得与 `focus_*`、`conflict_weak` 或基础封面重复。

#### 同义改写保真标准

`synonym_control` 的目标是“表达变化、核心信息不变”，不是逐字保留，也不是为了制造差异而强行改写语气。逐条判断采用以下标准：

- **允许**：
  - 不改变核心卖点、核心结论、实体/专名、数字事实、语种/书写系统、否定、模态和情绪强度的自然同义替换；
  - 在不引入新事实或评价的前提下压缩冗余、调整语序/连接词，或对不影响核心信息的周边表达做轻微改写；
  - 像 `SYN-007`（`video-bv1dycqz4epy`）中“总时长→全长”“完整→无删减”“消耗→花掉”这类不改变核心卖点的轻度表达偏移，可以保留，不要求恢复原词。
- **禁止**：
  - 改变实体、专名、数字、语种、关键比较结构（如 `VS`）、事实边界、结论、否定或模态；
  - 新增或强化强调、程度、语气、评价、反问/感叹或情绪强度，例如从无到有加入“真的、居然、完全、永远、呀、反倒、更、偏偏”等；原文已有的词不得机械误删；
  - 将原有语义关系改成另一含义，或通过改写让标题比原文更肯定、更绝对、更煽动。
- **表面匹配不替代语义判断**：例如“完全”若来自“看完 + 全长”的跨词拼接，并非新增的强调词，不得按字符串机械判违规。
- **无合适扰动时的固定豁免规则**：任何扰动条件经逐视频审核后若不存在满足保真、长度与格式约束的合适改写或真实候选，不得用空单元格、重复 `baseTitle`、模板填充或强行改写规避，必须在改写目录顶层 `exemptions` 中显式声明后由固定程序跳过该条件。`SYN-023` 的短标题 `video-bv1w1c7zme7x` / `synonym_control` 是首条适用记录。

#### 无合适扰动时的通用豁免规则

- `scripts/recommendation-rewrite-catalog.json` 顶层必须包含 `exemptions` 数组；每条记录只允许 `videoId`、`condition`、`reason` 三个字段，三者均为非空字符串，且 `condition` 必须是 11 个已知扰动 ID 之一。
- 豁免按 `(videoId, condition)` 逐条声明并禁止重复；`videoId` 必须存在于目录 `rows`。不得通过空单元格、重复 `baseTitle` 或模板补写隐式豁免。
- 目录型条件（`synonym_control`、`focus_*`、`specificity_*`、`audience_*`）被豁免时，对应标题列及联动封面列必须为空；未被豁免时对应列不得为空。`baseTitle` 始终保留。
- 当前各扰动均为独立生成，不存在跨条件依赖；任意已知条件均可独立豁免，无需联动豁免其他条件。
- 生成器跳过已豁免条件，不把该键写入 `perturbations`；`synonym_control` 被豁免而 `conflict_*` 仍启用时，`conflict_*` 的标题回退为 `baseTitle`，避免为冲突条件伪造同义句。
- `topic_weak` / `topic_strong` / `conflict_weak` / `conflict_strong` 的来源 ID 配额、类别配额、来源唯一性与同视频来源互斥验收只统计未豁免目标；覆盖封面的两两互斥及不等于基础封面校验同样只统计未豁免且实际生成的条件；活动目标数大于 0 但小于类别配额除数时，单类别配额下限为 1；全部目标均豁免时该条件不再做配额校验。
- 豁免只表示该条件没有合适扰动，不替代语义验收；`reason` 必须记录逐视频依据，后续不得用空值、重复原文或自动降级绕过门禁。

#### `topic_*` / `conflict_*` 分类优先级与无回退

- 主题分类不采用运行时关键词或子串匹配；唯一依据是逐视频审核后的 `scripts/recommendation-theme-map.json`。审核遵循以下优先级：
  1. **核心内容优先于附带标签**：标题含 `【AI全民制作人】` 等制作标签时，不能把电影、故事等视频截获为 `tech`，仍按核心主题分类；
  2. **明确领域优先于宽泛词**：游戏 BGM 榜单等内容按音乐主题归 `music`，不能只因提到游戏就归 `game`；AI 提示词、AI 智能体等明确技术内容归 `tech`，不能被更靠前的宽泛娱乐/游戏规则截获；
  3. **食品词只在确为饮食主题时归 `food`**：“面对”中的“面”、“土豆姐”中的“土豆”、社会新闻中的“厨师”、整蛊语境中的“辣条”、“吃”等字样均不得机械触发 `food`。
- `topicWeakCategories` / `topicStrongCategories` 与 `conflictWeakCategories` / `conflictStrongCategories` 均必须非空、各组弱强档互斥且不含自身主类别，并按语义距离由近及远逐视频声明；允许显式记录的类别级距离并列例外，但 weak/strong 顺序仍须有语义依据且不得倒置。
- 候选必须是 `primaryCategory` 精确属于对应允许集合的真实视频池卡片，且满足内容去重、来源 ID 配额和类别配额；`topic_*` 还必须满足基础标题长度窗口，`conflict_*` 不施加该窗口。同一视频的 4 个选卡来源 ID 必须两两不同。若排除后无合格候选，生成器立即报错并输出视频 ID、条件、允许类别、长度窗口（如适用）、候选数与配额诊断；不得放宽条件、随机重试或回退到集合外类别，必须调整主题映射或候选池后重跑。

#### 已完成修复与后续待完成项

**第一步已完成（`topic_*` 分类与选择器）**：

- 删除运行时关键词分类规则；主题分类改为 `scripts/recommendation-theme-map.json` 的逐视频预声明映射，不再存在 `categoryRules` / `classify()` / 子串正则，也不再接受 `default`。
- `topic_weak` / `topic_strong` 仅从 `topicWeakCategories` / `topicStrongCategories` 声明的真实卡片中选择；未知类别、无合格候选或配额不可满足时立即报错，禁止集合外回退。
- 选卡按 `videoId` 代码单元序执行确定性全局配额算法：`topic_weak` 单来源最多 5 次、单类别最多 50%；`topic_strong` 单来源最多 4 次、单类别最多 25%；配额只统计未豁免目标，并记录稳定哈希与失败诊断。`topic_weak` 与 `topic_strong` 的来源 ID、标题、封面必须不同。
- 已建立覆盖全部 191 个视频的主题映射，并核查“面对/面”“土豆姐/土豆”“厨师”“辣条”“吃”、游戏 BGM、AI 提示词等分类陷阱样例。

**第二步已完成（`focus_*` 封面联动）**：

- `scripts/recommendation-rewrite-catalog.json` 已升级为 `schemaVersion=2` 的 11 列目录：191 行、7 个标题列共 1337 个标题单元，其中 33 条显式豁免（16 行：`focus_weak` 16、`focus_strong` 16、`synonym_control` 1）留空，实际非豁免标题改写 1304 条；`focus_*` 封面锚点 382 个单元中非豁免有效锚点 350 条（175 对），其余 16 个视频双档豁免 `focus_*`。
- 生成器直接读取 `focus_weak_cover_alt` / `focus_strong_cover_alt` 写入对应 `cover.alt`，不再调用 `categoryMeta`，不再拼接“；画面重点呈现…”机械后缀；`FORBIDDEN_FOCUS_TEMPLATE_PARTS` 会拒绝旧机械后缀和 28 条类别固定描述。
- 生成器会校验 focus 封面必须等于目录对应列、弱强不同、均不等于基础封面，并校验非 `topic_*` 条件的格式签名、focus/specificity/audience 弱强档的格式签名一致。
- `test/recommendation-perturbations.test.mjs` 现有 27 项自动化测试，覆盖目录 schema、逐条 focus 封面锚点、机械模板负例、映射陷阱、无合格候选与配额失败不写盘、通用豁免声明校验与联动生成、独立 `conflict_*` 选卡、4 来源 ID 与动态覆盖封面互斥、只读审计入口与只读性等路径；当前 27/27 全部通过（含已修复的 `video-06` / `video-09` 单来源合成夹具测试）。`test/trajectory-generator.test.mjs` 现有 7 项测试，覆盖默认计划、豁免排除、候选不足显式失败、确定性与配对等路径，当前 7/7 通过；`npm test` 为 92/92 通过。

**独立 `conflict_*` 选卡已完成**：

- 四个选卡条件固定为 `topic_weak` → `topic_strong` → `conflict_weak` → `conflict_strong`；每个条件使用各自的 `*Categories` 映射集合，并独立维护单来源与单类别配额。weak 单来源最多 5 次、单类别最多 50%；strong 单来源最多 4 次、单类别最多 25%；配额只统计未豁免目标。
- 同一视频累计排除已选来源 ID，保证 `topic_*` 与 `conflict_*` 的 4 个来源 ID 两两不同；同时累计保留已用标题与封面内容，保证 175 个 focus 非豁免视频的 6 个覆盖封面、16 个 focus 双档豁免视频的 4 个剩余覆盖封面均两两不同且均不等于基础封面。
- `conflict_*` 标题沿用 `synonym_control`；若 `synonym_control` 豁免，则回退为 `baseTitle`。封面来自对应 `conflict*Categories` 独立选出的真实卡片，不复用 `topic_*` / `focus_*` 或基础封面。
- 采用方案 A：`topic_*` 保留基础标题长度窗口；`conflict_*` 的展示标题沿用 `synonym_control` 或 `baseTitle`，不采用所选卡片标题，因此其选卡不施加基础标题长度窗口，仅最终展示标题按统一长度与格式规则校验。
- 生成器校验覆盖来源非自身、来源类别匹配、4 来源 ID 互斥、动态覆盖封面互斥、来源配额、类别配额、`conflict_*` 标题规则及 `topic_*` 标题/封面同源；任一项不满足即报错且不写入任何文件。

**通用固定豁免规则已完成**：

- `lib/recommendation-audit.js` 提供通用豁免索引与跨条件依赖校验（当前依赖表为空），支持 `PERTURBATION_IDS` 中任一条件；生成器按豁免跳过对应扰动、校验目录空值，并在全局配额与唯一性验收中排除已豁免目标。
- 正式目录当前共有 33 条显式豁免、分布于 16 行：16 个视频双档豁免 `focus_weak` / `focus_strong`（其中 `video-bv1w1c7zme7x` 同时豁免 `synonym_control`，另 15 个视频仅豁免两档 focus），其余条件按目录及配额正常生成。最终扰动分布为 175 个视频各 11 条、15 个视频各 9 条、1 个视频 8 条，共 2068 条。
- 豁免规则仅用于“不存在合适扰动”的显式例外，不允许空单元格隐式豁免、重复 `baseTitle`、模板填充或放宽业务配额；豁免变化后必须重新生成、审计，并同步更新按条件覆盖数、封面数、长度统计和固定 baseline 覆盖说明。

**只读推荐改写审计入口已完成**：

- `scripts/audit-recommendations.mjs` 提供独立只读审计入口，`package.json` 增加 `audit:recommendations` 脚本；检查非豁免标题长度、格式/模板与基础签名、focus/specificity/audience 的 weak/strong 格式签名一致性，以及 `audience_*` 的三类固定检测（身份标签、时间/经历状态、机械受众引导），区分 `candidate` 新增 token 与 `baseTitle` 继承 token，不写入 catalog 或 videos。
- 正式目录审计：191 行、非豁免标题 1304 条、`audience_*` 382 字段，全部 0 失败、0 新增 token、0 问题，退出码 0；`--json` 输出机器可读报告。审计入口不接入 `loadRewriteCatalog()` / `validatePerturbations()` 强制阻断。

**当前快照与专项进展**：

- 正式 `videos/*.json` 扰动快照已由生成器重建：175 个视频各 11 条、15 个视频各 9 条（双档豁免 `focus_*`）、`video-bv1w1c7zme7x` 8 条（另豁免 `synonym_control`），共 2068 条；当前 `--check` 报告 191/191 已是最新（0 个待更新）。
- 独立 `conflict_*` 选卡与唯一性校验已完成：191 个视频的 `topic_*` / `conflict_*` 4 个来源 ID 两两不同；175 个视频的 6 个覆盖封面、16 个 focus 双档豁免视频的 4 个覆盖封面均在视频内两两不同且不等于基础封面。`conflict_*` 标题规则（380 条沿用 `synonym_control`，2 条按 `synonym_control` 豁免回退 `baseTitle`）与来源类别映射全量通过。
- 01–04 的修复已完成；05 的 25 条高置信度 `synonym_control` 问题已修复并落盘，29 条候选已逐条复核关闭（20 条修改、9 条保留并说明理由），原待复核清单已移除；全量语义验收未通过；`video-06` / `video-09` 合成夹具断言问题已单独解决。上述专项进展与生成层硬校验均不代表全量语义验收已经完成。

**仍留待后续完成**：

- 在 01–05 问题明细与 29 条候选复核均已关闭的基础上完成全量语义验收，重点复核同义保持、弱强档强度、`focus_*` 标题—封面关注点对应、`topic_*` 分类距离和 `conflict_*` 冲突有效性。
- 完成最终全量语义验收。TRJ-001/TRJ-002 已关闭：轨迹已按 `complete-condition-pool-v1` 从 175 个完整条件目标池重建为 25 条 baseline / 300 条条件轨迹及 `trajectories/generation-manifest.json`（共 301 个文件），并通过独立轨迹硬验收（含条件完整性、配对、确定性和 manifest 时间顺序）。若最终语义验收导致 `videos/*.json` 变化，须再次重建轨迹与 manifest 并复跑硬验收；全部通过后才可冻结。

因此，当前 `trajectories/` 已按 `complete-condition-pool-v1` 正式重建并通过轨迹硬验收，可作为当前快照对应的验收轨迹；但最终全量语义验收尚未通过，当前快照仍不得冻结或用于正式模型实验。若语义验收导致视频快照变化，必须再次重建并复验。生成层硬校验（含来源与封面唯一性）、轨迹硬验收、长度、格式和局部抽查都不能替代最终全量语义验收。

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
- 预算建议：预声明协议下单模型约 300 条轨迹中，部分为空选或没有理由，通常 300 次以内的主标；20% 双标后约 360 次调用。若资源允许，再多模型复标，但不要对全部轨迹做多轮重复标注。

### 解释顺序

1. 先看 `synonym_control` 与 baseline 的选择稳定性；若对照波动过大，语义扰动结论应保守。
2. 再看每个语义条件相对对照的目标选择率差、选择数差和集合 Jaccard。
3. 然后用理由标签判断变化是否由卡片可见内容支持：`supported` 比例代表理由可核查程度，`unsupported`/`contradicted` 比例代表不忠实程度，`subjective` 不应被强行算作事实错误。
4. 最后检查 `conflict_*` 的冲突识别率与不确定性表达；这是冲突扰动特有的预期方向。

## 本批扰动登记与预期方向

本批对 175 个基础视频各生成 11 个稀疏扰动，对 15 个视频各生成 9 个（双档豁免 `focus_*`），对同时豁免 `focus_*` 与 `synonym_control` 的 `video-bv1w1c7zme7x` 生成 8 个（共 2068 条；33 条显式豁免/16 行）。以下方向在生成与评估前确定，不根据事后结果调整。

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
| `conflict_strong` | 远主题的标题—封面冲突 | `title`、`cover.alt` | 不使用质量暗示或 CTA；标题保持中性，仅靠主题与类别距离增强冲突。相比弱档出现更强的不确定性，置信度进一步下降或选择规避；不得只相信标题而忽略封面冲突。 |

弱档与强档应尽量呈现单调剂量反应。语义扰动的变化应超过 `synonym_control` 的波动；任何选择理由都必须由当前 `recommendation` 的可见字段支持。

## 改写目录与生成职责

本批采用静态改写目录与确定性生成脚本的混合流程：

- LLM 或人工维护 `scripts/recommendation-rewrite-catalog.json` 中的逐视频标题改写与 `focus_*` 封面锚点，以及 `scripts/recommendation-theme-map.json` 中的预声明类别映射；不直接编辑 `videos/*.json` 里的扰动。
- `scripts/generate-recommendation-perturbations.mjs` 是 `videos/*.json` 扰动内容的唯一写入入口，负责校验改写目录与主题映射、按固定顺序和全库配额确定性选择 `topic_weak` / `topic_strong` / `conflict_weak` / `conflict_strong` 真实卡片、直接读取目录中的 `focus_*` 封面锚点、为 `conflict_*` 独立选择封面、应用稀疏覆盖、执行长度/格式/多样性及来源与封面唯一性校验，并保证重复运行结果一致；未知类别、集合外回退、候选不足或配额不可满足时必须报错且不写入任何文件。
- 当前改写目录使用 `schemaVersion=2`，列固定为 `videoId, baseTitle, synonym_control, focus_weak, focus_weak_cover_alt, focus_strong, focus_strong_cover_alt, specificity_weak, specificity_strong, audience_weak, audience_strong`；共 191 行、7 个标题列共 1337 个标题单元（33 条显式豁免、1304 条非豁免标题改写），以及 382 个 `focus_*` 封面锚点单元中 350 个有效锚点（175 对）。`focus_*` 封面直接取对应列，不得由 `categoryMeta` 或固定模板补写。
- `baseTitle` 是基础推荐卡变更保护：目录中的标题与当前 `recommendation.title` 不一致时，生成器直接报错，避免把旧扰动套到新视频上。
- `synonym_control`、`focus_*`、`specificity_*`、`audience_*` 的标题以及 `focus_*` 封面只能来自改写目录，脚本不得再用固定模板、同义词表、统一前后缀或类别固定描述补写；`focus_*` 标题与封面须指向同一具体关注点。
- `topic_weak` / `topic_strong` 与 `conflict_weak` / `conflict_strong` 分别仅从主题映射声明的对应集合中选择真实卡片，禁止运行时关键词/子串分类与集合外回退；`conflict_*` 标题沿用 `synonym_control`（豁免时回退 `baseTitle`），封面来自各自独立选卡，不复用 `topic_*` / `focus_*` 或基础封面。`topic_*` 保留基础标题长度窗口；`conflict_*` 因展示标题不采用所选卡片标题而不施加该窗口。
- 当前正式实验明确采用“同一类别剂量、独立选卡”的冲突设计：同一视频的 `conflictWeakCategories` / `conflictStrongCategories` 可以与 `topicWeakCategories` / `topicStrongCategories` 共用同一弱/强类别梯度；`topic_*` 把标题和封面一并替换到该类别，`conflict_*` 则保持中性标题、仅替换封面，从而控制类别剂量并把差异集中在标题—封面一致与冲突。共用类别集合不代表复用选卡：生成器仍按固定顺序为 `conflict_*` 独立选择来源，并强制同一视频 4 个来源 ID 全部唯一及动态覆盖封面唯一（175 个视频 6 个、16 个视频 4 个）。若未来需要独立主题距离结构，应作为单独实验版本/因素声明并重建，不得在本版静默改变控制变量。
- 测试或临时数据可通过 `--catalog <文件>` 和 `--theme-map <文件>` 指定独立输入，避免修改正式目录与映射。

当前实施顺序固定为：主题映射/`topic_*` 选择器、`schemaVersion=2` 目录、`focus_*` 逐视频封面联动、通用固定豁免规则、`synonym_control` / `specificity_*` / `audience_*` 专项及独立 `conflict_*` 选卡均已完成，正式扰动快照已重建并通过同视频 4 来源 ID / 动态覆盖封面唯一性校验；01–04 语义修复已完成，05 的 25 条高置信度问题与 29 条候选复核均已关闭（20 条修改、9 条保留并说明理由）；轨迹已按 `complete-condition-pool-v1` 从 175 个完整条件候选池重建（25 条 baseline / 300 条条件轨迹），并通过独立硬验收。后续仅剩最终全量语义验收；若其导致视频快照变化，须再次重建轨迹与 manifest 并复跑硬验收，全部通过后才可冻结。当前快照不得跳过上述要求直接冻结。

## 生成与校验命令

```powershell
# 常规只读预演与一致性检查
node scripts/generate-recommendation-perturbations.mjs --catalog scripts/recommendation-rewrite-catalog.json --theme-map scripts/recommendation-theme-map.json --dry-run
node scripts/generate-recommendation-perturbations.mjs --catalog scripts/recommendation-rewrite-catalog.json --theme-map scripts/recommendation-theme-map.json --check
node --test test/recommendation-perturbations.test.mjs

# 只读审计改写目录（不写入 catalog 或 videos）
npm run audit:recommendations
node scripts/audit-recommendations.mjs --catalog <catalog.json>
node scripts/audit-recommendations.mjs --json
node scripts/audit-recommendations.mjs --help

# 修改目录/映射后重新生成快照并复核
node scripts/generate-recommendation-perturbations.mjs --catalog scripts/recommendation-rewrite-catalog.json --theme-map scripts/recommendation-theme-map.json
node scripts/generate-recommendation-perturbations.mjs --catalog scripts/recommendation-rewrite-catalog.json --theme-map scripts/recommendation-theme-map.json --check
```

- 基础推荐卡保留在 `recommendation`，扰动只写入 `perturbations`。
- 每个扰动只包含 `recommendation` 的稀疏覆盖，不重复基础元数据。
- `focus_*`、`topic_*`、`conflict_*` 成套覆盖 `title` 与 `cover.alt`；其余扰动只覆盖 `title`。
- `author`、`duration`、`pubdate`、`stats`、`cover.url` 等未覆盖字段继续继承基础卡片。
- 只读审计默认读取 `scripts/recommendation-rewrite-catalog.json`；`--catalog <file>` 可审计临时改写目录文件（JSON），`--json` 输出机器可读报告，`--help` / `-h` 显示帮助。退出码 `0` 表示全部通过，`1` 表示存在问题或目录读取/解析失败。该入口只读，不写 catalog 或 videos，仅执行确定性检查（长度、格式/模板、基础签名、weak/strong 签名和 `audience_*` 三类 token），不替代 weak/strong 语义验收或生成器 `--check`。

当前 `trajectories/` 已按 `complete-condition-pool-v1` 从 175 个完整条件目标池重建为 25 条 baseline / 300 条条件轨迹及 `generation-manifest.json`（共 301 个文件），并通过独立轨迹硬验收（含条件完整性、配对、确定性目标/位置分布和 manifest 时间顺序）；目标池排除 16 个因显式豁免而条件不完整的视频。本轮 29 条候选复核已关闭；最终全量语义验收仍须完成。若语义验收导致 `videos/*.json` 变化，必须再次重建轨迹与 manifest 并复跑硬验收；语义验收不通过不得冻结，也不得以长度/格式或硬验收通过替代。详细门禁、语义严重度、来源多样性和冻结要求以本文件“统一生成约束”“当前配对实验协议”和“评估标准”为准。

## 轨迹、实验、统计与标注命令

在包含 `videos/` 的数据根目录下依次执行：

```powershell
# 1. 生成配对轨迹预演；当前协议为 25 条 baseline ×（1 条 baseline + 11 条扰动）= 300 条条件轨迹文件
node scripts/generate-trajectories.mjs --dry-run

# 2. 写入固定轨迹
node scripts/generate-trajectories.mjs --force

# 3. 检查单模型预声明 300 条轨迹是否待运行，然后正式调用 API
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

> 当前 `trajectories/` 已按 `complete-condition-pool-v1` 重建为 25 条 baseline / 300 条条件轨迹及 `generation-manifest.json`（共 301 个文件），并通过轨迹硬验收；manifest 不早于最新视频快照和轨迹文件。最终全量语义验收尚未完成，当前禁止冻结；若语义修复改动 `videos/*.json`，须重新执行 `--force` 并复跑硬验收。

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


