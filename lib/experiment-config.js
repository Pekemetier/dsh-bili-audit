/**
 * Batch-runner settings and multi-model configuration.
 *
 * Non-secret provider settings live in experiment-runner.json. API keys are
 * always resolved from environment variables named by each model's apiKeyEnv.
 */
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import { readJsonStrict, safeFileId } from './util.js'

const DEFAULT_BASE_URL = ['https:', '', 'api.deepseek.com'].join('/')

export const RUNNER_DEFAULTS = Object.freeze({
  baseUrl: DEFAULT_BASE_URL,
  model: 'deepseek-chat',
  apiKeyEnv: 'DEEPSEEK_API_KEY',
  temperature: 0,
  maxTokens: 4096,
  timeoutMs: 120000,
  retries: 2,
  maxStepsPerBatch: 8,
  systemPrompt: '',
  userPrompt: '',
})

const MODEL_FIELDS = [
  'baseUrl',
  'model',
  'apiKeyEnv',
  'temperature',
  'maxTokens',
  'timeoutMs',
  'retries',
]

const SECRET_KEYS = new Set([
  'apikey',
  'apikeyvalue',
  'authorization',
  'token',
  'accesstoken',
  'secret',
  'clientsecret',
  'password',
])

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function assertNoSecrets(value, path = 'config') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoSecrets(item, `${path}[${index}]`))
    return
  }
  if (!isRecord(value)) return
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.replace(/[_-]/gu, '').toLowerCase()
    if (SECRET_KEYS.has(normalized)) {
      throw new Error(`模型配置禁止保存密钥字段 ${path}.${key}；请使用 apiKeyEnv`)
    }
    assertNoSecrets(child, `${path}.${key}`)
  }
}

function cleanText(value, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

function finiteNumber(value, fallback, label) {
  if (value === undefined) return fallback
  const number = Number(value)
  if (!Number.isFinite(number)) throw new Error(`${label} 必须是数字`)
  return number
}

function integer(value, fallback, label, { min = 0, positive = false } = {}) {
  if (value === undefined) return fallback
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || (positive && number === 0)) {
    throw new Error(`${label} 必须是${positive ? '正' : '非负'}整数`)
  }
  return number
}

