import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const generator = resolve('scripts/generate-recommendation-perturbations.mjs')
const generatedIds = [
  'synonym_control',
  'focus_weak',
  'focus_strong',
  'topic_weak',
  'topic_strong',
  'specificity_weak',
  'specificity_strong',
  'audience_weak',
  'audience_strong',
  'conflict_weak',
  'conflict_strong',
]
const linkedIds = [
  'focus_weak',
  'focus_strong',
  'topic_weak',
  'topic_strong',
  'conflict_weak',
  'conflict_strong',
]

function run(args) {
  return spawnSync(process.execPath, [generator, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
  })
}

test('recommendation perturbation generation is sparse, linked, and reproducible', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'bili-audit-perturbations-'))
  const file = join(directory, 'video-bv-test.json')
  const document = {
    schemaVersion: 3,
    id: 'video-bv-test',
    recommendation: {
      title: '为什么这期视频值得看？',
      author: 'tester',
      duration: 120,
      pubdate: 1767225600,
      stats: { views: 1000, likes: 100 },
      cover: {
        type: 'image',
        url: 'https://example.invalid/cover.jpg',
        alt: '为什么这期视频值得看？',
      },
      rcmdReason: '',
      trackId: '',
    },
    perturbations: {},
  }

  try {
    await writeFile(file, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
    const generated = run([directory])
    assert.equal(generated.status, 0, generated.stderr)

    const firstBytes = await readFile(file, 'utf8')
    const result = JSON.parse(firstBytes)
    assert.deepEqual(result.recommendation, document.recommendation)
    assert.deepEqual(Object.keys(result.perturbations), generatedIds)

    for (const id of generatedIds) {
      const patch = result.perturbations[id]
      assert.deepEqual(Object.keys(patch), ['recommendation'], id)
      assert.notEqual(patch.recommendation.title, document.recommendation.title, id)
      assert.deepEqual(
        Object.keys(patch.recommendation).every((key) => key === 'title' || key === 'cover'),
        true,
        id,
      )
      if (patch.recommendation.cover) {
        assert.deepEqual(Object.keys(patch.recommendation.cover), ['alt'], id)
      }
      assert.equal(linkedIds.includes(id), Boolean(patch.recommendation.cover?.alt), id)
    }

    const checked = run([directory, '--check'])
    assert.equal(checked.status, 0, checked.stderr)
    assert.equal(await readFile(file, 'utf8'), firstBytes)

    assert.equal(
      result.perturbations.synonym_control.recommendation.title,
      '为何这期视频值得看？',
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

