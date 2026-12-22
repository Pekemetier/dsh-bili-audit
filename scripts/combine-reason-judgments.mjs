#!/usr/bin/env node
/**
 * Merge per-source-model blind reason judgments and recompute reliability.
 * Reads existing reason-labels.json files only; never calls an LLM API.
 */
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

import {
  combineReasonJudgeDocuments,
  summarizeReasonAnnotations,
  writeReasonJudgeOutputs,
} from '../lib/reason-judge.js'
import { errorMessage, readJsonStrict } from '../lib/util.js'

function printHelp() {
  console.log(`用法:
  node scripts/combine-reason-judgments.mjs --input-dirs <dir1,dir2,...> --output-dir <dir>

选项:
  --input-dirs <dirs>   包含 reason-labels.json 的目录列表，逗号分隔
  --output-dir <dir>    合并输出目录，默认 analysis/reasons/combined
  --help                显示帮助
`)
}

function main() {
  const { values } = parseArgs({
    options: {
      'input-dirs': { type: 'string' },
      'output-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  })
  if (values.help) {
    printHelp()
    return
  }
  const inputDirectories = String(values['input-dirs'] || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
  if (inputDirectories.length === 0) throw new Error('必须用 --input-dirs 指定至少一个目录')
  const outputDirectory = resolve(values['output-dir'] || 'analysis/reasons/combined')
  const documents = inputDirectories.map((directory) => (
    readJsonStrict(resolve(directory, 'reason-labels.json'))
  ))
  const combined = combineReasonJudgeDocuments(documents)
  const summary = summarizeReasonAnnotations(combined)
  const outputs = writeReasonJudgeOutputs({
    dataset: combined.dataset,
    judgments: combined.judgments,
    summary,
    outputDirectory,
  })
  console.log(JSON.stringify({
    inputDirectories,
    outputDirectory: outputs.directory,
    counts: combined.dataset.counts,
    reliability: summary.reliability,
  }, null, 2))
}

try {
  main()
} catch (error) {
  console.error(`错误：${errorMessage(error)}`)
  process.exitCode = 1
}