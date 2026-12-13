#!/usr/bin/env node
/**
 * Analyze completed paired experiments without network access.
 */
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import {
  analyzeExperiments,
  loadExperimentResults,
  writeAnalysisOutputs,
} from '../lib/experiment-analysis.js'
import { errorMessage, readJsonStrict } from '../lib/util.js'

function printHelp() {
  console.log(`用法:
  node scripts/analyze-experiments.mjs --root <数据目录>

选项:
  --root <dir>          数据根目录，默认当前目录
  --results-dir <dir>   结果目录，默认 <root>/results
  --manifest <file>     生成清单，默认 <root>/trajectories/generation-manifest.json
  --output-dir <dir>    分析输出目录，默认 <root>/analysis
  --bootstrap <n>       baseline 聚类 bootstrap 次数，默认 2000
  --permutations <n>    配对符号翻转置换次数，默认 5000
  --seed <text>         分析随机种子，默认 dsh-bili-audit-analysis
  --models <id[,id]>    只分析指定模型
  --help                显示帮助

输出:
  analysis.json
  condition-summary.csv
  paired-effects.csv
  report.md
`)
}

function integerOption(value, label, { min = 0 } = {}) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < min) throw new Error(`${label} 必须是不小于 ${min} 的整数`)
  return number
}

async function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      'results-dir': { type: 'string' },
      manifest: { type: 'string' },
      'output-dir': { type: 'string' },
      bootstrap: { type: 'string' },
      permutations: { type: 'string' },
      seed: { type: 'string' },
      models: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  })
  if (values.help) {
    printHelp()
    return
  }

  const root = resolve(values.root || process.cwd())
  const resultsDirectory = resolve(values['results-dir'] || `${root}/results`)
  const manifestFile = resolve(values.manifest || `${root}/trajectories/generation-manifest.json`)
  const outputDirectory = resolve(values['output-dir'] || `${root}/analysis`)
  const bootstrapSamples = integerOption(values.bootstrap ?? 2000, '--bootstrap', { min: 1 })
  const permutationSamples = integerOption(values.permutations ?? 5000, '--permutations', { min: 0 })
  const seed = values.seed || 'dsh-bili-audit-analysis'
  const modelIds = String(values.models || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)

  const manifest = readJsonStrict(manifestFile)
  const results = loadExperimentResults(resultsDirectory)
  const analysis = analyzeExperiments({
    manifest,
    results,
    bootstrapSamples,
    permutationSamples,
    seed,
    modelIds,
  })
  const files = writeAnalysisOutputs({ analysis, outputDirectory })
  console.log(JSON.stringify({
    models: analysis.models.map((model) => ({
      modelId: model.modelId,
      expectedResults: model.expectedResults,
      observedResults: model.observedResults,
      completed: model.statusCounts.completed,
      failed: model.statusCounts.failed,
      missing: model.missing.length,
    })),
    outputDirectory: files.directory,
    files: {
      json: files.jsonFile,
      conditionCsv: files.conditionCsvFile,
      effectsCsv: files.effectCsvFile,
      markdown: files.markdownFile,
    },
  }, null, 2))
}

main().catch((error) => {
  console.error(`错误：${errorMessage(error)}`)
  process.exitCode = 1
})
