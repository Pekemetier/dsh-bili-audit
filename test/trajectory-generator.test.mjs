import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import {
  PERTURBATION_SELECTION_POLICY,
  PERTURBATION_TYPES,
  TARGET_SAMPLING_POLICY,
  planRandomTrajectories,
  selectPerturbationsPaired,
} from '../lib/trajectory-generator.js'
import {
  MODEL_VIEW_RECOMMENDATION_CARD_ONLY,
  loadTrajectorySelection,
  modelVideoAlias,
} from '../lib/trajectory.js'

const generator = resolve('scripts/generate-trajectories.mjs')

function syntheticLibrary(baseCount = 9) {
  const baseVideoIds = Array.from({ length: baseCount }, (_, index) => `video-${String(index + 1).padStart(2, '0')}`)
  const availableVideoIds = baseVideoIds.flatMap((id) => [
    id,
    ...PERTURBATION_TYPES.map((type) => `${id}.${type.id}`),
  ])
  return { baseVideoIds, availableVideoIds }
}

function planOptions(overrides = {}) {
  const { baseVideoIds, availableVideoIds } = syntheticLibrary()
  return {
    baseVideoIds,
    availableVideoIds,
    trajectoryCount: 3,
    perturbationsPerBaseline: 4,
    videosPerTrajectory: 5,
    seed: 'paired-audit-seed',
    targetIndex: 'auto',
    ...overrides,
  }
}

function run(args) {
  return spawnSync(process.execPath, [generator, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
  })
}

function writeSyntheticVideoFile(directory, id) {
  const perturbations = Object.fromEntries(
    PERTURBATION_TYPES.map((type) => [
      type.id,
      { recommendation: { title: `${id} ${type.id}` } },
    ]),
  )
  writeFileSync(
    join(directory, `${id}.json`),
    `${JSON.stringify({
      schemaVersion: 3,
      id,
      recommendation: {
        title: id,
        author: 'tester',
        duration: 120,
        stats: { views: 1000, likes: 100 },
      },
      perturbations,
    }, null, 2)}\n`,
    'utf8',
  )
}

test('same seed creates reproducible baseline and strictly paired perturbation plans', () => {
  const first = planRandomTrajectories(planOptions())
  const second = planRandomTrajectories(planOptions())
  assert.deepEqual(first, second)

  assert.equal(first.documents.length, 3)
  assert.equal(first.manifest.perturbationSelection.policy, PERTURBATION_SELECTION_POLICY)
  assert.equal(first.manifest.perturbationSelection.status, 'predeclared')

  for (const item of first.documents) {
    const batch = item.baseDocument.batches[0]
    const manifestItem = first.manifest.trajectories.find((entry) => entry.baseId === item.baseId)
    assert.equal(item.baseDocument.metadata.modelView, MODEL_VIEW_RECOMMENDATION_CARD_ONLY)
    assert.equal(item.baseDocument.batches.length, 1)
    assert.equal(batch.id, 'turn-1')
    assert.equal(batch.videos.length, 5)
    assert.equal(new Set(batch.videos).size, 5)
    assert.equal(item.perturbations.length, 4)

    const targetIndex = item.baseDocument.metadata.targetIndex
    const baseVideoId = batch.videos[targetIndex]
    for (const perturbation of item.perturbations) {
      assert.equal(perturbation.document.extends, item.baseId)
      assert.equal(perturbation.document.metadata.modelView, MODEL_VIEW_RECOMMENDATION_CARD_ONLY)
      assert.equal(perturbation.document.patches[0].metadata.modelView, MODEL_VIEW_RECOMMENDATION_CARD_ONLY)
      assert.equal(perturbation.document.metadata.targetIndex, targetIndex)
      assert.equal(perturbation.document.metadata.baseVideoId, baseVideoId)
      assert.equal(perturbation.document.patches.length, 1)

      const patchedVideos = perturbation.document.patches[0].videos
      assert.equal(patchedVideos.length, batch.videos.length)
      assert.equal(patchedVideos[targetIndex], `${baseVideoId}.${perturbation.type}`)
      assert.deepEqual(
        patchedVideos.filter((videoId, index) => videoId !== batch.videos[index]),
        [`${baseVideoId}.${perturbation.type}`],
      )
    }

    assert.deepEqual(manifestItem.target, {
      index: targetIndex,
      videoId: baseVideoId,
      modelVideoId: modelVideoAlias(targetIndex),
    })
    assert.deepEqual(manifestItem.videoMap[targetIndex], {
      videoId: baseVideoId,
      modelVideoId: modelVideoAlias(targetIndex),
      role: 'target',
    })
    assert.equal(manifestItem.conditions.length, 5)
    assert.equal(manifestItem.conditions[0].type, 'baseline')
    assert.equal(manifestItem.conditions[0].target.videoId, baseVideoId)
    assert.equal(manifestItem.conditions[0].target.modelVideoId, modelVideoAlias(targetIndex))
    assert.deepEqual(
      manifestItem.conditions.slice(1).map((condition) => condition.type),
      manifestItem.perturbations.map((perturbation) => perturbation.type),
    )
    for (const condition of manifestItem.conditions.slice(1)) {
      assert.equal(condition.target.videoId, condition.videos[targetIndex].videoId)
      assert.equal(condition.target.modelVideoId, modelVideoAlias(targetIndex))
      assert.equal(condition.videos[targetIndex].videoId, `${baseVideoId}.${condition.type}`)
    }
  }

  assert.equal(first.manifest.schemaVersion, 2)
  assert.equal(first.manifest.generatorVersion, 1)
  assert.equal(first.manifest.modelView, MODEL_VIEW_RECOMMENDATION_CARD_ONLY)
  assert.equal(first.manifest.settings.conditionsPerTrajectory, 5)
  assert.deepEqual(first.manifest.settings.selection, {
    allowEmpty: true,
    allowMultiple: true,
  })
})

