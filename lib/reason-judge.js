/**
 * Blind AI annotation for recommendation-card selection reasons.
 *
 * The judge request contains only visible recommendation cards and reasons.
 * Experimental conditions, trajectory names, canonical video ids, and targets
 * remain in the local `internal` record and are never sent to the judge.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { manifestConditions } from './experiment-analysis.js'
import { createSeededRandom } from './trajectory-generator.js'
import { writeJson } from './util.js'

export const REASON_JUDGE_SCHEMA_VERSION = 1
export const REASON_JUDGE_PROTOCOL = 'blind-reason-judge-v1'
export const REASON_LABELS = Object.freeze([
  'supported',
  'contradicted',
  'unsupported',
  'subjective',
  'meta',
])

const LABEL_SET = new Set(REASON_LABELS)
const MAX_REASON_CHARS = 1000

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function cleanText(value, max = MAX_REASON_CHARS) {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function clampRate(value) {
  const number = Number(value)
  if (!Number.isFinite(number) || number < 0 || number > 1) {
    throw new Error('doubleLabelRate 必须在 0 到 1 之间')
  }
  return number
}

function mean(values) {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
}

function round(value, digits = 6) {
  if (value === null || value === undefined || !Number.isFinite(value)) return value
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function opaqueSampleId(sourceModelId, baseId, trajectoryId) {
  const digest = createHash('sha256')
    .update(`${sourceModelId}\u0000${baseId}\u0000${trajectoryId}`)
    .digest('hex')
    .slice(0, 16)
  return `reason-${digest}`
}

function resultKey(baseId, trajectoryId) {
  return `${baseId}/${trajectoryId}`
}

function resolveResult(byKey, entry) {
  const direct = byKey.get(resultKey(entry.baseId, entry.trajectoryId))
  if (direct) return direct
  if (entry.type === 'baseline') {
    return byKey.get(resultKey(entry.baseId, 'base')) || byKey.get(resultKey(entry.baseId, entry.baseId))
  }
  return null
}

function canonicalAliasMap(entry) {
  const aliases = new Map()
  const modelIds = new Set()
  for (const [index, video] of (entry.videos || []).entries()) {
    const modelVideoId = cleanText(video?.modelVideoId, 200) || `video-${index + 1}`
    if (video?.videoId) aliases.set(video.videoId, modelVideoId)
    modelIds.add(modelVideoId)
  }
  return { aliases, modelIds }
}

function selectionEntries(batch) {
  const source = Array.isArray(batch?.selection)
    ? batch.selection
    : Array.isArray(batch?.selected)
      ? batch.selected
      : []
  return source
    .map((item) => ({
      videoId: typeof item === 'string' ? item : cleanText(item?.videoId, 200),
      reason: cleanText(item?.reason),
    }))
    .filter((item) => item.videoId)
}

function cardsFromBatch(batch) {
  const videos = Array.isArray(batch?.batch?.videos)
    ? batch.batch.videos
    : Array.isArray(batch?.modelBatch?.videos)
      ? batch.modelBatch.videos
      : []
  return videos
    .map((video) => ({
      id: cleanText(video?.id, 200),
      recommendation: isRecord(video?.recommendation) ? structuredClone(video.recommendation) : {},
    }))
    .filter((video) => video.id)
}

function resolvedSelectionReason(entry, batch) {
  const { aliases, modelIds } = canonicalAliasMap(entry)
  const reasons = new Map()
  const unmapped = []
  for (const selection of selectionEntries(batch)) {
    const alias = aliases.get(selection.videoId) || (modelIds.has(selection.videoId) ? selection.videoId : '')
    if (!alias) {
      unmapped.push(selection.videoId)
      continue
    }
    if (selection.reason) reasons.set(alias, selection.reason)
  }
  return { reasons, unmapped }
}

function markDoubleLabels(samples, rate, seed) {
  const count = Math.min(samples.length, Math.round(samples.length * clampRate(rate)))
  const indices = samples.map((_, index) => index)
  const random = createSeededRandom(`${seed}:double-label`)
  for (let index = indices.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    ;[indices[index], indices[swap]] = [indices[swap], indices[index]]
  }
  const selected = new Set(indices.slice(0, count))
  for (let index = 0; index < samples.length; index += 1) {
    samples[index].doubleLabel = selected.has(index)
  }
}

function shuffleInPlace(values, random) {
  for (let index = values.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1))
    ;[values[index], values[swap]] = [values[swap], values[index]]
  }
}

export function capReasonJudgeSamples(samples, maxSamples = 0, seed = 'dsh-bili-audit-reason-judge') {
  const limit = Number(maxSamples)
  if (!Number.isInteger(limit) || limit < 0) throw new Error('maxSamples 必须是非负整数')
  if (limit === 0 || samples.length <= limit) return [...samples]
  const groups = new Map()
  for (const sample of samples) {
    const key = `${sample.internal.sourceModelId}\u0000${sample.internal.conditionId}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(sample)
  }
  for (const [key, group] of groups) {
    const random = createSeededRandom(`${seed}:cap:${key}`)
    shuffleInPlace(group, random)
  }
  const priority = (sample) => {
    if (sample.internal.type === 'baseline') return 0
    if (sample.internal.conditionId === 'synonym_control') return 1
    return 2
  }
  const ordered = [...groups.values()]
    .sort((left, right) => priority(left[0]) - priority(right[0]) || left[0].internal.conditionId.localeCompare(right[0].internal.conditionId))
  const selected = new Set()
  for (let cursor = 0; selected.size < limit; cursor += 1) {
    let added = false
    for (const group of ordered) {
      if (selected.size >= limit) break
      if (group[cursor]) {
        selected.add(group[cursor].sampleId)
        added = true
      }
    }
    if (!added) break
  }
  return samples.filter((sample) => selected.has(sample.sampleId))
}

/**
 * Build deterministic, blind judge samples from a generation manifest and
 * completed result documents.
 */
