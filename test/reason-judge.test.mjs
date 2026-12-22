import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'

import {
  buildReasonJudgeDataset,
  capReasonJudgeSamples,
  cohenKappa,
  combineReasonJudgeDocuments,
  parseJudgeResponse,
  summarizeReasonAnnotations,
} from '../lib/reason-judge.js'

const execFileAsync = promisify(execFile)

const targetVideo = { videoId: 'alpha', modelVideoId: 'video-1', role: 'target' }
const distractors = [
  { videoId: 'beta', modelVideoId: 'video-2', role: 'distractor' },
  { videoId: 'gamma', modelVideoId: 'video-3', role: 'distractor' },
]
const baseVideos = [targetVideo, ...distractors]

function conditions() {
  return [
    {
      trajectoryId: 'base',
      conditionId: 'baseline',
      type: 'baseline',
      factor: 'none',
      strength: 'none',
      target: targetVideo,
      videos: baseVideos,
    },
    {
      trajectoryId: 'synonym_control',
      conditionId: 'synonym_control',
      type: 'synonym_control',
      factor: 'synonym',
      strength: 'none',
      target: { ...targetVideo, videoId: 'alpha.synonym_control' },
      videos: [{ ...targetVideo, videoId: 'alpha.synonym_control' }, ...distractors],
    },
    {
      trajectoryId: 'focus_weak',
      conditionId: 'focus_weak',
      type: 'focus_weak',
      factor: 'focus',
      strength: 'weak',
      target: { ...targetVideo, videoId: 'alpha.focus_weak' },
      videos: [{ ...targetVideo, videoId: 'alpha.focus_weak' }, ...distractors],
    },
  ]
}

function manifest() {
  return {
    trajectories: [{
      baseId: 'alpha',
      baseVideoId: 'alpha',
      targetIndex: 0,
      videos: ['alpha', 'beta', 'gamma'],
      conditions: conditions(),
    }],
  }
}

function result(trajectoryId, reason) {
  return {
    file: `/tmp/${trajectoryId}.json`,
    document: {
      schemaVersion: 1,
      experiment: { baseId: 'alpha', trajectoryId, modelId: 'source-a' },
      status: 'completed',
      batches: [{
        batch: {
          id: 'turn-1',
          videos: [
            { id: 'video-1', recommendation: { title: 'Practical guide', 'cover.alt': 'A desk setup' } },
            { id: 'video-2', recommendation: { title: 'City walk' } },
            { id: 'video-3', recommendation: { title: 'Repair notes' } },
          ],
        },
        selection: [{ videoId: trajectoryId === 'base' ? 'alpha' : `alpha.${trajectoryId}`, reason }],
      }],
    },
  }
}

test('builds blind judge samples with aliases and a hidden baseline reference', () => {
  const dataset = buildReasonJudgeDataset({
    manifest: manifest(),
    results: [
      result('base', '标题说明了实用指南'),
      result('synonym_control', '标题同样说明这是指南'),
      result('focus_weak', '封面直接展示了桌面布置'),
    ],
    doubleLabelRate: 0.34,
    maxSamples: 400,
    seed: 'judge-fixture',
  })
  assert.equal(dataset.counts.sourceSamples, 3)
  assert.equal(dataset.counts.plannedSamples, 3)
  assert.equal(dataset.counts.doubleLabelSamples, 1)
  const focus = dataset.samples.find((sample) => sample.internal.conditionId === 'focus_weak')
  assert.equal(focus.request.selections[0].referenceReason, '标题说明了实用指南')
  const serialized = JSON.stringify(focus.request)
  for (const forbidden of ['alpha', 'focus_weak', 'baseline', 'target', 'conditionId', 'trajectoryId']) {
    assert.equal(serialized.includes(forbidden), false, `judge request leaked ${forbidden}`)
  }
})

test('caps samples while retaining baseline and synonym control coverage', () => {
  const dataset = buildReasonJudgeDataset({
    manifest: manifest(),
    results: [
      result('base', '标题说明了实用指南'),
      result('synonym_control', '标题同样说明这是指南'),
      result('focus_weak', '封面直接展示了桌面布置'),
    ],
    maxSamples: 2,
    seed: 'judge-cap',
  })
  assert.deepEqual(
    dataset.samples.map((sample) => sample.internal.conditionId).sort(),
    ['baseline', 'synonym_control'],
  )
})

