import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import {
  buildReasonJudgeDataset,
  cohenKappa,
  parseJudgeResponse,
  summarizeReasonAnnotations,
} from '../lib/reason-judge.js'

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