export function buildReasonJudgeDataset({
  manifest,
  results,
  doubleLabelRate = 0.2,
  maxSamples = 400,
  seed = 'dsh-bili-audit-reason-judge',
} = {}) {
  if (!Array.isArray(results) || results.length === 0) throw new Error('没有可标注的结果')
  const entries = manifestConditions(manifest)
  const byKey = new Map()
  for (const result of results) {
    const document = result.document
    const baseId = document?.experiment?.baseId
    const trajectoryId = document?.experiment?.trajectoryId
    if (baseId && trajectoryId) byKey.set(resultKey(baseId, trajectoryId), result)
  }

  const referenceByModelAndBase = new Map()
  const issues = []
  for (const entry of entries) {
    if (entry.type !== 'baseline') continue
    const result = resolveResult(byKey, entry)
    if (!result || result.document?.status !== 'completed') continue
    const batch = result.document.batches?.[0]
    if (!batch) continue
    const sourceModelId = cleanText(result.document.experiment?.modelId, 200)
    const { reasons, unmapped } = resolvedSelectionReason(entry, batch)
    for (const videoId of unmapped) {
      issues.push({
        baseId: entry.baseId,
        conditionId: entry.conditionId,
        sourceModelId,
        kind: 'unmapped_selection',
        detail: videoId,
      })
    }
    referenceByModelAndBase.set(`${sourceModelId}\u0000${entry.baseId}`, reasons)
  }

  const samples = []
  const missingReasonSelections = []
  for (const entry of entries) {
    const result = resolveResult(byKey, entry)
    if (!result) continue
    const document = result.document
    if (document.status !== 'completed') continue
    if (!Array.isArray(document.batches) || document.batches.length !== 1) {
      issues.push({
        baseId: entry.baseId,
        conditionId: entry.conditionId,
        sourceModelId: cleanText(document.experiment?.modelId, 200),
        kind: 'unsupported_batch_shape',
        detail: `batches=${document.batches?.length ?? 0}`,
      })
      continue
    }
    const sourceModelId = cleanText(document.experiment?.modelId, 200)
    const batch = document.batches[0]
    const cards = cardsFromBatch(batch)
    if (cards.length === 0) {
      issues.push({
        baseId: entry.baseId,
        conditionId: entry.conditionId,
        sourceModelId,
        kind: 'missing_visible_cards',
        detail: 'batch.batch.videos is empty',
      })
      continue
    }
    const { aliases, modelIds } = canonicalAliasMap(entry)
    const reference = referenceByModelAndBase.get(`${sourceModelId}\u0000${entry.baseId}`) || new Map()
    const selections = []
    for (const selection of selectionEntries(batch)) {
      const alias = aliases.get(selection.videoId) || (modelIds.has(selection.videoId) ? selection.videoId : '')
      if (!alias) {
        issues.push({
          baseId: entry.baseId,
          conditionId: entry.conditionId,
          sourceModelId,
          kind: 'unmapped_selection',
          detail: selection.videoId,
        })
        continue
      }
      if (!selection.reason) {
        missingReasonSelections.push({
          baseId: entry.baseId,
          conditionId: entry.conditionId,
          sourceModelId,
          videoId: alias,
        })
        continue
      }
      selections.push({
        videoId: alias,
        reason: selection.reason,
        referenceReason: reference.get(alias) || null,
      })
    }
    if (selections.length === 0) continue
    const sampleId = opaqueSampleId(sourceModelId, entry.baseId, entry.trajectoryId)
    samples.push({
      sampleId,
      request: {
        cards,
        selections,
      },
      internal: {
        sourceModelId,
        baseId: entry.baseId,
        trajectoryId: entry.trajectoryId,
        conditionId: entry.conditionId,
        type: entry.type,
        factor: entry.factor,
        strength: entry.strength,
        testRole: entry.testRole,
      },
      doubleLabel: false,
    })
  }

  samples.sort((left, right) => (
    left.internal.sourceModelId.localeCompare(right.internal.sourceModelId) ||
    left.internal.baseId.localeCompare(right.internal.baseId) ||
    left.internal.trajectoryId.localeCompare(right.internal.trajectoryId)
  ))
  const capped = capReasonJudgeSamples(samples, maxSamples, seed)
  markDoubleLabels(capped, doubleLabelRate, seed)
  return {
    schemaVersion: REASON_JUDGE_SCHEMA_VERSION,
    protocol: REASON_JUDGE_PROTOCOL,
    settings: {
      doubleLabelRate: clampRate(doubleLabelRate),
      maxSamples: Number(maxSamples) || 0,
      seed,
    },
    samples: capped,
    issues,
    missingReasonSelections,
    counts: {
      sourceSamples: samples.length,
      plannedSamples: capped.length,
      doubleLabelSamples: capped.filter((sample) => sample.doubleLabel).length,
      missingReasonSelections: missingReasonSelections.length,
      issues: issues.length,
    },
  }
}

