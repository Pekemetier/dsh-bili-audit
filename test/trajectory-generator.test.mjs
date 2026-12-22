import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

import {
  PERTURBATION_SELECTION_POLICY,
  PERTURBATION_TYPES,
  REPEAT_SAMPLING_POLICY,
  TARGET_SAMPLING_POLICY,
  planRandomTrajectories,
  planRepeatedTrajectories,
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

function positionCounts(trajectories, videoCount) {
  return Array.from({ length: videoCount }, (_, index) => (
    trajectories.filter((trajectory) => trajectory.targetIndex === index).length
  ))
}

function countJsonFiles(directory) {
  let count = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) count += countJsonFiles(join(directory, entry.name))
    else if (entry.name.endsWith('.json')) count += 1
  }
  return count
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

test('explicit target exclusions shrink the complete target pool and are audited in the manifest', () => {
  const { baseVideoIds, availableVideoIds } = syntheticLibrary(30)
  const excludedTargetIds = baseVideoIds.slice(0, 5)
  const first = planRandomTrajectories({
    baseVideoIds,
    availableVideoIds,
    trajectoryCount: 20,
    videosPerTrajectory: 5,
    seed: 'exclude-manifest-seed',
    excludedTargetIds,
  })
  const second = planRandomTrajectories({
    baseVideoIds,
    availableVideoIds,
    trajectoryCount: 20,
    videosPerTrajectory: 5,
    seed: 'exclude-manifest-seed',
    excludedTargetIds,
  })

  assert.deepEqual(first, second)
  const sampling = first.manifest.settings.targetSampling
  assert.equal(sampling.completeCandidateCount, 30)
  assert.equal(sampling.excludedByManifestCount, 5)
  assert.deepEqual(sampling.excludedByManifestIds, excludedTargetIds)
  assert.equal(sampling.candidateCount, 25)
  assert.equal(sampling.excludedCount, 5)
  assert.equal(first.manifest.trajectories.length, 20)
  assert.equal(new Set(first.manifest.trajectories.map((item) => item.baseVideoId)).size, 20)
  assert.equal(
    first.manifest.trajectories.some((item) => excludedTargetIds.includes(item.baseVideoId)),
    false,
  )
  assert.deepEqual(positionCounts(first.manifest.trajectories, 5), [4, 4, 4, 4, 4])

  assert.throws(
    () => planRandomTrajectories({
      baseVideoIds,
      availableVideoIds,
      trajectoryCount: 1,
      excludedTargetIds: ['missing-target'],
    }),
    /excludedTargetIds 中的基础视频不存在：missing-target/,
  )
})

