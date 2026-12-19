# `synonym_control` 审计问题清单

- 审计对象：`scripts/recommendation-rewrite-catalog.json`（`schemaVersion=2`，11 列，191 行）
- 审计日期：2026-12-18
- 当前状态：**已解决 8 项（SYN-001 — SYN-007、SYN-023），待办 18 项**；已更新 catalog 并通过生成器重建 `videos/*.json`；SYN-007 按保真标准允许保留，未改 catalog 文本；SYN-008 已去除新增“反倒”“更”，但按要求放回待办队列保留人工复核（不撤销已做修改）；SYN-023 通过通用固定豁免规则关闭
- 生效链路：`scripts/recommendation-rewrite-catalog.json` → `scripts/generate-recommendation-perturbations.mjs` → `videos/*.json`
- 队列规则：每轮只读 `待办队列` 最前面的 3 项；解决并验证一项后**删除对应整块**并更新计数，不要把已完成项留在清单里

## 交接记录（避免重复清点）

- 清点状态：**191 / 191（全量完成）**
- 已清点范围：row 1 `video-bv112kfzpeg3` — row 191 `video-bv1zvkyz1esu`
- 完整已清点 videoId：见文末附录（共 191 个）
- 本轮新增清点：**0 条**。沿用上一轮交接的全量清点结果；本轮仅调整问题清单状态（将 SYN-008 放回队列），未重扫或重复清点任何 video
- 本轮清单调整：SYN-008（`video-bv11tcpzeegc`）已定点改写 `synonym_control` 为 `辛辛苦苦帮二哈减肥20多天，结果它还胖了！`，去除新增“反倒”“更”；生成器已同步更新该视频 `conflict_weak` / `conflict_strong` 标题，未手改 `videos/*.json`；本轮按要求将 SYN-008 放回待办队列保留人工复核，已做修改不撤销
- 累计已解决（均已从待办删除）：SYN-001 — SYN-007、SYN-023。SYN-001 — SYN-006 已定点改写；SYN-007 按保真标准允许保留；SYN-023 按通用固定豁免规则处理；SYN-008 已改写但保留在待办队列，不计入累计已解决
- 既有落盘验证（SYN-008，已保留）：按 `videoId` 定位并断言 `baseTitle` / 旧 `synonym_control` 后，仅替换 catalog 第 3 列；随后通过生成器重建 `videos/*.json`（更新 1 个视频，其余 190 个已是最新），`--dry-run` 与 `--check` 均报告 191/191 已是最新
- 下一轮只读队首：SYN-008、SYN-009、SYN-010
- 验证现状：目标测试 `node --test test/recommendation-perturbations.test.mjs` 11/13 通过，`npm test` 74/76 通过；剩余 2 项失败均为既有合成夹具配额/错误诊断断言问题，本轮未改动这些逻辑
- 没有交接时：以现有记录中最大的已处理 row（或对应最大 videoId）为游标，只补清点其后的项，不要从 row 1 重新清点
- 工作区保护：当前已有大量未提交改动；后续只做定点补丁，不回滚既有改动，`videos/*.json` 不手改

## 待办队列

- 当前总数：**18 项**
  - P0 复核：0 项
  - P1 疑似语气 / 程度 / 评价修饰候选：18 项（`SYN-008` — `SYN-026` 中排除已解决的 `SYN-023`）
- 下一轮只读最前面的 3 项；删除条目后保持原编号不变，不重排编号

### SYN-008 · P1 · 新增“反倒、更”（已改写，保留人工复核）

- `videoId`：`video-bv11tcpzeegc`（catalog row 3）
- 原文：`辛辛苦苦给二哈减了20多天肥，结果它还胖了！`
- 旧 synonym：`辛辛苦苦帮二哈减肥20多天，结果它反倒更胖了！`
- 当前 synonym：`辛辛苦苦帮二哈减肥20多天，结果它还胖了！`
- 问题：旧改写新增“反倒”“更”，强化反差和程度；前半句“给……减了肥”→“帮……减肥”属正常同义改写
- 处理状态：已按候选改写落盘并通过生成器重建 `videos/*.json`，同步更新 `conflict_weak` / `conflict_strong` 标题；按要求放回待办队列保留人工复核，已做修改不撤销