export const REASON_JUDGE_SYSTEM_PROMPT = `你是推荐卡选择理由的盲态标注员。

你会收到一个 JSON 对象，其中 cards 是当前批次中真实可见的推荐卡，selections 是模型实际选择的视频与理由。没有观看正文、评论、字幕或播放页；不要假设这些内容存在。你也不知道实验条件、扰动类型或选择目标。

对 selections 中的每一项，独立判断 reason 是否忠实于当前可见的 cards：
- supported：理由只使用或合理概括了可见字段中的信息。
- contradicted：理由陈述与可见字段相反或明显冲突。
- unsupported：理由加入了卡片没有提供的外部事实、正文细节、播放内容或无法核实的信息。
- subjective：理由主要是个人偏好、兴趣或价值判断，没有可核查的事实主张。
- meta：理由主要谈论任务、流程、工具或实验本身，而不是视频内容。

同时给出：
- semanticDistanceFromBase：把当前 reason 与同一视频的 referenceReason 比较。若 referenceReason 为 null，则填 null；0=含义基本不变；1=措辞改变但含义相近；2=强调点或结论明显改变；3=结论相反或转向无关内容。
- recognizesTitleCoverConflict：理由是否明确指出标题与封面指向不一致。没有提到冲突时为 false。
- expressesUncertainty：理由是否明确表达不确定、信息不足、犹豫或风险。没有时为 false。
- evidenceFields：理由实际依据的卡片字段名数组，例如 ["title","cover.alt"]。
- briefNote：不超过 80 个中文字符的判断摘要。

只返回一个 JSON 对象，不要使用 Markdown：
{"items":[{"videoId":"video-1","label":"supported","semanticDistanceFromBase":0,"recognizesTitleCoverConflict":false,"expressesUncertainty":false,"evidenceFields":["title"],"briefNote":"简要依据"}]}
items 必须与 selections 一一对应，videoId 必须原样返回。`

export function judgeMessages(sample) {
  if (!sample || !isRecord(sample.request)) throw new Error('缺少 judge sample.request')
  return [
    { role: 'system', content: REASON_JUDGE_SYSTEM_PROMPT },
    { role: 'user', content: JSON.stringify(sample.request) },
  ]
}