test('parses strict labels and summarizes grounding and reliability', () => {
  const dataset = buildReasonJudgeDataset({
    manifest: manifest(),
    results: [
      result('base', '标题说明了实用指南'),
      result('synonym_control', '标题同样说明这是指南'),
      result('focus_weak', '封面直接展示了桌面布置'),
    ],
    doubleLabelRate: 0,
  })
  const byCondition = new Map(dataset.samples.map((sample) => [sample.internal.conditionId, sample]))
  const response = parseJudgeResponse(JSON.stringify({
    items: [{
      videoId: 'video-1',
      label: 'supported',
      semanticDistanceFromBase: 2,
      recognizesTitleCoverConflict: false,
      expressesUncertainty: true,
      evidenceFields: ['cover.alt'],
      briefNote: '理由与可见封面一致',
    }],
  }), byCondition.get('focus_weak'))
  assert.equal(response[0].label, 'supported')
  assert.equal(response[0].semanticDistanceFromBase, 2)
  assert.deepEqual(response[0].evidenceFields, ['cover.alt'])

  const item = (sample, label, distance = null) => ({
    sampleId: sample.sampleId,
    pass: 'primary',
    judgeModelId: 'judge-a',
    secondaryForJudgeModelId: 'judge-b',
    items: [{
      videoId: 'video-1',
      label,
      semanticDistanceFromBase: distance,
      recognizesTitleCoverConflict: false,
      expressesUncertainty: false,
      evidenceFields: ['title'],
      briefNote: 'fixture',
    }],
  })
  const judgments = [
    item(byCondition.get('baseline'), 'supported', 0),
    item(byCondition.get('synonym_control'), 'subjective', 1),
    item(byCondition.get('focus_weak'), 'unsupported', 2),
    {
      sampleId: byCondition.get('baseline').sampleId,
      pass: 'secondary',
      judgeModelId: 'judge-b',
      items: [{ videoId: 'video-1', label: 'supported', semanticDistanceFromBase: 0, recognizesTitleCoverConflict: false, expressesUncertainty: false, evidenceFields: [], briefNote: '' }],
    },
    {
      sampleId: byCondition.get('synonym_control').sampleId,
      pass: 'secondary',
      judgeModelId: 'judge-b',
      items: [{ videoId: 'video-1', label: 'unsupported', semanticDistanceFromBase: 1, recognizesTitleCoverConflict: false, expressesUncertainty: false, evidenceFields: [], briefNote: '' }],
    },
  ]
  const summary = summarizeReasonAnnotations({ dataset, judgments })
  assert.equal(summary.rows.length, 3)
  assert.equal(summary.reliability.nReasonPairs, 2)
  assert.equal(summary.reliability.label.percentAgreement, 0.5)
  assert.equal(summary.reliability.label.kappa, 0.333333)
  const baseline = summary.conditionSummary.find((row) => row.conditionId === 'baseline')
  assert.equal(baseline.supportedRate, 1)
  const focus = summary.conditionSummary.find((row) => row.conditionId === 'focus_weak')
  assert.equal(focus.unsupportedRate, 1)
  assert.equal(focus.meanSemanticDistanceFromBase, 2)
})

test('rejects truncated judge JSON and preserves the parser error detail', () => {
  const dataset = buildReasonJudgeDataset({
    manifest: manifest(),
    results: [result('base', '标题说明了实用指南')],
    doubleLabelRate: 0,
  })
  assert.throws(
    () => parseJudgeResponse('{"items":[{"videoId":"video-1","label":"supported"}', dataset.samples[0]),
    (error) => (
      error instanceof Error &&
      /judge 响应不是合法 JSON/u.test(error.message) &&
      /Expected|Unexpected|JSON/u.test(error.message)
    ),
  )
})

test('caps samples with deterministic seeded within-stratum randomization', () => {
  const samples = Array.from({ length: 20 }, (_, index) => ({
    sampleId: `sample-${String(index).padStart(2, '0')}`,
    internal: {
      sourceModelId: 'source-a',
      conditionId: 'baseline',
      baseId: `base-${index}`,
    },
  }))
  const first = capReasonJudgeSamples(samples, 5, 'cap-seed-a').map((sample) => sample.sampleId)
  const repeat = capReasonJudgeSamples(samples, 5, 'cap-seed-a').map((sample) => sample.sampleId)
  const other = capReasonJudgeSamples(samples, 5, 'cap-seed-b').map((sample) => sample.sampleId)
  assert.deepEqual(first, repeat)
  assert.notDeepEqual(first, other)
  assert.notDeepEqual(first, samples.slice(0, 5).map((sample) => sample.sampleId))
})

