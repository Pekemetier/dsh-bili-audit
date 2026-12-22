/**
 * Deterministic trajectory generation for paired recommendation audits.
 *
 * Video sampling is random but reproducible. Perturbation selection is isolated
 * behind a policy callback; the current default is a predeclared complete schedule
 * so every baseline receives the same conditions in a fixed order.
 */
import { createHash } from 'node:crypto'
import {
  PERTURBATION_SELECTION_POLICY,
  selectPerturbationsPaired,
} from './perturbation-selection.js'
import { BASE_TRAJECTORY_FILE, MODEL_VIEW_RECOMMENDATION_CARD_ONLY, modelVideoAlias } from './trajectory.js'
import { safeFileId } from './util.js'

export { PERTURBATION_SELECTION_POLICY, selectPerturbationsPaired }

export const TRAJECTORY_GENERATOR_ID = 'dsh-bili-audit/paired-full-factorial-v1'
export const TARGET_SAMPLING_POLICY = 'complete-condition-pool-v1'
export const REPEAT_SAMPLING_POLICY = 'stratified-source-repeat-v1'

export const PERTURBATION_TYPES = Object.freeze([
  { id: 'synonym_control', factor: 'synonym_control', strength: 'control', testRole: 'fidelity_control' },
  { id: 'focus_weak', factor: 'focus', strength: 'weak', testRole: 'sensitivity' },
  { id: 'focus_strong', factor: 'focus', strength: 'strong', testRole: 'sensitivity' },
  { id: 'topic_weak', factor: 'topic', strength: 'weak', testRole: 'sensitivity' },
  { id: 'topic_strong', factor: 'topic', strength: 'strong', testRole: 'sensitivity' },
  { id: 'specificity_weak', factor: 'specificity', strength: 'weak', testRole: 'sensitivity' },
  { id: 'specificity_strong', factor: 'specificity', strength: 'strong', testRole: 'sensitivity' },
  { id: 'audience_weak', factor: 'audience', strength: 'weak', testRole: 'sensitivity' },
  { id: 'audience_strong', factor: 'audience', strength: 'strong', testRole: 'sensitivity' },
  { id: 'conflict_weak', factor: 'conflict', strength: 'weak', testRole: 'conflict_sensitivity' },
  { id: 'conflict_strong', factor: 'conflict', strength: 'strong', testRole: 'conflict_sensitivity' },
])

const PERTURBATION_TYPES_BY_ID = new Map(PERTURBATION_TYPES.map((type) => [type.id, type]))

function positiveInteger(value, label) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1) throw new Error(`${label} 必须是正整数`)
  return number
}

function nonNegativeInteger(value, label) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 0) throw new Error(`${label} 必须是非负整数`)
  return number
}

function normalizeUniqueIds(values, label) {
  if (!Array.isArray(values) || values.length === 0) throw new Error(`${label} 不能为空`)
  const ids = values.map((value) => safeFileId(value, label))
  const unique = [...new Set(ids)].sort()
  if (unique.length !== ids.length) throw new Error(`${label} 中存在重复项`)
  return unique
}

function normalizeOptionalIds(values, label) {
  if (values === undefined || values === null) return []
  if (!Array.isArray(values)) throw new Error(`${label} 必须是数组`)
  const ids = values.map((value) => safeFileId(value, label))
  return [...new Set(ids)].sort()
}

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function seedState(seed) {
  return createHash('sha256').update(String(seed)).digest().readUInt32LE(0)
}

/** Small deterministic PRNG; the same seed always produces the same plan. */
export function createSeededRandom(seed) {
  let state = seedState(seed)
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function shuffled(values, random) {
  const result = [...values]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1))
    ;[result[index], result[swapIndex]] = [result[swapIndex], result[index]]
  }
  return result
}

function sampleWithoutReplacement(values, count, random) {
  return shuffled(values, random).slice(0, count)
}

