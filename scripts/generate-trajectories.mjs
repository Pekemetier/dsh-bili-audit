#!/usr/bin/env node
/**
 * Generate deterministic baseline and paired perturbation trajectories.
 *
 * Video sampling is random but reproducible. Perturbation type selection is an
 * isolated placeholder policy for now; every variant still changes exactly one
 * video at a shared target index.
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'

import {
  PERTURBATION_TYPES,
  TRAJECTORY_GENERATOR_ID,
  planRandomTrajectories,
  planRepeatedTrajectories,
} from '../lib/trajectory-generator.js'
import { loadVideoLibrary } from '../lib/video-library.js'
import { errorMessage, readJsonStrict, safeFileId, writeJson } from '../lib/util.js'

const MANIFEST_FILE = 'generation-manifest.json'

function printHelp() {
  console.log(`用法:
  node scripts/generate-trajectories.mjs [选项]

核心选项:
  --videos <dir>                       视频目录，默认 videos
  --output <dir>                       轨迹输出目录，默认 trajectories
  --trajectories <n>                   baseline 数量；repeat 模式下为来源数量，默认 20
  --perturbations-per-baseline <n>     每个 baseline 的扰动轨迹数量，默认 11，最大 11
  --perturbations-per-trajectory <n>   上一个选项的别名
  --videos-per-trajectory <n>          每条轨迹的固定视频数，默认 5
  --seed <text>                        随机种子，默认 20261212
  --target-index <n|auto>              所有扰动共同替换的视频位置；默认 auto 轮换
  --exclude-manifest <file>            从目标候选中排除指定生成清单的 baseVideoId
  --repeat-from <file>                 从指定生成清单按 targetIndex 分层生成重复副本
  --replicates <n>                     repeat 模式下每条来源的副本数，默认 1
  --dry-run                            只打印计划，不写文件
  --force                              清理并覆盖本生成器之前生成的轨迹
  --help                               显示帮助

当前扰动选择策略：预注册完整配对（所有 baseline 使用相同 11 个条件，顺序固定）。
目标视频抽样：只从具备全部所需扰动变体的基础视频中按固定种子抽取；
干扰项仍可来自全部基础视频；完整条件候选不足时直接报错。
--exclude-manifest 与 --repeat-from 不能同时使用；--replicates 仅用于 --repeat-from。
repeat 模式保留来源轨迹的视频、目标位置、baseVideoId、条件顺序与模型可见内容，
仅修改副本目录/轨迹 baseId，并在清单中保留来源关系。
可用扰动类型:
  ${PERTURBATION_TYPES.map((type) => type.id).join(', ')}

每个扰动轨迹继承同一 baseline 批次，只把 targetIndex 处的 videoId 替换为
<baseVideoId>.<perturbationId>。轨迹 JSON 不写固定流程提示或预置选择理由；
这些由实验工具上下文提供，理由由模型在选择时提交并写入结果。`)
}

function integerOption(value, label, { min = 0 } = {}) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < min) throw new Error(`${label} 必须是大于等于 ${min} 的整数`)
  return number
}

function targetIndexOption(value, videosPerTrajectory) {
  if (value === 'auto') return value
  const number = Number(value)
  if (!Number.isInteger(number) || number < 0 || number >= videosPerTrajectory) {
    throw new Error(`--target-index 必须是 0..${videosPerTrajectory - 1} 的整数，或 auto`)
  }
  return number
}

function pathInside(parent, child) {
  const rel = relative(parent, child)
  return rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)
}

function generatedDirectory(outputDirectory, id) {
  const safeId = safeFileId(id, '生成的轨迹目录')
  const target = resolve(outputDirectory, safeId)
  if (dirname(target) !== resolve(outputDirectory) || !pathInside(resolve(outputDirectory), target)) {
    throw new Error(`拒绝处理输出目录之外的路径：${target}`)
  }
  return target
}

function existingGeneratedIds(outputDirectory, manifestPath) {
  if (!existsSync(manifestPath)) return []
  const manifest = readJsonStrict(manifestPath)
  if (manifest?.generator !== TRAJECTORY_GENERATOR_ID) {
    throw new Error(`输出目录已有非本生成器清单，拒绝覆盖：${manifestPath}`)
  }
  if (!Array.isArray(manifest.trajectories)) throw new Error(`生成清单缺少 trajectories：${manifestPath}`)
  return manifest.trajectories.map((item) => safeFileId(item?.baseId, '清单中的轨迹 id'))
}

function readGenerationManifest(file, label) {
  const resolved = resolve(file)
  if (!existsSync(resolved)) throw new Error(`${label} 不存在：${resolved}`)
  let manifest
  try {
    manifest = readJsonStrict(resolved)
  } catch (error) {
    throw new Error(`${label} 无法读取：${errorMessage(error)}`)
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || !Array.isArray(manifest.trajectories)) {
    throw new Error(`${label} 格式错误：缺少 trajectories 数组`)
  }
  if (manifest.trajectories.length === 0) throw new Error(`${label} 格式错误：trajectories 不能为空`)
  return manifest
}

function manifestTargetIds(manifest, label) {
  const ids = manifest.trajectories.map((item, index) => {
    if (item?.baseVideoId === undefined || item.baseVideoId === null || String(item.baseVideoId).trim() === '') {
      throw new Error(`${label} 第 ${index + 1} 条轨迹缺少 baseVideoId`)
    }
    return safeFileId(item.baseVideoId, `${label} 第 ${index + 1} 条轨迹的 baseVideoId`)
  })
  return [...new Set(ids)].sort()
}
function manifestWithFiles(manifest, outputDirectory) {
  const files = []
  for (const trajectory of manifest.trajectories) {
    files.push(`${trajectory.baseId}/base.json`)
    for (const perturbation of trajectory.perturbations) {
      files.push(`${trajectory.baseId}/${perturbation.id}.json`)
    }
  }
  return { ...manifest, files }
}

function describePlan(plan, outputDirectory, dryRun) {
  const fileCount = plan.documents.reduce((total, item) => total + 1 + item.perturbations.length, 0) + 1
  const replicateDescription = plan.settings.replicates
    ? `（${plan.settings.sourceTrajectoryCount} 条来源 × ${plan.settings.replicates} 个副本）`
    : ''
  console.log(
    `${dryRun ? '[预演] ' : ''}${plan.settings.trajectoryCount} 条 baseline${replicateDescription}，` +
      `每条 base ${plan.settings.videosPerTrajectory} 个视频，` +
      `每条 base 后接 ${plan.settings.perturbationsPerBaseline} 条扰动轨迹`,
  )
  console.log(
    `${dryRun ? '[预演] ' : ''}seed=${plan.settings.seed}，targetIndex=${plan.settings.targetIndex}，` +
      `输出 ${fileCount} 个文件到 ${outputDirectory}`,
  )
  for (const trajectory of plan.manifest.trajectories) {
    console.log(
      `${dryRun ? 'plan' : 'write'} ${trajectory.baseId} targetIndex=${trajectory.targetIndex} ` +
        `base=${trajectory.baseVideoId} videos=${trajectory.videos.join(',')}`,
    )
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      videos: { type: 'string' },
      output: { type: 'string' },
      trajectories: { type: 'string' },
      'perturbations-per-baseline': { type: 'string' },
      'perturbations-per-trajectory': { type: 'string' },
      'videos-per-trajectory': { type: 'string' },
      seed: { type: 'string' },
      'target-index': { type: 'string' },
      'exclude-manifest': { type: 'string' },
      'repeat-from': { type: 'string' },
      replicates: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  })

  if (values.help) {
    printHelp()
    return
  }

  const repeatFromValue = values['repeat-from']
  const excludeManifestValue = values['exclude-manifest']
  if (repeatFromValue !== undefined && excludeManifestValue !== undefined) {
    throw new Error('--exclude-manifest 与 --repeat-from 不能同时使用')
  }
  const repeatMode = repeatFromValue !== undefined
  if (values.replicates !== undefined && !repeatMode) {
    throw new Error('--replicates 只能在 --repeat-from 模式下使用')
  }

  const videoDirectory = resolve(values.videos || 'videos')
  const outputDirectory = resolve(values.output || 'trajectories')
  const trajectoryCount = integerOption(
    values.trajectories ?? (repeatMode ? 20 : 25),
    '--trajectories',
    { min: 1 },
  )
  const configuredVideosPerTrajectory = values['videos-per-trajectory'] === undefined
    ? undefined
    : integerOption(values['videos-per-trajectory'], '--videos-per-trajectory', { min: 1 })

  const baselineValue = values['perturbations-per-baseline']
  const aliasValue = values['perturbations-per-trajectory']
  if (baselineValue !== undefined && aliasValue !== undefined && Number(baselineValue) !== Number(aliasValue)) {
    throw new Error('--perturbations-per-baseline 与 --perturbations-per-trajectory 不能同时指定不同数值')
  }
  const perturbationOptionValue = baselineValue ?? aliasValue
  const requestedPerturbationsPerBaseline = perturbationOptionValue === undefined
    ? undefined
    : integerOption(perturbationOptionValue, '--perturbations-per-baseline', { min: 0 })
  if (requestedPerturbationsPerBaseline !== undefined && requestedPerturbationsPerBaseline > PERTURBATION_TYPES.length) {
    throw new Error(`--perturbations-per-baseline 最大为 ${PERTURBATION_TYPES.length}`)
  }

  const seed = values.seed ?? '20261212'
  if (!seed.trim()) throw new Error('--seed 不能为空')

  const sourceManifest = repeatFromValue === undefined
    ? null
    : readGenerationManifest(repeatFromValue, '--repeat-from')
  const excludeManifest = excludeManifestValue === undefined
    ? null
    : readGenerationManifest(excludeManifestValue, '--exclude-manifest')
  const excludedTargetIds = excludeManifest
    ? manifestTargetIds(excludeManifest, '--exclude-manifest')
    : []

  const library = loadVideoLibrary(videoDirectory)
  const baseVideoIds = Object.keys(library.sourceFiles).sort()
  const availableVideoIds = Object.keys(library.videos).sort()

  let plan
  if (repeatMode) {
    if (values['target-index'] !== undefined && values['target-index'] !== 'auto') {
      throw new Error('--repeat-from 模式保留来源轨迹的 targetIndex，不能指定 --target-index')
    }
    const replicates = integerOption(values.replicates ?? 1, '--replicates', { min: 1 })
    plan = planRepeatedTrajectories({
      sourceManifest,
      sourceCount: trajectoryCount,
      replicates,
      videosPerTrajectory: configuredVideosPerTrajectory,
      perturbationsPerBaseline: requestedPerturbationsPerBaseline,
      availableVideoIds,
      seed,
    })
  } else {
    const videosPerTrajectory = configuredVideosPerTrajectory ?? 5
    const perturbationsPerBaseline = requestedPerturbationsPerBaseline ?? 11
    const configuredTargetIndex = targetIndexOption(
      values['target-index'] ?? 'auto',
      videosPerTrajectory,
    )
    plan = planRandomTrajectories({
      baseVideoIds,
      availableVideoIds,
      trajectoryCount,
      perturbationsPerBaseline,
      videosPerTrajectory,
      seed,
      targetIndex: configuredTargetIndex,
      excludedTargetIds,
    })
  }
  const manifestPath = join(outputDirectory, MANIFEST_FILE)
  const newIds = plan.documents.map((item) => item.baseId)
  const existingIds = existingGeneratedIds(outputDirectory, manifestPath)
  const conflicts = existsSync(manifestPath) || newIds.some((id) => existsSync(generatedDirectory(outputDirectory, id)))
  if (!values['dry-run'] && conflicts && !values.force) {
    throw new Error(`输出目录已有目标轨迹，使用 --force 覆盖：${outputDirectory}`)
  }
  if (values['dry-run'] && conflicts) {
    console.log('[预演] 输出目录已有目标轨迹；正式执行需加 --force')
  }

  describePlan(plan, outputDirectory, values['dry-run'])
  if (values['dry-run']) return

  if (values.force) {
    const cleanupIds = [...new Set([...existingIds, ...newIds])]
    for (const id of cleanupIds) rmSync(generatedDirectory(outputDirectory, id), { recursive: true, force: true })
    rmSync(manifestPath, { force: true })
  }

  mkdirSync(outputDirectory, { recursive: true })
  for (const item of plan.documents) {
    const directory = generatedDirectory(outputDirectory, item.baseId)
    mkdirSync(directory, { recursive: true })
    writeJson(join(directory, 'base.json'), item.baseDocument)
    for (const perturbation of item.perturbations) {
      writeJson(join(directory, `${safeFileId(perturbation.id, '扰动轨迹 id')}.json`), perturbation.document)
    }
  }
  const manifest = manifestWithFiles(plan.manifest, outputDirectory)
  writeJson(manifestPath, manifest)
  console.log(`已写入 ${manifest.files.length} 个轨迹文件与 ${manifestPath}`)
}

main().catch((error) => {
  console.error(`错误：${errorMessage(error)}`)
  process.exitCode = 1
})