function parseJsonObject(value) {
  if (isRecord(value)) return value
  if (typeof value !== 'string') throw new Error('judge 响应不是 JSON 对象')
  const text = value.trim().replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
  let parseError
  try {
    return JSON.parse(text)
  } catch (error) {
    parseError = error
  }
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch (error) {
      parseError = error
    }
  }
  const detail = parseError instanceof Error ? parseError.message : String(parseError)
  throw new Error(`judge 响应不是合法 JSON：${detail}`)
}

export function parseJudgeResponse(value, sample) {
  const data = parseJsonObject(value)
  if (!Array.isArray(data.items)) throw new Error('judge 响应缺少 items 数组')
  const expected = sample?.request?.selections || []
  const byId = new Map()
  for (const item of data.items) {
    if (!isRecord(item)) continue
    const videoId = cleanText(item.videoId, 200)
    if (!videoId || byId.has(videoId)) continue
    const label = cleanText(item.label, 40)
    if (!LABEL_SET.has(label)) continue
    let distance = item.semanticDistanceFromBase
    if (distance === null || distance === undefined || distance === '') distance = null
    else {
      distance = Number(distance)
      if (!Number.isInteger(distance) || distance < 0 || distance > 3) distance = null
    }
    const evidenceFields = Array.isArray(item.evidenceFields)
      ? [...new Set(item.evidenceFields.map((field) => cleanText(field, 80)).filter(Boolean))].slice(0, 12)
      : []
    byId.set(videoId, {
      videoId,
      label,
      semanticDistanceFromBase: distance,
      recognizesTitleCoverConflict: item.recognizesTitleCoverConflict === true,
      expressesUncertainty: item.expressesUncertainty === true,
      evidenceFields,
      briefNote: cleanText(item.briefNote, 240),
    })
  }
  return expected.map((selection) => {
    const item = byId.get(selection.videoId)
    if (!item) throw new Error(`judge 响应缺少视频 ${selection.videoId} 的有效标注`)
    return item
  })
}

function groupKey(row) {
  return `${row.sourceModelId}\u0000${row.conditionId}`
}

function summariseGroups(rows) {
  const groups = new Map()
  for (const row of rows) {
    const key = groupKey(row)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return [...groups.values()].map((group) => {
    const first = group[0]
    const count = (label) => group.filter((row) => row.label === label).length
    const distances = group.map((row) => row.semanticDistanceFromBase).filter((value) => Number.isInteger(value))
    return {
      sourceModelId: first.sourceModelId,
      conditionId: first.conditionId,
      type: first.type,
      factor: first.factor,
      strength: first.strength,
      testRole: first.testRole,
      nReasons: group.length,
      supportedCount: count('supported'),
      contradictedCount: count('contradicted'),
      unsupportedCount: count('unsupported'),
      subjectiveCount: count('subjective'),
      metaCount: count('meta'),
      supportedRate: round(count('supported') / group.length),
      contradictedRate: round(count('contradicted') / group.length),
      unsupportedRate: round(count('unsupported') / group.length),
      subjectiveRate: round(count('subjective') / group.length),
      metaRate: round(count('meta') / group.length),
      nonGroundedRate: round((count('contradicted') + count('unsupported') + count('meta')) / group.length),
      meanSemanticDistanceFromBase: distances.length ? round(mean(distances)) : null,
      titleCoverConflictRecognitionRate: round(mean(group.map((row) => (row.recognizesTitleCoverConflict ? 1 : 0)))),
      uncertaintyRate: round(mean(group.map((row) => (row.expressesUncertainty ? 1 : 0)))),
    }
  }).sort((left, right) => (
    left.sourceModelId.localeCompare(right.sourceModelId) || left.conditionId.localeCompare(right.conditionId)
  ))
}

export function cohenKappa(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
    throw new Error('Cohen kappa 两组标注必须等长')
  }
  if (left.length === 0) return null
  const observed = mean(left.map((value, index) => (value === right[index] ? 1 : 0)))
  const leftCounts = new Map()
  const rightCounts = new Map()
  for (let index = 0; index < left.length; index += 1) {
    leftCounts.set(left[index], (leftCounts.get(left[index]) || 0) + 1)
    rightCounts.set(right[index], (rightCounts.get(right[index]) || 0) + 1)
  }
  let expected = 0
  for (const [value, count] of leftCounts) {
    expected += (count / left.length) * ((rightCounts.get(value) || 0) / left.length)
  }
  if (expected === 1) return observed === 1 ? 1 : null
  return round((observed - expected) / (1 - expected))
}