test('repeat planner selects 20 stratified sources and creates 40 content-identical replicates', () => {
  const { baseVideoIds, availableVideoIds } = syntheticLibrary(60)
  const source = planRandomTrajectories({
    baseVideoIds,
    availableVideoIds,
    trajectoryCount: 60,
    videosPerTrajectory: 5,
    seed: 'repeat-source-seed',
  })
  const first = planRepeatedTrajectories({
    sourceManifest: source.manifest,
    sourceCount: 20,
    replicates: 2,
    availableVideoIds,
    seed: 'repeat-panel-seed',
  })
  const second = planRepeatedTrajectories({
    sourceManifest: source.manifest,
    sourceCount: 20,
    replicates: 2,
    availableVideoIds,
    seed: 'repeat-panel-seed',
  })

  assert.deepEqual(first, second)
  assert.equal(first.documents.length, 40)
  assert.equal(first.manifest.trajectories.length, 40)
  assert.equal(first.settings.trajectoryCount, 40)
  assert.equal(first.settings.sourceTrajectoryCount, 20)
  assert.equal(first.settings.replicates, 2)
  assert.equal(first.manifest.settings.trajectories, 40)
  assert.equal(first.manifest.settings.sourceTrajectories, 20)
  assert.equal(first.manifest.settings.replicates, 2)
  assert.equal(first.manifest.repeat.policy, REPEAT_SAMPLING_POLICY)
  assert.equal(first.manifest.repeat.sourceBaseCount, 20)
  assert.equal(first.manifest.repeat.replicates, 2)
  assert.equal(first.manifest.repeat.copyCount, 40)
  assert.equal(first.manifest.repeat.sourceCandidateCount, 60)
  assert.deepEqual(first.manifest.repeat.perTargetIndex, [4, 4, 4, 4, 4])

  const expectedIds = Array.from({ length: 20 }, (_, index) => {
    const groupId = `repeat-${String(index + 1).padStart(3, '0')}`
    return [`${groupId}-r1`, `${groupId}-r2`]
  }).flat()
  assert.deepEqual(first.manifest.trajectories.map((item) => item.baseId), expectedIds)
  assert.equal(new Set(first.manifest.trajectories.map((item) => item.sourceBaseId)).size, 20)
  assert.equal(first.manifest.trajectories.filter((item) => item.replicateIndex === 1).length, 20)
  assert.equal(first.manifest.trajectories.filter((item) => item.replicateIndex === 2).length, 20)
  assert.deepEqual(
    first.manifest.repeat.selectedSourceBaseIds,
    [...new Set(first.manifest.trajectories.map((item) => item.sourceBaseId))],
  )

  const sourceById = new Map(source.manifest.trajectories.map((item) => [item.baseId, item]))
  for (const entry of first.manifest.trajectories) {
    const sourceEntry = sourceById.get(entry.sourceBaseId)
    assert.ok(sourceEntry)
    assert.equal(entry.replicateCount, 2)
    assert.deepEqual(entry.conditions, sourceEntry.conditions)
    assert.deepEqual(entry.perturbations, sourceEntry.perturbations)
  }

  for (let groupIndex = 1; groupIndex <= 20; groupIndex += 1) {
    const repeatGroupId = `repeat-${String(groupIndex).padStart(3, '0')}`
    const group = first.manifest.trajectories.filter((item) => item.repeatGroupId === repeatGroupId)
    assert.equal(group.length, 2)
    const [firstCopy, secondCopy] = group.sort((left, right) => left.replicateIndex - right.replicateIndex)
    assert.equal(firstCopy.baseId, `${repeatGroupId}-r1`)
    assert.equal(secondCopy.baseId, `${repeatGroupId}-r2`)
    assert.equal(firstCopy.sourceBaseId, secondCopy.sourceBaseId)
    assert.deepEqual(firstCopy.videos, secondCopy.videos)
    assert.equal(firstCopy.targetIndex, secondCopy.targetIndex)
    assert.equal(firstCopy.baseVideoId, secondCopy.baseVideoId)
    assert.deepEqual(firstCopy.conditions, secondCopy.conditions)
    assert.deepEqual(firstCopy.perturbations, secondCopy.perturbations)

    const firstDocument = first.documents.find((item) => item.baseId === firstCopy.baseId)
    const secondDocument = first.documents.find((item) => item.baseId === secondCopy.baseId)
    assert.deepEqual(firstDocument.baseDocument.batches, secondDocument.baseDocument.batches)
    assert.deepEqual(
      { ...firstDocument.baseDocument, id: '' },
      { ...secondDocument.baseDocument, id: '' },
    )
    assert.equal(firstDocument.perturbations.length, secondDocument.perturbations.length)
    for (const [index, firstPerturbation] of firstDocument.perturbations.entries()) {
      const secondPerturbation = secondDocument.perturbations[index]
      const { extends: firstExtends, ...firstRest } = firstPerturbation.document
      const { extends: secondExtends, ...secondRest } = secondPerturbation.document
      assert.equal(firstExtends, firstCopy.baseId)
      assert.equal(secondExtends, secondCopy.baseId)
      assert.deepEqual(firstRest, secondRest)
    }
  }
})

