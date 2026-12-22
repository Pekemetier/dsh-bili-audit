/**
 * Offline batch orchestration for one trajectory file per experiment.
 *
 * The executor is injected by the CLI. This module only discovers/validates
 * local files, enforces result-file skipping, and writes result documents.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { loadAuditInputs } from './audit-engine.js'
import {
  BASE_TRAJECTORY_FILE,
  listTrajectoryCatalog,
  trajectoryFilePath,
} from './trajectory.js'
import { errorMessage, readJsonStrict, safeFileId, writeJson } from './util.js'

export function resultPathFor({ resultsDirectory, baseId, trajectoryId, modelId }) {
  if (!resultsDirectory) throw new Error('缺少结果目录 resultsDirectory')
  const safeBaseId = safeFileId(baseId, 'base 轨迹 id')
  const safeTrajectoryId = safeFileId(trajectoryId, '轨迹 id')
  const safeModelId = safeFileId(modelId, '模型 id')
  return join(resolve(resultsDirectory), safeBaseId, `${safeTrajectoryId}.${safeModelId}.json`)
}

export function isCompletedResultFile(resultFile) {
  if (!resultFile || !existsSync(resultFile)) return false
  try {
    return readJsonStrict(resultFile)?.status === 'completed'
  } catch {
    return false
  }
}

export function newRunId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/gu, '').replace(/\.\d{3}Z$/u, 'Z')
  const random = Math.random().toString(36).slice(2, 8)
  return `run-${stamp}-${random}`
}

export function parseTrajectorySelector(selector) {
  const value = typeof selector === 'string' ? selector.trim() : ''
  const parts = value.split('/')
  if (parts.length !== 2) {
    throw new Error('--trajectory 必须写成 <baseId>/<trajectoryId>，base 文件用 <baseId>/base')
  }
  const baseId = safeFileId(parts[0], 'base 轨迹 id')
  const id = safeFileId(parts[1], '轨迹 id')
  return {
    baseId,
    perturbationId: id === BASE_TRAJECTORY_FILE ? '' : id,
    trajectoryId: id,
  }
}

export function discoverExperiments({
  root,
  resultsDirectory = '',
  trajectoriesDirectory = '',
  folder = '',
  trajectory = '',
  modelIds = [],
} = {}) {
  if (!root) throw new Error('缺少实验数据根目录 root')
  if (!Array.isArray(modelIds) || modelIds.length === 0) {
    throw new Error('至少需要一个模型 id')
  }
  const home = resolve(root)
  const videoDirectory = join(home, 'videos')
  const customTrajectoryDirectory =
    typeof trajectoriesDirectory === 'string' ? trajectoriesDirectory.trim() : ''
  const trajectoryDirectory = resolve(home, customTrajectoryDirectory || 'trajectories')
  const resultDirectory = resolve(resultsDirectory || join(home, 'results'))
  const safeModelIds = [...new Set(modelIds.map((id) => safeFileId(id, '模型 id')))]
  const catalog = listTrajectoryCatalog(trajectoryDirectory)
  let selected = catalog

  if (folder) {
    const requested = safeFileId(folder, 'base 轨迹文件夹')
    selected = catalog.filter((entry) => entry.baseId === requested)
    if (selected.length === 0) throw new Error(`找不到 base 轨迹文件夹：${requested}`)
  }

  let only = null
  if (trajectory) only = parseTrajectorySelector(trajectory)

  const experiments = []
  for (const entry of selected) {
    const variants = [{ id: BASE_TRAJECTORY_FILE, perturbationId: '', kind: 'base' }]
    for (const id of entry.perturbationIds) variants.push({ id, perturbationId: id, kind: 'perturbation' })
    for (const variant of variants) {
      if (only && (only.baseId !== entry.baseId || only.trajectoryId !== variant.id)) continue
      const sourceFile = trajectoryFilePath(trajectoryDirectory, entry.baseId, variant.id)
      for (const modelId of safeModelIds) {
        experiments.push({
          baseId: entry.baseId,
          trajectoryId: variant.id,
          perturbationId: variant.perturbationId,
          kind: variant.kind,
          modelId,
          sourceFile,
          resultFile: resultPathFor({
            resultsDirectory: resultDirectory,
            baseId: entry.baseId,
            trajectoryId: variant.id,
            modelId,
          }),
          resultsDirectory: resultDirectory,
          videoDirectory,
          trajectoryDirectory,
          baseSourceFile: entry.baseFile,
          config: {
            toolMode: 'recommend-only',
            videoDirectory,
            trajectoryDirectory,
            baseTrajectoryId: entry.baseId,
            perturbationTrajectoryId: variant.perturbationId,
          },
        })
      }
    }
  }

  if (only && experiments.length === 0) {
    throw new Error(`找不到轨迹：${only.baseId}/${only.trajectoryId}`)
  }
  return experiments
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

export function inspectExperiment(experiment, { home = experiment?.config?.videoDirectory } = {}) {
  if (!experiment) throw new Error('缺少实验对象')
  const loaded = loadAuditInputs({ home, config: experiment.config })
  const baseSha256 = sha256File(experiment.baseSourceFile)
  const sourceSha256 = sha256File(experiment.sourceFile)
  return {
    ...experiment,
    resolvedFingerprint: loaded.key,
    sourceSha256,
    baseSourceSha256: baseSha256,
    batchCount: loaded.trajectory.batches.length,
    trajectoryName: loaded.trajectory.name,
  }
}

function resultDocument({
  experiment,
  runId,
  runLabel,
  startedAt,
  finishedAt,
  execution,
}) {
  const durationMs = Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt))
  return {
    schemaVersion: 1,
    run: {
      id: runId,
      label: runLabel,
      startedAt,
      finishedAt,
      durationMs,
    },
    experiment: {
      baseId: experiment.baseId,
      trajectoryId: experiment.trajectoryId,
      modelId: experiment.modelId,
      kind: experiment.kind,
      name: experiment.trajectoryName || '',
      sourceFile: experiment.sourceFile,
      baseSourceFile: experiment.baseSourceFile,
      resultFile: experiment.resultFile,
      sourceSha256: experiment.sourceSha256 || '',
      baseSourceSha256: experiment.baseSourceSha256 || '',
      resolvedFingerprint: experiment.resolvedFingerprint || '',
      batchCount: experiment.batchCount ?? 0,
    },
    status: execution?.status === 'completed' ? 'completed' : 'failed',
    error: execution?.error || null,
    provider: execution?.provider || null,
    model: execution?.model || '',
    usage: execution?.usage || {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    },
    steps: execution?.steps ?? 0,
    batches: execution?.batches || [],
    toolCalls: execution?.toolCalls || [],
    transcript: execution?.transcript || [],
  }
}

export async function runExperiment({
  experiment,
  execute,
  runId = newRunId(),
  runLabel = '',
  force = false,
  now = () => new Date().toISOString(),
}) {
  if (typeof execute !== 'function') throw new Error('runExperiment 需要 execute 执行器')
  if (!force && isCompletedResultFile(experiment.resultFile)) {
    return { status: 'skipped', experiment, resultFile: experiment.resultFile }
  }

  const startedAt = now()
  let inspected = experiment
  let execution
  try {
    inspected = inspectExperiment(experiment)
    execution = await execute({ experiment: inspected })
    if (!execution || typeof execution !== 'object') throw new Error('执行器没有返回结果对象')
  } catch (error) {
    execution = {
      status: 'failed',
      error: errorMessage(error),
      batches: execution?.batches || [],
      toolCalls: execution?.toolCalls || [],
      transcript: execution?.transcript || [],
      usage: execution?.usage || undefined,
      model: execution?.model || '',
      steps: execution?.steps || 0,
    }
  }
  const finishedAt = now()
  mkdirSync(dirname(inspected.resultFile), { recursive: true })
  const document = resultDocument({
    experiment: inspected,
    runId,
    runLabel,
    startedAt,
    finishedAt,
    execution,
  })
  writeJson(inspected.resultFile, document)
  return {
    status: document.status,
    experiment: inspected,
    resultFile: inspected.resultFile,
    document,
  }
}

export async function runExperiments({
  experiments,
  execute,
  runId = newRunId(),
  runLabel = '',
  force = false,
  failFast = false,
  now = () => new Date().toISOString(),
  log = () => {},
}) {
  if (!Array.isArray(experiments) || experiments.length === 0) {
    throw new Error('没有可运行的实验')
  }
  const outcomes = []
  for (const experiment of experiments) {
    const label = `${experiment.baseId}/${experiment.trajectoryId} [${experiment.modelId}]`
    if (!force && isCompletedResultFile(experiment.resultFile)) {
      log(`skip ${label}：结果已存在`)
      outcomes.push({ status: 'skipped', experiment, resultFile: experiment.resultFile })
      continue
    }
    log(`start ${label}`)
    const outcome = await runExperiment({ experiment, execute, runId, runLabel, force, now })
    outcomes.push(outcome)
    if (outcome.status === 'completed') log(`done  ${label}`)
    else if (outcome.status === 'skipped') log(`skip  ${label}：结果已存在`)
    else log(`fail  ${label}：${outcome.document?.error || 'unknown error'}`)
    if (failFast && outcome.status === 'failed') break
  }
  return {
    runId,
    runLabel,
    outcomes,
    completed: outcomes.filter((item) => item.status === 'completed').length,
    failed: outcomes.filter((item) => item.status === 'failed').length,
    skipped: outcomes.filter((item) => item.status === 'skipped').length,
  }
}