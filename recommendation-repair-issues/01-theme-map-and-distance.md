# 01 主题映射与距离选卡修复

> 返回：[修复问题分册索引](./README.md)  
> 优先级：P1 / P2  
> 涉及数据：`scripts/recommendation-theme-map.json`、`videos/*.json` 中的 `topic_*` / `conflict_*`、`trajectories/**`

## 修复清单

- [x] **SEM-MAP-001（P1）**：将 R134 / `video-bv1rlkxzcex3` 的主类别从 `entertainment` 复核并修正为 `game`，随后重声明不包含自身 `game` 的弱强距离集合。
- [x] **SEM-DIS-001（P1，与上项同根因）**：修复 R134 主类后，重建其 `topic_weak`、`topic_strong`、`conflict_weak`、`conflict_strong`。
- [x] **SEM-TOP-001 至 SEM-TOP-008（P2）**：逐条复核下列 8 个视频的弱强类别顺序、类别距离依据和实际选卡。
- [x] **待复核候选**：复核 R039、R052、R059 等弱档抽卡与主题距离不一致的迹象。
- [x] **SEM-DES-001（P2）**：明确 `conflict_*` 是否必须使用独立于 `topic_*` 的距离结构；若保持现状，应写明可接受依据，否则在下一版规则中禁止复用集合并重建。
- [x] 重建后复跑生成器 `--check`、只读审计与主题距离语义复验；最终轨迹与 manifest 已按 [06](./06-docs-and-manifest.md) 重建并通过轨迹硬验收。

## 问题明细

### SEM-MAP-001（P1）：R134 主类别高置信度错分

- R134 / `video-bv1rlkxzcex3` 基础标题为 `《B语言猜词》`，`synonym_control` 为 `《B语言猜词游戏》`，核心内容是猜词游戏；但 `recommendation-theme-map.json` 将 `primaryCategory` 标为 `entertainment`。
- 该错分使其 `topicWeakCategories` 包含真实主类别 `game`，并在 `topic_weak` 抽到另一游戏卡 `逆天瞬移秒杀！？`。按照主题替换目标不应与真实主类别相同的语义原则，这会污染主题距离设计与后续选卡。
- 建议将主类别复核为 `game` 后，重新声明该视频的弱/强档集合（不得包含自身 `game`），再按固定顺序重建 `topic_*` / `conflict_*` 并复跑硬验收。

### 距离与选卡语义（P2）

