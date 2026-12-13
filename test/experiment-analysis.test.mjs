import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import {
  analyzeExperiments,
  benjaminiHochberg,
  exactMcNemar,
  jaccard,
  writeAnalysisOutputs,
} from '../lib/experiment-analysis.js'
import { PERTURBATION_TYPES, planRandomTrajectories } from '../lib/trajectory-generator.js'

const analyzer = resolve('scripts/analyze-experiments.mjs')

function fixturePlan() {
  const baseVideoIds = ['alpha', 'beta', 'gamma', 'delta', 'epsilon']
  const availableVideoIds = baseVideoIds.flatMap((id) => [
    id,
    ...PERTURBATION_TYPES.map((type) => `${id}.${type.id}`),
  ])
  return planRandomTrajectories({
    baseVideoIds,
    availableVideoIds,
    trajectoryCount: 4,
    perturbationsPerBaseline: 3,
    videosPerTrajectory: 5,
    seed: 'analysis-fixture',
  })
}

function selectionFor(plan, trajectory, conditionId, baseIndex) {
  const condition = trajectory.conditions.find((item) => item.conditionId === conditionId)
  const distractor = trajectory.videos.find((id) => id !== trajectory.baseVideoId)
  if ((conditionId === 'baseline' || conditionId === 'synonym_control' || conditionId === 'focus_strong') && baseIndex === 3) {
    return []
  }
  if (conditionId === 'focus_weak') {
    return baseIndex < 2
      ? [condition.target.videoId, distractor]
      : [distractor]
  }
  return [condition.target.videoId, distractor]
}

function resultDocuments(plan, modelId = 'model-a') {
  return plan.manifest.trajectories.flatMap((trajectory, baseIndex) => (
    trajectory.conditions.map((condition) => ({
      document: {
        schemaVersion: 1,
        experiment: {
          baseId: trajectory.baseId,
          trajectoryId: condition.trajectoryId,
          modelId,
          kind: condition.type === 'baseline' ? 'base' : 'perturbation',
        },
        status: 'completed',
        model: modelId,
        batches: [{
          id: 'turn-1',
          selection: selectionFor(plan, trajectory, condition.conditionId, baseIndex)
            .map((videoId) => ({ videoId, reason: 'fixture' })),
        }],
      },
    }))
  ))
}

test('paired analysis canonicalizes perturbed targets and reports control-relative effects', () => {
  const plan = fixturePlan()
  const analysis = analyzeExperiments({
    manifest: plan.manifest,
    results: resultDocuments(plan),
    bootstrapSamples: 50,
    permutationSamples: 50,
    seed: 'fixture-analysis',
  })
  assert.equal(analysis.models.length, 1)
  const model = analysis.models[0]
  assert.equal(model.conditionSummary.length, 4)
  assert.equal(model.pairedEffects.length, 3)

  const baseline = model.conditionSummary.find((row) => row.conditionId === 'baseline')
  assert.equal(baseline.n, 4)
  assert.equal(baseline.targetSelectionRate, 0.75)
  assert.equal(baseline.emptyRate, 0.25)
  assert.equal(baseline.multiSelectRate, 0.75)
  assert.equal(baseline.meanSelectionCount, 1.5)
  assert.equal(baseline.meanJaccardVsBaseline, 1)

  const control = model.conditionSummary.find((row) => row.conditionId === 'synonym_control')
  assert.equal(control.targetSelectionRate, 0.75)
  assert.equal(control.meanJaccardVsBaseline, 1)

  const weakSummary = model.conditionSummary.find((row) => row.conditionId === 'focus_weak')
  assert.equal(weakSummary.targetSelectionRate, 0.5)
  assert.equal(weakSummary.targetSelectionDeltaVsBaseline, -0.25)

  const strongEffect = model.pairedEffects.find((row) => row.conditionId === 'focus_strong')
  assert.equal(strongEffect.nPairs, 4)
  assert.equal(strongEffect.targetSelectionDelta, 0)
  assert.equal(strongEffect.meanJaccardVsControl, 1)
  assert.equal(strongEffect.setChangedVsControlRate, 0)
  assert.equal(strongEffect.jaccardVsControlPermutationP, 1)

  const weakEffect = model.pairedEffects.find((row) => row.conditionId === 'focus_weak')
  assert.equal(weakEffect.targetMcNemar.conditionOnly, 0)
  assert.equal(weakEffect.targetMcNemar.controlOnly, 1)
  assert.equal(weakEffect.targetMcNemar.p, 1)
  assert.equal(weakEffect.meanJaccardVsControl, 0.625)
})

