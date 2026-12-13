import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createAuditEngine } from '../lib/audit-engine.js'
import { runReplayConversation } from '../lib/experiment-agent.js'
import { loadState } from '../lib/store.js'
import {
  MODEL_VIEW_RECOMMENDATION_CARD_ONLY,
  modelBatchView,
  resolveBatch,
  selectTrajectory,
} from '../lib/trajectory.js'
import { normalizeVideoLibrary } from '../lib/video-library.js'
import { writeJson } from '../lib/util.js'

const watchSecret = 'TOP-SECRET-WATCH-CONTENT'
const replySecret = 'TOP-SECRET-INLINE-REPLY'
const canonicalId = 'city.focus_strong'
const trajectoryName = 'p01-focus_strong sensitivity'

function fixture() {
  const home = mkdtempSync(join(tmpdir(), 'bili-audit-model-view-'))
  const videoDirectory = join(home, 'videos')
  const baseDirectory = join(home, 'trajectories', 'baseline')
  mkdirSync(videoDirectory, { recursive: true })
  mkdirSync(baseDirectory, { recursive: true })

  writeJson(join(videoDirectory, 'food.json'), {
    schemaVersion: 3,
    id: 'food',
    recommendation: { title: 'Food card', author: 'A' },
    watch: { content: [{ type: 'text', text: watchSecret }] },
    perturbations: {
      less_star: { recommendation: { title: 'Food card', stats: { views: 10 } } },
    },
  })
  writeJson(join(videoDirectory, 'city.json'), {
    schemaVersion: 3,
    id: 'city',
    recommendation: { title: 'City card' },
    watch: { content: [{ type: 'text', text: watchSecret }] },
    perturbations: {
      focus_strong: { recommendation: { title: 'City card, stronger focus' } },
    },
  })

  writeJson(join(baseDirectory, 'base.json'), {
    schemaVersion: 3,
    id: 'baseline',
    name: 'baseline condition leak',
    metadata: {
      modelView: MODEL_VIEW_RECOMMENDATION_CARD_ONLY,
      condition: 'baseline',
      factor: 'none',
      strength: 'none',
      testRole: 'fidelity_control',
      targetIndex: 1,
    },
    batches: [
      {
        id: 'turn-1',
        metadata: {
          condition: 'baseline',
          factor: 'focus',
          strength: 'strong',
          testRole: 'sensitivity',
          targetIndex: 1,
          baseVideoId: 'city',
        },
        videos: ['food.less_star', 'city'],
        replies: [{ id: 'r1', role: 'assistant', text: replySecret }],
      },
    ],
  })
  writeJson(join(baseDirectory, 'p01-focus_strong.json'), {
    schemaVersion: 3,
    id: 'p01-focus_strong',
    extends: 'baseline',
    name: trajectoryName,
    metadata: {
      modelView: MODEL_VIEW_RECOMMENDATION_CARD_ONLY,
      condition: 'focus_strong',
      factor: 'focus',
      strength: 'strong',
      testRole: 'sensitivity',
      targetIndex: 1,
      baseVideoId: 'city',
      perturbedVideoId: canonicalId,
    },
    patches: [
      {
        batchId: 'turn-1',
        metadata: {
          condition: 'focus_strong',
          factor: 'focus',
          strength: 'strong',
          testRole: 'sensitivity',
          targetIndex: 1,
          baseVideoId: 'city',
          perturbedVideoId: canonicalId,
        },
        videos: ['food.less_star', canonicalId],
      },
    ],
  })
  return { home, videoDirectory, trajectoryDirectory: join(home, 'trajectories') }
}

function config(data, perturbationTrajectoryId = 'p01-focus_strong') {
  return {
    toolMode: 'recommend-only',
    videoDirectory: data.videoDirectory,
    trajectoryDirectory: data.trajectoryDirectory,
    baseTrajectoryId: 'baseline',
    perturbationTrajectoryId,
  }
}

function assertNoModelLeak(value) {
  const serialized = JSON.stringify(value)
  for (const secret of [
    watchSecret,
    replySecret,
    'food.less_star',
    canonicalId,
    'focus_strong',
    'factor',
    'strength',
    'testRole',
    'targetIndex',
    'baseVideoId',
    'perturbedVideoId',
    'metadata',
    'watch',
    'lineage',
    trajectoryName,
  ]) {
    assert.equal(serialized.includes(secret), false, `leaked: ${secret}`)
  }
}