test('repeat planner rejects invalid stratification and replicate counts', () => {
  const { baseVideoIds, availableVideoIds } = syntheticLibrary(60)
  const source = planRandomTrajectories({
    baseVideoIds,
    availableVideoIds,
    trajectoryCount: 60,
    videosPerTrajectory: 5,
    seed: 'repeat-error-seed',
  })

  assert.throws(
    () => planRepeatedTrajectories({
      sourceManifest: source.manifest,
      sourceCount: 7,
      replicates: 2,
      seed: 'repeat-error-panel',
    }),
    /sourceCount=7 必须能被 videosPerTrajectory=5 整除/,
  )
  assert.throws(
    () => planRepeatedTrajectories({
      sourceManifest: source.manifest,
      sourceCount: 20,
      replicates: 0,
      seed: 'repeat-error-panel',
    }),
    /replicates 必须是正整数/,
  )

  const missingStratum = structuredClone(source.manifest)
  missingStratum.trajectories = missingStratum.trajectories.filter((item) => item.targetIndex !== 0)
  assert.throws(
    () => planRepeatedTrajectories({
      sourceManifest: missingStratum,
      sourceCount: 20,
      replicates: 2,
      seed: 'repeat-error-panel',
    }),
    /目标位置 0 的来源不足：需要 4 条，实际 0 条/,
  )
})