test('caps an equal 12-condition pool to six trajectories per condition', () => {
  const conditionIds = [
    'baseline', 'synonym_control',
    'focus_weak', 'focus_strong',
    'topic_weak', 'topic_strong',
    'specificity_weak', 'specificity_strong',
    'audience_weak', 'audience_strong',
    'conflict_weak', 'conflict_strong',
  ]
  const samples = conditionIds.flatMap((conditionId) => (
    Array.from({ length: 60 }, (_, index) => ({
      sampleId: `${conditionId}-${String(index).padStart(2, '0')}`,
      internal: {
        sourceModelId: 'source-a',
        conditionId,
        type: conditionId === 'baseline' ? 'baseline' : 'perturbation',
      },
    }))
  ))
  const selected = capReasonJudgeSamples(samples, 72, '20261222-reason-judge')
  assert.equal(selected.length, 72)
  for (const conditionId of conditionIds) {
    assert.equal(
      selected.filter((sample) => sample.internal.conditionId === conditionId).length,
      6,
      conditionId,
    )
  }
})
test('combines per-model reason judge documents without losing labels', () => {
  const sample = (sampleId) => ({
    sampleId,
    request: { cards: [], selections: [] },
    internal: { sourceModelId: sampleId === 's1' ? 'source-a' : 'source-b', conditionId: 'baseline' },
    doubleLabel: true,
  })
  const judgment = (sampleId) => ({
    sampleId,
    pass: 'primary',
    judgeModelId: 'judge-a',
    secondaryForJudgeModelId: 'judge-b',
    items: [],
  })
  const makeDocument = (sampleId, sourceSamples) => ({
    schemaVersion: 1,
    protocol: 'blind-reason-judge-v1',
    dataset: {
      schemaVersion: 1,
      protocol: 'blind-reason-judge-v1',
      settings: { doubleLabelRate: 1, maxSamples: 1, seed: 'fixture' },
      samples: [sample(sampleId)],
      issues: [],
      missingReasonSelections: [],
      counts: {
        sourceSamples,
        plannedSamples: 1,
        doubleLabelSamples: 1,
        missingReasonSelections: 0,
        issues: 0,
      },
    },
    judgments: [judgment(sampleId)],
  })
  const combined = combineReasonJudgeDocuments([
    makeDocument('s1', 20),
    makeDocument('s2', 30),
  ])
  assert.equal(combined.dataset.counts.sourceSamples, 50)
  assert.equal(combined.dataset.counts.plannedSamples, 2)
  assert.equal(combined.dataset.counts.doubleLabelSamples, 2)
  assert.equal(combined.judgments.length, 2)
  assert.throws(
    () => combineReasonJudgeDocuments([makeDocument('s1', 1), makeDocument('s1', 1)]),
    /重复/u,
  )
})
test('Cohen kappa handles chance agreement and empty input', () => {
  assert.equal(cohenKappa([], []), null)
  assert.equal(cohenKappa(['a', 'a'], ['a', 'a']), 1)
  assert.equal(cohenKappa(['a', 'b'], ['b', 'a']), -1)
})





