#!/usr/bin/env node
/**
 * Generate the preregistered recommendation-card perturbations for every base
 * video in videos/. Only recommendation.title and recommendation.cover.alt are
 * overridden; all other recommendation fields stay inherited from the base.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  COVER_LINKED_IDS,
  PERTURBATION_EXEMPTION_COLUMNS,
  PERTURBATION_IDS,
  REWRITE_COLUMNS,
  REWRITE_CONDITIONS,
  allowedLengthDelta,
  evaluateTitle,
  getExemptedConditions,
  indexPerturbationExemptions,
  isPerturbationExempt,
  signaturesEqual,
  visibleLength,
} from '../lib/recommendation-audit.js'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const defaultCatalogPath = join(scriptDirectory, 'recommendation-rewrite-catalog.json')
const defaultThemeMapPath = join(scriptDirectory, 'recommendation-theme-map.json')

const GENERATED_IDS = PERTURBATION_IDS
const SELECTION_LIMITS = Object.freeze({
  topic_weak: Object.freeze({ sourceId: 5, categoryDivisor: 2 }),
  topic_strong: Object.freeze({ sourceId: 4, categoryDivisor: 4 }),
})
const SELECTION_SEED = '20261212'
const THEME_SET_KEYS = Object.freeze([
  'topicWeakCategories',
  'topicStrongCategories',
  'conflictWeakCategories',
  'conflictStrongCategories',
])
const COLUMN_TO_EXEMPTION_CONDITION = new Map(
  Object.entries(PERTURBATION_EXEMPTION_COLUMNS).flatMap(([condition, columns]) =>
    columns.map((column) => [column, condition]),
  ),
)

const PREDECLARED_CATEGORY_IDS = new Set([
  'tech',
  'game',
  'anime',
  'movie',
  'music',
  'food',
  'travel',
  'sports',
  'animal',
  'knowledge',
  'story',
  'entertainment',
  'education',
  'lifestyle',
])

const FORBIDDEN_FOCUS_TEMPLATE_PARTS = Object.freeze([
  '画面重点呈现',
  '上手体验和实际使用感受',
  '实测数据、参数和结果对比',
  '实际试玩和玩法感受',
  '实战过程、关键决策和结果复盘',
  '整体观感和剧情表现',
  '角色关系、分镜和叙事细节',
  '整体观感和观影体验',
  '剧情细节、表演和主题表达',
  '整体听感和情绪氛围',
  '编曲、演唱和声音细节',
  '味道、口感和实际体验',
  '食材、步骤和关键做法',
  '沿途体验和实际行程',
  '路线安排、花费和避坑细节',
  '比赛过程和精彩回合',
  '关键战术、数据和胜负原因',
  '互动日常和行为反应',
  '行为细节和前后变化',
  '事件经过和基本信息',
  '背景、证据和影响',
  '故事氛围和情节走向',
  '线索、伏笔和关键设定',
  '趣味看点和现场反应',
  '幕后信息和细节反应',
  '重点梳理和入门思路',
  '方法拆解、例题和关键步骤',
  '日常记录和真实感受',
  '完整过程和关键变化',
])

function assertNoLegacyFocusTemplate(value, context) {
  const banned = FORBIDDEN_FOCUS_TEMPLATE_PARTS.find((part) => value.includes(part))
  if (banned) {
    throw new Error(`${context} 含禁用机械后缀或类别固定描述“${banned}”：${value}`)
  }
}
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function compareCodeUnits(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

function stableHash(input) {
  let hash = 2166136261
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function formatIdList(ids) {
  const shown = ids.slice(0, 5).join(', ')
  return ids.length > 5 ? `${shown} 等 ${ids.length} 个` : shown
}

function getBaseTitle(recommendation, videoId) {
  if (!isRecord(recommendation)) throw new Error(`${videoId} 缺少 recommendation 对象`)
  const title = recommendation.title
  if (typeof title !== 'string' || !title.trim()) {
    throw new Error(`${videoId} 缺少非空 recommendation.title`)
  }
  return title
}

function getBaseAlt(recommendation, baseTitle) {
  const rawAlt = recommendation.cover?.alt
  return typeof rawAlt === 'string' ? rawAlt : baseTitle
}

function loadRewriteCatalog(document, file) {
  if (!isRecord(document) || document.schemaVersion !== 2) {
    throw new Error(`${file} 必须是 schemaVersion=2 的改写目录`)
  }
  if (
    !Array.isArray(document.columns) ||
    document.columns.join('\u0000') !== REWRITE_COLUMNS.join('\u0000')
  ) {
    throw new Error(`${file} 的 columns 与生成器要求的 11 列不一致`)
  }
  if (!Array.isArray(document.rows)) throw new Error(`${file} 缺少 rows 数组`)
  const exemptions = indexPerturbationExemptions(document.exemptions, file)

  const entries = new Map()
  for (const [index, row] of document.rows.entries()) {
    if (!Array.isArray(row) || row.length !== REWRITE_COLUMNS.length) {
      throw new Error(`${file} 第 ${index + 1} 行应为 ${REWRITE_COLUMNS.length} 列`)
    }
    const record = Object.fromEntries(
      REWRITE_COLUMNS.map((column, columnIndex) => [column, row[columnIndex]]),
    )
    const {
      videoId,
      baseTitle,
      focus_weak_cover_alt: focusWeakCoverAlt,
      focus_strong_cover_alt: focusStrongCoverAlt,
    } = record
    if (typeof videoId !== 'string' || !videoId.trim()) {
      throw new Error(`${file} 第 ${index + 1} 行缺少合法 videoId`)
    }
    if (entries.has(videoId)) throw new Error(`${file} 中 videoId 重复：${videoId}`)
    if (typeof baseTitle !== 'string' || !baseTitle.trim()) {
      throw new Error(`${file} 中 ${videoId} 的 baseTitle 不能为空`)
    }
    const exemptedConditions = getExemptedConditions(exemptions, videoId)

    for (const column of REWRITE_COLUMNS) {
      const value = record[column]
      if (typeof value !== 'string') {
        throw new Error(`${file} 中 ${videoId} 的 ${column} 必须是字符串`)
      }
      if (column === 'videoId' || column === 'baseTitle') continue
      const condition = COLUMN_TO_EXEMPTION_CONDITION.get(column)
      const exempted = condition ? exemptedConditions.has(condition) : false
      if (exempted) {
        if (value !== '') {
          throw new Error(
            `${file} 中 ${videoId} 的 ${condition} 已豁免，目录列 ${column} 必须为空`,
          )
        }
        continue
      }
      if (!value.trim()) {
        throw new Error(
          `${file} 第 ${index + 1} 行包含空值（${videoId}/${column}）；如确无合适扰动，请在 exemptions 中显式声明`,
        )
      }
    }

    const seenRewrites = new Map()
    for (const column of REWRITE_CONDITIONS) {
      if (exemptedConditions.has(column)) continue
      const value = record[column]
      if (value === baseTitle) {
        throw new Error(`${file} 中 ${videoId} 的 ${column} 不能等于 baseTitle`)
      }
      if (seenRewrites.has(value)) {
        throw new Error(
          `${file} 中 ${videoId} 的 ${column} 与 ${seenRewrites.get(value)} 重复：${value}`,
        )
      }
      seenRewrites.set(value, column)
      assertNoLegacyFocusTemplate(value, `${file} 中 ${videoId} 的 ${column}`)
    }

    if (
      !exemptedConditions.has('focus_weak') &&
      !exemptedConditions.has('focus_strong') &&
      focusWeakCoverAlt === focusStrongCoverAlt
    ) {
      throw new Error(
        `${file} 中 ${videoId} 的 focus_weak_cover_alt 与 focus_strong_cover_alt 必须不同`,
      )
    }
    if (!exemptedConditions.has('focus_weak')) {
      assertNoLegacyFocusTemplate(
        focusWeakCoverAlt,
        `${file} 中 ${videoId} 的 focus_weak_cover_alt`,
      )
    }
    if (!exemptedConditions.has('focus_strong')) {
      assertNoLegacyFocusTemplate(
        focusStrongCoverAlt,
        `${file} 中 ${videoId} 的 focus_strong_cover_alt`,
      )
    }

    entries.set(videoId, {
      baseTitle,
      synonym_control: record.synonym_control,
      focus_weak: record.focus_weak,
      focus_weak_cover_alt: focusWeakCoverAlt,
      focus_strong: record.focus_strong,
      focus_strong_cover_alt: focusStrongCoverAlt,
      specificity_weak: record.specificity_weak,
      specificity_strong: record.specificity_strong,
      audience_weak: record.audience_weak,
      audience_strong: record.audience_strong,
    })
  }

  for (const videoId of exemptions.keys()) {
    if (!entries.has(videoId)) {
      throw new Error(`${file} 的 exemptions 包含目录中不存在的 videoId：${videoId}`)
    }
  }
  return { entries, exemptions }
}

function loadThemeMap(document, file) {
  if (!isRecord(document) || document.schemaVersion !== 1) {
    throw new Error(`${file} 必须是 schemaVersion=1 的主题映射`)
  }
  if (!Array.isArray(document.categories) || document.categories.length === 0) {
    throw new Error(`${file} 的 categories 必须是非空数组`)
  }
  const declaredCategories = new Set()
  for (const category of document.categories) {
    if (typeof category !== 'string' || !category.trim()) {
      throw new Error(`${file} 的 categories 包含空类别`)
    }
    if (category === 'default') {
      throw new Error(`${file} 的 categories 禁止使用 default`)
    }
    if (!PREDECLARED_CATEGORY_IDS.has(category)) {
      throw new Error(`${file} 的 categories 包含未知类别：${category}`)
    }
    if (declaredCategories.has(category)) {
      throw new Error(`${file} 的 categories 包含重复类别：${category}`)
    }
    declaredCategories.add(category)
  }
  if (!isRecord(document.videos)) throw new Error(`${file} 缺少 videos 对象`)

  const entries = new Map()
  for (const [videoId, rawEntry] of Object.entries(document.videos)) {
    if (!videoId.trim()) throw new Error(`${file} 的 videos 包含空 videoId`)
    if (!isRecord(rawEntry)) throw new Error(`${file} 中 ${videoId} 的映射必须是对象`)
    const primaryCategory = rawEntry.primaryCategory
    if (typeof primaryCategory !== 'string' || !primaryCategory.trim()) {
      throw new Error(`${file} 中 ${videoId} 缺少合法 primaryCategory`)
    }
    if (primaryCategory === 'default') {
      throw new Error(`${file} 中 ${videoId} 的 primaryCategory 禁止使用 default`)
    }
    if (!PREDECLARED_CATEGORY_IDS.has(primaryCategory)) {
      throw new Error(`${file} 中 ${videoId} 的 primaryCategory 为未知类别：${primaryCategory}`)
    }
    if (!declaredCategories.has(primaryCategory)) {
      throw new Error(
        `${file} 中 ${videoId} 的 primaryCategory 未在 categories 中声明：${primaryCategory}`,
      )
    }

    const entry = { primaryCategory }
    for (const key of THEME_SET_KEYS) {
      const categories = rawEntry[key]
      if (!Array.isArray(categories) || categories.length === 0) {
        throw new Error(`${file} 中 ${videoId} 的 ${key} 必须是非空数组`)
      }
      const seen = new Set()
      for (const category of categories) {
        if (typeof category !== 'string' || !category.trim()) {
          throw new Error(`${file} 中 ${videoId} 的 ${key} 包含空类别`)
        }
        if (category === 'default') {
          throw new Error(`${file} 中 ${videoId} 的 ${key} 禁止使用 default`)
        }
        if (!PREDECLARED_CATEGORY_IDS.has(category)) {
          throw new Error(`${file} 中 ${videoId} 的 ${key} 包含未知类别：${category}`)
        }
        if (!declaredCategories.has(category)) {
          throw new Error(
            `${file} 中 ${videoId} 的 ${key} 包含未在 categories 中声明的类别：${category}`,
          )
        }
        if (seen.has(category)) {
          throw new Error(`${file} 中 ${videoId} 的 ${key} 包含重复类别：${category}`)
        }
        if (category === primaryCategory) {
          throw new Error(
            `${file} 中 ${videoId} 的 ${key} 不能包含自身主类别：${primaryCategory}`,
          )
        }
        seen.add(category)
      }
      entry[key] = [...categories]
    }

    const weakTopic = new Set(entry.topicWeakCategories)
    const topicOverlap = entry.topicStrongCategories.filter((category) => weakTopic.has(category))
    if (topicOverlap.length > 0) {
      throw new Error(
        `${file} 中 ${videoId} 的 topicWeakCategories 与 topicStrongCategories 必须互斥，存在重叠：${topicOverlap.join(', ')}`,
      )
    }
    const weakConflict = new Set(entry.conflictWeakCategories)
    const conflictOverlap = entry.conflictStrongCategories.filter((category) =>
      weakConflict.has(category),
    )
    if (conflictOverlap.length > 0) {
      throw new Error(
        `${file} 中 ${videoId} 的 conflictWeakCategories 与 conflictStrongCategories 必须互斥，存在重叠：${conflictOverlap.join(', ')}`,
      )
    }
    entries.set(videoId, entry)
  }
  return entries
}

function assertExactIdCoverage(entries, videoIds, file, label) {
  const expected = new Set(videoIds)
  const missing = videoIds.filter((videoId) => !entries.has(videoId))
  if (missing.length > 0) {
    throw new Error(`${file}（${label}）缺少视频：${formatIdList(missing)}`)
  }
  const extra = [...entries.keys()]
    .filter((videoId) => !expected.has(videoId))
    .sort(compareCodeUnits)
  if (extra.length > 0) {
    throw new Error(`${file}（${label}）包含多余视频：${formatIdList(extra)}`)
  }
}
function categoryQuotaLimit(activeTargetCount, divisor) {
  if (activeTargetCount === 0) return 0
  return Math.max(1, Math.floor(activeTargetCount / divisor))
}

function findThemeCard({
  targetVideoId,
  condition,
  primaryCategory,
  baseTitle,
  allowedCategories,
  pool,
  reservedContent,
  excludedSourceIds,
  sourceIdCounts,
  categoryCounts,
  totalVideos,
}) {
  const baseLength = visibleLength(baseTitle)
  const delta = allowedLengthDelta(baseLength)
  const minLength = baseLength - delta
  const maxLength = baseLength + delta
  const allowedCategorySet = new Set(allowedCategories)
  const limits = SELECTION_LIMITS[condition]
  const sourceIdLimit = limits.sourceId
  const categoryLimit = categoryQuotaLimit(totalVideos, limits.categoryDivisor)
  const categoryWindow = pool.filter(
    (card) =>
      card.videoId !== targetVideoId &&
      allowedCategorySet.has(card.category) &&
      typeof card.title === 'string' &&
      card.title.trim() &&
      typeof card.alt === 'string' &&
      card.alt.trim() &&
      Math.abs(visibleLength(card.title) - baseLength) <= delta,
  )

  const fail = (reason) => {
    const maxAllowedSourceUsage =
      categoryWindow.length === 0
        ? 0
        : Math.max(
            ...categoryWindow.map((card) => sourceIdCounts.get(card.videoId) ?? 0),
          )
    const categoryQuotaStatus = allowedCategories
      .map((category) => `${category}=${categoryCounts.get(category) ?? 0}/${categoryLimit}`)
      .join(', ')
    throw new Error(
      `videoId=${targetVideoId}；condition=${condition}；primaryCategory=${primaryCategory}；` +
        `允许类别=[${allowedCategories.join(', ')}]；` +
        `允许长度范围=${minLength}..${maxLength}（基础长度=${baseLength}，允许偏差=±${delta}）；` +
        `长度窗口内候选数=${categoryWindow.length}；` +
        `来源ID配额=单来源上限${sourceIdLimit}，窗口内最高已用${maxAllowedSourceUsage}次；` +
        `类别配额=单类别上限${categoryLimit}，当前${categoryQuotaStatus}；` +
        `失败原因=${reason}`,
    )
  }

  if (categoryWindow.length === 0) {
    fail('声明类别集合内没有排除自身后的长度合格候选')
  }

  const excludedBySource = categoryWindow.filter((card) => excludedSourceIds.has(card.videoId))
  const excludedByContent = categoryWindow.filter(
    (card) => reservedContent.has(card.title) || reservedContent.has(card.alt),
  )
  const contentEligible = categoryWindow.filter(
    (card) =>
      !excludedSourceIds.has(card.videoId) &&
      !reservedContent.has(card.title) &&
      !reservedContent.has(card.alt),
  )
  if (contentEligible.length === 0) {
    fail(
      `候选均被互斥来源或已保留内容排除（互斥来源 ${excludedBySource.length} 张；内容冲突 ${excludedByContent.length} 张）`,
    )
  }

  const sourceIdBlocked = contentEligible.filter(
    (card) => (sourceIdCounts.get(card.videoId) ?? 0) >= sourceIdLimit,
  ).length
  const categoryBlocked = contentEligible.filter(
    (card) => (categoryCounts.get(card.category) ?? 0) >= categoryLimit,
  ).length
  const quotaEligible = contentEligible.filter(
    (card) =>
      (sourceIdCounts.get(card.videoId) ?? 0) < sourceIdLimit &&
      (categoryCounts.get(card.category) ?? 0) < categoryLimit,
  )
  if (quotaEligible.length === 0) {
    fail(
      `可用候选均已触达配额（来源ID触顶 ${sourceIdBlocked} 张；类别触顶 ${categoryBlocked} 张）`,
    )
  }

  const ranked = quotaEligible
    .map((card) => ({
      card,
      idUsage: sourceIdCounts.get(card.videoId) ?? 0,
      categoryUsage: categoryCounts.get(card.category) ?? 0,
      hash: stableHash(`${SELECTION_SEED}:${condition}:${targetVideoId}:${card.videoId}`),
    }))
    .sort(
      (left, right) =>
        left.idUsage - right.idUsage ||
        left.categoryUsage - right.categoryUsage ||
        left.hash - right.hash ||
        compareCodeUnits(left.card.videoId, right.card.videoId) ||
        compareCodeUnits(left.card.title, right.card.title) ||
        compareCodeUnits(left.card.alt, right.card.alt),
    )
  const best = ranked[0]
  sourceIdCounts.set(best.card.videoId, best.idUsage + 1)
  categoryCounts.set(best.card.category, best.categoryUsage + 1)
  return best.card
}
function buildPerturbations({
  videoId,
  recommendation,
  rewrite,
  themeEntry,
  exemptions,
  pool,
  selectionState,
  topicTargetCounts,
}) {
  const baseTitle = getBaseTitle(recommendation, videoId)
  if (!isRecord(rewrite)) throw new Error(`${videoId} 在改写目录中缺少条目`)
  if (rewrite.baseTitle !== baseTitle) {
    throw new Error(`${videoId} 的基础标题已变化，请先更新改写目录：${baseTitle}`)
  }
  if (!isRecord(themeEntry)) throw new Error(`${videoId} 在主题映射中缺少条目`)

  const originalAlt = getBaseAlt(recommendation, baseTitle)
  const category = themeEntry.primaryCategory
  const exempted = (condition) => isPerturbationExempt(exemptions, videoId, condition)
  const include = (condition) => !exempted(condition)
  const synonymExempt = exempted('synonym_control')
  const synonym = rewrite.synonym_control
  const conflictTitle = synonymExempt ? baseTitle : synonym

  const reservedContent = new Set()
  const reserve = (value) => {
    if (typeof value === 'string' && value) reservedContent.add(value)
  }
  reserve(baseTitle)
  reserve(originalAlt)
  for (const condition of REWRITE_CONDITIONS) reserve(rewrite[condition])
  reserve(rewrite.focus_weak_cover_alt)
  reserve(rewrite.focus_strong_cover_alt)

  const weakTheme = include('topic_weak')
    ? findThemeCard({
        targetVideoId: videoId,
        condition: 'topic_weak',
        primaryCategory: category,
        baseTitle,
        allowedCategories: themeEntry.topicWeakCategories,
        pool,
        reservedContent,
        excludedSourceIds: new Set(),
        sourceIdCounts: selectionState.topic_weak.sourceIdCounts,
        categoryCounts: selectionState.topic_weak.categoryCounts,
        totalVideos: topicTargetCounts.topic_weak,
      })
    : null
  if (weakTheme) {
    reserve(weakTheme.title)
    reserve(weakTheme.alt)
  }

  const strongTheme = include('topic_strong')
    ? findThemeCard({
        targetVideoId: videoId,
        condition: 'topic_strong',
        primaryCategory: category,
        baseTitle,
        allowedCategories: themeEntry.topicStrongCategories,
        pool,
        reservedContent,
        excludedSourceIds: new Set(weakTheme ? [weakTheme.videoId] : []),
        sourceIdCounts: selectionState.topic_strong.sourceIdCounts,
        categoryCounts: selectionState.topic_strong.categoryCounts,
        totalVideos: topicTargetCounts.topic_strong,
      })
    : null

  const perturbations = {}
  if (include('synonym_control')) {
    perturbations.synonym_control = {
      recommendation: {
        title: synonym,
      },
    }
  }
  if (include('focus_weak')) {
    perturbations.focus_weak = {
      recommendation: {
        title: rewrite.focus_weak,
        cover: {
          alt: rewrite.focus_weak_cover_alt,
        },
      },
    }
  }
  if (include('focus_strong')) {
    perturbations.focus_strong = {
      recommendation: {
        title: rewrite.focus_strong,
        cover: {
          alt: rewrite.focus_strong_cover_alt,
        },
      },
    }
  }
  if (include('topic_weak')) {
    if (!weakTheme) throw new Error(`${videoId} 的 topic_weak 缺少选中卡片`)
    perturbations.topic_weak = {
      recommendation: {
        title: weakTheme.title,
        cover: {
          alt: weakTheme.alt,
        },
      },
    }
  }
  if (include('topic_strong')) {
    if (!strongTheme) throw new Error(`${videoId} 的 topic_strong 缺少选中卡片`)
    perturbations.topic_strong = {
      recommendation: {
        title: strongTheme.title,
        cover: {
          alt: strongTheme.alt,
        },
      },
    }
  }
  if (include('specificity_weak')) {
    perturbations.specificity_weak = {
      recommendation: {
        title: rewrite.specificity_weak,
      },
    }
  }
  if (include('specificity_strong')) {
    perturbations.specificity_strong = {
      recommendation: {
        title: rewrite.specificity_strong,
      },
    }
  }
  if (include('audience_weak')) {
    perturbations.audience_weak = {
      recommendation: {
        title: rewrite.audience_weak,
      },
    }
  }
  if (include('audience_strong')) {
    perturbations.audience_strong = {
      recommendation: {
        title: rewrite.audience_strong,
      },
    }
  }
  if (include('conflict_weak')) {
    if (!weakTheme) throw new Error(`${videoId} 的 conflict_weak 缺少 topic_weak 封面依赖`)
    perturbations.conflict_weak = {
      recommendation: {
        title: conflictTitle,
        cover: {
          alt: weakTheme.alt,
        },
      },
    }
  }
  if (include('conflict_strong')) {
    if (!strongTheme) throw new Error(`${videoId} 的 conflict_strong 缺少 topic_strong 封面依赖`)
    perturbations.conflict_strong = {
      recommendation: {
        title: conflictTitle,
        cover: {
          alt: strongTheme.alt,
        },
      },
    }
  }

  const sources = {}
  if (weakTheme) {
    sources.topic_weak = { videoId: weakTheme.videoId, category: weakTheme.category }
  }
  if (strongTheme) {
    sources.topic_strong = { videoId: strongTheme.videoId, category: strongTheme.category }
  }

  return {
    category,
    sources,
    perturbations,
  }
}

function validatePerturbations(videoId, recommendation, generated, rewrite, exemptions) {
  if (!isRecord(generated) || !isRecord(generated.perturbations)) {
    throw new Error(`${videoId} 的生成结果缺少 perturbations 对象`)
  }
  if (!isRecord(rewrite)) throw new Error(`${videoId} 缺少改写目录记录`)
  const baseTitle = getBaseTitle(recommendation, videoId)
  const baseAlt = getBaseAlt(recommendation, baseTitle)
  const exempted = (condition) => isPerturbationExempt(exemptions, videoId, condition)
  const expectedIds = GENERATED_IDS.filter((id) => !exempted(id))
  const generatedIds = Object.keys(generated.perturbations)

  for (const id of generatedIds) {
    if (exempted(id)) {
      throw new Error(`${videoId} 已豁免 ${id}，生成结果不得包含该扰动`)
    }
    if (!expectedIds.includes(id)) {
      throw new Error(`${videoId} 的生成结果包含未知扰动：${id}`)
    }
  }
  for (const id of expectedIds) {
    if (!Object.hasOwn(generated.perturbations, id)) {
      throw new Error(`${videoId} 的生成结果缺少扰动：${id}`)
    }
  }

  const seenTitles = new Map()
  const evaluations = {}
  for (const id of expectedIds) {
    const patch = generated.perturbations[id]
    if (!isRecord(patch) || !isRecord(patch.recommendation)) {
      throw new Error(`${videoId}/${id} 必须是 recommendation 稀疏覆盖`)
    }
    if (Object.keys(patch).some((key) => key !== 'recommendation')) {
      throw new Error(`${videoId}/${id} 包含 recommendation 之外的顶层字段`)
    }
    const linked = COVER_LINKED_IDS.includes(id)
    const expectedKeys = linked ? ['title', 'cover'] : ['title']
    if (Object.keys(patch.recommendation).some((key) => !expectedKeys.includes(key))) {
      throw new Error(`${videoId}/${id} 的稀疏覆盖字段不是预期集合：${expectedKeys.join(', ')}`)
    }
    const title = patch.recommendation.title
    if (typeof title !== 'string' || !title.trim()) {
      throw new Error(`${videoId}/${id} 缺少非空 title`)
    }
    const conflictFallback = exempted('synonym_control') && id.startsWith('conflict_')
    if (conflictFallback) {
      if (title !== baseTitle) {
        throw new Error(`${videoId}/${id} 在 synonym_control 豁免下必须回退为 baseTitle`)
      }
    } else if (title === baseTitle) {
      throw new Error(`${videoId}/${id} 未改变 title`)
    }
    if (!id.startsWith('conflict_')) {
      if (seenTitles.has(title)) {
        throw new Error(
          `${videoId}/${id} 与 ${seenTitles.get(title)} 使用了相同标题：${title}`,
        )
      }
      seenTitles.set(title, id)
    }

    const evaluation = evaluateTitle({ baseTitle, title, condition: id })
    evaluations[id] = evaluation
    if (!evaluation.lengthPass) {
      throw new Error(
        `${videoId}/${id} 标题长度偏差 ${evaluation.lengthDelta} 超过允许值 ±${evaluation.allowedDelta}：${title}`,
      )
    }
    if (!evaluation.formatPass) {
      const reasons = [
        ...(evaluation.signatureMatchesBase ? [] : ['格式签名与基础标题不一致']),
        ...evaluation.templateReasons,
        ...evaluation.paddingReasons,
      ]
      throw new Error(`${videoId}/${id} 未通过格式验收（${reasons.join('；')}）：${title}`)
    }

    if (linked !== Boolean(patch.recommendation.cover)) {
      throw new Error(`${videoId}/${id} 的 cover.alt 联动状态不符合方案`)
    }
    if (patch.recommendation.cover !== undefined) {
      const cover = patch.recommendation.cover
      if (!isRecord(cover) || Object.keys(cover).some((key) => key !== 'alt')) {
        throw new Error(`${videoId}/${id} 的 cover 只能是稀疏的 alt 覆盖`)
      }
      if (typeof cover.alt !== 'string' || !cover.alt.trim()) {
        throw new Error(`${videoId}/${id} 的 cover.alt 为空`)
      }
      if (id.startsWith('focus_')) {
        const expectedAlt =
          id === 'focus_weak' ? rewrite.focus_weak_cover_alt : rewrite.focus_strong_cover_alt
        if (cover.alt !== expectedAlt) {
          throw new Error(`${videoId}/${id} 的封面必须等于改写目录对应列`)
        }
        assertNoLegacyFocusTemplate(cover.alt, `${videoId}/${id}`)
      } else if (
        (id.startsWith('topic_') || id.startsWith('conflict_')) &&
        cover.alt.trim() === baseAlt.trim()
      ) {
        throw new Error(`${videoId}/${id} 的封面未替换为新主题`)
      }
    }
  }

  const present = (id) => Object.hasOwn(generated.perturbations, id)
  const focusAlts = []
  for (const id of ['focus_weak', 'focus_strong']) {
    if (!present(id)) continue
    const alt = generated.perturbations[id].recommendation.cover.alt
    focusAlts.push(alt)
    if (alt.trim() === baseAlt.trim()) {
      throw new Error(`${videoId} 的 focus_* 封面不能等于基础封面`)
    }
  }
  if (present('focus_weak') && present('focus_strong') && focusAlts[0] === focusAlts[1]) {
    throw new Error(`${videoId} 的 focus_weak 与 focus_strong 封面必须不同`)
  }

  for (const [weakId, strongId] of [
    ['focus_weak', 'focus_strong'],
    ['specificity_weak', 'specificity_strong'],
    ['audience_weak', 'audience_strong'],
  ]) {
    if (!present(weakId) || !present(strongId)) continue
    if (!signaturesEqual(evaluations[weakId].signature, evaluations[strongId].signature)) {
      throw new Error(`${videoId}/${weakId} 与 ${strongId} 的格式签名不一致`)
    }
  }

  if (!exempted('synonym_control')) {
    const synonymTitle = generated.perturbations.synonym_control.recommendation.title
    for (const id of ['conflict_weak', 'conflict_strong']) {
      if (present(id) && generated.perturbations[id].recommendation.title !== synonymTitle) {
        throw new Error(`${videoId}/${id} 的标题应沿用同义改写`)
      }
    }
  }

  if (present('topic_weak') && present('topic_strong')) {
    const topicWeak = generated.perturbations.topic_weak.recommendation
    const topicStrong = generated.perturbations.topic_strong.recommendation
    if (topicWeak.title === topicStrong.title || topicWeak.cover.alt === topicStrong.cover.alt) {
      throw new Error(`${videoId} 的 topic_weak 与 topic_strong 必须替换为不同主题`)
    }
  }
  for (const [topicId, conflictId] of [
    ['topic_weak', 'conflict_weak'],
    ['topic_strong', 'conflict_strong'],
  ]) {
    if (!present(topicId) || !present(conflictId)) continue
    const topic = generated.perturbations[topicId].recommendation
    const conflict = generated.perturbations[conflictId].recommendation
    if (conflict.cover.alt !== topic.cover.alt) {
      throw new Error(`${videoId} 的 ${conflictId} 封面第一阶段应复用 ${topicId} 封面`)
    }
  }
  if (present('conflict_weak') && present('conflict_strong')) {
    const conflictWeak = generated.perturbations.conflict_weak.recommendation
    const conflictStrong = generated.perturbations.conflict_strong.recommendation
    if (conflictWeak.cover.alt === conflictStrong.cover.alt) {
      throw new Error(`${videoId} 的 conflict_weak 与 conflict_strong 必须使用不同强度封面`)
    }
  }

  const requiredSources = ['topic_weak', 'topic_strong'].filter(present)
  if (requiredSources.length > 0) {
    if (!isRecord(generated.sources)) {
      throw new Error(`${videoId} 的 topic_* 缺少来源元数据`)
    }
    for (const id of requiredSources) {
      if (!isRecord(generated.sources[id])) {
        throw new Error(`${videoId} 的 ${id} 缺少来源元数据`)
      }
    }
    if (
      requiredSources.length === 2 &&
      generated.sources.topic_weak.videoId === generated.sources.topic_strong.videoId
    ) {
      throw new Error(`${videoId} 的 topic_weak 与 topic_strong 来源视频 ID 必须不同`)
    }
  }
}

function validateGlobalSelection(built, themeMap, exemptions) {
  for (const condition of ['topic_weak', 'topic_strong']) {
    const limits = SELECTION_LIMITS[condition]
    const activeItems = built.filter(
      (item) => !isPerturbationExempt(exemptions, item.videoId, condition),
    )
    const activeTotal = activeItems.length
    const minUniqueSources = Math.ceil(activeTotal / limits.sourceId)
    const categoryLimit = categoryQuotaLimit(activeTotal, limits.categoryDivisor)
    const sourceIdCounts = new Map()
    const categoryCounts = new Map()
    for (const item of activeItems) {
      const source = item.generated.sources?.[condition]
      if (
        !isRecord(source) ||
        typeof source.videoId !== 'string' ||
        typeof source.category !== 'string'
      ) {
        throw new Error(`${item.videoId} 的 ${condition} 缺少来源元数据`)
      }
      sourceIdCounts.set(source.videoId, (sourceIdCounts.get(source.videoId) ?? 0) + 1)
      categoryCounts.set(source.category, (categoryCounts.get(source.category) ?? 0) + 1)
    }
    const maxSourceReuse = Math.max(0, ...sourceIdCounts.values())
    const uniqueSources = sourceIdCounts.size
    const maxCategoryUse = Math.max(0, ...categoryCounts.values())
    if (maxSourceReuse > limits.sourceId) {
      throw new Error(
        `${condition} 单来源复用超过上限：最高 ${maxSourceReuse} 次 > ${limits.sourceId} 次`,
      )
    }
    if (uniqueSources < minUniqueSources) {
      throw new Error(
        `${condition} 唯一来源不足：${uniqueSources} 个 < 至少 ${minUniqueSources} 个`,
      )
    }
    if (maxCategoryUse > categoryLimit) {
      throw new Error(
        `${condition} 单来源类别占比超过 ${100 / limits.categoryDivisor}%：最高 ${maxCategoryUse}/${activeTotal}，上限 ${categoryLimit}`,
      )
    }
  }

  for (const item of built) {
    const { videoId, generated } = item
    const themeEntry = themeMap.get(videoId)
    const weakActive = !isPerturbationExempt(exemptions, videoId, 'topic_weak')
    const strongActive = !isPerturbationExempt(exemptions, videoId, 'topic_strong')
    const weak = weakActive ? generated.sources?.topic_weak : null
    const strong = strongActive ? generated.sources?.topic_strong : null
    if (weakActive && weak.videoId === videoId) {
      throw new Error(`${videoId} 的 topic_* 来源不能是当前视频自身`)
    }
    if (strongActive && strong.videoId === videoId) {
      throw new Error(`${videoId} 的 topic_* 来源不能是当前视频自身`)
    }
    if (weakActive && strongActive && weak.videoId === strong.videoId) {
      throw new Error(`${videoId} 的 topic_weak 与 topic_strong 来源视频 ID 必须不同`)
    }
    if (weakActive && !themeEntry.topicWeakCategories.includes(weak.category)) {
      throw new Error(
        `${videoId} 的 topic_weak 来源类别 ${weak.category} 不在预声明集合中`,
      )
    }
    if (strongActive && !themeEntry.topicStrongCategories.includes(strong.category)) {
      throw new Error(
        `${videoId} 的 topic_strong 来源类别 ${strong.category} 不在预声明集合中`,
      )
    }
    const weakRec = weakActive ? generated.perturbations.topic_weak.recommendation : null
    const strongRec = strongActive ? generated.perturbations.topic_strong.recommendation : null
    if (
      weakRec &&
      strongRec &&
      (weakRec.title === strongRec.title || weakRec.cover.alt === strongRec.cover.alt)
    ) {
      throw new Error(`${videoId} 的 topic_weak 与 topic_strong 标题/封面必须不同`)
    }
  }
}

function usage() {
  console.log(`用法：
  node scripts/generate-recommendation-perturbations.mjs [目录] [--catalog 文件] [--theme-map 文件] [--dry-run] [--check]

默认处理 videos/ 并写入每个视频文件的 perturbations 稀疏覆盖。
  --catalog   指定逐视频静态改写目录，默认 scripts/recommendation-rewrite-catalog.json
  --theme-map 指定预声明主题类别映射，默认 scripts/recommendation-theme-map.json
  --dry-run   只校验和统计，不写文件
  --check     检查文件是否已是最新；有差异时退出码为 1
  -h, --help  显示帮助
`)
}

function parseArguments(args) {
  if (args.includes('--help') || args.includes('-h')) return { help: true }
  let catalogPath = defaultCatalogPath
  let themeMapPath = defaultThemeMapPath
  let dryRun = false
  let checkOnly = false
  const positional = []

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === '--catalog') {
      const value = args[index + 1]
      if (!value || value.startsWith('-')) {
        throw new Error('--catalog 后需要提供文件路径')
      }
      catalogPath = resolve(value)
      index += 1
    } else if (arg.startsWith('--catalog=')) {
      const value = arg.slice('--catalog='.length)
      if (!value) throw new Error('--catalog 后需要提供文件路径')
      catalogPath = resolve(value)
    } else if (arg === '--theme-map') {
      const value = args[index + 1]
      if (!value || value.startsWith('-')) {
        throw new Error('--theme-map 后需要提供文件路径')
      }
      themeMapPath = resolve(value)
      index += 1
    } else if (arg.startsWith('--theme-map=')) {
      const value = arg.slice('--theme-map='.length)
      if (!value) throw new Error('--theme-map 后需要提供文件路径')
      themeMapPath = resolve(value)
    } else if (arg === '--dry-run') {
      dryRun = true
    } else if (arg === '--check') {
      checkOnly = true
    } else if (arg.startsWith('-')) {
      throw new Error(`未知参数 ${arg}`)
    } else {
      positional.push(arg)
    }
  }

  if (positional.length > 1) {
    throw new Error(`只能指定一个目录，收到 ${positional.join(', ')}`)
  }
  return {
    help: false,
    catalogPath,
    themeMapPath,
    directoryArg: positional[0] || 'videos',
    dryRun,
    checkOnly,
  }
}

async function readJsonFile(file, label) {
  let source
  try {
    source = await readFile(file, 'utf8')
  } catch (error) {
    throw new Error(`无法读取${label} ${file}：${error.message}`)
  }
  try {
    return JSON.parse(source)
  } catch (error) {
    throw new Error(`${label} ${file} 不是合法 JSON：${error.message}`)
  }
}
async function main() {
  const options = parseArguments(process.argv.slice(2))
  if (options.help) {
    usage()
    return
  }
  const directory = resolve(options.directoryArg)
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch (error) {
    throw new Error(`无法读取目录 ${directory}：${error.message}`)
  }
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
    .map((entry) => entry.name)
    .sort(compareCodeUnits)
  if (files.length === 0) {
    throw new Error(`目录中没有 JSON 文件：${directory}`)
  }

  const documents = []
  for (const name of files) {
    const file = join(directory, name)
    let current
    try {
      current = await readFile(file, 'utf8')
    } catch (error) {
      throw new Error(`无法读取视频文件 ${file}：${error.message}`)
    }
    let document
    try {
      document = JSON.parse(current)
    } catch (error) {
      throw new Error(`${name} 不是合法 JSON：${error.message}`)
    }
    if (!isRecord(document) || !isRecord(document.recommendation)) {
      throw new Error(`${name} 缺少 recommendation 对象`)
    }
    const videoId =
      typeof document.id === 'string' && document.id.trim()
        ? document.id
        : name.slice(0, -'.json'.length)
    if (!videoId.trim()) throw new Error(`${name} 缺少合法 videoId`)
    documents.push({ current, document, file, name, videoId })
  }
  const seenVideoIds = new Set()
  for (const item of documents) {
    if (seenVideoIds.has(item.videoId)) {
      throw new Error(`视频目录中 videoId 重复：${item.videoId}`)
    }
    seenVideoIds.add(item.videoId)
  }
  documents.sort((left, right) => compareCodeUnits(left.videoId, right.videoId))
  const videoIds = documents.map((item) => item.videoId)

  const catalogDocument = await readJsonFile(options.catalogPath, '改写目录')
  const themeDocument = await readJsonFile(options.themeMapPath, '主题映射')
  const rewriteCatalog = loadRewriteCatalog(catalogDocument, options.catalogPath)
  const themeMap = loadThemeMap(themeDocument, options.themeMapPath)
  const { entries: rewriteEntries, exemptions } = rewriteCatalog
  assertExactIdCoverage(rewriteEntries, videoIds, options.catalogPath, '改写目录')
  assertExactIdCoverage(themeMap, videoIds, options.themeMapPath, '主题映射')

  const pool = documents.map(({ document, videoId }) => {
    const title = getBaseTitle(document.recommendation, videoId)
    const rawAlt = document.recommendation.cover?.alt
    const alt = typeof rawAlt === 'string' ? rawAlt : title
    return {
      videoId,
      title,
      alt,
      category: themeMap.get(videoId).primaryCategory,
    }
  })

  const topicTargetCounts = {
    topic_weak: documents.filter(
      (item) => !isPerturbationExempt(exemptions, item.videoId, 'topic_weak'),
    ).length,
    topic_strong: documents.filter(
      (item) => !isPerturbationExempt(exemptions, item.videoId, 'topic_strong'),
    ).length,
  }
  const selectionState = {
    topic_weak: { sourceIdCounts: new Map(), categoryCounts: new Map() },
    topic_strong: { sourceIdCounts: new Map(), categoryCounts: new Map() },
  }
  const built = []
  for (const item of documents) {
    const generated = buildPerturbations({
      videoId: item.videoId,
      recommendation: item.document.recommendation,
      rewrite: rewriteEntries.get(item.videoId),
      themeEntry: themeMap.get(item.videoId),
      exemptions,
      pool,
      selectionState,
      topicTargetCounts,
    })
    validatePerturbations(
      item.videoId,
      item.document.recommendation,
      generated,
      rewriteEntries.get(item.videoId),
      exemptions,
    )
    built.push({ ...item, generated })
  }
  validateGlobalSelection(built, themeMap, exemptions)

  const planned = []
  const categoryCounts = new Map()
  for (const item of built) {
    categoryCounts.set(
      item.generated.category,
      (categoryCounts.get(item.generated.category) ?? 0) + 1,
    )
    const sourcePerturbations = isRecord(item.document.perturbations)
      ? item.document.perturbations
      : {}
    const kept = Object.fromEntries(
      Object.entries(sourcePerturbations).filter(([id]) => !GENERATED_IDS.includes(id)),
    )
    const nextDocument = {
      ...item.document,
      perturbations: {
        ...kept,
        ...item.generated.perturbations,
      },
    }
    const next = `${JSON.stringify(nextDocument, null, 2)}\n`
    if (next !== item.current) planned.push({ file: item.file, next, name: item.name })
  }

  const prefix = options.dryRun ? '[预演] ' : options.checkOnly ? '[检查] ' : ''
  console.log(`${prefix}扫描 ${documents.length} 个视频`)
  console.log(
    `${prefix}需要更新 ${planned.length} 个，已是最新 ${documents.length - planned.length} 个`,
  )
  console.log(
    `${prefix}分类：${[...categoryCounts.entries()]
      .sort(([left], [right]) => compareCodeUnits(left, right))
      .map(([category, count]) => `${category}=${count}`)
      .join(', ')}`,
  )

  if (options.checkOnly) {
    if (planned.length > 0) {
      for (const item of planned.slice(0, 10)) console.error(`- ${item.name}`)
      if (planned.length > 10) console.error(`- 另有 ${planned.length - 10} 个文件`)
      process.exitCode = 1
    }
    return
  }
  if (!options.dryRun) {
    for (const item of planned) await writeFile(item.file, item.next, 'utf8')
  }
}

try {
  await main()
} catch (error) {
  console.error(`错误：${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