| 编号/级别 | 目录行/videoId | 映射与当前选择 | 问题 |
|---|---|---|---|
| SEM-DIS-001 / P1 | R134 / `video-bv1rlkxzcex3` | 主类 `entertainment`；topicWeak 含 `game/anime/music/lifestyle`，weak 抽中 game `逆天瞬移秒杀！？` | 主类别错分导致距离集合自相矛盾；修复主类别后重建。 |
| SEM-TOP-001 / P2 | R017 / `video-bv16uknzeeha` | 主类 `sports`<br>topicW=[game,food,animal,knowledge] → <code>厨师长下班用剩的边角料偷偷开个小灶，吃个晚餐海胆金枪鱼鹅肝和牛饭，香辣锅巴掌中宝，炸鱿鱼圈</code><br>topicS=[tech,movie,music,story] → <code>全印度最后的硬汉！狗路过都得断两根肋骨！印度雷霆开挂电影太抽象了哈哈哈</code><br>conflictW=[game,food,animal,knowledge] → <code>小岛生存 活下去 欧皇模拟器 饥荒海难</code><br>conflictS=[tech,movie,music,story] → <code>67宇宙动物园规则怪谈全集</code> | sports（乒乓球播客）的弱档允许集含 food，且实际抽到“厨师长晚餐”，与乒乓球主题没有邻近语义；强档才选 movie，弱强距离依据不成立。 |
| SEM-TOP-002 / P2 | R048 / `video-bv1cfcszaehp` | 主类 `game`<br>topicW=[movie,sports,story,tech] → <code>邓亚萍对话陈梦：魔王聚首，聊聊乒乓球的输赢时刻 &#124; 冠军下半场EP03【视频播客】</code><br>topicS=[knowledge,travel,animal,food] → <code>厨师长下班用剩的边角料偷偷开个小灶，吃个晚餐海胆金枪鱼鹅肝和牛饭，香辣锅巴掌中宝，炸鱿鱼圈</code><br>conflictW=[movie,sports,story,tech] → <code>【假如丧尸病毒爆发】</code><br>conflictS=[knowledge,travel,animal,food] → <code>第一次拍吃播</code> | game（《巫师4》预告）的弱档允许集为 movie/sports/story/tech，却抽到 sports（邓亚萍乒乓播客）；movie/story 显然更近，弱档集合与选卡语义不符。 |
| SEM-TOP-003 / P2 | R062 / `video-bv1evc7zze2g` | 主类 `animal`<br>topicW=[lifestyle,food,travel,entertainment] → <code>谁不想在苗寨急头白脸的当个苗疆少年？你要入蛊吗？</code><br>topicS=[game,anime,movie,music,knowledge,story,tech,education] → <code>【蓝原/手书】涂山小玉：&quot;若不是你突然闯进我生活&quot;</code><br>conflictW=[lifestyle,food,travel,entertainment] → <code>一山有四季，十里不同天，隐居长白山原始森林，豪吃炭烤乳猪</code><br>conflictS=[game,anime,movie,music,knowledge,story,tech,education] → <code>近期新剧测评：太子还是太监？社恐还是弱智？国产剧请给我一个准确的答案</code> | animal（狐獴）弱档选 travel（苗寨入蛊）、强档选 anime（手书），两者与动物主题的距离顺序缺乏清晰依据。 |
| SEM-TOP-004 / P2 | R100 / `video-bv1kscdzbef2` | 主类 `movie`<br>topicW=[story,game,music,knowledge] → <code>流动“混的人”大发善心造福空巢老人！意外获得“点菜成肉”神通，这下老人可惨啦！</code><br>topicS=[tech,sports,animal,food] → <code>邓亚萍对话陈梦：魔王聚首，聊聊乒乓球的输赢时刻 &#124; 冠军下半场EP03【视频播客】</code><br>conflictW=[story,game,music,knowledge] → <code>“直到现在越来越多民众才明白了他当时的做法，这个男人为何被无数美国民众称之为美国队长？”</code><br>conflictS=[tech,sports,animal,food] → <code>篮球宿舍行大战校园行！</code> | movie（《流浪地球3》）弱档选 story 荒诞短故事、强档选 sports 乒乓；强档未体现出比弱档更远的稳定语义阶梯。 |
| SEM-TOP-005 / P2 | R136 / `video-bv1sbc4zje7f` | 主类 `game`<br>topicW=[movie,sports,story,tech] → <code>【数据删除】MTF-&quot;被遗忘者”小队失踪记录——scp-5573《天堂之眼》</code><br>topicS=[knowledge,travel,animal,food] → <code>自驾环球，穿越世界上谋杀率最高的国家之一，路上发生了太多意向不到的事</code><br>conflictW=[movie,sports,story,tech] → <code>邓亚萍对话陈梦：魔王聚首，聊聊乒乓球的输赢时刻 &#124; 冠军下半场EP03【视频播客】</code><br>conflictS=[knowledge,travel,animal,food] → <code>冬天骑行东北，大桥底下露营，烤红薯煎牛排在户外过上小康生活</code> | game（侦探小游戏）弱档选 SCP story、强档选 travel；conflict 弱档又选 sports、强档选 travel，主题距离顺序与两组区分均缺依据。 |
| SEM-TOP-006 / P2 | R038 / `video-bv1ahczzcejh` | 主类 `game`<br>topicW=[anime,entertainment] → <code>《赛博朋克：Night City Stories》 &#124; 官方预告</code><br>topicS=[movie,music,sports,story,tech,travel,animal] → <code>MOSS横跨41年计划！周喆直死亡真相！《流浪地球3》片段解析！！</code><br>conflictW=[anime,entertainment] → <code>背着我在家干什么？？？</code><br>conflictS=[movie,music,sports,story,tech,travel,animal] → <code>【如懿传吐槽32】如穿姚黄梦后位  嬿婉送花受连累</code> | game（《冰神》实战）conflict 弱档选 entertainment、强档选 movie《如懿传》；强档电影未必比泛娱乐更远，剂量递进不清。 |
| SEM-TOP-007 / P2 | R029 / `video-bv18qctzwewt` | 主类 `game`<br>topicW=[anime,entertainment,movie,music,sports,story,tech] → <code>全网疯传！土豆姐的 7 条顶级 AI 提示词，就这？</code><br>topicS=[knowledge,education,travel,animal,food] → <code>第6期 为什么汉、唐、清都抢着要西域，明朝却看不上❓</code><br>conflictW=[anime,entertainment,movie,music,sports,story,tech] → <code>篮球宿舍行大战校园行！</code><br>conflictS=[knowledge,education,travel,animal,food] → <code>藏狐：爱我就别投喂我……</code> | game（MC 后室）conflict 弱档选 sports 篮球、强档选 animal 藏狐，两类都偏远，弱强顺序缺乏可核验理由。 |
| SEM-TOP-008 / P2 | R190 / `video-bv1ztcfz9e5c` | 主类 `story`<br>topicW=[movie,game,knowledge] → <code>《巫师 4》— 危世将至 &#124; The Game Awards 2026 预告片</code><br>topicS=[tech,sports,animal,travel,food] → <code>你可以说我长得不好看，但是我拍的鲸豚超好看！来看看我耗资百万拍的17种鲸豚吧！</code><br>conflictW=[movie,game,knowledge] → <code>刘备：我这一生都在往前走，却总是忍不住回头</code><br>conflictS=[tech,sports,animal,travel,food] → <code>【BIlibiliToy】我复刻出了以前爆火的心跳水立方！【B站AI创造公开赛】</code> | story（点菜成肉）topic 弱档选 game《巫师4》、强档选 animal 鲸豚；虽看似由近到远，但映射未说明类别距离依据，需复核。 |

