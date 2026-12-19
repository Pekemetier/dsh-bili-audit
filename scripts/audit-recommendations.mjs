#!/usr/bin/env node
/**
 * Read-only audit for the recommendation perturbation rewrite catalog.
 *
 * This command never writes the catalog or videos. It reports surface failures,
 * audience-specific wording, and conflict-title neutrality additions that fixed
 * rules can detect deterministically; semantic quality of weak/strong rewrites
 * still requires human review.
 */
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import {
  PERTURBATION_EXEMPTION_COLUMNS,
  REWRITE_COLUMNS,
  REWRITE_TITLE_COLUMNS,
  auditWeakStrongFormat,
  detectAudienceExperienceStates,
  detectAudienceIdentityLabels,
  detectAudienceTimeAttentionTemplates,
  detectConflictTitleNeutralityIssues,
  detectFocusMetaLanguage,
  detectMechanicalAudienceGuidance,
  detectMechanicalAudienceKeywords,
  evaluateTitle,
  getExemptedConditions,
  indexPerturbationExemptions,
  isRecord,
  signaturesEqual,
} from '../lib/recommendation-audit.js'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const defaultCatalogPath = join(scriptDirectory, 'recommendation-rewrite-catalog.json')

const WEAK_STRONG_PAIRS = Object.freeze([
  Object.freeze(['focus', 'focus_weak', 'focus_strong']),
  Object.freeze(['specificity', 'specificity_weak', 'specificity_strong']),
  Object.freeze(['audience', 'audience_weak', 'audience_strong']),
])

const AUDIENCE_DETECTORS = Object.freeze([
  Object.freeze({
    key: 'identityLabels',
    issueKind: 'audience_identity_label',
    label: '通用身份标签',
    detect: detectAudienceIdentityLabels,
  }),
  Object.freeze({
    key: 'experienceStates',
    issueKind: 'audience_experience_state',
    label: '时间/经历状态',
    detect: detectAudienceExperienceStates,
  }),
  Object.freeze({
    key: 'mechanicalGuidance',
    issueKind: 'audience_mechanical_guidance',
    label: '机械受众引导',
    detect: detectMechanicalAudienceGuidance,
  }),
  Object.freeze({
    key: 'mechanicalKeywords',
    issueKind: 'audience_mechanical_keyword',
    label: '明显机械层级标签',
    detect: detectMechanicalAudienceKeywords,
  }),
  Object.freeze({
    key: 'timeAttention',
    issueKind: 'audience_time_attention_template',
    label: '时间/观看方式/注意力投入模板',
    detect: detectAudienceTimeAttentionTemplates,
  }),
])

function printHelp() {
  console.log(`用法:
  node scripts/audit-recommendations.mjs [选项]

只读检查推荐改写目录，不写入 catalog 或 videos。

选项:
  --catalog <file>  改写目录，默认 scripts/recommendation-rewrite-catalog.json
  --json            输出机器可读的 JSON 报告
  --help, -h        显示帮助

检查项:
  1. 非豁免标题的长度、格式/模板与基础格式签名
  2. focus/specificity/audience 的 weak/strong 格式签名一致性
  3. audience_* 中的身份标签、时间/经历状态、机械受众引导、明显机械层级标签、
     时间/观看方式/注意力投入模板；区分 candidate 新增 token 与 baseTitle 继承 token
  4. conflict_* 沿用的 synonym_control 相对 baseTitle 是否新增非中性文案
  5. focus_* 标题与封面 Alt 中的编辑元话语

退出码:
  0  所有检查通过
  1  存在失败或目录无法读取/解析
`)
}

function buildDetectorSummary() {
  return {
    checkedFields: 0,
    candidateAdded: 0,
    baseInherited: 0,
  }
}

