# `synonym_control` 审计问题清单

- 审计对象：`scripts/recommendation-rewrite-catalog.json`（`schemaVersion=2`，11 列，191 行）
- 审计日期：2026-12-18
- 当前状态：**已解决 26 项（SYN-001 — SYN-026），待办 0 项**；已更新 catalog 并通过生成器重建 `videos/*.json`；SYN-007 按保真标准允许保留，未改 catalog 文本；SYN-008 — SYN-022、SYN-024 — SYN-026 已手动重写并按保真标准复核；SYN-023 通过通用固定豁免规则关闭
- 生效链路：`scripts/recommendation-rewrite-catalog.json` → `scripts/generate-recommendation-perturbations.mjs` → `videos/*.json`
- 队列规则：每轮只读 `待办队列` 最前面的 3 项；解决并验证一项后**删除对应整块**并更新计数，不要把已完成项留在清单里

## 交接记录（避免重复清点）

- 清点状态：**191 / 191（全量完成）**
- 已清点范围：row 1 `video-bv112kfzpeg3` — row 191 `video-bv1zvkyz1esu`
- 完整已清点 videoId：见文末附录（共 191 个）
- 本轮新增清点：**0 条**。沿用上一轮交接的全量清点结果；本轮仅对指定队列条目逐项做手动重写与验证，未重扫或重复清点其他 video
- 本轮已解决（均已从待办删除）：
  - SYN-009（`video-bv13bcwz2eud`）：手动重写为 `第6期 为什么汉、唐、清都争着要西域，明朝却看不上❓`，将“抢着要”改为“争着要”并去除新增“偏偏”，保留原疑问结构和转折关系
  - SYN-010（`video-bv16mc6z3edt`）：手动重写为 `轮到梵小妹来给你洗脑了~`，去除新增“这下”，保留“轮到……来……了~”句式，并将“帮”改为同义搭配“给”
  - SYN-011（`video-bv16uknzeeha`）：手动重写为 `邓亚萍对话陈梦：魔王聚首，谈谈乒乓球的输赢时刻 | 冠军下半场EP03【视频播客】`，去除新增“再”，恢复原题“的”，以“谈谈”同义替换“聊聊”
  - SYN-012（`video-bv1a9cyztegp`）：手动重写为 `美国限制晾衣绳，是为了房价，还是为烘干机生意？`，去除新增“究竟”，保留原实体、疑问结构及因果追问，仅压缩第二处“为了”
  - SYN-013（`video-bv1bkcxzjemm`）：手动重写为 `【如懿传吐槽32】如穿姚黄梦后位  嬿婉送花被牵连`，恢复“如穿”和原双空格，去除新增“竟”，以“被牵连”同义替换“受连累”
  - SYN-014（`video-bv1btcizxewj`）：手动重写为 `挑战你们说我像谁我就学谁！2026年收官之作，必须狠狠整活呀！`，恢复“挑战”“之作”“呀”及原句式，去除新增“这次”，仅以“学”同义替换“模仿”
  - SYN-015（`video-bv1fhkyzjevy`）：手动重写为 `逆天瞬移秒掉！？`，去除新增“直接”，以“秒掉”等长同义替换“秒杀”，不新增修饰、不调整语序，避免与同视频 `focus_weak` 的语序变化重叠
  - SYN-016（`video-bv1hpc7z1ehl`）：手动重写为 `这类文物真的存在吗...`，去除新增“难道”，恢复原句“吗”和直接疑问，保留原文已有的“真的”，仅将“这种”改为同义词“这类”
  - SYN-017（`video-bv1jvkxzyeea`）：手动重写为 `猜 一 猜 我 是 谁?【动画】`，去除新增语气词“呀”，以“猜一猜”同义替换“猜猜”，保留原疑问意图和 `【动画】` 格式
  - SYN-018（`video-bv1m9cjzpegw`）：手动重写为 `全印度最后的猛男！狗路过都得断两根肋骨！印度雷霆开挂电影太抽象了哈哈哈`，恢复“最后的”和“太抽象了”，仅以“猛男”同义替换“硬汉”，保留原评价与强度
  - SYN-019（`video-bv1mccwzve91`）：手动重写为 `玲珑灭灯了，你现在高兴了吧！`，保留“玲珑灭灯了”的动作关系并恢复“现在”、去除新增“该”，仅以“高兴”同义替换“开心”
  - SYN-020（`video-bv1nqcfzferf`）：手动重写为 `麻枝准，晚安`，去除新增语气词“啦”，仅调整称呼与问候语序，保留直接问候、称呼和情绪强度
  - SYN-021（`video-bv1s5czzcebb`）：手动重写为 `你的游戏出漏洞了！不要相信这里的实体！【A Breach Happened[4]】`，去除新增“千万”，恢复原禁令强度，仅将“出现了漏洞”压缩为同义口语“出漏洞了”
  - SYN-022（`video-bv1vjcizjefo`）：手动重写为 `谁握手快谁拿肉干！`，去除新增比较词“更”，恢复原有条件“快”，仅以“拿”同义替换“吃”
  - SYN-024（`video-bv1wjcxzqehp`）：手动重写为 `【老猫说】国产游戏被老外抄袭，原作者反被骂了整整5年！`，恢复“反”和“了”，保留“整整5年”的信息与等待时长，仅以“抄袭”同义替换“抄走”
  - SYN-025（`video-bv1xzcjzseja`）：手动重写为 `中国太猛了，在东南亚打穿了一个半岛！【地球知识局】`，恢复原有程度词“太”、结果“打穿了”和数量“一个半岛”，仅以“猛”同义替换“狠”
  - SYN-026（`video-bv1ymchzbeab`）：手动重写为 `网上流传多年的高端矿泉水到底有多好喝？`，恢复疑问副词“到底”和“网传（网上流传）”信息，保留高端矿泉水与“多年”事实
- 累计已解决（均已从待办删除）：SYN-001 — SYN-026。SYN-001 — SYN-006、SYN-008 — SYN-022、SYN-024 — SYN-026 已定点改写；SYN-007 按保真标准允许保留；SYN-023 按通用固定豁免规则处理
- 本轮落盘验证：每项均按 `videoId` 定位并断言 `baseTitle` / 当前 `synonym_control` 后，仅替换 catalog 对应行；`--dry-run` 确认仅需更新 1 个，再通过生成器重建 `videos/*.json`，`--check` 报告 191/191 已是最新；目标断言确认基础标题未变，`synonym_control` / `conflict_weak` / `conflict_strong` 同步为新标题。SYN-009 — SYN-011、SYN-013、SYN-015、SYN-016、SYN-018、SYN-019、SYN-020、SYN-022、SYN-024、SYN-025 长度差 0，SYN-012、SYN-014、SYN-021 长度差 -1，SYN-017、SYN-026 长度差 +2，格式签名均一致
- 下一轮只读队首：无（待办队列已清空）
- 验证现状：目标测试 `node --test test/recommendation-perturbations.test.mjs` 18/18 通过，`npm test` 81/81 通过；当前无失败项
- 没有交接时：以现有记录中最大的已处理 row（或对应最大 videoId）为游标，只补清点其后的项，不要从 row 1 重新清点
- 工作区保护：当前已有大量未提交改动；后续只做定点补丁，不回滚既有改动，`videos/*.json` 不手改

## 待办队列

- 当前总数：**0 项**
  - P0 复核：0 项
  - P1 疑似语气 / 程度 / 评价修饰候选：0 项
- 下一轮只读最前面的 3 项；删除条目后保持原编号不变，不重排编号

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
