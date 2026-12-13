#!/usr/bin/env node
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function fail(message) {
  console.error(`错误：${message}`)
  process.exitCode = 1
}

function usage() {
  console.log(`用法：
  node scripts/prune-video-json.mjs [目录] [--dry-run] [--keep-bvid] [--bare]

默认处理 videos/，保留 schemaVersion、id、recommendation、perturbations。
默认删除 bvid、aid、cid、source、watch 等当前选择实验不需要的字段。

选项：
  --dry-run     只统计，不写文件
  --keep-bvid   额外保留 bvid，便于 crawl-bilibili.mjs --resume
  --bare        只保留 recommendation 和 perturbations；会破坏仓库校验和爬虫 resume
`)
}

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  usage()
  process.exit(0)
}

const knownFlags = new Set(['--dry-run', '--keep-bvid', '--bare', '--help', '-h'])
const unknownFlags = args.filter((arg) => arg.startsWith('-') && !knownFlags.has(arg))
if (unknownFlags.length > 0) {
  fail(`未知参数：${unknownFlags.join(', ')}`)
  usage()
  process.exit(1)
}

const dryRun = args.includes('--dry-run')
const keepBvid = args.includes('--keep-bvid')
const bare = args.includes('--bare')
if (keepBvid && bare) {
  fail('--keep-bvid 与 --bare 不能同时使用')
  process.exit(1)
}

const positional = args.filter((arg) => !arg.startsWith('-'))
if (positional.length > 1) {
  fail(`只能指定一个目录，收到：${positional.join(', ')}`)
  usage()
  process.exit(1)
}

const directory = resolve(positional[0] || 'videos')
let entries
try {
  entries = await readdir(directory, { withFileTypes: true })
} catch (error) {
  fail(`无法读取目录 ${directory}：${error.message}`)
  process.exit(1)
}

const files = entries
  .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
  .map((entry) => entry.name)
  .sort((a, b) => a.localeCompare(b))

if (files.length === 0) {
  fail(`目录中没有 JSON 文件：${directory}`)
  process.exit(1)
}

const plannedWrites = []
let unchanged = 0
let removedTopLevelFields = 0
let removedPerturbationFields = 0

for (const name of files) {
  const file = join(directory, name)
  const current = await readFile(file, 'utf8')
  let document
  try {
    document = JSON.parse(current)
  } catch (error) {
    fail(`${name} 不是合法 JSON：${error.message}`)
    process.exit(1)
  }

  if (!isRecord(document)) {
    fail(`${name} 的顶层必须是对象`)
    process.exit(1)
  }
  if (!isRecord(document.recommendation)) {
    fail(`${name} 缺少 recommendation 对象`)
    process.exit(1)
  }
  if (document.perturbations !== undefined && !isRecord(document.perturbations)) {
    fail(`${name} 的 perturbations 必须是对象`)
    process.exit(1)
  }

  const sourcePerturbations = document.perturbations ?? {}
  const perturbations = {}

  for (const [id, patch] of Object.entries(sourcePerturbations)) {
    if (!isRecord(patch)) {
      fail(`${name} 的扰动 ${id} 必须是对象`)
      process.exit(1)
    }
    if (patch.recommendation !== undefined && !isRecord(patch.recommendation)) {
      fail(`${name} 的扰动 ${id}.recommendation 必须是对象`)
      process.exit(1)
    }

    removedPerturbationFields += Object.keys(patch)
      .filter((key) => key !== 'recommendation')
      .length
    perturbations[id] = isRecord(patch.recommendation)
      ? { recommendation: patch.recommendation }
      : {}
  }

  let pruned
  if (bare) {
    pruned = {
      recommendation: document.recommendation,
      perturbations,
    }
  } else {
    pruned = {
      schemaVersion: document.schemaVersion ?? 3,
      id: document.id ?? name.slice(0, -'.json'.length),
      ...(keepBvid && document.bvid !== undefined ? { bvid: document.bvid } : {}),
      recommendation: document.recommendation,
      perturbations,
    }
  }

  const next = `${JSON.stringify(pruned, null, 2)}\n`
  if (next === current) {
    unchanged += 1
    continue
  }

  removedTopLevelFields += Object.keys(document)
    .filter((key) => !Object.hasOwn(pruned, key))
    .length
  plannedWrites.push({ file, next })
}

if (!dryRun) {
  for (const { file, next } of plannedWrites) {
    await writeFile(file, next, 'utf8')
  }
}

console.log(`${dryRun ? '[预演] ' : ''}扫描 ${files.length} 个 JSON`)
console.log(`${dryRun ? '[预演] ' : ''}修改 ${plannedWrites.length} 个文件，已是最小结构 ${unchanged} 个`)
console.log(`${dryRun ? '[预演] ' : ''}删除顶层非实验字段 ${removedTopLevelFields} 个`)
console.log(`${dryRun ? '[预演] ' : ''}删除扰动内非 recommendation 字段 ${removedPerturbationFields} 个`)
if (bare) {
  console.log('保留结构：{ recommendation, perturbations }')
} else {
  console.log(`保留结构：{ schemaVersion, id${keepBvid ? ', bvid' : ''}, recommendation, perturbations }`)
}
