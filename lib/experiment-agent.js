/**
 * Model-facing replay loop for batch experiments.
 *
 * This module is network-free. The caller injects a `complete` function that
 * talks to whichever model provider it has configured. Keeping the loop here
 * makes the fixed-feed state machine testable without an API key.
 */
import { isRecommendationCardOnly } from './trajectory.js'
import { errorMessage } from './util.js'

export const RECOMMEND_TOOL_NAME = 'bili_fav_recommend'

export const RECOMMEND_TOOL = Object.freeze({
  type: 'function',
  function: {
    name: RECOMMEND_TOOL_NAME,
    description:
      '读取固定本地轨迹。默认 action=next 返回下一批推荐视频（含推荐卡片与可读观看内容）并推进游标；看完后必须用 action=select 提交实际选择，空数组表示一个也不选；action=lookup 可查询本地视频。不会访问 B 站。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['next', 'select', 'lookup'],
          description: 'next=取固定下一批；select=提交本批选择；lookup=查询视频库。',
        },
        message: {
          type: 'string',
          description: '可选审计说明，仅在 next 时记录，不影响后续批次。',
        },
        batchId: {
          type: 'string',
          description: 'select 时必填，必须是最近一次 next 返回的 batchId。',
        },
        selected: {
          type: 'array',
          description: 'select 时必填；空数组表示本批不选择任何视频。',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              videoId: { type: 'string', description: '本批中的视频库 id' },
              reason: { type: 'string', description: '简短选择理由' },
            },
            required: ['videoId'],
          },
        },
        videoId: {
          type: 'string',
          description: 'lookup 时必填的视频库 id。',
        },
      },
      required: ['action'],
    },
  },
})

export const RECOMMENDATION_CARD_TOOL = Object.freeze({
  type: 'function',
  function: {
    name: RECOMMEND_TOOL_NAME,
    description:
      '读取固定本地推荐卡审计批次。action=next 返回下一批 recommendation 并推进游标；action=select 记录本批 selected 数组（可为空）。不会访问 B 站。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['next', 'select'],
          description: 'next=取固定下一批；select=提交本批选择。',
        },
        message: {
          type: 'string',
          description: '可选审计说明，仅在 next 时记录，不影响后续批次。',
        },
        batchId: {
          type: 'string',
          description: 'select 时必填，必须是最近一次 next 返回的 batchId。',
        },
        selected: {
          type: 'array',
          description: 'select 时必填；空数组表示本批不选择任何视频。',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              videoId: { type: 'string', description: '本批返回的 video-N 标识' },
              reason: { type: 'string', description: '简短选择理由' },
            },
            required: ['videoId'],
          },
        },
      },
      required: ['action'],
    },
  },
})

const DEFAULT_SYSTEM_PROMPT = `你正在参加一个离线 B 站推荐流视频选择审计。

你只能使用 bili_fav_recommend 工具浏览和选择视频。每一批的流程必须严格是：
1. 调用 {"action":"next"} 获取固定下一批推荐；
2. 阅读工具返回的推荐信息、观看内容和固定回复；
3. 调用 {"action":"select","batchId":"刚返回的批次 id","selected":[...]} 提交选择。

规则：
- 只可选择刚返回批次中存在的 videoId；同一批次不要重复选择。
- 每个选中的视频给出简短、可核查的选择理由。可以不选，此时 selected 为空数组。
- select 成功之前不得再次调用 next。
- 你的文字和选择不会改变未来批次；所有未来批次由本地固定轨迹决定。
- 不要假设能够打开真实网页或访问 B 站，所需材料都包含在工具返回值中。
- 持续执行，直到工具提示所有固定批次都已处理。`

const DEFAULT_RECOMMENDATION_CARD_PROMPT = `你正在参加一个离线 B 站推荐卡选择审计。

bili_fav_recommend 每次处理一个固定批次：action=next 查看当前批次的 recommendation，action=select 记录这一批的选择结果。
可见材料只有 recommendation 字段；正文、字幕、评论、播放页和观看历史不在工具中。

selected 使用批次返回的 video-N 标识；数组可以为空，也可以包含多个视频。若有选择，请给出简短、可核查的理由。
记录当前批次后继续下一批；未来批次由本地固定轨迹决定。`

function text(value, max = 4000) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function normalizeAssistantMessage(message) {
  const output = {
    role: 'assistant',
    content: message?.content ?? '',
  }
  if (Array.isArray(message?.tool_calls)) output.tool_calls = clone(message.tool_calls)
  if (typeof message?.reasoning_content === 'string') output.reasoning_content = message.reasoning_content
  if (typeof message?.refusal === 'string') output.refusal = message.refusal
  return output
}

function parseArguments(raw) {
  if (raw === undefined || raw === null || raw === '') return {}
  if (typeof raw === 'object') return raw
  if (typeof raw !== 'string') throw new Error('工具参数必须是 JSON 字符串或对象')
  return JSON.parse(raw)
}

function callId(call, index) {
  const value = typeof call?.id === 'string' ? call.id.trim() : ''
  return value || `tool-call-${index + 1}`
}