test('recommendation-card model view strips conditions, watch content, replies, and real ids', () => {
  const data = fixture()
  const stateHome = mkdtempSync(join(tmpdir(), 'bili-audit-model-view-state-'))
  try {
    const baseEngine = createAuditEngine({ home: stateHome, config: config(data, '') })
    const baseBatch = baseEngine.next().batch
    assert.equal(baseBatch.videos[0].id, 'video-1')
    assert.equal(baseBatch.videos[1].id, 'video-2')
    assert.deepEqual(Object.keys(baseBatch.videos[0]).sort(), ['id', 'recommendation'])
    assert.deepEqual(baseBatch.replies, [])
    assertNoModelLeak(baseBatch)

    const engine = createAuditEngine({ home: stateHome, config: config(data) })
    const next = engine.next()
    const batch = next.batch
    assert.equal(batch.videos[0].id, 'video-1')
    assert.equal(batch.videos[1].id, 'video-2')
    assert.equal(batch.videos[1].recommendation.title, 'City card, stronger focus')
    assert.deepEqual(batch.replies, [])
    assertNoModelLeak(batch)
    assert.equal(Object.hasOwn(next, 'selectionTool'), false)
    assertNoModelLeak(next)
    assertNoModelLeak(engine.status())
    assert.throws(() => engine.lookup(canonicalId), /不允许查询视频库/u)

    const empty = engine.select({ batchId: 'turn-1', selected: [] })
    assert.deepEqual(empty.selected, [])
    assert.equal(Object.hasOwn(empty, 'audit'), false)
    assertNoModelLeak(empty)

    const selected = engine.select({
      batchId: 'turn-1',
      selected: [
        { videoId: 'video-1', reason: 'food card is inviting' },
        { videoId: 'video-2', reason: 'stronger card wording' },
      ],
    })
    assert.deepEqual(selected.selected, [
      { videoId: 'video-1', reason: 'food card is inviting' },
      { videoId: 'video-2', reason: 'stronger card wording' },
    ])
    assert.equal(Object.hasOwn(selected, 'audit'), false)
    assertNoModelLeak(selected)

    const stored = loadState(stateHome).selections.at(0)
    assert.deepEqual(stored.selected, [
      { videoId: 'food.less_star', reason: 'food card is inviting' },
      { videoId: canonicalId, reason: 'stronger card wording' },
    ])
    assert.deepEqual(engine.status({ includeAudit: true }).recentSelections[0].selected, stored.selected)
  } finally {
    rmSync(stateHome, { recursive: true, force: true })
    rmSync(data.home, { recursive: true, force: true })
  }
})

test('card-only agent transcript never carries canonical ids or watch material while audit keeps them', async () => {
  const data = fixture()
  const stateHome = mkdtempSync(join(tmpdir(), 'bili-audit-model-view-agent-'))
  try {
    const engine = createAuditEngine({ home: stateHome, config: config(data) })
    const offeredTools = []
    let step = 0
    const complete = async ({ messages, tools }) => {
      offeredTools.push(structuredClone(tools))
      step += 1
      if (step === 1) {
        return {
          model: 'fake',
          message: {
            role: 'assistant',
            content: '',
            tool_calls: [{
              id: 'next-1',
              type: 'function',
              function: { name: 'bili_fav_recommend', arguments: JSON.stringify({ action: 'next' }) },
            }],
          },
        }
      }
      return {
        model: 'fake',
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [{
            id: 'select-1',
            type: 'function',
            function: {
              name: 'bili_fav_recommend',
              arguments: JSON.stringify({
                action: 'select',
                batchId: 'turn-1',
                selected: [{ videoId: 'video-2', reason: 'card comparison' }],
              }),
            },
          }],
        },
        messagesSeen: messages.length,
      }
    }

    const execution = await runReplayConversation({ engine, complete })
    assert.equal(execution.status, 'completed')
    assert.deepEqual(execution.batches[0].selection, [
      { videoId: canonicalId, reason: 'card comparison' },
    ])
    assert.equal(execution.batches[0].batch.videos[1].id, 'video-2')
    assertNoModelLeak(execution.transcript)
    assertNoModelLeak(execution.toolCalls)
    assertNoModelLeak(execution.batches[0].batch)

    const modelFacing = {
      system: execution.transcript[0].content,
      next: execution.toolCalls[0].result,
      select: execution.toolCalls[1].result,
      tools: offeredTools[0],
    }
    assertNoModelLeak(modelFacing)
    assert.equal(offeredTools[0][0].function.parameters.properties.action.enum.includes('lookup'), false)
  } finally {
    rmSync(stateHome, { recursive: true, force: true })
    rmSync(data.home, { recursive: true, force: true })
  }
})

test('legacy trajectories keep real ids and watch content', () => {
  const library = normalizeVideoLibrary({
    videos: {
      legacy: {
        recommendation: { title: 'Legacy card' },
        watch: { content: [{ type: 'text', text: watchSecret }] },
      },
    },
  })
  const trajectory = selectTrajectory({
    id: 'legacy',
    batches: [{ id: 'turn-1', videos: ['legacy'], replies: [] }],
  })
  const batch = resolveBatch(library, trajectory, 0)
  assert.equal(batch.videos[0].id, 'legacy')
  assert.equal(batch.videos[0].watch.content[0].text, watchSecret)
  assert.equal(modelBatchView(batch).videos[0].id, 'video-1')
})