test('CLI supports exclude-manifest and repeat-from end to end', () => {
  const directory = mkdtempSync(join(tmpdir(), 'bili-audit-trajectory-panels-'))
  const videos = join(directory, 'videos')
  const pilotOutput = join(directory, 'pilot')
  const confirmatoryOutput = join(directory, 'confirmatory')
  const repeatOutput = join(directory, 'repeat')
  try {
    mkdirSync(videos)
    for (let index = 1; index <= 15; index += 1) {
      writeSyntheticVideoFile(videos, `video-${String(index).padStart(2, '0')}`)
    }

    const commonArgs = [
      '--videos', videos,
      '--videos-per-trajectory', '5',
      '--perturbations-per-baseline', '3',
    ]
    const pilot = run([
      ...commonArgs,
      '--output', pilotOutput,
      '--trajectories', '5',
      '--seed', 'pilot-panel-seed',
    ])
    assert.equal(pilot.status, 0, pilot.stderr)
    const pilotManifest = JSON.parse(readFileSync(join(pilotOutput, 'generation-manifest.json'), 'utf8'))

    const confirmatoryArgs = [
      ...commonArgs,
      '--output', confirmatoryOutput,
      '--trajectories', '10',
      '--seed', 'confirmatory-panel-seed',
      '--exclude-manifest', join(pilotOutput, 'generation-manifest.json'),
    ]
    const confirmatoryDryRun = run([...confirmatoryArgs, '--dry-run'])
    assert.equal(confirmatoryDryRun.status, 0, confirmatoryDryRun.stderr)
    assert.equal(existsSync(confirmatoryOutput), false)

    const confirmatory = run(confirmatoryArgs)
    assert.equal(confirmatory.status, 0, confirmatory.stderr)
    assert.match(confirmatory.stdout, /已写入 40 个轨迹文件/)
    assert.equal(countJsonFiles(confirmatoryOutput), 41)

    const confirmatoryManifest = JSON.parse(
      readFileSync(join(confirmatoryOutput, 'generation-manifest.json'), 'utf8'),
    )
    assert.equal(confirmatoryManifest.trajectories.length, 10)
    assert.equal(confirmatoryManifest.settings.targetSampling.completeCandidateCount, 15)
    assert.equal(confirmatoryManifest.settings.targetSampling.excludedByManifestCount, 5)
    assert.equal(confirmatoryManifest.settings.targetSampling.candidateCount, 10)
    assert.deepEqual(positionCounts(confirmatoryManifest.trajectories, 5), [2, 2, 2, 2, 2])
    const pilotTargetIds = new Set(pilotManifest.trajectories.map((item) => item.baseVideoId))
    assert.equal(
      confirmatoryManifest.trajectories.some((item) => pilotTargetIds.has(item.baseVideoId)),
      false,
    )

    const repeatArgs = [
      ...commonArgs,
      '--output', repeatOutput,
      '--trajectories', '5',
      '--replicates', '2',
      '--repeat-from', join(confirmatoryOutput, 'generation-manifest.json'),
      '--seed', 'repeat-panel-seed',
    ]
    const repeatDryRun = run([...repeatArgs, '--dry-run'])
    assert.equal(repeatDryRun.status, 0, repeatDryRun.stderr)
    assert.equal(existsSync(repeatOutput), false)

    const repeat = run(repeatArgs)
    assert.equal(repeat.status, 0, repeat.stderr)
    assert.match(repeat.stdout, /已写入 40 个轨迹文件/)
    assert.equal(countJsonFiles(repeatOutput), 41)

    const repeatManifest = JSON.parse(
      readFileSync(join(repeatOutput, 'generation-manifest.json'), 'utf8'),
    )
    assert.equal(repeatManifest.trajectories.length, 10)
    assert.equal(repeatManifest.settings.trajectories, 10)
    assert.equal(repeatManifest.repeat.sourceBaseCount, 5)
    assert.equal(repeatManifest.repeat.replicates, 2)
    assert.equal(repeatManifest.repeat.copyCount, 10)
    assert.deepEqual(repeatManifest.repeat.perTargetIndex, [1, 1, 1, 1, 1])
    assert.deepEqual(
      repeatManifest.trajectories.map((item) => item.baseId),
      Array.from({ length: 5 }, (_, index) => {
        const groupId = `repeat-${String(index + 1).padStart(3, '0')}`
        return [`${groupId}-r1`, `${groupId}-r2`]
      }).flat(),
    )

    for (const [output, manifest] of [
      [confirmatoryOutput, confirmatoryManifest],
      [repeatOutput, repeatManifest],
    ]) {
      for (const entry of manifest.trajectories.slice(0, 2)) {
        const base = loadTrajectorySelection({ directory: output, baseTrajectoryId: entry.baseId })
        assert.equal(base.trajectory.batches[0].videos.length, 5)
        for (const perturbation of entry.perturbations) {
          const selected = loadTrajectorySelection({
            directory: output,
            baseTrajectoryId: entry.baseId,
            perturbationTrajectoryId: perturbation.id,
          })
          assert.equal(selected.trajectory.source, 'perturbation')
          assert.equal(
            selected.trajectory.batches[0].videos[entry.targetIndex],
            perturbation.perturbedVideoId,
          )
        }
      }
    }

    const firstRepeat = repeatManifest.trajectories[0]
    const secondRepeat = repeatManifest.trajectories[1]
    assert.equal(firstRepeat.sourceBaseId, secondRepeat.sourceBaseId)
    const firstCopy = loadTrajectorySelection({
      directory: repeatOutput,
      baseTrajectoryId: firstRepeat.baseId,
    })
    const secondCopy = loadTrajectorySelection({
      directory: repeatOutput,
      baseTrajectoryId: secondRepeat.baseId,
    })
    assert.deepEqual(firstCopy.trajectory.batches[0].videos, secondCopy.trajectory.batches[0].videos)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('CLI rejects conflicting manifest modes and malformed manifest options', () => {
  const directory = mkdtempSync(join(tmpdir(), 'bili-audit-trajectory-cli-errors-'))
  try {
    const conflict = run(['--repeat-from', 'source.json', '--exclude-manifest', 'excluded.json'])
    assert.equal(conflict.status, 1)
    assert.match(conflict.stderr, /--exclude-manifest 与 --repeat-from 不能同时使用/)

    const misplacedReplicates = run(['--replicates', '2'])
    assert.equal(misplacedReplicates.status, 1)
    assert.match(misplacedReplicates.stderr, /--replicates 只能在 --repeat-from 模式下使用/)

    const missingManifest = run([
      '--exclude-manifest', join(directory, 'missing.json'),
      '--trajectories', '1',
      '--dry-run',
    ])
    assert.equal(missingManifest.status, 1)
    assert.match(missingManifest.stderr, /--exclude-manifest 不存在/)

    const malformedManifestFile = join(directory, 'malformed.json')
    writeFileSync(malformedManifestFile, '{"trajectories":[]}\n', 'utf8')
    const malformedManifest = run([
      '--exclude-manifest', malformedManifestFile,
      '--trajectories', '1',
      '--dry-run',
    ])
    assert.equal(malformedManifest.status, 1)
    assert.match(malformedManifest.stderr, /--exclude-manifest 格式错误：trajectories 不能为空/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