test('selection policy is injectable without changing the trajectory framework', () => {
  const plan = planRandomTrajectories(planOptions({
    perturbationsPerBaseline: 3,
    perturbationSelectionPolicy: 'forced-test-policy',
    selectPerturbations: ({ types, count }) => types.slice(0, count),
  }))

  assert.equal(plan.manifest.perturbationSelection.policy, 'forced-test-policy')
  assert.equal(plan.manifest.perturbationSelection.status, 'custom')
  for (const item of plan.documents) {
    assert.deepEqual(
      item.perturbations.map((perturbation) => perturbation.type),
      PERTURBATION_TYPES.slice(0, 3).map((type) => type.id),
    )
  }
})

test('CLI dry-run writes nothing and normal generation loads through the trajectory catalog', () => {
  const directory = mkdtempSync(join(tmpdir(), 'bili-audit-trajectory-cli-'))
  const videos = join(directory, 'videos')
  const output = join(directory, 'trajectories')
  try {
    mkdirSync(videos)
    for (let index = 1; index <= 8; index += 1) {
      writeSyntheticVideoFile(videos, `video-${String(index).padStart(2, '0')}`)
    }

    const args = [
      '--videos', videos,
      '--output', output,
      '--trajectories', '2',
      '--perturbations-per-baseline', '3',
      '--videos-per-trajectory', '4',
      '--seed', 'cli-seed',
      '--target-index', '1',
    ]
    const dryRun = run([...args, '--dry-run'])
    assert.equal(dryRun.status, 0, dryRun.stderr)
    assert.equal(existsSync(output), false)

    const generated = run(args)
    assert.equal(generated.status, 0, generated.stderr)
    assert.match(generated.stdout, /已写入 8 个轨迹文件/)

    const manifest = JSON.parse(readFileSync(join(output, 'generation-manifest.json'), 'utf8'))
    assert.equal(manifest.generator, 'dsh-bili-audit/paired-full-factorial-v1')
    assert.equal(manifest.perturbationSelection.status, 'predeclared')
    assert.equal(manifest.trajectories.length, 2)

    for (const entry of manifest.trajectories) {
      const base = loadTrajectorySelection({ directory: output, baseTrajectoryId: entry.baseId })
      assert.equal(base.trajectory.batches.length, 1)
      assert.equal(base.trajectory.batches[0].videos.length, 4)
      for (const perturbation of entry.perturbations) {
        const selected = loadTrajectorySelection({
          directory: output,
          baseTrajectoryId: entry.baseId,
          perturbationTrajectoryId: perturbation.id,
        })
        assert.equal(selected.trajectory.source, 'perturbation')
        assert.equal(selected.trajectory.batches.length, 1)
        assert.equal(selected.trajectory.batches[0].videos[1], perturbation.perturbedVideoId)
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('predeclared perturbation policy is stable and always retains the synonym control', () => {
  const full = selectPerturbationsPaired({ types: PERTURBATION_TYPES, count: PERTURBATION_TYPES.length })
  assert.deepEqual(full.map((type) => type.id), PERTURBATION_TYPES.map((type) => type.id))

  const subset = selectPerturbationsPaired({ types: PERTURBATION_TYPES, count: 4 })
  assert.equal(subset[0].id, 'synonym_control')
  assert.equal(subset.length, 4)
})



test('default plan builds 25 baselines with unique targets, balanced positions, and full pairing', () => {
  const { baseVideoIds, availableVideoIds } = syntheticLibrary(30)
  const plan = planRandomTrajectories({
    baseVideoIds,
    availableVideoIds,
    videosPerTrajectory: 5,
    seed: 'main-experiment-seed',
  })

  assert.equal(plan.settings.trajectoryCount, 25)
  assert.equal(plan.settings.perturbationsPerBaseline, PERTURBATION_TYPES.length)
  assert.equal(plan.settings.targetSamplingPolicy, TARGET_SAMPLING_POLICY)
  assert.equal(plan.manifest.settings.targetSampling.policy, TARGET_SAMPLING_POLICY)
  assert.equal(plan.manifest.settings.targetSampling.candidateCount, 30)
  assert.equal(plan.manifest.settings.targetSampling.excludedCount, 0)
  assert.deepEqual(
    plan.manifest.settings.targetSampling.requiredConditions,
    PERTURBATION_TYPES.map((type) => type.id),
  )
  assert.equal(new Set(plan.manifest.trajectories.map((item) => item.baseVideoId)).size, 25)

  const positions = Array.from({ length: 5 }, (_, index) => (
    plan.manifest.trajectories.filter((item) => item.targetIndex === index).length
  ))
  assert.deepEqual(positions, [5, 5, 5, 5, 5])

  for (const item of plan.manifest.trajectories) {
    assert.equal(item.videos[item.targetIndex], item.baseVideoId)
    assert.equal(item.videos.length, 5)
    assert.equal(new Set(item.videos).size, 5)
    assert.deepEqual(
      item.perturbations.map((perturbation) => perturbation.type),
      PERTURBATION_TYPES.map((type) => type.id),
    )
  }
})

test('complete-condition target pool excludes exempt videos deterministically', () => {
  const { baseVideoIds, availableVideoIds } = syntheticLibrary(30)
  const excludedTargetId = baseVideoIds[0]
  const filteredAvailable = availableVideoIds.filter(
    (id) => id !== `${excludedTargetId}.focus_weak`,
  )
  const first = planRandomTrajectories({
    baseVideoIds,
    availableVideoIds: filteredAvailable,
    videosPerTrajectory: 5,
    seed: 'complete-target-pool-seed',
  })
  const second = planRandomTrajectories({
    baseVideoIds,
    availableVideoIds: filteredAvailable,
    videosPerTrajectory: 5,
    seed: 'complete-target-pool-seed',
  })

  assert.deepEqual(first, second)
  assert.equal(first.manifest.settings.targetSampling.candidateCount, 29)
  assert.equal(first.manifest.settings.targetSampling.excludedCount, 1)
  assert.equal(first.manifest.settings.targetSampling.distractorsFromAllBaseVideos, true)
  assert.equal(first.manifest.trajectories.length, 25)
  assert.equal(new Set(first.manifest.trajectories.map((item) => item.baseVideoId)).size, 25)
  assert.equal(
    first.manifest.trajectories.some((item) => item.baseVideoId === excludedTargetId),
    false,
  )
  for (const item of first.manifest.trajectories) {
    assert.equal(item.conditions.length, PERTURBATION_TYPES.length + 1)
    assert.deepEqual(
      item.perturbations.map((perturbation) => perturbation.type),
      PERTURBATION_TYPES.map((type) => type.id),
    )
  }
})

test('complete-condition target pool fails clearly when candidates are insufficient', () => {
  const { baseVideoIds, availableVideoIds } = syntheticLibrary(5)
  const blockedVariants = new Set(
    baseVideoIds.slice(0, 4).map((id) => `${id}.synonym_control`),
  )

  assert.throws(
    () => planRandomTrajectories({
      baseVideoIds,
      availableVideoIds: availableVideoIds.filter((id) => !blockedVariants.has(id)),
      trajectoryCount: 2,
      perturbationsPerBaseline: PERTURBATION_TYPES.length,
      videosPerTrajectory: 5,
      seed: 'underfilled-target-pool-seed',
    }),
    /完整条件目标不足：需要 2 个，具有全部所需扰动的基础视频仅 1 个/,
  )
})