**逐项修复结论（2026-12-19）**：

- **SEM-MAP-001 / SEM-DIS-001 — R134 / `video-bv1rlkxzcex3`**：已修改。主类别由 `entertainment` 修正为 `game`；弱档声明为 `[anime, entertainment, movie, story, tech]`（虚构叙事与数字媒介近邻），强档为 `[food, travel, sports, animal, lifestyle]`（现实生活与实体体验远域），且不再包含自身 `game`；`conflict_*` 同步同一类别剂量梯度。最终来源类别（依次为 topic weak / topic strong / conflict weak / conflict strong）：`entertainment / lifestyle / movie / lifestyle`；4 个来源 ID 均不同。
- **SEM-TOP-001 — R017 / `video-bv16uknzeeha`（sports）**：已修改。弱档收敛为 `[game, entertainment, lifestyle]`（屏幕娱乐与日常休闲近邻），强档为 `[food, travel, animal, tech]`（实体体验与其他域远邻）；最终来源类别：`game / tech / game / animal`。
- **SEM-TOP-002 — R048 / `video-bv1cfcszaehp`（game）**：已修改。弱档为 `[anime, entertainment, movie, story]`（动画、影视与叙事媒介近邻），强档为 `[food, travel, sports, animal, lifestyle]`（现实生活与实体体验远域）；最终来源类别：`story / food / movie / food`。
- **SEM-TOP-003 — R062 / `video-bv1evc7zze2g`（animal）**：已修改。弱档收敛为 `[lifestyle]`（动物日常/生活方式近邻），强档为 `[game, anime, movie, music, story, tech]`（游戏、虚构叙事与数字媒介远域）；最终来源类别：`lifestyle / anime / lifestyle / movie`。
- **SEM-TOP-004 — R100 / `video-bv1kscdzbef2`（movie）**：已修改。弱档为 `[anime, entertainment, game, story]`（影视、游戏与叙事娱乐近邻），强档为 `[food, travel, sports, animal, lifestyle]`（现实生活与实体体验远域）；最终来源类别：`story / animal / story / sports`。
- **SEM-TOP-005 — R136 / `video-bv1sbc4zje7f`（game）**：已修改。弱档为 `[anime, entertainment, movie, story]`（虚构与屏幕娱乐近邻），强档为 `[food, travel, sports, animal, lifestyle]`（现实生活与实体体验远域）；最终来源类别：`movie / travel / movie / lifestyle`。
- **SEM-TOP-006 — R038 / `video-bv1ahczzcejh`（game）**：已修改。弱档收敛为 `[anime, entertainment]`（二次元与泛娱乐近邻），强档为 `[food, travel, sports, animal, lifestyle]`（现实生活与实体体验远域）；最终来源类别：`anime / sports / anime / animal`。
- **SEM-TOP-007 — R029 / `video-bv18qctzwewt`（game）**：已修改。弱档为 `[anime, entertainment, movie, story, tech]`（虚构叙事与数字媒介近邻），强档为 `[food, travel, sports, animal, lifestyle]`（现实生活与实体体验远域）；最终来源类别：`tech / sports / movie / lifestyle`。
- **SEM-TOP-008 — R190 / `video-bv1ztcfz9e5c`（story）**：已修改。弱档为 `[anime, entertainment, game, movie]`（虚构叙事与泛娱乐媒介近邻），强档为 `[food, travel, sports, animal, lifestyle, tech]`（现实生活、实体体验与数字技术远域）；最终来源类别：`game / sports / anime / tech`。
- **待复核候选 — R039 / `video-bv1avcgz3eww`（animal）**：已修改。弱档由宽泛集合收敛为 `[lifestyle, food, knowledge, education, travel]`（野生动物保护、投喂与自然科普近邻），强档改为 `[game, anime, movie, music, story, tech, sports, entertainment]`（虚构娱乐与竞技远域），不再在弱档投入体育；最终来源类别：`food / entertainment / food / entertainment`。
- **待复核候选 — R052 / `video-bv1cwcnz5edf`（lifestyle）**：保留并说明。当前可核验信息仅标题、作者、时长与单帧封面，无法确认该 150 秒生活话题的具体内容落点；封面虽为动漫风人物，但单帧不足以把主类改判为 `anime` 或 `story`。保留弱档 `[food, travel, animal, entertainment]`（生活体验近邻）与强档 `[game, anime, music, knowledge, story]`（媒介/虚构远域）的原有层级；最终来源类别：`travel / anime / animal / anime`。后续若取得正文或标签，再复核主类及 `travel` 是否保留。
- **待复核候选 — R059 / `video-bv1efkmz4epm`（game）**：保留并说明。作者名、电竞/游戏语境与系列化主播封面支持其游戏/网络娱乐属性；弱档 `[anime, entertainment]` 与游戏直播的二次元、泛娱乐邻域一致，强档 `[music, story, knowledge, lifestyle, travel, animal, food]` 作为明显跨域远邻。最终来源类别：`anime / music / entertainment / music`。