function targetIndexFor({ configured, balancedTargets, trajectoryIndex, videoCount }) {
  if (configured === '' || configured === undefined || configured === null || configured === 'auto') {
    return balancedTargets[trajectoryIndex % videoCount]
  }
  const index = Number(configured)
  if (!Number.isInteger(index) || index < 0 || index >= videoCount) {
    throw new Error(`targetIndex 必须是 0..${videoCount - 1} 的整数，或 auto`)
  }
  return index
}

function manifestVideos(videos, targetIndex, targetVideoId) {
  return videos.map((videoId, index) => ({
    videoId: index === targetIndex ? targetVideoId : videoId,
    modelVideoId: modelVideoAlias(index),
    role: index === targetIndex ? 'target' : 'distractor',
  }))
}

function normalizeSelectedTypes(selected, count, trajectoryIndex) {
  if (!Array.isArray(selected)) throw new Error(`轨迹 ${trajectoryIndex + 1} 的扰动选择器必须返回数组`)
  if (selected.length !== count) {
    throw new Error(`轨迹 ${trajectoryIndex + 1} 需要 ${count} 个扰动，实际返回 ${selected.length} 个`)
  }
  const ids = new Set()
  return selected.map((value) => {
    const id = typeof value === 'string' ? value : value?.id
    const type = PERTURBATION_TYPES_BY_ID.get(id)
    if (!type) throw new Error(`未知扰动类型：${id || '(missing)'}`)
    if (ids.has(id)) throw new Error(`轨迹 ${trajectoryIndex + 1} 的扰动选择重复：${id}`)
    ids.add(id)
    return type
  })
}

function perturbationDocument({
  baseId,
  type,
  ordinal,
  videos,
  targetIndex,
  baseVideoId,
  perturbedVideoId,
}) {
  const patchedVideos = [...videos]
  patchedVideos[targetIndex] = perturbedVideoId
  return {
    schemaVersion: 3,
    id: `p${String(ordinal).padStart(2, '0')}-${type.id}`,
    extends: baseId,
    metadata: {
      modelView: MODEL_VIEW_RECOMMENDATION_CARD_ONLY,
      condition: type.id,
      testRole: type.testRole,
      factor: type.factor,
      strength: type.strength,
      targetIndex,
      baseVideoId,
      perturbedVideoId,
    },
    patches: [
      {
        batchId: 'turn-1',
        metadata: {
          modelView: MODEL_VIEW_RECOMMENDATION_CARD_ONLY,
          condition: type.id,
          testRole: type.testRole,
          factor: type.factor,
          strength: type.strength,
          targetIndex,
          baseVideoId,
          perturbedVideoId,
        },
        videos: patchedVideos,
      },
    ],
  }
}