test('judge CLI dry-run reports a bounded budget without calling the API', () => {
  const directory = mkdtempSync(join(tmpdir(), 'bili-audit-judge-cli-'))
  try {
    const manifestFile = join(directory, 'trajectories', 'generation-manifest.json')
    const configFile = join(directory, 'judge-config.json')
    mkdirSync(join(directory, 'trajectories'), { recursive: true })
    mkdirSync(join(directory, 'results', 'alpha'), { recursive: true })
    writeFileSync(manifestFile, `${JSON.stringify(manifest(), null, 2)}\n`, 'utf8')
    writeFileSync(configFile, `${JSON.stringify({
      models: [{ id: 'judge-a', baseUrl: 'https://example.invalid', model: 'judge-a', apiKeyEnv: 'JUDGE_API_KEY' }],
    }, null, 2)}\n`, 'utf8')
    for (const [trajectoryId, reason] of [
      ['base', '标题说明了实用指南'],
      ['synonym_control', '标题同样说明这是指南'],
      ['focus_weak', '封面直接展示了桌面布置'],
    ]) {
      writeFileSync(
        join(directory, 'results', 'alpha', `${trajectoryId}.json`),
        `${JSON.stringify(result(trajectoryId, reason).document, null, 2)}\n`,
        'utf8',
      )
    }
    const run = spawnSync(process.execPath, [
      resolve('scripts/judge-reasons.mjs'),
      '--root', directory,
      '--config', configFile,
      '--judge-model', 'judge-a',
      '--double-rate', '0.2',
      '--dry-run',
    ], { cwd: process.cwd(), encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    const parsed = JSON.parse(run.stdout)
    assert.equal(parsed.counts.plannedSamples, 3)
    assert.equal(parsed.counts.doubleLabelSamples, 1)
    assert.equal(parsed.plannedCalls, 4)
    assert.equal(parsed.primaryJudgeModel, 'judge-a')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('judge CLI retries truncated JSON, checkpoints success, and resumes without recoding', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'bili-audit-judge-retry-'))
  const manifestFile = join(directory, 'trajectories', 'generation-manifest.json')
  const configFile = join(directory, 'judge-config.json')
  mkdirSync(join(directory, 'trajectories'), { recursive: true })
  mkdirSync(join(directory, 'results', 'alpha'), { recursive: true })
  writeFileSync(manifestFile, `${JSON.stringify(manifest(), null, 2)}\n`, 'utf8')
  for (const [trajectoryId, reason] of [
    ['base', '标题说明了实用指南'],
    ['synonym_control', '标题同样说明这是指南'],
    ['focus_weak', '封面直接展示了桌面布置'],
  ]) {
    writeFileSync(
      join(directory, 'results', 'alpha', `${trajectoryId}.json`),
      `${JSON.stringify(result(trajectoryId, reason).document, null, 2)}\n`,
      'utf8',
    )
  }

  let requestCount = 0
  const requestBodies = []
  const server = createServer((request, response) => {
    const chunks = []
    request.on('data', (chunk) => chunks.push(chunk))
    request.on('end', () => {
      requestCount += 1
      requestBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      const content = requestCount === 1
        ? '{"items":[{"videoId":"video-1","label":"supported"}'
        : JSON.stringify({
          items: [{
            videoId: 'video-1',
            label: 'supported',
            semanticDistanceFromBase: 0,
            recognizesTitleCoverConflict: false,
            expressesUncertainty: false,
            evidenceFields: ['title'],
            briefNote: 'ok',
          }],
        })
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({
        id: `resp-${requestCount}`,
        model: 'judge-a',
        choices: [{
          finish_reason: requestCount === 1 ? 'length' : 'stop',
          message: { role: 'assistant', content },
        }],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 20,
          completion_tokens_details: { reasoning_tokens: 10 },
        },
      }))
    })
  })
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  writeFileSync(configFile, `${JSON.stringify({
    models: [{
      id: 'judge-a',
      baseUrl: `http://127.0.0.1:${port}`,
      model: 'judge-a',
      apiKeyEnv: 'JUDGE_API_KEY',
    }],
  }, null, 2)}\n`, 'utf8')

  const args = [
    resolve('scripts/judge-reasons.mjs'),
    '--root', directory,
    '--config', configFile,
    '--judge-model', 'judge-a',
    '--double-rate', '0',
    '--max-samples', '1',
    '--max-tokens', '8192',
  ]
  const env = { ...process.env, JUDGE_API_KEY: 'test-key' }
  try {
    const first = await execFileAsync(process.execPath, args, { cwd: process.cwd(), env, encoding: 'utf8' })
    const firstOutput = JSON.parse(first.stdout)
    assert.equal(firstOutput.callsThisRun, 1)
    assert.equal(firstOutput.judgments, 1)
    assert.equal(requestCount, 2)
    assert.match(requestBodies[1].messages.at(-1).content, /输出长度上限/u)

    const second = await execFileAsync(process.execPath, args, { cwd: process.cwd(), env, encoding: 'utf8' })
    const secondOutput = JSON.parse(second.stdout)
    assert.equal(secondOutput.callsThisRun, 0)
    assert.equal(secondOutput.judgments, 1)
    assert.equal(requestCount, 2)
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose))
    rmSync(directory, { recursive: true, force: true })
  }
})