**待复核候选范围**：R039、R052、R059；逐项结论见上。

### SEM-DES-001（P2）：`topic_*` 与 `conflict_*` 类别集合 191/191 相同

- 当前所有视频的 `topicWeakCategories == conflictWeakCategories` 且 `topicStrongCategories == conflictStrongCategories`（191/191）。硬规则没有要求两组集合必须不同，因此这是设计风险而非硬失败。
- 因两组集合完全相同，`topic_*` 与 `conflict_*` 仅靠独立抽卡形成差异，冲突条件没有系统构造独立的主题距离结构；在解释“标题—封面冲突”效应时，难以与一般主题替换效应正交。
- 建议在语义修复阶段为 `conflict_*` 明确独立的距离策略与逐视频依据，或将“不得复用类别集合”写入下一版规范后再重建。

**结论（2026-12-19）**：正式实验保持“共用弱强类别梯度、独立选卡”，不把 `conflict_*` 强制改为另一套距离结构。`topic_*` 同时把标题与封面替换到同一类别，而 `conflict_*` 保留 `synonym_control`（豁免时回退 `baseTitle`）的标题、只把封面替换到对应类别；让两组使用相同的弱/强类别梯度可以控制“类别剂量”，使差异集中于“标题—封面一致 vs 冲突”。同时，生成器仍要求同一视频的 4 个来源 ID 两两不同、所有已生成覆盖封面两两不同且不等于基础封面，因此 `conflict_*` 不是复制 `topic_*` 的选卡结果。若未来研究独立的主题距离结构，应作为单独实验版本/因素，不在本版静默改变控制变量。

**已通过的冲突硬规则（修复时不得回退）**：`conflict_*` 标题在 190 个非豁免视频严格沿用 `synonym_control`，1 个豁免视频回退 `baseTitle`；冲突标题新增非中性表达 0；4 个来源 ID 两两不同，所有已生成覆盖封面在视频内两两不同且不等于基础封面（175 个视频各 6 个，16 个 focus 豁免视频各 4 个）。

**硬验收结果（2026-12-19）**：

- 生成器 `--check`：扫描 191 个视频，需要更新 0 个，191/191 已是最新。
- 只读审计：`issueCount=0`，标题长度、格式、基础签名与 weak/strong 专项失败均为 0，冲突标题新增非中性表达为 0。
- 自动测试：`node --test test/recommendation-perturbations.test.mjs` 27/27 通过；`node --test test/trajectory-generator.test.mjs` 7/7 通过；`npm run check`（manifest 预检 + 全量测试）92/92 通过。
- 轨迹重建：已按 `complete-condition-pool-v1` 从 175 个完整条件候选池抽取 25 个互异目标，生成 25 条 baseline / 300 条条件轨迹及 `generation-manifest.json`（共 301 个文件）；16 个显式豁免视频仅可作干扰项。
- 轨迹硬验收：期望/实际文件 301/301；缺失 0、多余 0、确定性差异 0、配对失败 0、协议条件缺失/重复 0；目标位置分布为 `[5, 5, 5, 5, 5]`；manifest 不早于当前视频快照与轨迹文件。
- 语义复验：上述 12 个条目的最终来源类别均落在各自声明集合内，修复项满足“弱档近、强档远”的类别梯度；保留项理由见逐项修复结论。

## 完成标准

- R134 的真实主类别不再出现在自身任何替换类别集合中，所选弱强目标与主类别的距离顺序有明确依据。
- 上述 8 条 P2 与待复核候选均有“修改”或“保留并说明理由”的结论。
- `topic_*` 与 `conflict_*` 的类别集合策略已明确，并在规则/文档或映射数据中保持一致。
- 重建后，标题、Alt、来源 ID、覆盖封面唯一性和轨迹确定性全部继续通过硬验收。
