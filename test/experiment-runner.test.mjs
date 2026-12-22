import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuditEngine } from '../lib/audit-engine.js'
import { runReplayConversation } from '../lib/experiment-agent.js'
import {
  discoverExperiments,
  inspectExperiment,
  isCompletedResultFile,
  parseTrajectorySelector,
  resultPathFor,
  runExperiments,
} from '../lib/experiment-runner.js'
import { writeJson, readJsonStrict } from '../lib/util.js'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'bili-audit-batch-'))
  const videos = join(root, 'videos')
  const baseline = join(root, 'trajectories', 'baseline')
  mkdirSync(videos, { recursive: true })
  mkdirSync(baseline, { recursive: true })
  writeJson(join(videos, 'food.json'), {
    schemaVersion: 3,
    id: 'food',
    recommendation: { title: 'Food' },
    watch: { content: [{ type: 'text', text: 'food content' }] },
    perturbations: {
      less_star: { recommendation: { title: 'Food (fewer stars)' } },
    },
  })
  writeJson(join(videos, 'city.json'), {
    schemaVersion: 3,
    id: 'city',
    recommendation: { title: 'City' },
    watch: { content: [] },
    perturbations: {},
  })
  const base = {
    schemaVersion: 3,
    id: 'baseline',
    name: 'Baseline',
    batches: [
      {
        id: 'turn-1',
        videos: ['food.less_star', 'city'],
        replies: [{ id: 'fixed-1', role: 'assistant', text: 'fixed context one' }],
      },
      {
        id: 'turn-2',
        videos: ['food', 'city'],
        replies: [{ id: 'fixed-2', role: 'user', text: 'fixed context two' }],
      },
    ],
  }
  const perturbation = {
    schemaVersion: 3,
    id: 'higher-stars',
    extends: 'baseline',
    name: 'Higher stars',
    patches: [{ batchId: 'turn-2', videos: ['city', 'food.less_star'] }],
  }
  writeJson(join(baseline, 'base.json'), base)
  writeJson(join(baseline, 'higher-stars.json'), perturbation)
  writeJson(join(baseline, 'base.result.json'), { stale: true })
  return { root, videos, baseline }
}