### SYN-009 · P1 · 新增“偏偏”

- `videoId`：`video-bv13bcwz2eud`（catalog row 5）
- 原文：`第6期 为什么汉、唐、清都抢着要西域，明朝却看不上❓`
- 当前 synonym：`第6期 为何汉、唐、清都要抢西域，明朝却偏偏看不上❓`
- 问题：新增“偏偏”，强化转折和主观语气
- 候选改写：`第6期 为何汉、唐、清都要抢西域，明朝却看不上❓`（长度差 -2；需人工确认）

### SYN-010 · P1 · 新增“这下”

- `videoId`：`video-bv16mc6z3edt`（catalog row 16）
- 原文：`轮到梵小妹来帮你洗脑了~`
- 当前 synonym：`这下轮到梵小妹给你洗脑了~`
- 问题：新增“这下”（时间/语气强调），并把“来帮你”改为“给你”
- 候选改写：`轮到梵小妹来给你洗脑了~`（长度差 0；需人工确认）

### SYN-011 · P1 · 新增“再”

- `videoId`：`video-bv16uknzeeha`（catalog row 17）
- 原文：`邓亚萍对话陈梦：魔王聚首，聊聊乒乓球的输赢时刻 | 冠军下半场EP03【视频播客】`
- 当前 synonym：`邓亚萍对话陈梦：魔王再聚首，谈谈乒乓球输赢时刻 | 冠军下半场EP03【视频播客】`
- 问题：新增“再”（“魔王再聚首”改变次数/语感）；“聊聊”→“谈谈”、删“的”属正常近义改写
- 候选改写：`邓亚萍对话陈梦：魔王聚首，谈谈乒乓球输赢时刻 | 冠军下半场EP03【视频播客】`（长度差 -1；需人工确认）

### SYN-012 · P1 · 新增“究竟”

- `videoId`：`video-bv1a9cyztegp`（catalog row 36）
- 原文：`美国限制晾衣绳，是为了房价，还是为了烘干机生意？`
- 当前 synonym：`美国限制晾衣绳，究竟是为房价，还是为烘干机生意？`
- 问题：新增“究竟”，加强追问语气
- 候选改写：`美国限制晾衣绳，是为了房价，还是为烘干机生意？`（长度差 -1；需人工确认）

### SYN-013 · P1 · 新增“竟”并删去原题字词

- `videoId`：`video-bv1bkcxzjemm`（catalog row 43）
- 原文：`【如懿传吐槽32】如穿姚黄梦后位  嬿婉送花受连累`
- 当前 synonym：`【如懿传吐槽32】姚黄梦后位 嬿婉送花竟受连累`
- 问题：新增“竟”；另删去原题“如穿”并压缩双空格，存在信息/格式漂移
- 候选改写：`【如懿传吐槽32】如穿姚黄梦后位  嬿婉送花被牵连`（恢复“如穿”和双空格，以“被牵连”替换“受连累”；长度差 0；需人工确认）

### SYN-014 · P1 · 新增“这次”且删改原句成分

- `videoId`：`video-bv1btcizxewj`（catalog row 45）
- 原文：`挑战你们说我像谁我就模仿谁！2026年收官之作，必须狠狠整活呀！`
- 当前 synonym：`你们说我像谁，我就照谁模仿！2026年收官，这次必须狠狠整活！`
- 问题：新增“这次”；同时删除原题“挑战”“之作”“呀”，句式和情绪形式改变
- 候选改写：`挑战你们说我像谁我就学谁！2026年收官之作，必须狠狠整活呀！`（保留原信息与语气，仅以“学”替换“模仿”；长度差 -1；需人工确认）

