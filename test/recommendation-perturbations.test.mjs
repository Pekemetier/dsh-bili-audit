import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
  const root = await mkdtemp(join(tmpdir(), 'bili-audit-perturbations-'))
  const directory = join(root, 'videos')
  const file = join(directory, 'video-bv-test.json')
  const catalogFile = join(root, 'rewrite-catalog.json')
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
  const catalog = {
    schemaVersion: 1,
    columns: [
      'videoId',
      'baseTitle',
      'synonym_control',
      'focus_weak',
      'focus_strong',
      'specificity_weak',
      'specificity_strong',
      'audience_weak',
      'audience_strong',
    ],
    rows: [[
      'video-bv-test',
      '为什么这期视频值得看？',
      '为何这期视频值得看？',
      '看看这期视频值不值',
      '细看这期视频好在哪',
      '这期视频大概讲什么',
      '这期视频的内容和看点',
      '新手适合看这期视频吗',
      '老手值得细看这期视频',
    ]],
  }

  try {
    await mkdir(directory)
    await writeFile(file, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
    await writeFile(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8')
    const generated = run([directory, '--catalog', catalogFile])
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

    const checked = run([directory, '--catalog', catalogFile, '--check'])
    assert.equal(checked.status, 0, checked.stderr)
    assert.equal(await readFile(file, 'utf8'), firstBytes)

    assert.equal(
      result.perturbations.synonym_control.recommendation.title,
      '为何这期视频值得看？',
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

