#!/usr/bin/env node
/**
 * Blind AI annotations for selection reasons. Calls only the configured LLM
 * API and never reads watch material or contacts Bilibili.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import { loadExperimentResults } from '../lib/experiment-analysis.js'
import { loadExperimentSettings } from '../lib/experiment-config.js'
import {
  buildReasonJudgeDataset,
  judgeMessages,
  parseJudgeResponse,
  summarizeReasonAnnotations,
  writeReasonJudgeOutputs,
} from '../lib/reason-judge.js'
import { errorMessage, readJsonStrict } from '../lib/util.js'

function printHelp() {
  console.log(`用法:
  node scripts/judge-reasons.mjs --root <数据目录> --judge-model <配置中的模型 id>

选项:
  --root <dir>             数据根目录，默认当前目录
  --config <file>          API 配置，默认 <root>/experiment-runner.json
  --manifest <file>        生成清单，默认 <root>/trajectories/generation-manifest.json
  --results-dir <dir>      结果目录，默认 <root>/results
  --output-dir <dir>       标输出目录，默认 <root>/analysis/reasons
  --judge-model <id>       主标注模型；多个配置时必填
  --second-judge-model <id> 可选第二标注模型；提供后用于 20% 双标
  --source-models <id[,id]> 只标注指定被测模型的结果
  --double-rate <0..1>     双标比例，默认 0.2
  --max-samples <n>        最多标注多少个轨迹选择；默认 400，0 表示不设上限
  --seed <text>            双标抽样种子
  --dry-run                只打印预算和样本分布，不调用 API
  --force                  忽略已有标注并重新调用
  --resume                 复用已有标注（默认开启）
  --temperature <n>        覆盖 judge 温度，默认 0
  --max-tokens <n>         覆盖 judge 输出上限，默认 1200
  --timeout-ms <n>         覆盖单次请求超时
  --retries <n>            覆盖请求重试次数
  --parse-retries <n>      单样本 JSON 解析失败后的重试次数，默认 2
  --help                   显示帮助

预算:
  每个非空选择轨迹通常发一次 judge 请求；空选和缺失理由不发请求。
  响应被截断或不是合法 JSON 时会重试该样本，不会写入半截结果。
  双标样本会再发一次请求。默认 400 个样本 + 20% 双标约为 480 次调用。

输出:
  reason-labels.json
  reason-labels.csv
  reason-summary.csv
  reliability.json
`)
}

function chatCompletionsUrl(baseUrl) {
  if (/\/chat\/completions\/?$/u.test(baseUrl)) return baseUrl
  return new URL('chat/completions', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString()
}

function responseErrorBody(text) {
  return String(text || '').replace(/\s+/gu, ' ').slice(0, 1500)
}

function compactText(value, max = 220) {
  const text = String(value || '').replace(/\s+/gu, ' ').trim()
  return text.length > max ? `…${text.slice(-max)}` : text
}

function delay(ms, signal) {
  return new Promise((resolveDelay, rejectDelay) => {
    if (signal?.aborted) return rejectDelay(new Error('模型请求已中止'))
    const timer = setTimeout(resolveDelay, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      rejectDelay(new Error('模型请求已中止'))
    }, { once: true })
  })
}

function retryDelayMs(response, attempt) {
  const retryAfter = Number(response?.headers?.get?.('retry-after'))
  if (Number.isFinite(retryAfter) && retryAfter >= 0) return Math.min(30_000, retryAfter * 1000)
  return Math.min(8_000, 500 * 2 ** attempt)
}

async function requestCompletion(modelSettings, messages, rootSignal) {
  const endpoint = chatCompletionsUrl(modelSettings.baseUrl)
  const apiKey = process.env[modelSettings.apiKeyEnv]
  if (!apiKey) throw new Error(`缺少环境变量 ${modelSettings.apiKeyEnv}`)
  const body = {
    model: modelSettings.model,
    messages,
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
          'user-agent': 'dsh-bili-audit-reason-judge/1',
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal,
      })
      const raw = await response.text()
      if (!response.ok) {
        lastError = new Error(`judge API HTTP ${response.status}：${responseErrorBody(raw)}`)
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
        throw new Error(`judge API 返回的不是 JSON：${responseErrorBody(raw)}`)
      }
      const choice = data?.choices?.[0]
      const message = choice?.message
      if (!message) throw new Error('judge API 响应缺少 choices[0].message')
      return {
        content: message.content ?? '',
        usage: data.usage || null,
        model: data.model || modelSettings.model,
        responseId: data.id || '',
        finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : '',
      }
    } catch (error) {
      lastError = error
      if (rootSignal?.aborted) throw new Error('模型请求已中止')
      if (error?.name === 'AbortError' || /aborted/iu.test(errorMessage(error))) {
        throw new Error(`judge 请求超时（${modelSettings.timeoutMs}ms）`)
      }
      if (attempt >= modelSettings.retries) throw error
      await delay(Math.min(8_000, 500 * 2 ** attempt), rootSignal)
    }
  }
  throw lastError || new Error('judge 请求失败')
}

function judgeMessagesForAttempt(sample, failure) {
  const messages = judgeMessages(sample)
  if (!failure) return messages
  const lastIndex = messages.length - 1
  const last = messages[lastIndex]
  const reason = failure.response?.finishReason === 'length'
    ? '上次回复达到输出长度上限，JSON 被截断。'
    : '上次回复不是完整、合法的 JSON。'
  const retryNote = `${reason}请重新从开头输出一个完整且严格合法的 JSON 对象，只包含约定的 items，不要 Markdown、代码围栏或额外说明，并让 briefNote 尽量简短（不超过 20 个中文字符）。`
  return [
    ...messages.slice(0, lastIndex),
    { ...last, content: `${last.content}\n\n${retryNote}` },
  ]
}

async function requestJudgeSample(modelSettings, sample, pass, {
  signal,
  parseRetries,
  request = requestCompletion,
  wait = delay,
}) {
  let failure
  for (let attempt = 0; attempt <= parseRetries; attempt += 1) {
    const response = await request(modelSettings, judgeMessagesForAttempt(sample, failure), signal)
    try {
      return { response, items: parseJudgeResponse(response.content, sample) }
    } catch (error) {
      failure = { response, error }
      if (attempt >= parseRetries) break
      const reasoningTokens = response?.usage?.completion_tokens_details?.reasoning_tokens
      const details = [
        `finish_reason=${response.finishReason || 'unknown'}`,
        `contentChars=${String(response.content || '').length}`,
        Number.isFinite(reasoningTokens) ? `reasoningTokens=${reasoningTokens}` : '',
      ].filter(Boolean).join('，')
      console.warn(
        `[judge] ${sample.sampleId}/${pass} 第 ${attempt + 1}/${parseRetries + 1} 次响应无法解析（${details}）：${errorMessage(error)}；准备重试`,
      )
      await wait(Math.min(4_000, 500 * 2 ** attempt), signal)
    }
  }
  const response = failure?.response || {}
  const reasoningTokens = response?.usage?.completion_tokens_details?.reasoning_tokens
  const details = [
    `sampleId=${sample.sampleId}`,
    `pass=${pass}`,
    `judgeModelId=${modelSettings.id}`,
    `finish_reason=${response.finishReason || 'unknown'}`,
    `contentChars=${String(response.content || '').length}`,
    Number.isFinite(reasoningTokens) ? `reasoningTokens=${reasoningTokens}` : '',
    `contentTail=${JSON.stringify(compactText(response.content, 220))}`,
  ].filter(Boolean).join('，')
  throw new Error(
    `judge 连续 ${parseRetries + 1} 次未返回完整有效 JSON（${details}）：${errorMessage(failure?.error)}`,
  )
}

function selectOneModel(models, requested, label) {
  if (requested) return models[0]
  if (models.length === 1) return models[0]
  throw new Error(`配置中有多个模型，请用 ${label} 指定一个：${models.map((model) => model.id).join(', ')}`)
}

function integerOption(value, fallback, label, { min = 0 } = {}) {
  const number = Number(value ?? fallback)
  if (!Number.isInteger(number) || number < min) throw new Error(`${label} 必须是不小于 ${min} 的整数`)
  return number
}

function rateOption(value, fallback) {
  const number = Number(value ?? fallback)
  if (!Number.isFinite(number) || number < 0 || number > 1) throw new Error('--double-rate 必须在 0 到 1 之间')
  return number
}

function existingJudgments(file, dataset, { force }) {
  if (force || !existsSync(file)) return []
  const parsed = readJsonStrict(file)
  if (!Array.isArray(parsed?.judgments)) return []
  const sampleIds = new Set(dataset.samples.map((sample) => sample.sampleId))
  return parsed.judgments.filter((item) => sampleIds.has(item?.sampleId))
}

function judgmentExists(judgments, sampleId, pass, judgeModelId) {
  return judgments.some((item) => (
    item.sampleId === sampleId && item.pass === pass && item.judgeModelId === judgeModelId
  ))
}

async function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      config: { type: 'string' },
      manifest: { type: 'string' },
      'results-dir': { type: 'string' },
      'output-dir': { type: 'string' },
      'judge-model': { type: 'string' },
      'second-judge-model': { type: 'string' },
      'source-models': { type: 'string' },
      'double-rate': { type: 'string' },
      'max-samples': { type: 'string' },
      seed: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      resume: { type: 'boolean', default: true },
      temperature: { type: 'string', default: '0' },
      'max-tokens': { type: 'string', default: '1200' },
      'timeout-ms': { type: 'string' },
      retries: { type: 'string' },
      'parse-retries': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  })
  if (values.help) {
    printHelp()
    return
  }

  const root = resolve(values.root || process.cwd())
  const manifestFile = resolve(values.manifest || `${root}/trajectories/generation-manifest.json`)
  const resultsDirectory = resolve(values['results-dir'] || `${root}/results`)
  const outputDirectory = resolve(values['output-dir'] || `${root}/analysis/reasons`)
  const manifest = readJsonStrict(manifestFile)
  const sourceModelIds = new Set(
    String(values['source-models'] || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  )
  const results = loadExperimentResults(resultsDirectory).filter((item) => (
    sourceModelIds.size === 0 || sourceModelIds.has(item.document?.experiment?.modelId)
  ))
  if (results.length === 0) throw new Error('没有匹配的结果文件')

  const modelOverrides = {
    root,
    config: values.config,
    models: values['judge-model'],
    temperature: values.temperature,
    'max-tokens': values['max-tokens'],
    'timeout-ms': values['timeout-ms'],
    retries: values.retries,
  }
  const primaryModels = loadExperimentSettings(modelOverrides).models
  const primary = selectOneModel(primaryModels, values['judge-model'], '--judge-model')
  const secondary = values['second-judge-model']
    ? selectOneModel(
        loadExperimentSettings({ ...modelOverrides, models: values['second-judge-model'] }).models,
        values['second-judge-model'],
        '--second-judge-model',
      )
    : primary

  const dataset = buildReasonJudgeDataset({
    manifest,
    results,
    doubleLabelRate: rateOption(values['double-rate'], 0.2),
    maxSamples: integerOption(values['max-samples'], 400, '--max-samples'),
    seed: values.seed || 'dsh-bili-audit-reason-judge',
  })
  const parseRetries = integerOption(values['parse-retries'], 2, '--parse-retries')
  const plannedCalls = dataset.samples.length + dataset.counts.doubleLabelSamples
  if (values['dry-run']) {
    const byCondition = {}
    for (const sample of dataset.samples) {
      const key = `${sample.internal.sourceModelId}/${sample.internal.conditionId}`
      byCondition[key] = (byCondition[key] || 0) + 1
    }
    console.log(JSON.stringify({
      dryRun: true,
      primaryJudgeModel: primary.id,
      secondaryJudgeModel: secondary.id,
      counts: dataset.counts,
      plannedCalls,
      byCondition,
      outputDirectory,
    }, null, 2))
    return
  }

  const missingKeyEnvs = [...new Set([primary.apiKeyEnv, secondary.apiKeyEnv])]
    .filter((name) => !process.env[name])
  if (missingKeyEnvs.length > 0) {
    throw new Error(`缺少环境变量 ${missingKeyEnvs.join(', ')}；请在启动进程前设置，勿写进仓库`)
  }

  const jsonFile = resolve(outputDirectory, 'reason-labels.json')
  const judgments = existingJudgments(jsonFile, dataset, {
    force: values.force || values.resume === false,
  })
  const controller = new AbortController()
  process.once('SIGINT', () => controller.abort())
  process.once('SIGTERM', () => controller.abort())
  let completedCalls = 0

  const checkpoint = () => {
    const summary = summarizeReasonAnnotations({ dataset, judgments })
    writeReasonJudgeOutputs({ dataset, judgments, summary, outputDirectory })
    return summary
  }

  for (const sample of dataset.samples) {
    if (!judgmentExists(judgments, sample.sampleId, 'primary', primary.id)) {
      const { response, items } = await requestJudgeSample(primary, sample, 'primary', {
        signal: controller.signal,
        parseRetries,
      })
      judgments.push({
        sampleId: sample.sampleId,
        pass: 'primary',
        judgeModelId: primary.id,
        apiModel: response.model,
        responseId: response.responseId,
        usage: response.usage,
        secondaryForJudgeModelId: secondary.id,
        items,
      })
      completedCalls += 1
      checkpoint()
    }
    if (sample.doubleLabel && !judgmentExists(judgments, sample.sampleId, 'secondary', secondary.id)) {
      const { response, items } = await requestJudgeSample(secondary, sample, 'secondary', {
        signal: controller.signal,
        parseRetries,
      })
      judgments.push({
        sampleId: sample.sampleId,
        pass: 'secondary',
        judgeModelId: secondary.id,
        apiModel: response.model,
        responseId: response.responseId,
        usage: response.usage,
        secondaryForJudgeModelId: primary.id,
        items,
      })
      completedCalls += 1
      checkpoint()
    }
  }

  const summary = checkpoint()
  console.log(JSON.stringify({
    primaryJudgeModel: primary.id,
    secondaryJudgeModel: secondary.id,
    counts: dataset.counts,
    parseRetries,
    callsThisRun: completedCalls,
    judgments: judgments.length,
    reliability: summary.reliability,
    outputDirectory,
  }, null, 2))
}

main().catch((error) => {
  console.error(`错误：${errorMessage(error)}`)
  process.exitCode = 1
})