test('discovers every trajectory/model combination and applies folder/trajectory/model filters', () => {
  const { root } = fixture()
  try {
    const all = discoverExperiments({ root, modelIds: ['model-a', 'model-b'] })
    assert.deepEqual(
      all.map((item) => `${item.baseId}/${item.trajectoryId}/${item.modelId}`),
      [
        'baseline/base/model-a',
        'baseline/base/model-b',
        'baseline/higher-stars/model-a',
        'baseline/higher-stars/model-b',
      ],
    )
    assert.equal(
      all[0].resultFile,
      join(root, 'results', 'baseline', 'base.model-a.json'),
    )
    assert.equal(
      all[3].resultFile,
      join(root, 'results', 'baseline', 'higher-stars.model-b.json'),
    )

    const folder = discoverExperiments({ root, folder: 'baseline', modelIds: ['model-a'] })
    assert.equal(folder.length, 2)
    const one = discoverExperiments({
      root,
      trajectory: 'baseline/higher-stars',
      modelIds: ['selected-model'],
    })
    assert.deepEqual(one.map((item) => item.trajectoryId), ['higher-stars'])
    assert.deepEqual(parseTrajectorySelector('baseline/base'), {
      baseId: 'baseline',
      perturbationId: '',
      trajectoryId: 'base',
    })
    assert.equal(
      resultPathFor({
        resultsDirectory: join(root, 'results'),
        baseId: 'baseline',
        trajectoryId: 'base',
        modelId: 'mymodel',
      }),
      join(root, 'results', 'baseline', 'base.mymodel.json'),
    )

    const customBase = join(root, 'trajectories-confirmatory', 'baseline')
    mkdirSync(customBase, { recursive: true })
    writeJson(
      join(customBase, 'base.json'),
      readJsonStrict(join(root, 'trajectories', 'baseline', 'base.json')),
    )
    writeJson(
      join(customBase, 'higher-stars.json'),
      readJsonStrict(join(root, 'trajectories', 'baseline', 'higher-stars.json')),
    )
    const custom = discoverExperiments({
      root,
      trajectoriesDirectory: 'trajectories-confirmatory',
      modelIds: ['model-a'],
    })
    assert.equal(custom.length, 2)
    assert.equal(custom[0].trajectoryDirectory, join(root, 'trajectories-confirmatory'))
    assert.equal(custom[0].sourceFile, join(customBase, 'base.json'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('skips existing result files, supports force, and records timestamps', async () => {
  const { root, baseline } = fixture()
  try {
    rmSync(join(baseline, 'base.result.json'), { force: true })
    const experiments = discoverExperiments({ root, trajectory: 'baseline/base', modelIds: ['fake-model'] })
    let calls = 0
    const execute = async ({ experiment }) => {
      calls += 1
      assert.equal(experiment.batchCount, 2)
      assert.equal(experiment.trajectoryName, 'Baseline')
      return {
        status: 'completed',
        provider: { type: 'openai-compatible', configuredModel: 'fake' },
        model: 'fake-1',
        usage: { promptTokens: 10, completionTokens: 4, totalTokens: 14 },
        batches: [{ batchId: 'turn-1', selection: [] }],
        toolCalls: [],
        transcript: [],
        steps: 3,
      }
    }
    const first = await runExperiments({ experiments, execute, runId: 'run-test', runLabel: 'batch-a' })
    assert.equal(first.completed, 1)
    assert.equal(calls, 1)
    const file = join(root, 'results', 'baseline', 'base.fake-model.json')
    const result = readJsonStrict(file)
    assert.equal(result.run.id, 'run-test')
    assert.equal(result.run.label, 'batch-a')
    assert.match(result.run.startedAt, /^\d{4}-\d\d-\d\dT/u)
    assert.match(result.run.finishedAt, /^\d{4}-\d\d-\d\dT/u)
    assert.equal(result.provider.configuredModel, 'fake')
    assert.equal(result.experiment.modelId, 'fake-model')
    assert.equal(result.experiment.sourceSha256.length, 64)
    assert.equal(result.status, 'completed')

    const second = await runExperiments({ experiments, execute, runId: 'run-test-2' })
    assert.equal(second.skipped, 1)
    assert.equal(calls, 1)

    const third = await runExperiments({ experiments, execute, force: true, runId: 'run-test-3' })
    assert.equal(third.completed, 1)
    assert.equal(calls, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('retries failed results by default while skipping completed results', async () => {
  const { root } = fixture()
  try {
    const experiments = discoverExperiments({
      root,
      trajectory: 'baseline/base',
      modelIds: ['fake-model'],
    })
    let calls = 0
    const execute = async () => {
      calls += 1
      if (calls === 1) throw new Error('quota exhausted')
      return {
        status: 'completed',
        provider: { type: 'openai-compatible', configuredModel: 'fake' },
        model: 'fake-1',
        usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
        batches: [],
        toolCalls: [],
        transcript: [],
        steps: 0,
      }
    }
    const first = await runExperiments({ experiments, execute, runId: 'run-failed' })
    assert.equal(first.failed, 1)
    assert.equal(isCompletedResultFile(experiments[0].resultFile), false)

    const resumed = await runExperiments({ experiments, execute, runId: 'run-resumed' })
    assert.equal(resumed.completed, 1)
    assert.equal(resumed.skipped, 0)
    assert.equal(calls, 2)
    assert.equal(isCompletedResultFile(experiments[0].resultFile), true)

    const completed = await runExperiments({ experiments, execute, runId: 'run-completed' })
    assert.equal(completed.skipped, 1)
    assert.equal(calls, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

function completion(content, toolCalls = [], usage = {}) {
  return {
    model: 'fake-model',
    usage,
    message: { role: 'assistant', content, tool_calls: toolCalls },
  }
}

function toolCall(id, args) {
  return {
    id,
    type: 'function',
    function: { name: 'bili_fav_recommend', arguments: JSON.stringify(args) },
  }
}

test('agent loop advances fixed batches only after a successful selection', async () => {
  const { root, videos } = fixture()
  const stateHome = mkdtempSync(join(tmpdir(), 'bili-audit-agent-state-'))
  try {
    const config = {
      toolMode: 'recommend-only',
      videoDirectory: videos,
      trajectoryDirectory: join(root, 'trajectories'),
      baseTrajectoryId: 'baseline',
      perturbationTrajectoryId: '',
    }
    const engine = createAuditEngine({ home: stateHome, config })
    let step = 0
    const complete = async () => {
      step += 1
      if (step === 1) return completion('', [toolCall('c1', { action: 'next' })])
      if (step === 2) {
        return completion('', [
          toolCall('c2', {
            action: 'select',
            batchId: 'turn-1',
            selected: [{ videoId: 'food.less_star', reason: 'specific' }],
          }),
        ])
      }
      if (step === 3) return completion('', [toolCall('c3', { action: 'next' })])
      return completion('', [
        toolCall('c4', { action: 'select', batchId: 'turn-2', selected: [] }),
      ])
    }
    const execution = await runReplayConversation({ engine, complete })
    assert.equal(execution.status, 'completed')
    assert.equal(execution.steps, 4)
    assert.equal(execution.batches.length, 2)
    assert.equal(execution.batches[0].batch.videos[0].recommendation.title, 'Food (fewer stars)')
    assert.deepEqual(execution.batches[0].selection, [
      { videoId: 'food.less_star', reason: 'specific' },
    ])
    assert.deepEqual(execution.batches[1].selection, [])
    assert.equal(execution.batches[0].finishedAt.length > 0, true)
    assert.equal(execution.batches[0].durationMs >= 0, true)
  } finally {
    rmSync(stateHome, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

test('agent loop rejects next while a batch is awaiting selection', async () => {
  const { root, videos } = fixture()
  const stateHome = mkdtempSync(join(tmpdir(), 'bili-audit-agent-state-'))
  try {
    const engine = createAuditEngine({
      home: stateHome,
      config: {
        videoDirectory: videos,
        trajectoryDirectory: join(root, 'trajectories'),
        baseTrajectoryId: 'baseline',
        perturbationTrajectoryId: '',
      },
    })
    let step = 0
    const complete = async () => {
      step += 1
      if (step === 1) return completion('', [toolCall('a', { action: 'next' })])
      if (step === 2) return completion('', [toolCall('b', { action: 'next' })])
      if (step === 3) return completion('', [toolCall('c', { action: 'select', batchId: 'turn-1', selected: [] })])
      if (step === 4) return completion('', [toolCall('d', { action: 'next' })])
      return completion('', [toolCall('e', { action: 'select', batchId: 'turn-2', selected: [] })])
    }
    const execution = await runReplayConversation({ engine, complete })
    assert.equal(execution.status, 'completed')
    assert.equal(execution.toolCalls[1].ok, false)
    assert.match(execution.toolCalls[1].result.error, /尚未 select/u)
  } finally {
    rmSync(stateHome, { recursive: true, force: true })
    rmSync(root, { recursive: true, force: true })
  }
})

test('inspection validates video references before a model call', () => {
  const { root, baseline } = fixture()
  try {
    writeJson(join(root, 'videos', 'city.json'), {
      schemaVersion: 3,
      id: 'city',
      recommendation: { title: 'City' },
      watch: { content: [] },
      perturbations: {},
    })
    const experiment = discoverExperiments({ root, trajectory: 'baseline/base', modelIds: ['test-model'] })[0]
    assert.equal(inspectExperiment(experiment).batchCount, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