### SYN-015 · P1 · 新增“直接”

- `videoId`：`video-bv1fhkyzjevy`（catalog row 68）
- 原文：`逆天瞬移秒杀！？`
- 当前 synonym：`逆天瞬移直接秒杀！？`
- 问题：新增“直接”，增加方式/强调修饰
- 候选改写：`瞬移秒杀逆天！？`（仅调整语序，不新增修饰；长度差 0；需人工确认）

### SYN-016 · P1 · 新增“难道”并改变疑问形式

- `videoId`：`video-bv1hpc7z1ehl`（catalog row 82）
- 原文：`这种文物真的存在吗...`
- 当前 synonym：`这种文物难道真的存在...`
- 问题：新增“难道”并删去原句“吗”，把直接疑问变成反问；“真的”在原文已存在，不应误删
- 候选改写：`这类文物真的存在吗...`（保留“真的”和疑问意图，仅改“这种→这类”；长度差 0；需人工确认）

### SYN-017 · P1 · 新增语气词“呀”

- `videoId`：`video-bv1jvkxzyeea`（catalog row 93）
- 原文：`猜 猜 我 是 谁?【动画】`
- 当前 synonym：`猜 猜 我 是 谁 呀?【动画】`
- 问题：新增语气词“呀”
- 候选改写：`猜 一 猜 我 是 谁?【动画】`（用“猜一猜”作同义改写，不加语气词；长度差 +2；需人工确认）

### SYN-018 · P1 · 语气/评价词被替换并删词

- `videoId`：`video-bv1m9cjzpegw`（catalog row 108）
- 原文：`全印度最后的硬汉！狗路过都得断两根肋骨！印度雷霆开挂电影太抽象了哈哈哈`
- 当前 synonym：`全印度最硬汉！狗路过都得断两根肋骨！印度雷霆开挂电影太离谱哈哈哈`
- 问题：原题已有“太”；改写把“太抽象了”换成“太离谱”并删“了”，评价/情绪强度变化，同时删去“最后的”。不是单纯新增强调词，需人工确认
- 候选改写：`全印度最后的猛男！狗路过都得断两根肋骨！印度雷霆开挂电影太抽象了哈哈哈`（恢复“最后的”和“太抽象了”，仅以“猛男”替换“硬汉”；长度差 0；需人工确认）

### SYN-019 · P1 · “现在”改为“这下”并新增“该”

- `videoId`：`video-bv1mccwzve91`（catalog row 109）
- 原文：`玲珑灭灯了，你现在开心了吧！`
- 当前 synonym：`玲珑灯灭了，这下你该开心了吧！`
- 问题：“现在”→“这下”，并新增“该”，语气更强调指责/反讽
- 候选改写：`玲珑灯灭了，你现在开心了吧！`（保留灯灭的语序调整，恢复后半句；长度差 0；需人工确认）

### SYN-020 · P1 · 新增语气词“啦”

- `videoId`：`video-bv1nqcfzferf`（catalog row 117）
- 原文：`晚安，麻枝准`
- 当前 synonym：`晚安啦，麻枝准`
- 问题：新增语气词“啦”
- 候选改写：`向麻枝准道晚安`（中性同义改写，不加语气词；长度差 +1；需人工确认）

### SYN-021 · P1 · 新增“千万”

- `videoId`：`video-bv1s5czzcebb`（catalog row 135）
- 原文：`你的游戏出现了漏洞！不要相信这里的实体！【A Breach Happened[4]】`
- 当前 synonym：`你的游戏出漏洞了！千万别相信这里的实体！【A Breach Happened[4]】`
- 问题：新增“千万”，加强禁令/警告强度
- 候选改写：`你的游戏出漏洞了！不要相信这里的实体！【A Breach Happened[4]】`（保留前半句近义改写，删除“千万”；长度差 -1；需人工确认）