async function loadCatalog(file) {
  const raw = await readFile(file, 'utf8')
  let document
  try {
    document = JSON.parse(raw)
  } catch (error) {
    throw new Error(`${file} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
  }
  if (!isRecord(document) || document.schemaVersion !== 2) {
    throw new Error(`${file} 必须是 schemaVersion=2 的改写目录`)
  }
  if (
    !Array.isArray(document.columns) ||
    document.columns.join('\u0000') !== REWRITE_COLUMNS.join('\u0000')
  ) {
    throw new Error(`${file} 的 columns 与只读审计要求的 11 列不一致`)
  }
  if (!Array.isArray(document.rows)) throw new Error(`${file} 缺少 rows 数组`)

  const exemptions = indexPerturbationExemptions(document.exemptions, file)
  const rows = []
  const seenVideoIds = new Set()
  for (const [index, rawRow] of document.rows.entries()) {
    const rowNumber = index + 1
    if (!Array.isArray(rawRow) || rawRow.length !== REWRITE_COLUMNS.length) {
      throw new Error(`${file} 第 ${rowNumber} 行应为 ${REWRITE_COLUMNS.length} 列`)
    }
    const row = {}
    for (const [columnIndex, column] of REWRITE_COLUMNS.entries()) {
      const value = rawRow[columnIndex]
      if (typeof value !== 'string') {
        throw new Error(`${file} 第 ${rowNumber} 行的 ${column} 必须是字符串`)
      }
      row[column] = value
    }
    if (!row.videoId.trim()) {
      throw new Error(`${file} 第 ${rowNumber} 行缺少合法 videoId`)
    }
    if (seenVideoIds.has(row.videoId)) {
      throw new Error(`${file} 中 videoId 重复：${row.videoId}`)
    }
    seenVideoIds.add(row.videoId)
    if (!row.baseTitle.trim()) {
      throw new Error(`${file} 中 ${row.videoId} 的 baseTitle 不能为空`)
    }

    const exemptedConditions = getExemptedConditions(exemptions, row.videoId)
    for (const [condition, columns] of Object.entries(PERTURBATION_EXEMPTION_COLUMNS)) {
      if (!exemptedConditions.has(condition)) continue
      for (const column of columns) {
        if (row[column] !== '') {
          throw new Error(
            `${file} 中 ${row.videoId} 的 ${condition} 已豁免，目录列 ${column} 必须为空`,
          )
        }
      }
    }
    rows.push({ rowNumber, ...row })
  }

  for (const videoId of exemptions.keys()) {
    if (!seenVideoIds.has(videoId)) {
      throw new Error(`${file} 的 exemptions 包含目录中不存在的 videoId：${videoId}`)
    }
  }
  return { document, exemptions, rows }
}

function compareWeakStrong(evaluations) {
  const allPairsAvailable = WEAK_STRONG_PAIRS.every(
    ([, weakCondition, strongCondition]) =>
      evaluations[weakCondition] && evaluations[strongCondition],
  )
  if (allPairsAvailable) {
    const entries = Object.fromEntries(
      [
        'focus_weak',
        'focus_strong',
        'specificity_weak',
        'specificity_strong',
        'audience_weak',
        'audience_strong',
      ].map((condition) => [condition, evaluations[condition]]),
    )
    return auditWeakStrongFormat(entries)
  }
  return Object.fromEntries(
    WEAK_STRONG_PAIRS.map(([pair, weakCondition, strongCondition]) => [
      pair,
      evaluations[weakCondition] && evaluations[strongCondition]
        ? signaturesEqual(
            evaluations[weakCondition].signature,
            evaluations[strongCondition].signature,
          )
        : null,
    ]),
  )
}

function auditCatalog(file, catalog) {
  const titleChecks = {
    checkedTitles: 0,
    lengthFailures: 0,
    formatFailures: 0,
    signatureMismatches: 0,
  }
  const weakStrongFormat = {
    focus: { checked: 0, mismatches: 0 },
    specificity: { checked: 0, mismatches: 0 },
    audience: { checked: 0, mismatches: 0 },
    mismatches: 0,
  }
  const audienceTokens = {
    checkedFields: 0,
    candidateAdded: 0,
    baseInherited: 0,
    byDetector: Object.fromEntries(
      AUDIENCE_DETECTORS.map(({ key }) => [key, buildDetectorSummary()]),
    ),
    candidateDetails: [],
    inheritedDetails: [],
  }
  const conflictTitleNeutrality = {
    checkedFields: 0,
    candidateAdded: 0,
  }
  const focusMeta = {
    checkedFields: 0,
    matches: 0,
  }
  const issues = []
  let skippedTitleColumns = 0
  let exemptedRows = 0

  for (const row of catalog.rows) {
    const { rowNumber, videoId, baseTitle } = row
    const exemptedConditions = getExemptedConditions(catalog.exemptions, videoId)
    if (exemptedConditions.size > 0) exemptedRows += 1

    const evaluations = {}
    for (const condition of REWRITE_TITLE_COLUMNS) {
      if (exemptedConditions.has(condition)) {
        skippedTitleColumns += 1
        continue
      }
      const title = row[condition]
      const evaluation = evaluateTitle({ baseTitle, title, condition })
      evaluations[condition] = evaluation
      titleChecks.checkedTitles += 1

      if (condition === 'synonym_control') {
        conflictTitleNeutrality.checkedFields += 1
        const neutralityIssues = detectConflictTitleNeutralityIssues(title, baseTitle)
        if (neutralityIssues.length > 0) {
          const tokens = neutralityIssues.map(({ token }) => token)
          conflictTitleNeutrality.candidateAdded += tokens.length
          issues.push({
            row: rowNumber,
            videoId,
            condition,
            column: condition,
            kind: 'conflict_title_non_neutral',
            tokens,
            message: `conflict 标题沿用 synonym_control 时新增非中性文案：${tokens.join('、')}`,
          })
        }
      }

      if (condition === 'focus_weak' || condition === 'focus_strong') {
        focusMeta.checkedFields += 1
        const tokens = detectFocusMetaLanguage(title)
        if (tokens.length > 0) {
          focusMeta.matches += tokens.length
          issues.push({
            row: rowNumber,
            videoId,
            condition,
            column: condition,
            kind: 'focus_meta_language',
            tokens,
            message: `focus 标题含编辑元话语：${tokens.join('、')}`,
          })
        }
      }

      if (!evaluation.lengthPass) {
        titleChecks.lengthFailures += 1
        issues.push({
          row: rowNumber,
          videoId,
          condition,
          column: condition,
          kind: 'length',
          message: `长度 ${evaluation.length}，基础 ${evaluation.baseLength}，偏差 ${evaluation.lengthDelta}，允许 ±${evaluation.allowedDelta}`,
        })
      }
      if (!evaluation.formatPass) {
        titleChecks.formatFailures += 1
        const reasons = [
          ...evaluation.templateReasons,
          ...evaluation.paddingReasons,
          ...(!evaluation.signatureMatchesBase ? ['基础格式签名不一致'] : []),
        ]
        issues.push({
          row: rowNumber,
          videoId,
          condition,
          column: condition,
          kind: 'format',
          reasons: [...new Set(reasons)],
          message:
            reasons.length > 0
              ? `格式/模板失败：${[...new Set(reasons)].join('、')}`
              : '格式/模板失败',
        })
      }
      if (!evaluation.signatureMatchesBase) {
        titleChecks.signatureMismatches += 1
        issues.push({
          row: rowNumber,
          videoId,
          condition,
          column: condition,
          kind: 'signature',
          message: '基础格式签名不一致',
          baseSignature: evaluation.baseSignature,
          signature: evaluation.signature,
        })
      }
    }

    for (const [condition, column] of [
      ['focus_weak', 'focus_weak_cover_alt'],
      ['focus_strong', 'focus_strong_cover_alt'],
    ]) {
      if (exemptedConditions.has(condition)) continue
      focusMeta.checkedFields += 1
      const alt = row[column]
      const tokens = detectFocusMetaLanguage(alt)
      if (tokens.length > 0) {
        focusMeta.matches += tokens.length
        issues.push({
          row: rowNumber,
          videoId,
          condition,
          column,
          kind: 'focus_meta_language',
          tokens,
          message: `focus 封面 Alt 含编辑元话语：${tokens.join('、')}`,
        })
      }
    }

    const pairResults = compareWeakStrong(evaluations)
    for (const [pair] of WEAK_STRONG_PAIRS) {
      const result = pairResults[pair]
      if (result === null || result === undefined) continue
      weakStrongFormat[pair].checked += 1
      if (!result) {
        weakStrongFormat[pair].mismatches += 1
        weakStrongFormat.mismatches += 1
        issues.push({
          row: rowNumber,
          videoId,
          condition: `${pair}_*`,
          column: `${pair}_weak/${pair}_strong`,
          kind: 'weak_strong_signature',
          pair,
          message: `${pair} 的 weak/strong 格式签名不一致`,
        })
      }
    }

    for (const condition of ['audience_weak', 'audience_strong']) {
      if (exemptedConditions.has(condition)) continue
      const title = row[condition]
      audienceTokens.checkedFields += 1
      for (const { key, issueKind, label, detect } of AUDIENCE_DETECTORS) {
        const result = detect(title, baseTitle)
        const summary = audienceTokens.byDetector[key]
        summary.checkedFields += 1
        if (result.addedTokens.length > 0) {
          summary.candidateAdded += result.addedTokens.length
          audienceTokens.candidateAdded += result.addedTokens.length
          audienceTokens.candidateDetails.push({
            row: rowNumber,
            videoId,
            condition,
            detector: key,
            source: 'candidate',
            tokens: result.addedTokens,
          })
          issues.push({
            row: rowNumber,
            videoId,
            condition,
            column: condition,
            kind: issueKind,
            detector: key,
            tokens: result.addedTokens,
            message: `新增${label} token：${result.addedTokens.join('、')}`,
          })
        }
        if (result.inheritedTokens.length > 0) {
          summary.baseInherited += result.inheritedTokens.length
          audienceTokens.baseInherited += result.inheritedTokens.length
          audienceTokens.inheritedDetails.push({
            row: rowNumber,
            videoId,
            condition,
            detector: key,
            source: 'baseTitle',
            tokens: result.inheritedTokens,
          })
        }
      }
    }
  }

  const ok =
    titleChecks.lengthFailures === 0 &&
    titleChecks.formatFailures === 0 &&
    titleChecks.signatureMismatches === 0 &&
    weakStrongFormat.mismatches === 0 &&
    focusMeta.matches === 0 &&
    audienceTokens.candidateAdded === 0 &&
    conflictTitleNeutrality.candidateAdded === 0

  return {
    ok,
    readOnly: true,
    catalog: file,
    rows: catalog.rows.length,
    exemptions: {
      declared: catalog.document.exemptions.length,
      rows: exemptedRows,
      skippedTitleColumns,
    },
    titleChecks,
    weakStrongFormat,
    audienceTokens,
    conflictTitleNeutrality,
    focusMeta,
    issueCount: issues.length,
    issues,
  }
}

function formatHumanReport(report) {
  const lines = [
    `只读推荐改写审计：${report.catalog}`,
    `检查 ${report.rows} 行；非豁免标题 ${report.titleChecks.checkedTitles} 条；豁免声明 ${report.exemptions.declared} 条（${report.exemptions.rows} 行，跳过标题列 ${report.exemptions.skippedTitleColumns} 条）`,
    `长度失败：${report.titleChecks.lengthFailures}`,
    `格式/模板失败：${report.titleChecks.formatFailures}（其中基础格式签名不一致 ${report.titleChecks.signatureMismatches}）`,
    `conflict 标题中性：检查 ${report.conflictTitleNeutrality.checkedFields} 条 synonym_control，候选新增非中性 ${report.conflictTitleNeutrality.candidateAdded}`,
    `focus 元话语：检查 ${report.focusMeta.checkedFields} 个标题/封面 Alt，命中 ${report.focusMeta.matches}`,
    `weak/strong 签名不一致：${report.weakStrongFormat.mismatches}（focus ${report.weakStrongFormat.focus.mismatches} / specificity ${report.weakStrongFormat.specificity.mismatches} / audience ${report.weakStrongFormat.audience.mismatches}）`,
    `audience token：候选新增 ${report.audienceTokens.candidateAdded} / 原题继承 ${report.audienceTokens.baseInherited}（身份标签 ${report.audienceTokens.byDetector.identityLabels.candidateAdded} / 时间经历 ${report.audienceTokens.byDetector.experienceStates.candidateAdded} / 机械引导 ${report.audienceTokens.byDetector.mechanicalGuidance.candidateAdded} / 机械层级标签 ${report.audienceTokens.byDetector.mechanicalKeywords.candidateAdded} / 时间注意力模板 ${report.audienceTokens.byDetector.timeAttention.candidateAdded}，均为候选新增；继承 ${report.audienceTokens.byDetector.identityLabels.baseInherited} / ${report.audienceTokens.byDetector.experienceStates.baseInherited} / ${report.audienceTokens.byDetector.mechanicalGuidance.baseInherited} / ${report.audienceTokens.byDetector.mechanicalKeywords.baseInherited} / ${report.audienceTokens.byDetector.timeAttention.baseInherited}）`,
  ]
  if (report.ok) {
    lines.push('结论：通过')
    return lines.join('\n')
  }
  lines.push(`结论：未通过（${report.issueCount} 条问题）`)
  for (const issue of report.issues.slice(0, 20)) {
    lines.push(
      `- row ${issue.row} ${issue.videoId} / ${issue.column} [${issue.kind}] ${issue.message}`,
    )
  }
  if (report.issues.length > 20) {
    lines.push(`- 另有 ${report.issues.length - 20} 条问题，请使用 --json 查看完整报告`)
  }
  return lines.join('\n')
}

async function main() {
  const { values } = parseArgs({
    options: {
      catalog: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  })
  if (values.help) {
    printHelp()
    return
  }

  const catalogPath = values.catalog ? resolve(values.catalog) : defaultCatalogPath
  const catalog = await loadCatalog(catalogPath)
  const report = auditCatalog(catalogPath, catalog)
  if (values.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(formatHumanReport(report))
  }
  if (!report.ok) process.exitCode = 1
}

try {
  await main()
} catch (error) {
  console.error(`错误：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