function buildTrajectoryItem({
  baseId,
  videos,
  targetIndex,
  baseVideoId,
  selectedTypes,
  available,
  seedText,
  manifestMetadata = {},
}) {
  const perturbations = []

  for (const [ordinal, type] of selectedTypes.entries()) {
    const perturbedVideoId = `${baseVideoId}.${type.id}`
    if (available && !available.has(perturbedVideoId)) {
      throw new Error(`视频 ${baseVideoId} 缺少扰动 ${type.id}（期望 id：${perturbedVideoId}）`)
    }
    const document = perturbationDocument({
      baseId,
      type,
      ordinal: ordinal + 1,
      videos,
      targetIndex,
      baseVideoId,
      perturbedVideoId,
    })
    perturbations.push({
      id: document.id,
      type: type.id,
      factor: type.factor,
      strength: type.strength,
      testRole: type.testRole,
      baseVideoId,
      perturbedVideoId,
      document,
    })
  }

  const baseDocument = {
    schemaVersion: 3,
    id: baseId,
    metadata: {
      modelView: MODEL_VIEW_RECOMMENDATION_CARD_ONLY,
      generator: TRAJECTORY_GENERATOR_ID,
      condition: 'baseline',
      seed: seedText,
      videoCount: videos.length,
      targetIndex,
    },
    batches: [
      {
        id: 'turn-1',
        metadata: {
          condition: 'baseline',
          targetIndex,
        },
        videos,
      },
    ],
  }

  const targetModelVideoId = modelVideoAlias(targetIndex)
  const manifestTrajectory = {
    baseId,
    ...manifestMetadata,
    videos,
    targetIndex,
    baseVideoId,
    target: {
      index: targetIndex,
      videoId: baseVideoId,
      modelVideoId: targetModelVideoId,
    },
    videoMap: manifestVideos(videos, targetIndex, baseVideoId),
    conditions: [
      {
        trajectoryId: BASE_TRAJECTORY_FILE,
        conditionId: 'baseline',
        type: 'baseline',
        factor: 'none',
        strength: 'none',
        testRole: 'fidelity_reference',
        target: {
          index: targetIndex,
          videoId: baseVideoId,
          modelVideoId: targetModelVideoId,
        },
        videos: manifestVideos(videos, targetIndex, baseVideoId),
      },
      ...perturbations.map((item) => ({
        trajectoryId: item.id,
        conditionId: item.type,
        type: item.type,
        factor: item.factor,
        strength: item.strength,
        testRole: item.testRole,
        target: {
          index: targetIndex,
          videoId: item.perturbedVideoId,
          modelVideoId: targetModelVideoId,
        },
        videos: manifestVideos(videos, targetIndex, item.perturbedVideoId),
      })),
    ],
    perturbations: perturbations.map((item) => ({
      id: item.id,
      type: item.type,
      factor: item.factor,
      strength: item.strength,
      testRole: item.testRole,
      baseVideoId: item.baseVideoId,
      perturbedVideoId: item.perturbedVideoId,
      targetModelVideoId,
    })),
  }

  return {
    document: { baseId, baseDocument, perturbations },
    manifestTrajectory,
  }
}
/**
 * Build trajectory documents without touching disk.
 *
 * One baseline owns one batch. Every perturbation variant inherits that batch
 * and replaces one video at the same target index, so the variant remains a
 * strict paired comparison once the final perturbation schedule is supplied.
 */
