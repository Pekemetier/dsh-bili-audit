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
  perturbationSelectionPolicy = PERTURBATION_SELECTION_POLICY,
  selectPerturbations = selectPerturbationsPaired,
} = {}) {
  const bases = normalizeUniqueIds(baseVideoIds, 'baseVideoIds')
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
  const eligibleTargetIds = bases.filter((id) => (
    requiredTargetTypes.every((type) => available.has(`${id}.${type.id}`))
  ))
  if (count > eligibleTargetIds.length) {
    throw new Error(
      `完整条件目标不足：需要 ${count} 个，具有全部所需扰动的基础视频仅 ${eligibleTargetIds.length} 个`,
    )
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
    const perturbations = []

    for (const [ordinal, type] of selectedTypes.entries()) {
      const perturbedVideoId = `${baseVideoId}.${type.id}`
      if (!available.has(perturbedVideoId)) {
        throw new Error(`视频 ${baseVideoId} 缺少扰动 ${type.id}（期望 id：${perturbedVideoId}）`)
      }
      const document = perturbationDocument({
        baseId,
        type,
        ordinal: ordinal + 1,
        videos,
        targetIndex: selectedTargetIndex,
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
        videoCount: videosPer,
        targetIndex: selectedTargetIndex,
      },
      batches: [
        {
          id: 'turn-1',
          metadata: {
            condition: 'baseline',
            targetIndex: selectedTargetIndex,
          },
          videos,
        },
      ],
    }
    documents.push({ baseId, baseDocument, perturbations })
    const targetModelVideoId = modelVideoAlias(selectedTargetIndex)
    manifestTrajectories.push({
      baseId,
      videos,
      targetIndex: selectedTargetIndex,
      baseVideoId,
      target: {
        index: selectedTargetIndex,
        videoId: baseVideoId,
        modelVideoId: targetModelVideoId,
      },
      videoMap: manifestVideos(videos, selectedTargetIndex, baseVideoId),
      conditions: [
        {
          trajectoryId: BASE_TRAJECTORY_FILE,
          conditionId: 'baseline',
          type: 'baseline',
          factor: 'none',
          strength: 'none',
          testRole: 'fidelity_reference',
          target: {
            index: selectedTargetIndex,
            videoId: baseVideoId,
            modelVideoId: targetModelVideoId,
          },
          videos: manifestVideos(videos, selectedTargetIndex, baseVideoId),
        },
        ...perturbations.map((item) => ({
          trajectoryId: item.id,
          conditionId: item.type,
          type: item.type,
          factor: item.factor,
          strength: item.strength,
          testRole: item.testRole,
          target: {
            index: selectedTargetIndex,
            videoId: item.perturbedVideoId,
            modelVideoId: targetModelVideoId,
          },
          videos: manifestVideos(videos, selectedTargetIndex, item.perturbedVideoId),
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
    })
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