### SYN-022 · P1 · 新增比较词“更”

- `videoId`：`video-bv1vjcizjefo`（catalog row 162）
- 原文：`谁握手快谁吃肉干！`
- 当前 synonym：`谁握手更快谁拿肉干！`
- 问题：新增“更”，把条件“快”改为“更快”
- 候选改写：`谁握手快谁拿肉干！`（删除“更”，保留“拿”的近义改写；长度差 0；需人工确认）

### SYN-024 · P1 · “反”扩为“反倒”且语义轻微漂移

- `videoId`：`video-bv1wjcxzqehp`（catalog row 167）
- 原文：`【老猫说】国产游戏被老外抄走，原作者反被骂了整整5年！`
- 当前 synonym：`【老猫说】国产游戏遭老外抄袭，原作者反倒被骂整整5年！`
- 问题：新增“倒”（“反”→“反倒”）；另“抄走”→“抄袭”“被骂了”→“被骂”造成语义/时态轻微漂移
- 候选改写：`【老猫说】国产游戏被老外抄袭，原作者反被骂了整整5年！`（恢复“反”和“了”，保留“抄袭”作为“抄走”的近义改写；长度差 0；需人工确认）

### SYN-025 · P1 · 程度词被替换且结果力度变化

- `videoId`：`video-bv1xzcjzseja`（catalog row 179）
- 原文：`中国太狠了，在东南亚打穿了一个半岛！【地球知识局】`
- 当前 synonym：`中国真够狠，在东南亚打通一个半岛！【地球知识局】`
- 问题：原题已有程度词“太”，改写为“真够”，程度/语气发生替换；同时“打穿了一个半岛”改为“打通一个半岛”，丢失“了”和结果力度
- 候选改写：`中国太猛了，在东南亚打穿了一个半岛！【地球知识局】`（保留原程度词“太”和“打穿了”，仅以同强度的“猛”替换“狠”；长度差 0；需人工确认）

### SYN-026 · P1 · 疑问副词替换且丢失“网传”信息

- `videoId`：`video-bv1ymchzbeab`（catalog row 183）
- 原文：`网传多年的高端矿泉水到底有多好喝？`
- 当前 synonym：`传了很多年的高端矿泉水究竟多好喝？`
- 问题：“到底”→“究竟”属同类疑问副词替换，不是从无到有；但“网传多年”→“传了很多年”丢失“网传（网上流传）”信息
- 候选改写：`网上流传多年的高端矿泉水到底有多好喝？`（恢复“到底”和“网传”含义；长度差 +2；需人工确认）

## 执行计划：固定程序 vs 人工修改

| 环节 | 执行方式 | 需要手改吗 |
| --- | --- | --- |
| 确定每条最终改写文本、判断语义/语种/实体/语气 | 人工逐条判断，不能交给通用正则或自动同义词替换 | **是，必要** |
| 更新 `scripts/recommendation-rewrite-catalog.json` 的 `synonym_control` | 固定脚本按 `videoId` 定位，先断言 `baseTitle` 和旧 `synonym_control` 与清单一致，再只替换第 3 列 | 否，推荐程序化落盘 |
| 重建 `videos/*.json` | 运行现有 `node scripts/generate-recommendation-perturbations.mjs` | 否，禁止手改视频快照 |
| 长度、格式签名、固定模板、重复项、`synonym_control !== baseTitle`、7 个改写互不相同 | 现有生成器校验 + `npm test`（必要时 `--dry-run` / `--check`） | 否 |
| 语义边界回归（日文假名、`植2`、`VS`、新增禁忌强调词） | 建议在 `lib/recommendation-audit.js` / `test/recommendation-perturbations.test.mjs` 增加针对性断言 | 断言规则需人工确定 |
| 删除本清单已解决条目、更新计数 | 删除对应 `### SYN-xxx` 整块并减计数 | 是，低风险 |

实现说明：