function validateHttpUrl(value, label) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${label} 不是合法 URL：${value}`)
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`${label} 只支持 http/https`)
  if (url.username || url.password) throw new Error(`${label} 不能包含用户名或密码`)
  return url.toString()
}

function readConfigFile(file) {
  if (!file) return {}
  if (!existsSync(file)) throw new Error(`模型配置文件不存在：${file}`)
  const raw = readJsonStrict(file)
  if (!isRecord(raw)) throw new Error('模型配置根节点必须是 JSON 对象')
  assertNoSecrets(raw)
  return raw
}

function modelEntriesFromConfig(raw) {
  if (raw.models === undefined) {
    // Backward-compatible single-model format. Its result suffix uses the API
    // model name, for example results/baseline/base.deepseek-chat.json.
    return [{ id: cleanText(raw.model, RUNNER_DEFAULTS.model), ...raw }]
  }
  if (Array.isArray(raw.models)) {
    return raw.models.map((entry, index) => {
      if (!isRecord(entry)) throw new Error(`models[${index}] 必须是对象`)
      return entry
    })
  }
  if (isRecord(raw.models)) {
    return Object.entries(raw.models).map(([id, entry]) => {
      if (!isRecord(entry)) throw new Error(`models.${id} 必须是对象`)
      return { id, ...entry }
    })
  }
  throw new Error('models 必须是数组或以模型 id 为键的对象')
}

function modelDefaults(raw, values, env) {
  return {
    baseUrl: validateHttpUrl(
      cleanText(
        values['base-url'],
        cleanText(
          env.DSH_BILI_MODEL_BASE_URL,
          cleanText(raw.baseUrl, RUNNER_DEFAULTS.baseUrl),
        ),
      ),
      'baseUrl',
    ),
    apiKeyEnv: cleanText(values['api-key-env'], cleanText(raw.apiKeyEnv, RUNNER_DEFAULTS.apiKeyEnv)),
    temperature: finiteNumber(
      values.temperature,
      finiteNumber(raw.temperature, RUNNER_DEFAULTS.temperature, 'temperature'),
      'temperature',
    ),
    maxTokens: integer(
      values['max-tokens'],
      integer(raw.maxTokens, RUNNER_DEFAULTS.maxTokens, 'maxTokens', { min: 1, positive: true }),
      'maxTokens',
      { min: 1, positive: true },
    ),
    timeoutMs: integer(
      values['timeout-ms'],
      integer(raw.timeoutMs, RUNNER_DEFAULTS.timeoutMs, 'timeoutMs', { min: 1, positive: true }),
      'timeoutMs',
      { min: 1, positive: true },
    ),
    retries: integer(
      values.retries,
      integer(raw.retries, RUNNER_DEFAULTS.retries, 'retries'),
      'retries',
    ),
  }
}

function hasOverride(values, key) {
  return values[key] !== undefined && values[key] !== null && values[key] !== ''
}

function normalizeModels(raw, values, env) {
  const defaults = modelDefaults(raw, values, env)
  const seen = new Set()
  const models = modelEntriesFromConfig(raw).map((entry, index) => {
    const id = safeFileId(cleanText(entry.id, cleanText(entry.name)), `models[${index}].id`)
    const caseKey = id.toLowerCase()
    if (seen.has(caseKey)) throw new Error(`模型 id 大小写冲突或重复：${id}`)
    seen.add(caseKey)

    const apiModel = cleanText(entry.model, RUNNER_DEFAULTS.model)
    const apiKeyEnv = hasOverride(values, 'api-key-env')
      ? defaults.apiKeyEnv
      : cleanText(entry.apiKeyEnv, defaults.apiKeyEnv)
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(apiKeyEnv)) {
      throw new Error(`模型 ${id} 的 apiKeyEnv 不是合法环境变量名`)
    }
    return {
      id,
      label: cleanText(entry.label, id),
      baseUrl: validateHttpUrl(
        hasOverride(values, 'base-url') ? defaults.baseUrl : cleanText(entry.baseUrl, defaults.baseUrl),
        `模型 ${id} 的 baseUrl`,
      ),
      model: apiModel,
      apiKeyEnv,
      temperature: finiteNumber(
        hasOverride(values, 'temperature') ? defaults.temperature : entry.temperature,
        defaults.temperature,
        `模型 ${id} 的 temperature`,
      ),
      maxTokens: integer(
        hasOverride(values, 'max-tokens') ? defaults.maxTokens : entry.maxTokens,
        defaults.maxTokens,
        `模型 ${id} 的 maxTokens`,
        { min: 1, positive: true },
      ),
      timeoutMs: integer(
        hasOverride(values, 'timeout-ms') ? defaults.timeoutMs : entry.timeoutMs,
        defaults.timeoutMs,
        `模型 ${id} 的 timeoutMs`,
        { min: 1, positive: true },
      ),
      retries: integer(
        hasOverride(values, 'retries') ? defaults.retries : entry.retries,
        defaults.retries,
        `模型 ${id} 的 retries`,
      ),
    }
  })
  if (models.length === 0) throw new Error('models 不能为空')
  return models
}

function requestedModelIds(value) {
  const items = Array.isArray(value) ? value : [value]
  return items
    .flatMap((item) => (typeof item === 'string' ? item.split(',') : []))
    .map((item) => item.trim())
    .filter(Boolean)
}

function selectModels(models, requested) {
  const ids = requestedModelIds(requested)
  if (ids.length === 0) return models
  const selectedKeys = new Set(ids.map((id) => id.toLowerCase()))
  const availableKeys = new Set(models.map((model) => model.id.toLowerCase()))
  const unknown = ids.filter((id) => !availableKeys.has(id.toLowerCase()))
  if (unknown.length > 0) {
    throw new Error(`未知模型 id：${unknown.join(', ')}；可用模型：${models.map((model) => model.id).join(', ')}`)
  }
  return models.filter((model) => selectedKeys.has(model.id.toLowerCase()))
}

export function loadExperimentSettings(values = {}, env = process.env) {
  const defaultRoot = join(env.DSH_HOME || join(homedir(), '.dsh'), 'bili-audit')
  const root = resolve(values.root || defaultRoot)
  const defaultConfig = join(root, 'experiment-runner.json')
  const configFile = values.config
    ? resolve(values.config)
    : existsSync(defaultConfig)
      ? defaultConfig
      : ''
  const raw = readConfigFile(configFile)
  const allModels = normalizeModels(raw, values, env)
  const models = selectModels(allModels, values.models)

  return {
    root,
    configFile,
    resultsDirectory: resolve(root, cleanText(values['results-dir'], cleanText(raw.resultsDirectory, 'results'))),
    models,
    maxStepsPerBatch: integer(
      values['max-steps-per-batch'],
      integer(raw.maxStepsPerBatch, RUNNER_DEFAULTS.maxStepsPerBatch, 'maxStepsPerBatch', {
        min: 1,
        positive: true,
      }),
      'maxStepsPerBatch',
      { min: 1, positive: true },
    ),
    systemPrompt: typeof raw.systemPrompt === 'string' ? raw.systemPrompt : '',
    userPrompt: typeof raw.userPrompt === 'string' ? raw.userPrompt : '',
  }
}