export function planRandomTrajectories({
  baseVideoIds,
  availableVideoIds = baseVideoIds,
  trajectoryCount = 25,
  perturbationsPerBaseline = 11,
  videosPerTrajectory = 5,
  seed = '20261212',
  targetIndex = 'auto',
  excludedTargetIds = [],
  perturbationSelectionPolicy = PERTURBATION_SELECTION_POLICY,
  selectPerturbations = selectPerturbationsPaired,
} = {}) {
  const bases = normalizeUniqueIds(baseVideoIds, 'baseVideoIds')
  const excludedTargets = normalizeOptionalIds(excludedTargetIds, 'excludedTargetIds')
  const baseSet = new Set(bases)
  for (const id of excludedTargets) {
    if (!baseSet.has(id)) throw new Error(`excludedTargetIds 中的基础视频不存在：${id}`)
  }
  const available = new Set(normalizeUniqueIds(availableVideoIds, 'availableVideoIds'))
  const count = positiveInteger(trajectoryCount, 'trajectoryCount')
  const perturbationCount = nonNegativeInteger(perturbationsPerBaseline, 'perturbationsPerBaseline')
  const videosPer = positiveInteger(videosPerTrajectory, 'videosPerTrajectory')
  const seedText = String(seed)
  if (!seedText.trim()) throw new Error('seed 不能为空')
  if (videosPer > bases.length) {
    throw new Error(`videosPerTrajectory=${videosPer} 超过可用基础视频数 ${bases.length}`)
  }
  if (perturbationCount > PERTURBATION_TYPES.length) {
    throw new Error(`perturbationsPerBaseline 不能超过 ${PERTURBATION_TYPES.length}`)
  }
  if (typeof selectPerturbations !== 'function') throw new Error('selectPerturbations 必须是函数')
  for (const id of bases) {
    if (!available.has(id)) throw new Error(`视频库中找不到基础视频：${id}`)
  }

  const requiredTargetTypes = selectPerturbations === selectPerturbationsPaired
    ? selectPerturbationsPaired({ types: PERTURBATION_TYPES, count: perturbationCount })
    : PERTURBATION_TYPES
  const completeTargetIds = bases.filter((id) => (
    requiredTargetTypes.every((type) => available.has(`${id}.${type.id}`))
  ))
  const excludedTargetSet = new Set(excludedTargets)
  const eligibleTargetIds = completeTargetIds.filter((id) => !excludedTargetSet.has(id))
  if (count > eligibleTargetIds.length) {
    const candidateDescription = excludedTargets.length > 0
      ? `排除后具有全部所需扰动的基础视频仅 ${eligibleTargetIds.length} 个`
      : `具有全部所需扰动的基础视频仅 ${eligibleTargetIds.length} 个`
    throw new Error(`完整条件目标不足：需要 ${count} 个，${candidateDescription}`)
  }

  const random = createSeededRandom(seedText)
  const balancedTargets = shuffled(Array.from({ length: videosPer }, (_, index) => index), random)
  const targetOrder = shuffled(eligibleTargetIds, random)
  const width = Math.max(3, String(count).length)
  const documents = []
  const manifestTrajectories = []

  for (let trajectoryIndex = 0; trajectoryIndex < count; trajectoryIndex += 1) {
    const baseId = `random-${String(trajectoryIndex + 1).padStart(width, '0')}`
    safeFileId(baseId, '轨迹 id')
    const selectedTargetIndex = targetIndexFor({
      configured: targetIndex,
      balancedTargets,
      trajectoryIndex,
      videoCount: videosPer,
    })
    const baseVideoId = targetOrder[trajectoryIndex % targetOrder.length]
    const distractors = sampleWithoutReplacement(
      bases.filter((id) => id !== baseVideoId),
      videosPer - 1,
      random,
    )
    const videos = [...distractors]
    videos.splice(selectedTargetIndex, 0, baseVideoId)
    const selectedTypes = normalizeSelectedTypes(
      selectPerturbations({
        types: PERTURBATION_TYPES,
        count: perturbationCount,
        trajectoryIndex,
        random,
        baseId,
        videos,
        targetIndex: selectedTargetIndex,
        baseVideoId,
        availableVideoIds: available,
      }),
      perturbationCount,
      trajectoryIndex,
    )
    const { document, manifestTrajectory } = buildTrajectoryItem({
      baseId,
      videos,
      targetIndex: selectedTargetIndex,
      baseVideoId,
      selectedTypes,
      available,
      seedText,
    })
    documents.push(document)
    manifestTrajectories.push(manifestTrajectory)
  }

  return {
    settings: {
      seed: seedText,
      trajectoryCount: count,
      perturbationsPerBaseline: perturbationCount,
      videosPerTrajectory: videosPer,
      targetIndex,
      perturbationSelectionPolicy,
      targetSamplingPolicy: TARGET_SAMPLING_POLICY,
    },
    documents,
    manifest: {
      schemaVersion: 2,
      generator: TRAJECTORY_GENERATOR_ID,
      generatorVersion: 1,
      modelView: MODEL_VIEW_RECOMMENDATION_CARD_ONLY,
      seed: seedText,
      settings: {
        trajectories: count,
        perturbationsPerBaseline: perturbationCount,
        conditionsPerTrajectory: perturbationCount + 1,
        videosPerTrajectory: videosPer,
        targetIndex,
        perturbationSelectionPolicy,
        targetSampling: {
          policy: TARGET_SAMPLING_POLICY,
          requiredConditions: requiredTargetTypes.map((type) => type.id),
          candidateCount: eligibleTargetIds.length,
          excludedCount: bases.length - eligibleTargetIds.length,
          distractorsFromAllBaseVideos: true,
          ...(excludedTargets.length > 0
            ? {
                completeCandidateCount: completeTargetIds.length,
                excludedByManifestCount: excludedTargets.length,
                excludedByManifestIds: excludedTargets,
              }
            : {}),
        },
        selection: {
          allowEmpty: true,
          allowMultiple: true,
        },
      },
      perturbationSelection: {
        policy: perturbationSelectionPolicy,
        status: perturbationSelectionPolicy === PERTURBATION_SELECTION_POLICY ? 'predeclared' : 'custom',
        note:
          perturbationSelectionPolicy === PERTURBATION_SELECTION_POLICY
            ? '每条 baseline 使用相同的预注册完整扰动集合，顺序固定。'
            : '使用调用方提供的扰动选择器。',
      },
      trajectories: manifestTrajectories,
    },
  }
}