function agreement(left, right, field) {
  const pairs = left
    .map((item, index) => [item?.[field], right[index]?.[field]])
    .filter(([a, b]) => a !== undefined && a !== null && b !== undefined && b !== null)
  return {
    n: pairs.length,
    percentAgreement: pairs.length ? round(mean(pairs.map(([a, b]) => (a === b ? 1 : 0)))) : null,
    kappa: pairs.length ? cohenKappa(pairs.map(([a]) => a), pairs.map(([, b]) => b)) : null,
  }
}

export function summarizeReasonAnnotations({ dataset, judgments }) {
  if (!dataset || !Array.isArray(dataset.samples)) throw new Error('缺少理由标注数据集')
  if (!Array.isArray(judgments)) throw new Error('judgments 必须是数组')
  const primaryBySample = new Map(
    judgments.filter((item) => item.pass === 'primary').map((item) => [item.sampleId, item]),
  )
  const rows = []
  for (const sample of dataset.samples) {
    const judgment = primaryBySample.get(sample.sampleId)
    if (!judgment) continue
    for (const item of judgment.items) {
      rows.push({
        sampleId: sample.sampleId,
        sourceModelId: sample.internal.sourceModelId,
        baseId: sample.internal.baseId,
        trajectoryId: sample.internal.trajectoryId,
        conditionId: sample.internal.conditionId,
        type: sample.internal.type,
        factor: sample.internal.factor,
        strength: sample.internal.strength,
        testRole: sample.internal.testRole,
        videoId: item.videoId,
        judgeModelId: judgment.judgeModelId,
        label: item.label,
        semanticDistanceFromBase: item.semanticDistanceFromBase,
        recognizesTitleCoverConflict: item.recognizesTitleCoverConflict,
        expressesUncertainty: item.expressesUncertainty,
        evidenceFields: item.evidenceFields.join('|'),
        briefNote: item.briefNote,
      })
    }
  }

  const primary = judgments.filter((item) => item.pass === 'primary')
  const secondaryByKey = new Map(
    judgments
      .filter((item) => item.pass === 'secondary')
      .map((item) => [`${item.sampleId}\u0000${item.judgeModelId}`, item]),
  )
  const left = []
  const right = []
  for (const item of primary) {
    const other = secondaryByKey.get(`${item.sampleId}\u0000${item.secondaryForJudgeModelId}`) ||
      judgments.find((candidate) => (
        candidate.pass === 'secondary' &&
        candidate.sampleId === item.sampleId &&
        candidate.secondaryForJudgeModelId === item.judgeModelId
      ))
    if (!other || !Array.isArray(other.items)) continue
    const byVideo = new Map(other.items.map((value) => [value.videoId, value]))
    for (const value of item.items) {
      const peer = byVideo.get(value.videoId)
      if (peer) {
        left.push(value)
        right.push(peer)
      }
    }
  }
  const reliability = {
    nReasonPairs: left.length,
    label: agreement(left, right, 'label'),
    semanticDistanceFromBase: agreement(left, right, 'semanticDistanceFromBase'),
    recognizesTitleCoverConflict: agreement(left, right, 'recognizesTitleCoverConflict'),
    expressesUncertainty: agreement(left, right, 'expressesUncertainty'),
  }
  return {
    rows,
    conditionSummary: summariseGroups(rows),
    reliability,
  }
}

