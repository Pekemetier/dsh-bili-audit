# 推荐卡扰动修复问题分册

> 来源：[当前验收问题总报告](../recommendation-current-acceptance-issues.md)  
> 验收基线：`main` @ `8caa3de03ed7607a4b4c4a3e16f4f64ddc64738c`  
> 当前状态：硬验收与轨迹硬验收通过；语义验收不通过，**禁止冻结**。  
> 本目录只拆分“需要修复或复核”的问题；已通过的硬验收、测试与数据基线保留在总报告中。

## 分册导航

| 建议顺序 | 分册 | 范围 | 主要问题量 | 优先级 | 当前状态 |
|---|---|---|---|---|---|
| 1 | [01 主题映射与距离选卡](./01-theme-map-and-distance.md) | R134 主类、8 条选卡距离、3 条待复核、两组类别集合设计风险 | 1 条 P1 + 9 条 P2/风险 | P1/P2 | 已修复 |
| 2 | [02 `audience_*` 全量重构](./02-audience.md) | 191 个视频 × 弱强 2 档 = 382 个标题 | 191/191 系统性失效 + 1 条审计缺口 | P1/P2 | 已完成 |
| 3 | [03 `specificity_*` 修复](./03-specificity.md) | 191 对弱强标题 | 88 条高置信度问题 | P1 | 已修复 |
| 4 | [04 `focus_*` 修复](./04-focus.md) | 191 对弱强标题与 Alt | 33 条高置信度问题（5 条 P1、28 条 P2） | P1/P2 | 已修复（16 个视频 focus 双档豁免） |
| 5 | [05 `synonym_control` 修复](./05-synonym-control.md) | 190 条非豁免对照标题 | 25 条高置信度问题 + 29 条候选复核 | P1/P2 | 已完成（25 条已修；29 条候选已复核关闭：20 修改/9 保留） |
| 6 | [06 文档与 manifest 同步](./06-docs-and-manifest.md) | 文档进度、测试数字、生成 manifest | 2 条文档滞后 + 2 条轨迹/manifest 项 | P3 | 已完成（DOC-001/DOC-002、TRJ-001/TRJ-002 均已关闭） |

## 建议修复顺序与执行状态

1. 已完成 [主题映射与距离选卡](./01-theme-map-and-distance.md)：确认 R134 主类、距离顺序和“共用类别梯度、独立选卡”的冲突设计。
2. 已完成 [audience_* 全部 382 个标题](./02-audience.md) 重构，并补充时间/注意力等新增模板检测。
3. 已完成 [specificity_* 的 88 条问题](./03-specificity.md) 修复，问题明细已清空。
4. 已完成 [focus_* 的 33 条问题](./04-focus.md)；其中 16 个视频无法合法形成两个不同关注点，已按规则双档显式豁免并写明原因。
5. 已完成：[synonym_control 的 25 条高置信度问题](./05-synonym-control.md) 已修复并从明细清空；29 条候选已逐条复核关闭（20 条修改、9 条保留并说明理由），原待复核清单已移除。最终全量语义复验仍待执行。
6. 已完成：正式 `videos/*.json` 已重建；轨迹已按 `complete-condition-pool-v1` 从 175 个完整条件目标池重建为 25 条 baseline / 300 条条件轨迹与 manifest，并通过轨迹硬验收与自动化测试。语义问题全部关闭后仍须完成全量语义复验；若复验修改 `videos/*.json`，须再次重建轨迹与 manifest。
7. 已完成：[文档与 manifest 同步](./06-docs-and-manifest.md) 已同步当前状态与实测结果；数据冻结前仅在数据再次变化时重跑同步核对。

## 所有分册共同遵守的修复约束

- 不得以修复为由破坏当前已通过的硬验收：长度、格式、签名、唯一性、来源约束、覆盖封面约束、配对与确定性都必须继续保持通过。
- 标题与 `cover.alt` 必须同向；强档不得新增基础卡不可见的事实、来源、制作方、结果、状态或品质。
- 禁止继续使用“通勤/吃饭时/坐下来/认真/细看/想想/研究”等时间、注意力或投入模板伪装受众差异。
- 只有确实无法在约束内形成合法改写时才允许显式豁免；新增豁免必须写明原因并重新运行生成器与审计器。
- 固定推荐扰动生成器、审计逻辑与硬规则不作为手工修复的替代；本轮只修改改写目录、必要测试硬编码或显式豁免。
- 每组修复按“修改改写目录 → 正式生成器同步 `videos/*.json` → 审计/`--check` → 删除问题行 → 运行测试”闭环执行；禁止手改 `videos/*.json` 或轨迹。
- 完成一组后立即删除分册中的已处理问题行，只保留未关闭项和复核记录。
- 修复后必须重新生成轨迹，不能手改轨迹来绕过生成器或改写目录。

## 通用复验命令

```powershell
node scripts/audit-recommendations.mjs --json
node scripts/generate-recommendation-perturbations.mjs --catalog scripts/recommendation-rewrite-catalog.json --theme-map scripts/recommendation-theme-map.json --check
node --test test/recommendation-perturbations.test.mjs
node --test test/trajectory-generator.test.mjs
npm test
node scripts/generate-trajectories.mjs --dry-run
```

## 全局完成条件

- 六个分册中的修复项逐项关闭；待复核项必须有保留或修改结论。
- `audit-recommendations.mjs --json` 的 `issueCount=0`，生成器 `--check` 为 `191/191` 最新。
- 27 项扰动测试、7 项轨迹生成测试与 92 项全量测试全部通过。
- 已重建的 25 条 baseline / 300 条条件轨迹与 `generation-manifest.json`（共 301 个文件）缺失、多余、确定性差异、配对失败和协议条件完整性检查均为 0；manifest 不早于当前视频快照与轨迹文件。
- 固定 25 条 baseline 目标的条件完整性已按 `complete-condition-pool-v1` 关闭（目标池 175，排除 16；见 06 的 TRJ-002）。
- 重新执行全量逐条语义验收并通过；05 的 29 条候选已全部关闭（20 条修改、9 条保留），但仅机械规则通过不能视为语义验收通过。