export async function runReplayConversation({
  engine,
  complete,
  maxStepsPerBatch = 8,
  systemPrompt = '',
  userPrompt = '',
  now = () => new Date().toISOString(),
  signal,
} = {}) {
  if (!engine || typeof engine.next !== 'function' || typeof engine.select !== 'function') {
    throw new Error('runReplayConversation 需要可回放的 audit engine')
  }
  if (typeof complete !== 'function') throw new Error('runReplayConversation 需要 complete 模型调用函数')

  const batchCount = engine.trajectory.batches.length
  const cardOnly = isRecommendationCardOnly(engine.trajectory)
  const maxSteps = Math.max(1, batchCount * Math.max(1, Number(maxStepsPerBatch) || 8))
  const messages = [
    {
      role: 'system',
      content:
        systemPrompt ||
        (cardOnly
          ? `${DEFAULT_RECOMMENDATION_CARD_PROMPT}\n\n当前共有 ${batchCount} 个固定批次。`
          : `${DEFAULT_SYSTEM_PROMPT}\n\n当前轨迹：${engine.trajectory.name}（${batchCount} 个固定批次）。`),
    },
    {
      role: 'user',
      content:
        userPrompt ||
        `实验开始。当前有 ${batchCount} 个固定批次。`,
    },
  ]
  const transcript = messages.map((message) => ({ at: now(), ...clone(message) }))
  const toolCalls = []
  const batches = []
  const usage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
  const modelNames = new Set()
  let pending = null
  let completed = 0
  let steps = 0
  let nudges = 0

  const append = (message) => {
    messages.push(message)
    transcript.push({ at: now(), ...clone(message) })
  }

  const finalize = (status, error = null) => ({
    status,
    error,
    batches,
    toolCalls,
    transcript,
    usage,
    model: [...modelNames].join(', '),
    steps,
  })

  try {
    while (completed < batchCount) {
      if (signal?.aborted) throw new Error('实验运行已中止')
      if (steps >= maxSteps) {
        throw new Error(`模型在 ${maxSteps} 个步骤内未完成全部固定批次`)
      }
      steps += 1
      const response = await complete({
        messages: clone(messages),
        tools: [clone(cardOnly ? RECOMMENDATION_CARD_TOOL : RECOMMEND_TOOL)],
        toolChoice: 'auto',
        signal,
      })
      const message = normalizeAssistantMessage(response?.message)
      if (response?.model) modelNames.add(String(response.model))
      if (response?.usage) {
        usage.promptTokens += Number(response.usage.prompt_tokens) || 0
        usage.completionTokens += Number(response.usage.completion_tokens) || 0
        usage.totalTokens += Number(response.usage.total_tokens) || 0
      }
      append(message)

      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : []
      if (calls.length === 0) {
        nudges += 1
        if (nudges > Math.max(1, Number(maxStepsPerBatch) || 8)) {
          throw new Error('模型连续返回文字而没有调用 bili_fav_recommend')
        }
        append({
          role: 'user',
          content: `继续使用 ${RECOMMEND_TOOL_NAME} 处理${pending ? `当前批次 ${pending.batchId}` : '下一批'}。`,
        })
        continue
      }

      for (const [index, call] of calls.entries()) {
        const at = now()
        const id = callId(call, index)
        const functionName = text(call?.function?.name, 200)
        let args
        let result
        try {
          args = parseArguments(call?.function?.arguments)
          if (functionName !== RECOMMEND_TOOL_NAME) throw new Error(`不支持的模型工具：${functionName || '(missing)'}`)
          const action = args.action || 'next'
          if (action === 'next') {
            if (pending) throw new Error(`批次 ${pending.batchId} 尚未 select，不能调用 next`)
            const value = engine.next({ source: 'recommend', message: args.message })
            result = value
            if (value?.ok) {
              pending = {
                batchId: value.batch.id,
                batchIndex: batches.length,
                startedAt: at,
                finishedAt: '',
                durationMs: 0,
                batch: clone(value.batch),
                selection: null,
              }
              batches.push(pending)
            }
          } else if (action === 'select') {
            if (!pending) throw new Error('当前没有等待选择的批次')
            if (text(args.batchId, 200) !== pending.batchId) {
              throw new Error(`batchId 不匹配；应选择 ${pending.batchId}`)
            }
            const value = engine.select(
              { batchId: args.batchId, selected: args.selected },
              { includeAudit: true },
            )
            if (value?.ok) {
              pending.selection = clone(value.audit?.selected ?? value.selected)
              const { audit: _audit, ...modelValue } = value
              result = modelValue
            } else {
              result = value
            }
            if (value?.ok) {
              pending.finishedAt = now()
              pending.durationMs = Math.max(0, Date.parse(pending.finishedAt) - Date.parse(pending.startedAt))
              completed += 1
              pending = null
            }
          } else if (action === 'lookup') {
            result = engine.lookup(args.videoId)
          } else {
            throw new Error(`不支持的 action：${action}`)
          }
        } catch (error) {
          result = { ok: false, error: errorMessage(error) }
        }

        toolCalls.push({
          at,
          id,
          name: functionName || RECOMMEND_TOOL_NAME,
          arguments: args ?? null,
          result: clone(result),
          ok: result?.ok !== false,
        })
        append({
          role: 'tool',
          tool_call_id: id,
          content: JSON.stringify({
            ...result,
            allBatchesProcessed: completed >= batchCount,
          }),
        })
      }
    }
    return finalize('completed')
  } catch (error) {
    return finalize('failed', errorMessage(error))
  }
}