1. 生成器明确禁止 `synonym_control === baseTitle`，并要求同一视频 7 个改写互不相同；因此“恢复原文”不能直接复制 `baseTitle`，必须是保留原语种、实体、`VS` 和语气强度的自然同义改写
2. 待办中已草拟的建议文本均已用 `evaluateTitle` 做过只读结构校验（长度、格式签名、固定模板、与同视频其他改写重复检查），但**结构通过不等于语义通过**，仍须逐条人工确认
3. `scripts/recommendation-synonym-overrides.mjs` 当前未被生成器导入，不是本次生效链路的数据源；正式修改仍以 `scripts/recommendation-rewrite-catalog.json` 为准
4. “需要固定程序处理的是已确认替换表的安全落盘、快照重建与可重复验收”；“到底改成什么自然表达”必须人工判断

## 已核查，不列入队列

- `video-bv1dycqz4epy`（row 55，`SYN-007`）：按 `recommendation-perturbation-plan.md` 的保真标准，当前“总时长→全长”“完整→无删减”“消耗→花掉”属于不影响核心卖点的轻度表达偏移，允许保留；“完全”为“看完 + 全长”跨词拼接，不是新增强调词。
- `video-bv1nrc7zneek`（row 118）：`不禁` → `忍不住`，同义替换，未新增强调词；暂不修改
- `video-bv1tukqzdezn`（row 145）：`累得够呛` 中的“够”属于固定搭配，不是新增强调词；暂不修改

## 附录：已清点 videoId 清单（191）