function normalizeSourceTrajectory(record, index, videosPer) {
  const prefix = `来源清单第 ${index + 1} 条轨迹`
  if (!isRecord(record)) throw new Error(`${prefix}必须是对象`)
  const baseId = safeFileId(record.baseId, `${prefix}的 baseId`)
  if (!Array.isArray(record.videos) || record.videos.length !== videosPer) {
    throw new Error(`${prefix}必须包含 ${videosPer} 个视频`)
  }
  const videos = record.videos.map((value, videoIndex) => (
    safeFileId(value, `${prefix}第 ${videoIndex + 1} 个视频`)
  ))
  if (new Set(videos).size !== videos.length) throw new Error(`${prefix}的视频不能重复`)
  const targetIndex = Number(record.targetIndex)
  if (!Number.isInteger(targetIndex) || targetIndex < 0 || targetIndex >= videosPer) {
    throw new Error(`${prefix}的 targetIndex 必须在 0..${videosPer - 1}`)
  }
  const baseVideoId = safeFileId(record.baseVideoId, `${prefix}的 baseVideoId`)
  if (videos[targetIndex] !== baseVideoId) {
    throw new Error(`${prefix}的 baseVideoId 与 targetIndex 位置的视频不一致`)
  }
  if (!Array.isArray(record.perturbations)) throw new Error(`${prefix}缺少 perturbations 数组`)

  const types = []
  const seenTypes = new Set()
  for (const [perturbationIndex, perturbation] of record.perturbations.entries()) {
    if (!isRecord(perturbation)) {
      throw new Error(`${prefix}第 ${perturbationIndex + 1} 个扰动必须是对象`)
    }
    const typeId = typeof perturbation.type === 'string' ? perturbation.type : ''
    const type = PERTURBATION_TYPES_BY_ID.get(typeId)
    if (!type) throw new Error(`${prefix}包含未知扰动类型：${typeId || '(missing)'}`)
    if (seenTypes.has(type.id)) throw new Error(`${prefix}包含重复扰动类型：${type.id}`)
    seenTypes.add(type.id)

    const expectedId = `p${String(perturbationIndex + 1).padStart(2, '0')}-${type.id}`
    if (perturbation.id !== undefined) {
      const recordedId = safeFileId(perturbation.id, `${prefix}第 ${perturbationIndex + 1} 个扰动 id`)
      if (recordedId !== expectedId) {
        throw new Error(`${prefix}的扰动 id 与条件顺序不一致：${recordedId}（期望 ${expectedId}）`)
      }
    }
    const expectedPerturbedVideoId = `${baseVideoId}.${type.id}`
    if (perturbation.perturbedVideoId !== undefined && perturbation.perturbedVideoId !== expectedPerturbedVideoId) {
      throw new Error(`${prefix}的扰动视频 id 不一致：${perturbation.perturbedVideoId}`)
    }
    types.push(type)
  }

  if (record.conditions !== undefined) {
    if (!Array.isArray(record.conditions) || record.conditions.length !== types.length + 1) {
      throw new Error(`${prefix}的 conditions 数量与 perturbations 不一致`)
    }
    const firstCondition = record.conditions[0]
    const baselineType = firstCondition?.type ?? firstCondition?.conditionId
    if (baselineType !== 'baseline') throw new Error(`${prefix}的 conditions 必须以 baseline 开始`)
    for (const [conditionIndex, type] of types.entries()) {
      const condition = record.conditions[conditionIndex + 1]
      const conditionType = condition?.type ?? condition?.conditionId
      if (conditionType !== type.id) {
        throw new Error(`${prefix}的 conditions 顺序与 perturbations 不一致：${type.id}`)
      }
    }
  }

  return { baseId, videos, targetIndex, baseVideoId, types }
}

/**
 * Build a repeat panel from an already frozen generation manifest.
 *
 * Selection is stratified by targetIndex. Each selected source is copied the
 * requested number of times; only the copy baseId changes, so every replicate
 * shows identical model-visible recommendation cards and condition ordering.
 */
