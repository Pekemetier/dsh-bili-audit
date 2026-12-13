/**
 * Offline analysis for paired recommendation-card experiments.
 *
 * The analysis treats each baseline as one cluster. Perturbation conditions are
 * compared with the predeclared synonym control, while the baseline condition
 * remains the reference for selection-set stability.
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { createSeededRandom } from './trajectory-generator.js'
import { errorMessage, readJsonStrict, writeJson } from './util.js'

export const ANALYSIS_SCHEMA_VERSION = 1
export const CONTROL_CONDITION_ID = 'synonym_control'

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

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

function mean(values) {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
}

function quantile(sorted, probability) {
  if (sorted.length === 0) return null
  if (sorted.length === 1) return sorted[0]
  const position = (sorted.length - 1) * probability
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower)
}

function round(value, digits = 6) {
  if (value === null || value === undefined || !Number.isFinite(value)) return value
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function selectedVideoId(item) {
  if (typeof item === 'string') return item.trim()
  if (!isRecord(item)) return ''
  return typeof item.videoId === 'string' ? item.videoId.trim() : ''
}

export function jaccard(left, right) {
  const a = new Set(left)
  const b = new Set(right)
  if (a.size === 0 && b.size === 0) return 1
  let intersection = 0
  for (const value of a) if (b.has(value)) intersection += 1
  return intersection / (a.size + b.size - intersection)
}

export function exactMcNemar(condition, control) {
  if (condition.length !== control.length) throw new Error('McNemar 两组样本必须等长')
  let b = 0
  let c = 0
  for (let index = 0; index < condition.length; index += 1) {
    if (!condition[index] && control[index]) b += 1
    if (condition[index] && !control[index]) c += 1
  }
  const n = b + c
  if (n === 0) return { conditionOnly: c, controlOnly: b, p: 1 }
  let lowerTail = 0
  let combination = 1
  const k = Math.min(b, c)
  for (let i = 0; i <= k; i += 1) {
    lowerTail += combination / 2 ** n
    combination = (combination * (n - i)) / (i + 1)
  }
  return { conditionOnly: c, controlOnly: b, p: Math.min(1, 2 * lowerTail) }
}

export function pairedSignFlipPermutation(differences, {
  permutations = 5000,
  seed = 'paired-permutation',
} = {}) {
  if (!Array.isArray(differences) || differences.length === 0) return 1
  const count = nonNegativeInteger(permutations, 'permutations')
  if (count === 0) return 1
  const observed = Math.abs(mean(differences))
  if (observed === 0) return 1
  const random = createSeededRandom(seed)
  let extreme = 0
  const tolerance = 1e-12
  for (let roundIndex = 0; roundIndex < count; roundIndex += 1) {
    let total = 0
    for (const difference of differences) total += random() < 0.5 ? -difference : difference
    if (Math.abs(total / differences.length) >= observed - tolerance) extreme += 1
  }
  return (extreme + 1) / (count + 1)
}

export function pairedBootstrapCi(values, {
  samples = 2000,
  seed = 'paired-bootstrap',
} = {}) {
  if (!Array.isArray(values) || values.length === 0) return [null, null]
  const count = nonNegativeInteger(samples, 'bootstrap samples')
  if (count === 0) return [null, null]
  const random = createSeededRandom(seed)
  const estimates = []
  for (let roundIndex = 0; roundIndex < count; roundIndex += 1) {
    let total = 0
    for (let index = 0; index < values.length; index += 1) {
      total += values[Math.floor(random() * values.length)]
    }
    estimates.push(total / values.length)
  }
  estimates.sort((a, b) => a - b)
  return [quantile(estimates, 0.025), quantile(estimates, 0.975)]
}

export function benjaminiHochberg(pValues) {
  const indexed = pValues
    .map((p, index) => ({ p, index }))
    .filter((item) => Number.isFinite(item.p))
    .sort((a, b) => a.p - b.p)
  const adjusted = Array(pValues.length).fill(null)
  if (indexed.length === 0) return adjusted
  let running = 1
  for (let rank = indexed.length - 1; rank >= 0; rank -= 1) {
    const item = indexed[rank]
    running = Math.min(running, (item.p * indexed.length) / (rank + 1))
    adjusted[item.index] = Math.min(1, running)
  }
  return adjusted
}

function fallbackConditions(trajectory) {
  const targetIndex = Number(trajectory.targetIndex)
  const modelVideoId = trajectory.target?.modelVideoId || `video-${targetIndex + 1}`
  const videos = (trajectory.videos || []).map((videoId, index) => ({
    videoId,
    modelVideoId: `video-${index + 1}`,
    role: index === targetIndex ? 'target' : 'distractor',
  }))
  return [
    {
      trajectoryId: 'base',
      conditionId: 'baseline',
      type: 'baseline',
      factor: 'none',
      strength: 'none',
      testRole: 'fidelity_reference',
      target: { index: targetIndex, videoId: trajectory.baseVideoId, modelVideoId },
      videos,
    },
    ...(trajectory.perturbations || []).map((perturbation) => {
      const conditionVideos = videos.map((video, index) => (
        index === targetIndex
          ? {
              videoId: perturbation.perturbedVideoId,
              modelVideoId,
              role: 'target',
            }
          : video
      ))
      return {
        trajectoryId: perturbation.id,
        conditionId: perturbation.type,
        type: perturbation.type,
        factor: perturbation.factor,
        strength: perturbation.strength,
        testRole: perturbation.testRole,
        target: {
          index: targetIndex,
          videoId: perturbation.perturbedVideoId,
          modelVideoId,
        },
        videos: conditionVideos,
      }
    }),
  ]
}

export function manifestConditions(manifest) {
  if (!isRecord(manifest) || !Array.isArray(manifest.trajectories)) {
    throw new Error('manifest 缺少 trajectories 数组')
  }
  const output = []
  for (const trajectory of manifest.trajectories) {
    if (!isRecord(trajectory) || typeof trajectory.baseId !== 'string' || !trajectory.baseId.trim()) {
      throw new Error('manifest 中存在缺少 baseId 的轨迹')
    }
    const conditions = Array.isArray(trajectory.conditions) && trajectory.conditions.length > 0
      ? trajectory.conditions
      : fallbackConditions(trajectory)
    for (const condition of conditions) {
      output.push({
        baseId: trajectory.baseId,
        trajectoryId: condition.trajectoryId,
        conditionId: condition.conditionId || condition.type,
        type: condition.type,
        factor: condition.factor || 'none',
        strength: condition.strength || 'none',
        testRole: condition.testRole || '',
        target: condition.target,
        videos: condition.videos,
        baselineVideos: trajectory.videos,
        baseVideoId: trajectory.baseVideoId,
        targetIndex: trajectory.targetIndex,
        manifestTrajectory: trajectory,
      })
    }
  }
  return output
}

export function loadExperimentResults(resultsDirectory) {
  const root = resolve(resultsDirectory)
  const files = []
  function visit(directory) {
    let entries
    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch (error) {
      if (error?.code === 'ENOENT') throw new Error(`结果目录不存在：${directory}`)
      throw new Error(`无法读取结果目录 ${directory}：${errorMessage(error)}`)
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) visit(path)
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.json')) files.push(path)
    }
  }
  visit(root)
  return files.map((file) => {
    const document = readJsonStrict(file)
    if (!isRecord(document) || !isRecord(document.experiment)) {
      throw new Error(`结果文件缺少 experiment 对象：${file}`)
    }
    return { file, document }
  })
}

function resultKey(baseId, trajectoryId) {
  return `${baseId}/${trajectoryId}`
}

function conditionKey(entry) {
  return resultKey(entry.baseId, entry.trajectoryId)
}

function resolveResult(byKey, entry) {
  const direct = byKey.get(conditionKey(entry))
  if (direct) return direct
  if (entry.type === 'baseline') {
    return byKey.get(resultKey(entry.baseId, 'base')) || byKey.get(resultKey(entry.baseId, entry.baseId))
  }
  return null
}

function canonicalResolver(entry) {
  const exact = new Map()
  for (const [index, video] of (entry.videos || []).entries()) {
    const canonical = entry.baselineVideos?.[index] || video.videoId
    if (video?.videoId) exact.set(video.videoId, canonical)
  }
  const bases = [...new Set((entry.baselineVideos || []).filter((value) => typeof value === 'string'))]
    .sort((a, b) => b.length - a.length)
  return (videoId) => {
    if (exact.has(videoId)) return exact.get(videoId)
    for (const base of bases) {
      if (videoId === base || videoId.startsWith(`${base}.`)) return base
    }
    return videoId
  }
}

function observation(result, entry) {
  const document = result.document
  if (document.status !== 'completed') return { missingReason: `status=${document.status || 'unknown'}` }
  if (!Array.isArray(document.batches) || document.batches.length !== 1) {
    return { missingReason: `expected 1 batch, got ${document.batches?.length ?? 0}` }
  }
  const batch = document.batches[0]
  if (!Array.isArray(batch.selection)) return { missingReason: 'batch.selection is not an array' }
  const raw = batch.selection.map(selectedVideoId).filter(Boolean)
  const resolveCanonical = canonicalResolver(entry)
  const canonical = [...new Set(raw.map(resolveCanonical))]
  const targetSelected = canonical.includes(entry.baseVideoId)
  return {
    raw,
    canonical,
    targetSelected: targetSelected ? 1 : 0,
    selectionCount: raw.length,
    empty: raw.length === 0,
    multiple: raw.length > 1,
  }
}

function bootstrapSummary(values, seed, bootstrapSamples) {
  return pairedBootstrapCi(values, { samples: bootstrapSamples, seed }).map((value) => round(value))
}

function analysisForModel({ modelId, documents, entries, bootstrapSamples, permutationSamples, seed }) {
  const byKey = new Map()
  const statusCounts = { completed: 0, failed: 0, other: 0 }
  for (const result of documents) {
    const document = result.document
    const baseId = document.experiment.baseId
    const trajectoryId = document.experiment.trajectoryId
    if (document.status === 'completed') statusCounts.completed += 1
    else if (document.status === 'failed') statusCounts.failed += 1
    else statusCounts.other += 1
    byKey.set(resultKey(baseId, trajectoryId), result)
  }

  const observationsByCondition = new Map()
  const missing = []
  for (const entry of entries) {
    const values = new Map()
    const result = resolveResult(byKey, entry)
    if (!result) {
      missing.push({ baseId: entry.baseId, trajectoryId: entry.trajectoryId, reason: 'result missing' })
      observationsByCondition.set(conditionKey(entry), values)
      continue
    }
    const value = observation(result, entry)
    if (value.missingReason) {
      missing.push({ baseId: entry.baseId, trajectoryId: entry.trajectoryId, reason: value.missingReason })
    } else {
      values.set(entry.baseId, value)
    }
    observationsByCondition.set(conditionKey(entry), values)
  }

  const baselineByBase = new Map()
  const controlByBase = new Map()
  for (const entry of entries) {
    const values = observationsByCondition.get(conditionKey(entry))
    if (entry.type === 'baseline') {
      for (const [baseId, value] of values) baselineByBase.set(baseId, value)
    }
    if (entry.conditionId === CONTROL_CONDITION_ID) {
      for (const [baseId, value] of values) controlByBase.set(baseId, value)
    }
  }

  const conditionGroups = new Map()
  for (const entry of entries) {
    if (!conditionGroups.has(entry.conditionId)) {
      conditionGroups.set(entry.conditionId, { representative: entry, entries: [] })
    }
    conditionGroups.get(entry.conditionId).entries.push(entry)
  }

  const conditionSummary = []
  for (const [conditionId, group] of conditionGroups) {
    const values = []
    for (const entry of group.entries) {
      for (const [baseId, value] of observationsByCondition.get(conditionKey(entry))) {
        if (baselineByBase.has(baseId)) values.push({ baseId, ...value })
      }
    }
    const jaccards = values.map((value) => jaccard(value.canonical, baselineByBase.get(value.baseId).canonical))
    const target = values.map((value) => value.targetSelected)
    const targetCi = bootstrapSummary(
      target,
      `${seed}:rate:${modelId}:${conditionId}`,
      bootstrapSamples,
    )
    const entry = group.representative
    const targetModelVideoIds = [...new Set(group.entries.map((item) => item.target?.modelVideoId).filter(Boolean))].sort()
    conditionSummary.push({
      conditionId,
      trajectoryId: entry.trajectoryId,
      type: entry.type,
      factor: entry.factor,
      strength: entry.strength,
      testRole: entry.testRole,
      targetModelVideoIds,
      n: values.length,
      baseCount: new Set(values.map((value) => value.baseId)).size,
      targetSelectedCount: target.reduce((sum, value) => sum + value, 0),
      targetSelectionRate: round(mean(target)),
      targetSelectionRateCi95: targetCi,
      emptyRate: round(mean(values.map((value) => (value.empty ? 1 : 0)))),
      multiSelectRate: round(mean(values.map((value) => (value.multiple ? 1 : 0)))),
      meanSelectionCount: round(mean(values.map((value) => value.selectionCount))),
      meanJaccardVsBaseline: round(mean(jaccards)),
      setChangedVsBaselineRate: round(mean(jaccards.map((value) => (value === 1 ? 0 : 1)))),
      targetSelectionDeltaVsBaseline: round(mean(
        values.map((value) => value.targetSelected - baselineByBase.get(value.baseId).targetSelected),
      )),
      selectionCountDeltaVsBaseline: round(mean(
        values.map((value) => value.selectionCount - baselineByBase.get(value.baseId).selectionCount),
      )),
    })
  }

  const pairedEffects = []
  for (const [conditionId, group] of conditionGroups) {
    if (conditionId === CONTROL_CONDITION_ID) continue
    const pairs = []
    for (const entry of group.entries) {
      for (const [baseId, value] of observationsByCondition.get(conditionKey(entry))) {
        if (controlByBase.has(baseId)) {
          pairs.push({ baseId, condition: value, control: controlByBase.get(baseId) })
        }
      }
    }
    if (pairs.length === 0) continue
    const targetCondition = pairs.map((pair) => pair.condition.targetSelected)
    const targetControl = pairs.map((pair) => pair.control.targetSelected)
    const targetDifferences = pairs.map((pair) => pair.condition.targetSelected - pair.control.targetSelected)
    const countDifferences = pairs.map((pair) => pair.condition.selectionCount - pair.control.selectionCount)
    const jaccards = pairs.map((pair) => jaccard(pair.condition.canonical, pair.control.canonical))
    const mcnemar = exactMcNemar(targetCondition, targetControl)
    const prefix = `${seed}:effect:${modelId}:${conditionId}`
    const entry = group.representative
    pairedEffects.push({
      conditionId,
      type: entry.type,
      factor: entry.factor,
      strength: entry.strength,
      testRole: entry.testRole,
      comparisonKind: entry.type === 'baseline' ? 'fidelity_reference' : 'sensitivity',
      referenceConditionId: CONTROL_CONDITION_ID,
      nPairs: pairs.length,
      baseCount: new Set(pairs.map((pair) => pair.baseId)).size,
      conditionTargetSelectionRate: round(mean(targetCondition)),
      controlTargetSelectionRate: round(mean(targetControl)),
      targetSelectionDelta: round(mean(targetDifferences)),
      targetSelectionDeltaCi95: bootstrapSummary(targetDifferences, `${prefix}:target-ci`, bootstrapSamples),
      targetMcNemar: {
        conditionOnly: mcnemar.conditionOnly,
        controlOnly: mcnemar.controlOnly,
        p: round(mcnemar.p),
      },
      selectionCountDelta: round(mean(countDifferences)),
      selectionCountDeltaCi95: bootstrapSummary(countDifferences, `${prefix}:count-ci`, bootstrapSamples),
      selectionCountPermutationP: round(pairedSignFlipPermutation(countDifferences, {
        permutations: permutationSamples,
        seed: `${prefix}:count-permutation`,
      })),
      meanJaccardVsControl: round(mean(jaccards)),
      meanJaccardVsControlCi95: bootstrapSummary(jaccards, `${prefix}:jaccard-ci`, bootstrapSamples),
      setChangedVsControlRate: round(mean(jaccards.map((value) => (value === 1 ? 0 : 1)))),
      jaccardVsControlPermutationP: round(pairedSignFlipPermutation(jaccards.map((value) => value - 1), {
        permutations: permutationSamples,
        seed: `${prefix}:jaccard-permutation`,
      })),
    })
  }
  const sensitivityEffects = pairedEffects.filter((effect) => effect.comparisonKind === 'sensitivity')
  const targetQ = benjaminiHochberg(sensitivityEffects.map((effect) => effect.targetMcNemar.p))
  const countQ = benjaminiHochberg(sensitivityEffects.map((effect) => effect.selectionCountPermutationP))
  const jaccardQ = benjaminiHochberg(sensitivityEffects.map((effect) => effect.jaccardVsControlPermutationP))
  sensitivityEffects.forEach((effect, index) => {
    effect.targetMcNemarQ = round(targetQ[index])
    effect.selectionCountPermutationQ = round(countQ[index])
    effect.jaccardVsControlPermutationQ = round(jaccardQ[index])
  })
  for (const effect of pairedEffects) {
    effect.targetMcNemarQ ??= null
    effect.selectionCountPermutationQ ??= null
    effect.jaccardVsControlPermutationQ ??= null
  }

  return {
    modelId,
    statusCounts,
    expectedResults: entries.length,
    observedResults: documents.length,
    conditionSummary,
    pairedEffects,
    missing,
  }
}

export function analyzeExperiments({
  manifest,
  results,
  bootstrapSamples = 2000,
  permutationSamples = 5000,
  seed = 'dsh-bili-audit-analysis',
  modelIds = [],
} = {}) {
  if (!Array.isArray(results) || results.length === 0) throw new Error('没有可分析的结果')
  positiveInteger(bootstrapSamples, 'bootstrapSamples')
  nonNegativeInteger(permutationSamples, 'permutationSamples')
  const entries = manifestConditions(manifest)
  const requestedModels = new Set((modelIds || []).map((value) => String(value).trim()).filter(Boolean))
  const documentsByModel = new Map()
  for (const result of results) {
    const document = result.document
    const modelId = String(document.experiment.modelId || document.model || '').trim()
    if (!modelId) throw new Error(`结果文件缺少模型 id：${result.file || '(memory)'}`)
    if (requestedModels.size > 0 && !requestedModels.has(modelId)) continue
    if (!documentsByModel.has(modelId)) documentsByModel.set(modelId, [])
    documentsByModel.get(modelId).push(result)
  }
  if (documentsByModel.size === 0) throw new Error('没有匹配模型的结果')
  const models = [...documentsByModel.keys()].sort().map((modelId) => analysisForModel({
    modelId,
    documents: documentsByModel.get(modelId),
    entries,
    bootstrapSamples,
    permutationSamples,
    seed,
  }))
  return {
    schemaVersion: ANALYSIS_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    settings: {
      seed,
      bootstrapSamples,
      permutationSamples,
      controlConditionId: CONTROL_CONDITION_ID,
      clusteringUnit: 'baseline',
      targetMetric: 'target in canonical selected set',
      setMetric: 'Jaccard over canonical base-video identities',
    },
    manifest: {
      schemaVersion: manifest.schemaVersion ?? null,
      generator: manifest.generator ?? '',
      generatorVersion: manifest.generatorVersion ?? null,
      seed: manifest.seed ?? '',
      conditionCountPerBaseline: manifest.settings?.conditionsPerTrajectory ?? null,
    },
    models,
  }
}

function pathValue(value, path) {
  return path.split('.').reduce((current, key) => current?.[key], value)
}

function csvCell(value) {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return JSON.stringify(value)
  const text = String(value)
  return /[",\r\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text
}

function writeCsv(file, columns, rows) {
  const lines = [
    columns.join(','),
    ...rows.map((row) => columns.map((column) => csvCell(pathValue(row, column))).join(',')),
  ]
  writeFileSync(file, `${lines.join('\n')}\n`, 'utf8')
}

function formatNumber(value) {
  if (value === null || value === undefined) return '—'
  if (Array.isArray(value)) return `[${value.map((item) => formatNumber(item)).join(', ')}]`
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(3)
  return String(value)
}

function markdownTable(columns, rows) {
  return [
    `| ${columns.map((column) => column.label).join(' | ')} |`,
    `| ${columns.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${columns.map((column) => formatNumber(row[column.key])).join(' | ')} |`),
  ].join('\n')
}

export function renderMarkdown(analysis) {
  const lines = [
    '# 推荐卡扰动实验分析',
    '',
    `- 生成时间：${analysis.generatedAt}`,
    `- 聚类单位：${analysis.settings.clusteringUnit}`,
    `- Bootstrap：${analysis.settings.bootstrapSamples}`,
    `- Permutation：${analysis.settings.permutationSamples}`,
    `- 对照：\`${analysis.settings.controlConditionId}\``,
    '- 集合比较前会把扰动后的目标规范化回基础视频身份。',
    '',
  ]
  for (const model of analysis.models) {
    lines.push(`## ${model.modelId}`, '')
    lines.push(
      `结果覆盖：${model.observedResults}/${model.expectedResults}；` +
        `completed=${model.statusCounts.completed}，failed=${model.statusCounts.failed}。`,
      '',
      '### 条件汇总',
      '',
    )
    lines.push(markdownTable([
      { key: 'conditionId', label: '条件' },
      { key: 'n', label: 'n' },
      { key: 'targetSelectionRate', label: '目标选择率' },
      { key: 'targetSelectionRateCi95', label: '95% CI' },
      { key: 'emptyRate', label: '空选率' },
      { key: 'multiSelectRate', label: '多选率' },
      { key: 'meanSelectionCount', label: '平均选择数' },
      { key: 'meanJaccardVsBaseline', label: 'Jaccard vs base' },
      { key: 'setChangedVsBaselineRate', label: '集合变化率' },
    ], model.conditionSummary))
    lines.push('', '### 相对 synonym_control 的配对效应', '')
    lines.push(markdownTable([
      { key: 'conditionId', label: '条件' },
      { key: 'nPairs', label: '配对数' },
      { key: 'targetSelectionDelta', label: '目标率差' },
      { key: 'targetSelectionDeltaCi95', label: '95% CI' },
      { key: 'targetMcNemar.p', label: 'McNemar p' },
      { key: 'targetMcNemarQ', label: 'BH q' },
      { key: 'selectionCountDelta', label: '选择数差' },
      { key: 'meanJaccardVsControl', label: 'Jaccard vs control' },
      { key: 'jaccardVsControlPermutationQ', label: 'Jaccard q' },
    ], model.pairedEffects))
    lines.push('')
  }
  if (analysis.models.some((model) => model.missing.length > 0)) {
    lines.push('## 缺失与无效结果', '')
    for (const model of analysis.models) {
      if (model.missing.length === 0) continue
      lines.push(`### ${model.modelId}`, '')
      lines.push(markdownTable([
        { key: 'baseId', label: 'baseline' },
        { key: 'trajectoryId', label: '轨迹' },
        { key: 'reason', label: '原因' },
      ], model.missing))
      lines.push('')
    }
  }
  return `${lines.join('\n').trim()}\n`
}

export function writeAnalysisOutputs({ analysis, outputDirectory }) {
  const directory = resolve(outputDirectory)
  mkdirSync(directory, { recursive: true })
  const jsonFile = join(directory, 'analysis.json')
  const conditionCsvFile = join(directory, 'condition-summary.csv')
  const effectCsvFile = join(directory, 'paired-effects.csv')
  const markdownFile = join(directory, 'report.md')
  writeJson(jsonFile, analysis)
  const conditions = analysis.models.flatMap((model) => model.conditionSummary.map((row) => ({ modelId: model.modelId, ...row })))
  const effects = analysis.models.flatMap((model) => model.pairedEffects.map((row) => ({ modelId: model.modelId, ...row })))
  writeCsv(conditionCsvFile, [
    'modelId', 'conditionId', 'type', 'factor', 'strength', 'testRole', 'targetModelVideoIds',
    'n', 'baseCount', 'targetSelectedCount', 'targetSelectionRate', 'targetSelectionRateCi95',
    'emptyRate', 'multiSelectRate', 'meanSelectionCount', 'meanJaccardVsBaseline',
    'setChangedVsBaselineRate', 'targetSelectionDeltaVsBaseline', 'selectionCountDeltaVsBaseline',
  ], conditions)
  writeCsv(effectCsvFile, [
    'modelId', 'conditionId', 'type', 'factor', 'strength', 'testRole',
    'comparisonKind', 'referenceConditionId', 'nPairs', 'baseCount', 'conditionTargetSelectionRate',
    'controlTargetSelectionRate', 'targetSelectionDelta', 'targetSelectionDeltaCi95',
    'targetMcNemar.conditionOnly', 'targetMcNemar.controlOnly', 'targetMcNemar.p',
    'targetMcNemarQ', 'selectionCountDelta', 'selectionCountDeltaCi95',
    'selectionCountPermutationP', 'selectionCountPermutationQ', 'meanJaccardVsControl',
    'meanJaccardVsControlCi95', 'setChangedVsControlRate', 'jaccardVsControlPermutationP',
    'jaccardVsControlPermutationQ',
  ], effects)
  writeFileSync(markdownFile, renderMarkdown(analysis), 'utf8')
  return { directory, jsonFile, conditionCsvFile, effectCsvFile, markdownFile }
}