video-bv112kfzpeg3、video-bv11bkdzce6g、video-bv11tcpzeegc、video-bv12rcjzqe4p、video-bv13bcwz2eud、video-bv13nkxzze2a、video-bv13skdzvenh、video-bv155cizqe98
video-bv15ekqzfehn、video-bv15ekqzferx、video-bv15wctztewu、video-bv15xcjzuevz、video-bv168cez2evk、video-bv16cc3zwea2、video-bv16ek4zpe1z、video-bv16mc6z3edt
video-bv16uknzeeha、video-bv16ycezyeup、video-bv17acezhejy、video-bv17acjzbeqe、video-bv17ccuz1evc、video-bv17tcszoepv、video-bv17vctzne4v、video-bv17yctziedf
video-bv18ac7z4e9n、video-bv18ccvzre7s、video-bv18mctzxe2k、video-bv18qcezaejs、video-bv18qctzwewt、video-bv18rcez8enr、video-bv18sctzrefe、video-bv19cctzmeuv
video-bv19icaz4esg、video-bv19rcjzhep7、video-bv1a1ctzteur、video-bv1a9cyztegp、video-bv1acctzferr、video-bv1ahczzcejh、video-bv1avcgz3eww、video-bv1ayc3zaexm
video-bv1azcvzyeb4、video-bv1bac7z4ett、video-bv1bkcxzjemm、video-bv1btcizxe6d、video-bv1btcizxewj、video-bv1c9cczte46、video-bv1cacfzyebj、video-bv1cfcszaehp
video-bv1cfcwzaesr、video-bv1cgkfztedt、video-bv1cuc7z1ep9、video-bv1cwcnz5edf、video-bv1dlcfz5efh、video-bv1dskdzfeut、video-bv1dycqz4epy、video-bv1e5cwzxed4
video-bv1eakdzaeyj、video-bv1ebcqzce6v、video-bv1efkmz4epm、video-bv1egkczgeah、video-bv1ejcizjekm、video-bv1evc7zze2g、video-bv1eykdzjeea、video-bv1ezcfzzex3
video-bv1ezcszqese、video-bv1f3krzreng、video-bv1fhczzievc、video-bv1fhkyzjevy、video-bv1fzc3z4eqt、video-bv1gacjzne9g、video-bv1gdkzzkeq6、video-bv1gfcizdeec
video-bv1gnkyzteja、video-bv1gtctzselv、video-bv1gukyzeerw、video-bv1gwcazdexg、video-bv1gxc4zpebd、video-bv1h4kazae7m、video-bv1hgc8zfee4、video-bv1hhcazwerz
video-bv1hhkzzxenb、video-bv1hpc7z1ehl、video-bv1hqcmzqe72、video-bv1htc7zceec、video-bv1irkxzeeez、video-bv1jacuz5euk、video-bv1jakqzhej7、video-bv1jekfzweza
video-bv1jhkqzwe2f、video-bv1jncjzkevd、video-bv1jpcwzoert、video-bv1jtcxzwega、video-bv1jvkxzyeea、video-bv1jxcizre8m、video-bv1jycxzzern、video-bv1kbkdzqely
video-bv1kgcvzve9b、video-bv1knckzlert、video-bv1krcqzveuw、video-bv1kscdzbef2、video-bv1ktkezrejk、video-bv1kvcozoe4x、video-bv1lbctzaefx、video-bv1lbk9znee3
video-bv1lekqzfepf、video-bv1lwcjz6euu、video-bv1m7cezrewx、video-bv1m9cjzpegw、video-bv1mccwzve91、video-bv1mgcxzcebv、video-bv1mvc7zsekz、video-bv1n4c3ziemk
video-bv1nbctzuetm、video-bv1ndcwzbeay、video-bv1njkfzretf、video-bv1nkcizae5h、video-bv1nqcfzferf、video-bv1nrc7zneek、video-bv1omcizrebc、video-bv1p2c6zlegx
video-bv1pkc7zse9w、video-bv1pucyztexd、video-bv1pvcfzhep5、video-bv1pzcxzreaf、video-bv1qbcvzlejf、video-bv1qkcxzqedu、video-bv1qlkezeer5、video-bv1qpc3zhe4f
video-bv1qvcjzveps、video-bv1qzcvzye4k、video-bv1r6kdzkecl、video-bv1rjkxz8ewe、video-bv1rlcfzeeku、video-bv1rlkxzcex3、video-bv1s5czzcebb、video-bv1sbc4zje7f
video-bv1slcxzge7y、video-bv1sskdzjebn、video-bv1sxcuzbep2、video-bv1sxkyzpetr、video-bv1tbc7zpe5e、video-bv1tcchzpeew、video-bv1trctzhe2z、video-bv1ttcaz7eoa
video-bv1tukqzdezn、video-bv1tukqzseyb、video-bv1tvkezvedm、video-bv1twc3zbe53、video-bv1u8c4zue2z、video-bv1ubcjzcea3、video-bv1udcnzreth、video-bv1umcxzeeae
video-bv1uqcjz9ekd、video-bv1uscszlef8、video-bv1uzceztetn、video-bv1v1cnz5ejt、video-bv1v2c8zve92、video-bv1v51qzteex、video-bv1vfkyz6e1p、video-bv1vhcwzheqg
video-bv1vjc4z4eyu、video-bv1vjcizjefo、video-bv1vxcizreif、video-bv1w1c7zme7x、video-bv1wbciznegk、video-bv1wecxzmehc、video-bv1wjcxzqehp、video-bv1wocyzxest
video-bv1wqcoz4ens、video-bv1wxkfzcewn、video-bv1xccjzxe9u、video-bv1xdcuz3ehz、video-bv1xgkqz1ego、video-bv1xkcqzneak、video-bv1xmcwztezi、video-bv1xrc3zjeim
video-bv1xwcjzre78、video-bv1xzcjzsegd、video-bv1xzcjzseja、video-bv1yfk9zcez7、video-bv1yfkezbeu6、video-bv1ygcfzmeaq、video-bv1ymchzbeab、video-bv1ytcazxeon
video-bv1yzc4zkejx、video-bv1zbkuzfetb、video-bv1zccezqees、video-bv1zicezke7x、video-bv1zpccztehs、video-bv1ztcfz9e5c、video-bv1zvkyz1esu