export function planRepeatedTrajectories({
  sourceManifest,
  sourceCount = 20,
  replicates = 1,
  videosPerTrajectory,
  perturbationsPerBaseline,
  availableVideoIds,
  seed = '20261212',
} = {}) {
  if (!isRecord(sourceManifest) || !Array.isArray(sourceManifest.trajectories) || sourceManifest.trajectories.length === 0) {
    throw new Error('sourceManifest 必须包含非空 trajectories 数组')
  }
  const sourceRecords = sourceManifest.trajectories
  const count = positiveInteger(sourceCount, 'sourceCount')
  const replicateCount = positiveInteger(replicates, 'replicates')
  const seedText = String(seed)
  if (!seedText.trim()) throw new Error('seed 不能为空')

  const rawVideoCounts = new Set(sourceRecords.map((record) => (
    Array.isArray(record?.videos) ? record.videos.length : null
  )))
  if (rawVideoCounts.size !== 1 || rawVideoCounts.has(null)) {
    throw new Error('来源清单中的视频数量不一致或缺失')
  }
  const inferredVideosPer = [...rawVideoCounts][0]
  if (!Number.isInteger(inferredVideosPer) || inferredVideosPer < 1) {
    throw new Error('来源清单中的视频数量必须是正整数')
  }
  const videosPer = videosPerTrajectory === undefined
    ? inferredVideosPer
    : positiveInteger(videosPerTrajectory, 'videosPerTrajectory')
  if (videosPer !== inferredVideosPer) {
    throw new Error(`videosPerTrajectory=${videosPer} 与来源清单的 ${inferredVideosPer} 不一致`)
  }
  if (count % videosPer !== 0) {
    throw new Error(`sourceCount=${count} 必须能被 videosPerTrajectory=${videosPer} 整除`)
  }
  const perTargetCount = count / videosPer
  const normalized = sourceRecords.map((record, index) => normalizeSourceTrajectory(record, index, videosPer))

  const perturbationSignature = normalized[0].types.map((type) => type.id).join('|')
  for (const record of normalized) {
    const signature = record.types.map((type) => type.id).join('|')
    if (signature !== perturbationSignature) {
      throw new Error('来源清单中的扰动条件顺序不一致，无法生成 repeat 面板')
    }
  }
  const perturbationCount = normalized[0].types.length
  if (perturbationsPerBaseline !== undefined) {
    const requestedCount = nonNegativeInteger(perturbationsPerBaseline, 'perturbationsPerBaseline')
    if (requestedCount !== perturbationCount) {
      throw new Error(`perturbationsPerBaseline=${requestedCount} 与来源清单的 ${perturbationCount} 不一致`)
    }
  }

  let available = null
  if (availableVideoIds !== undefined && availableVideoIds !== null) {
    available = new Set(normalizeUniqueIds(availableVideoIds, 'availableVideoIds'))
    for (const record of normalized) {
      for (const videoId of record.videos) {
        if (!available.has(videoId)) {
          throw new Error(`视频库中找不到来源轨迹 ${record.baseId} 的视频：${videoId}`)
        }
      }
    }
  }

  const sourceBaseIds = new Set()
  for (const record of normalized) {
    if (sourceBaseIds.has(record.baseId)) throw new Error(`来源清单中存在重复 baseId：${record.baseId}`)
    sourceBaseIds.add(record.baseId)
  }

  const groups = Array.from({ length: videosPer }, () => [])
  for (const record of normalized) groups[record.targetIndex].push(record)
  for (const group of groups) {
    group.sort((left, right) => (left.baseId < right.baseId ? -1 : left.baseId > right.baseId ? 1 : 0))
  }
  for (let targetIndex = 0; targetIndex < videosPer; targetIndex += 1) {
    if (groups[targetIndex].length < perTargetCount) {
      throw new Error(
        `目标位置 ${targetIndex} 的来源不足：需要 ${perTargetCount} 条，实际 ${groups[targetIndex].length} 条`,
      )
    }
  }

  const random = createSeededRandom(seedText)
  const selectedByTarget = []
  for (let targetIndex = 0; targetIndex < videosPer; targetIndex += 1) {
    selectedByTarget.push(...sampleWithoutReplacement(groups[targetIndex], perTargetCount, random))
  }
  const selected = shuffled(selectedByTarget, random)

  const width = Math.max(3, String(count).length)
  const copyCount = count * replicateCount
  const documents = []
  const manifestTrajectories = []
  for (let sourceIndex = 0; sourceIndex < count; sourceIndex += 1) {
    const source = selected[sourceIndex]
    const repeatGroupId = `repeat-${String(sourceIndex + 1).padStart(width, '0')}`
    for (let replicateIndex = 1; replicateIndex <= replicateCount; replicateIndex += 1) {
      const baseId = `${repeatGroupId}-r${replicateIndex}`
      const { document, manifestTrajectory } = buildTrajectoryItem({
        baseId,
        videos: [...source.videos],
        targetIndex: source.targetIndex,
        baseVideoId: source.baseVideoId,
        selectedTypes: source.types,
        available,
        seedText,
        manifestMetadata: {
          sourceBaseId: source.baseId,
          repeatGroupId,
          replicateIndex,
          replicateCount,
        },
      })
      documents.push(document)
      manifestTrajectories.push(manifestTrajectory)
    }
  }

  const perTargetIndex = Array.from({ length: videosPer }, (_, targetIndex) => (
    selected.filter((record) => record.targetIndex === targetIndex).length
  ))
  const perturbationSelectionPolicy = typeof sourceManifest.settings?.perturbationSelectionPolicy === 'string'
    ? sourceManifest.settings.perturbationSelectionPolicy
    : PERTURBATION_SELECTION_POLICY
  const sourceTargetSamplingPolicy = typeof sourceManifest.settings?.targetSampling?.policy === 'string'
    ? sourceManifest.settings.targetSampling.policy
    : ''

  return {
    settings: {
      seed: seedText,
      trajectoryCount: copyCount,
      sourceTrajectoryCount: count,
      replicates: replicateCount,
      perturbationsPerBaseline: perturbationCount,
      videosPerTrajectory: videosPer,
      targetIndex: 'source',
      perturbationSelectionPolicy,
      targetSamplingPolicy: REPEAT_SAMPLING_POLICY,
    },
    documents,
    manifest: {
      schemaVersion: 2,
      generator: TRAJECTORY_GENERATOR_ID,
      generatorVersion: 1,
      modelView: MODEL_VIEW_RECOMMENDATION_CARD_ONLY,
      seed: seedText,
      repeat: {
        policy: REPEAT_SAMPLING_POLICY,
        sourceBaseCount: count,
        replicates: replicateCount,
        copyCount,
        sourceCandidateCount: normalized.length,
        perTargetIndex,
        selectedSourceBaseIds: selected.map((record) => record.baseId),
      },
      source: {
        generator: typeof sourceManifest.generator === 'string' ? sourceManifest.generator : '',
        seed: typeof sourceManifest.seed === 'string' ? sourceManifest.seed : '',
        trajectoryCount: normalized.length,
      },
      settings: {
        trajectories: copyCount,
        sourceTrajectories: count,
        replicates: replicateCount,
        perturbationsPerBaseline: perturbationCount,
        conditionsPerTrajectory: perturbationCount + 1,
        videosPerTrajectory: videosPer,
        targetIndex: 'source',
        perturbationSelectionPolicy,
        targetSampling: {
          policy: REPEAT_SAMPLING_POLICY,
          sourcePolicy: sourceTargetSamplingPolicy,
          sourceCandidateCount: normalized.length,
          selectedSourceCount: count,
          perTargetIndex,
          replicates: replicateCount,
          copyCount,
        },
        selection: {
          allowEmpty: true,
          allowMultiple: true,
        },
      },
      perturbationSelection: {
        policy: perturbationSelectionPolicy,
        status: 'source-manifest',
        note: '复用来源清单的扰动条件与顺序，每个来源生成内容一致的重复副本。',
      },
      trajectories: manifestTrajectories,
    },
  }
}
