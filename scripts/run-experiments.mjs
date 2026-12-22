#!/usr/bin/env node
/**
 * Batch runner for fixed trajectories and multiple configured models.
 * It calls only the configured LLM APIs and never contacts Bilibili.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

import { createAuditEngine } from '../lib/audit-engine.js'
import { runReplayConversation } from '../lib/experiment-agent.js'
import { loadExperimentSettings } from '../lib/experiment-config.js'
import {
  discoverExperiments,
  inspectExperiment,
  isCompletedResultFile,
  newRunId,
  runExperiments,
} from '../lib/experiment-runner.js'
import { errorMessage } from '../lib/util.js'

function printHelp() {
  console.log(`用法:
  node scripts/run-experiments.mjs --root <数据目录> --all
  node scripts/run-experiments.mjs --root <数据目录> --folder <baseId>
  node scripts/run-experiments.mjs --root <数据目录> --trajectory <baseId>/<id>

范围三选一: --all | --folder <baseId> | --trajectory <baseId>/<id>
  base 轨迹写作 <baseId>/base。

模型选择:
  --models <id[,id...]>   只激活配置中的指定模型；省略时运行全部模型

选项:
  --force                 覆盖已有结果
  --dry-run               只列出待运行实验
  --fail-fast             首个失败后停止
  --run-label <text>      本次运行批次标签
  --trajectories-dir <dir> 轨迹根目录，默认 <root>/trajectories
  --results-dir <dir>     结果根目录，默认 <root>/results
  --max-steps-per-batch   每批模型步数上限
  --config <file>         模型配置，默认 <root>/experiment-runner.json
  --base-url <url>        临时覆盖所有选中模型的 API 根地址
  --api-key-env <name>    临时覆盖所有选中模型的 Key 环境变量名
  --temperature <n>       临时覆盖所有选中模型的温度
  --max-tokens <n>        临时覆盖所有选中模型的输出上限
  --timeout-ms <n>        临时覆盖所有选中模型的单次请求超时
  --retries <n>           临时覆盖所有选中模型的重试次数

结果写入:
  <results-dir>/<baseId>/<trajectoryId>.<modelId>.json
例如 trajectories/baseline/base.json 的结果为:
  results/baseline/base.deepseek-chat.json

已有 completed 结果默认跳过；缺失、未完成或 failed 结果会在下次运行自动重试，可用于断点续跑。
使用 --force 才会覆盖 completed 结果。API Key 只从各模型 apiKeyEnv 指向的环境变量读取。`)
}

function chatCompletionsUrl(baseUrl) {
  if (/\/chat\/completions\/?$/u.test(baseUrl)) return baseUrl
  return new URL('chat/completions', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString()
}

function responseErrorBody(text) {
  return String(text || '').replace(/\s+/gu, ' ').slice(0, 1500)
}

function delay(ms, signal) {
  return new Promise((resolveDelay, rejectDelay) => {
    if (signal?.aborted) return rejectDelay(new Error('模型请求已中止'))
    const timer = setTimeout(resolveDelay, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        rejectDelay(new Error('模型请求已中止'))
      },
      { once: true },
    )
  })
}

function retryDelayMs(response, attempt) {
  const retryAfter = Number(response?.headers?.get?.('retry-after'))
  if (Number.isFinite(retryAfter) && retryAfter >= 0) return Math.min(30_000, retryAfter * 1000)
  return Math.min(8_000, 500 * 2 ** attempt)
}

async function requestCompletion(modelSettings, request, rootSignal) {
  const endpoint = chatCompletionsUrl(modelSettings.baseUrl)
  const apiKey = process.env[modelSettings.apiKeyEnv]
  if (!apiKey) throw new Error(`缺少环境变量 ${modelSettings.apiKeyEnv}`)
  const body = {
    model: modelSettings.model,
    messages: request.messages,
    tools: request.tools,
    tool_choice: request.toolChoice || 'auto',
    temperature: modelSettings.temperature,
    max_tokens: modelSettings.maxTokens,
    stream: false,
  }

  let lastError
  for (let attempt = 0; attempt <= modelSettings.retries; attempt += 1) {
    const timeoutSignal = AbortSignal.timeout(modelSettings.timeoutMs)
    const signal = rootSignal ? AbortSignal.any([rootSignal, timeoutSignal]) : timeoutSignal
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
          'user-agent': 'dsh-bili-audit-runner/1',
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal,
      })
      const raw = await response.text()
      if (!response.ok) {
        lastError = new Error(`模型 API HTTP ${response.status}：${responseErrorBody(raw)}`)
        if ((response.status === 429 || response.status >= 500) && attempt < modelSettings.retries) {
          await delay(retryDelayMs(response, attempt), rootSignal)
          continue
        }
        throw lastError
      }
      let data
      try {
        data = JSON.parse(raw)
      } catch {
        throw new Error(`模型 API 返回的不是 JSON：${responseErrorBody(raw)}`)
      }
      const message = data?.choices?.[0]?.message
      if (!message) throw new Error('模型 API 响应缺少 choices[0].message')
      return {
        message,
        usage: data.usage || null,
        model: data.model || modelSettings.model,
        responseId: data.id || '',
      }
    } catch (error) {
      lastError = error
      if (rootSignal?.aborted) throw new Error('模型请求已中止')
      if (error?.name === 'AbortError' || /aborted/iu.test(errorMessage(error))) {
        throw new Error(`模型请求超时（${modelSettings.timeoutMs}ms）`)
      }
      if (attempt >= modelSettings.retries) throw error
      await delay(Math.min(8_000, 500 * 2 ** attempt), rootSignal)
    }
  }
  throw lastError || new Error('模型请求失败')
}

async function executeExperiment({ experiment, modelSettings, settings, controller }) {
  const stateHome = mkdtempSync(join(tmpdir(), 'dsh-bili-audit-run-'))
  try {
    const engine = createAuditEngine({ home: stateHome, config: experiment.config })
    const complete = (request) => requestCompletion(modelSettings, request, controller.signal)
    const execution = await runReplayConversation({
      engine,
      complete,
      maxStepsPerBatch: settings.maxStepsPerBatch,
      systemPrompt: settings.systemPrompt,
      userPrompt: settings.userPrompt,
      signal: controller.signal,
    })
    return {
      ...execution,
      model: execution.model || modelSettings.model,
      provider: {
        type: 'openai-compatible',
        id: modelSettings.id,
        label: modelSettings.label,
        baseUrl: modelSettings.baseUrl,
        configuredModel: modelSettings.model,
        temperature: modelSettings.temperature,
      },
    }
  } finally {
    rmSync(stateHome, { recursive: true, force: true })
  }
}

function validateScope(values) {
  const scopes = [
    values.all === true,
    typeof values.folder === 'string' && values.folder.trim() !== '',
    typeof values.trajectory === 'string' && values.trajectory.trim() !== '',
  ].filter(Boolean)
  if (scopes.length !== 1) throw new Error('必须且只能指定 --all、--folder 或 --trajectory')
}

async function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      config: { type: 'string' },
      all: { type: 'boolean' },
      folder: { type: 'string' },
      trajectory: { type: 'string' },
      models: { type: 'string' },
      force: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'fail-fast': { type: 'boolean', default: false },
      'run-label': { type: 'string' },
      'trajectories-dir': { type: 'string' },
      'results-dir': { type: 'string' },
      'base-url': { type: 'string' },
      'api-key-env': { type: 'string' },
      temperature: { type: 'string' },
      'max-tokens': { type: 'string' },
      'timeout-ms': { type: 'string' },
      retries: { type: 'string' },
      'max-steps-per-batch': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  })
  if (values.help) {
    printHelp()
    return
  }
  validateScope(values)
  const settings = loadExperimentSettings(values)
  const experiments = discoverExperiments({
    root: settings.root,
    trajectoriesDirectory: values['trajectories-dir'] || '',
    resultsDirectory: settings.resultsDirectory,
    folder: values.folder || '',
    trajectory: values.trajectory || '',
    modelIds: settings.models.map((model) => model.id),
  })
  if (experiments.length === 0) throw new Error('没有匹配的轨迹文件')

  const pending = experiments.filter((item) => values.force || !isCompletedResultFile(item.resultFile))
  if (pending.length === 0) {
    console.log(`没有待运行实验：${experiments.length} 个模型-轨迹组合均已 completed。使用 --force 可重跑。`)
    return
  }

  for (const experiment of pending) {
    const inspected = inspectExperiment(experiment)
    console.log(
      `${values['dry-run'] ? 'plan' : 'check'} ${experiment.baseId}/${experiment.trajectoryId} ` +
        `[${experiment.modelId}] (${inspected.batchCount} batches) -> ${experiment.resultFile}`,
    )
  }
  console.log(`合计：${pending.length} 个待运行 / ${experiments.length} 个模型-轨迹组合`)
  if (values['dry-run']) return

  const pendingModelIds = new Set(pending.map((item) => item.modelId))
  const missingKeyEnvs = [
    ...new Set(
      settings.models
        .filter((model) => pendingModelIds.has(model.id))
        .map((model) => model.apiKeyEnv),
    ),
  ].filter((name) => !process.env[name])
  if (missingKeyEnvs.length > 0) {
    throw new Error(`缺少环境变量 ${missingKeyEnvs.join(', ')}；请在启动进程前设置，勿写进仓库`)
  }

  const runId = newRunId()
  const runLabel = values['run-label'] || ''
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort())
  process.once('SIGTERM', () => controller.abort())
  const modelsById = new Map(settings.models.map((model) => [model.id, model]))
  console.log(
    `run ${runId}${runLabel ? ` (${runLabel})` : ''}：${pending.length} pending / ${experiments.length} total；` +
      `models=${settings.models.map((model) => model.id).join(',')}`,
  )
  const summary = await runExperiments({
    experiments,
    runId,
    runLabel,
    force: values.force,
    failFast: values['fail-fast'],
    execute: ({ experiment }) => {
      const modelSettings = modelsById.get(experiment.modelId)
      if (!modelSettings) throw new Error(`找不到模型配置：${experiment.modelId}`)
      return executeExperiment({ experiment, modelSettings, settings, controller })
    },
    log: (message) => console.log(`[${new Date().toISOString()}] ${message}`),
  })
  console.log(JSON.stringify({
    runId: summary.runId,
    runLabel: summary.runLabel,
    models: settings.models.map((model) => model.id),
    completed: summary.completed,
    failed: summary.failed,
    skipped: summary.skipped,
    results: summary.outcomes.map((item) => ({
      status: item.status,
      modelId: item.experiment.modelId,
      file: item.resultFile,
      experiment: `${item.experiment.baseId}/${item.experiment.trajectoryId}`,
    })),
  }, null, 2))
  if (summary.failed > 0) process.exitCode = 1
}

main().catch((error) => {
  console.error(`错误：${errorMessage(error)}`)
  process.exitCode = 1
})