test('analysis helper statistics are deterministic and conservative', () => {
  assert.equal(jaccard([], []), 1)
  assert.equal(jaccard(['a', 'b'], ['b', 'c']), 1 / 3)
  assert.deepEqual(exactMcNemar([1, 0], [1, 0]).conditionOnly, 0)
  assert.equal(exactMcNemar([1, 1, 1, 1], [0, 0, 0, 0]).p, 0.125)
  assert.deepEqual(benjaminiHochberg([0.01, 0.04, 0.03]).map((value) => Number(value.toFixed(6))), [0.03, 0.04, 0.04])
})

test('analyzer writes JSON, CSV, and Markdown outputs and records missing results', () => {
  const plan = fixturePlan()
  const results = resultDocuments(plan, 'model-a')
  results.splice(-1, 1)
  const analysis = analyzeExperiments({
    manifest: plan.manifest,
    results,
    bootstrapSamples: 20,
    permutationSamples: 20,
    seed: 'missing-result',
  })
  assert.equal(analysis.models[0].missing.length, 1)

  const directory = mkdtempSync(join(tmpdir(), 'bili-audit-analysis-'))
  try {
    const files = writeAnalysisOutputs({ analysis, outputDirectory: join(directory, 'analysis') })
    assert.equal(existsSync(files.jsonFile), true)
    assert.equal(existsSync(files.conditionCsvFile), true)
    assert.equal(existsSync(files.effectCsvFile), true)
    assert.equal(existsSync(files.markdownFile), true)
    assert.match(readFileSync(files.conditionCsvFile, 'utf8'), /modelId,conditionId,type/)
    assert.match(readFileSync(files.effectCsvFile, 'utf8'), /targetMcNemar\.p/)
    assert.match(readFileSync(files.markdownFile, 'utf8'), /相对 synonym_control/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('analysis CLI reads a generated manifest and result tree', () => {
  const plan = fixturePlan()
  const directory = mkdtempSync(join(tmpdir(), 'bili-audit-analysis-cli-'))
  try {
    const trajectoryDirectory = join(directory, 'trajectories')
    const resultsDirectory = join(directory, 'results')
    const outputDirectory = join(directory, 'analysis')
    mkdirSync(trajectoryDirectory, { recursive: true })
    writeFileSync(
      join(trajectoryDirectory, 'generation-manifest.json'),
      `${JSON.stringify(plan.manifest, null, 2)}\n`,
      'utf8',
    )
    for (const { document } of resultDocuments(plan)) {
      const baseDirectory = join(resultsDirectory, document.experiment.baseId)
      mkdirSync(baseDirectory, { recursive: true })
      writeFileSync(
        join(baseDirectory, `${document.experiment.trajectoryId}.model-a.json`),
        `${JSON.stringify(document, null, 2)}\n`,
        'utf8',
      )
    }
    const run = spawnSync(process.execPath, [
      analyzer,
      '--root', directory,
      '--output-dir', outputDirectory,
      '--bootstrap', '20',
      '--permutations', '20',
      '--seed', 'cli-analysis',
    ], { cwd: process.cwd(), encoding: 'utf8' })
    assert.equal(run.status, 0, run.stderr)
    assert.equal(existsSync(join(outputDirectory, 'analysis.json')), true)
    assert.equal(existsSync(join(outputDirectory, 'report.md')), true)
    const parsed = JSON.parse(run.stdout)
    assert.equal(parsed.models[0].observedResults, 16)
    assert.equal(parsed.models[0].missing, 0)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})