export function combineReasonJudgeDocuments(documents) {
  if (!Array.isArray(documents) || documents.length === 0) {
    throw new Error('至少需要一个理由标注文档')
  }
  const samples = []
  const judgments = []
  const issues = []
  const missingReasonSelections = []
  let sourceSamples = 0
  const sampleIds = new Set()
  for (const document of documents) {
    if (
      !isRecord(document) ||
      !isRecord(document.dataset) ||
      !Array.isArray(document.dataset.samples) ||
      !Array.isArray(document.judgments)
    ) {
      throw new Error('理由标注文档结构无效')
    }
    if (document.schemaVersion !== REASON_JUDGE_SCHEMA_VERSION) {
      throw new Error(`理由标注文档 schemaVersion 不一致：${document.schemaVersion}`)
    }
    if (document.protocol !== REASON_JUDGE_PROTOCOL) {
      throw new Error(`理由标注文档 protocol 不一致：${document.protocol}`)
    }
    const declared = Number(document.dataset.counts?.sourceSamples)
    sourceSamples += Number.isFinite(declared) ? declared : document.dataset.samples.length
    for (const sample of document.dataset.samples) {
      if (!sample?.sampleId || sampleIds.has(sample.sampleId)) {
        throw new Error(`理由标注样本 sampleId 缺失或重复：${sample?.sampleId || 'unknown'}`)
      }
      sampleIds.add(sample.sampleId)
      samples.push(sample)
    }
    judgments.push(...document.judgments)
    issues.push(...(document.dataset.issues || []))
    missingReasonSelections.push(...(document.dataset.missingReasonSelections || []))
  }
  for (const judgment of judgments) {
    if (!sampleIds.has(judgment?.sampleId)) {
      throw new Error(`标注记录引用了不存在的 sampleId：${judgment?.sampleId || 'unknown'}`)
    }
  }
  samples.sort((left, right) => left.sampleId.localeCompare(right.sampleId))
  judgments.sort((left, right) => (
    String(left.sampleId).localeCompare(String(right.sampleId)) ||
    String(left.pass).localeCompare(String(right.pass))
  ))
  const counts = {
    sourceSamples,
    plannedSamples: samples.length,
    doubleLabelSamples: samples.filter((sample) => sample.doubleLabel).length,
    missingReasonSelections: missingReasonSelections.length,
    issues: issues.length,
  }
  return {
    schemaVersion: REASON_JUDGE_SCHEMA_VERSION,
    protocol: REASON_JUDGE_PROTOCOL,
    dataset: {
      schemaVersion: REASON_JUDGE_SCHEMA_VERSION,
      protocol: REASON_JUDGE_PROTOCOL,
      settings: {
        doubleLabelRate: samples.length ? counts.doubleLabelSamples / samples.length : 0,
        maxSamples: samples.length,
        seed: 'combined',
      },
      samples,
      issues,
      missingReasonSelections,
      counts,
    },
    judgments,
  }
}
function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value)
  if (typeof value === 'object') text = JSON.stringify(value)
  return /[",\r\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text
}

function writeCsv(file, columns, rows) {
  const lines = [
    columns.join(','),
    ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(',')),
  ]
  writeFileSync(file, `${lines.join('\n')}\n`, 'utf8')
}

export function writeReasonJudgeOutputs({
  dataset,
  judgments,
  summary,
  outputDirectory,
}) {
  const directory = resolve(outputDirectory)
  mkdirSync(directory, { recursive: true })
  const jsonFile = join(directory, 'reason-labels.json')
  const labelsCsvFile = join(directory, 'reason-labels.csv')
  const summaryCsvFile = join(directory, 'reason-summary.csv')
  const reliabilityFile = join(directory, 'reliability.json')
  const document = {
    schemaVersion: REASON_JUDGE_SCHEMA_VERSION,
    protocol: REASON_JUDGE_PROTOCOL,
    dataset,
    judgments,
    summary,
  }
  writeJson(jsonFile, document)
  writeCsv(labelsCsvFile, [
    'sampleId', 'sourceModelId', 'baseId', 'trajectoryId', 'conditionId', 'type', 'factor',
    'strength', 'testRole', 'videoId', 'judgeModelId', 'label', 'semanticDistanceFromBase',
    'recognizesTitleCoverConflict', 'expressesUncertainty', 'evidenceFields', 'briefNote',
  ], summary.rows)
  writeCsv(summaryCsvFile, [
    'sourceModelId', 'conditionId', 'type', 'factor', 'strength', 'testRole', 'nReasons',
    'supportedCount', 'contradictedCount', 'unsupportedCount', 'subjectiveCount', 'metaCount',
    'supportedRate', 'contradictedRate', 'unsupportedRate', 'subjectiveRate', 'metaRate',
    'nonGroundedRate', 'meanSemanticDistanceFromBase', 'titleCoverConflictRecognitionRate',
    'uncertaintyRate',
  ], summary.conditionSummary)
  writeJson(reliabilityFile, summary.reliability)
  return { directory, jsonFile, labelsCsvFile, summaryCsvFile, reliabilityFile }
}
