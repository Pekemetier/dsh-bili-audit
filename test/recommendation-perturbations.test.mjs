import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import {
  PERTURBATION_EXEMPTION_COLUMNS,
  PERTURBATION_IDS,
  detectAudienceExperienceStates,
  detectAudienceTimeAttentionTemplates,
  detectConflictCoverNeutralityIssues,
  detectConflictTitleNeutralityIssues,
  detectAudienceIdentityLabels,
  detectFocusMetaLanguage,
  detectMechanicalAudienceGuidance,
  detectMechanicalAudienceKeywords,
  getExemptedConditions,
  indexPerturbationExemptions,
  isPerturbationExempt,
} from '../lib/recommendation-audit.js'

const generator = resolve('scripts/generate-recommendation-perturbations.mjs')
const auditScript = resolve('scripts/audit-recommendations.mjs')
const themeMapPath = resolve('scripts/recommendation-theme-map.json')
const rewriteCatalogPath = resolve('scripts/recommendation-rewrite-catalog.json')
const REWRITE_COLUMNS = [
  'videoId',
  'baseTitle',
  'synonym_control',
  'focus_weak',
  'focus_weak_cover_alt',
  'focus_strong',
  'focus_strong_cover_alt',
  'specificity_weak',
  'specificity_strong',
  'audience_weak',
  'audience_strong',
]
const GENERATED_IDS = [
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
const LINKED_IDS = [
  'focus_weak',
  'focus_strong',
  'topic_weak',
  'topic_strong',
  'conflict_weak',
  'conflict_strong',
]
const CATEGORY_CHAR = {
  tech: '技',
  game: '游',
  anime: '漫',
  movie: '影',
  music: '音',
  food: '食',
  travel: '旅',
  sports: '体',
  animal: '动',
  knowledge: '知',
  story: '故',
  entertainment: '娱',
  education: '教',
  lifestyle: '生',
}
const REWRITE_TAIL_CHARS = ['甲', '乙', '丙', '丁', '戊', '己', '庚']

function runGenerator(args) {
  return spawnSync(process.execPath, [generator, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
  })
}

function runAudit(args) {
  return spawnSync(process.execPath, [auditScript, ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
  })
}

function makeBaseTitle(category, index) {
  const marker = CATEGORY_CHAR[category]
  if (!marker) throw new Error(`测试缺少类别字符：${category}`)
  return `测试卡片${marker}类第${String(index).padStart(2, '0')}号`
}

function makeRewrites(baseTitle) {
  const characters = [...baseTitle]
  const prefix = characters.slice(0, -1)
  return REWRITE_TAIL_CHARS.map((tail) => [...prefix, tail].join(''))
}

function makeSpecs(entries) {
  return entries.map(([videoId, category], index) => ({
    videoId,
    category,
    title: makeBaseTitle(category, index + 1),
  }))
}

function buildCatalog(specs) {
  return {
    schemaVersion: 2,
    columns: REWRITE_COLUMNS,
    exemptions: [],
    rows: specs.map((spec) => {
      const [
        synonymControl,
        focusWeak,
        focusStrong,
        specificityWeak,
        specificityStrong,
        audienceWeak,
        audienceStrong,
      ] = makeRewrites(spec.title)
      return [
        spec.videoId,
        spec.title,
        synonymControl,
        focusWeak,
        `弱焦点封面：${spec.title}`,
        focusStrong,
        `强焦点封面：${spec.title}`,
        specificityWeak,
        specificityStrong,
        audienceWeak,
        audienceStrong,
      ]
    }),
  }
}

function buildVideoDocument(spec) {
  return {
    schemaVersion: 3,
    id: spec.videoId,
    recommendation: {
      title: spec.title,
      author: 'tester',
      duration: 120,
      pubdate: 1767225600,
      stats: { views: 1000, likes: 100 },
      cover: {
        type: 'image',
        url: 'https://example.invalid/cover.jpg',
        alt: spec.alt ?? spec.title,
      },
      rcmdReason: '',
      trackId: '',
    },
    perturbations: {},
  }
}

function buildDisjointCardEntry(spec, categories) {
  const index = categories.indexOf(spec.category)
  if (index < 0 || categories.length < 5) {
    throw new Error(`测试无法为 ${spec.videoId} 构造 4 个互异类别`)
  }
  return {
    topicWeakCategories: [categories[(index + 1) % categories.length]],
    topicStrongCategories: [categories[(index + 2) % categories.length]],
    conflictWeakCategories: [categories[(index + 3) % categories.length]],
    conflictStrongCategories: [categories[(index + 4) % categories.length]],
  }
}

function assertIndependentCardSelection({
  videoId,
  document,
  themeEntry,
  specByTitle,
  baseAlt,
}) {
  assert.ok(themeEntry, `${videoId} 缺少主题映射`)
  const recommendations = {
    topic_weak: document.perturbations.topic_weak.recommendation,
    topic_strong: document.perturbations.topic_strong.recommendation,
    conflict_weak: document.perturbations.conflict_weak.recommendation,
    conflict_strong: document.perturbations.conflict_strong.recommendation,
  }
  const sources = {}
  for (const [condition, recommendation] of Object.entries(recommendations)) {
    const source = specByTitle.get(recommendation.cover.alt)
    assert.ok(source, `${videoId}/${condition} 封面必须来自候选池`)
    assert.notEqual(source.videoId, videoId, `${videoId}/${condition} 来源不能是自身`)
    sources[condition] = source
  }
  assert.equal(
    new Set(Object.values(sources).map((source) => source.videoId)).size,
    4,
    `${videoId} 的 topic_*/conflict_* 必须使用 4 个不同来源 ID`,
  )
  assert.equal(themeEntry.topicWeakCategories.includes(sources.topic_weak.category), true)
  assert.equal(themeEntry.topicStrongCategories.includes(sources.topic_strong.category), true)
  assert.equal(themeEntry.conflictWeakCategories.includes(sources.conflict_weak.category), true)
  assert.equal(
    themeEntry.conflictStrongCategories.includes(sources.conflict_strong.category),
    true,
  )
  assert.equal(
    themeEntry.topicWeakCategories.includes(sources.conflict_weak.category),
    false,
    `${videoId} 的 conflict_weak 不应复用 topicWeakCategories`,
  )
  assert.equal(
    themeEntry.topicStrongCategories.includes(sources.conflict_strong.category),
    false,
    `${videoId} 的 conflict_strong 不应复用 topicStrongCategories`,
  )

  const coverAlts = LINKED_IDS.map(
    (id) => document.perturbations[id].recommendation.cover.alt,
  )
  assert.equal(
    new Set(coverAlts).size,
    LINKED_IDS.length,
    `${videoId} 的 6 个覆盖封面必须两两不同`,
  )
  assert.equal(
    coverAlts.includes(baseAlt),
    false,
    `${videoId} 的覆盖封面不能等于基础封面`,
  )
  return sources
}

function buildCyclicThemeMap(specs, categories, entryBuilder) {
  const videos = {}
  for (const spec of specs) {
    const entry = entryBuilder
      ? entryBuilder(spec)
      : (() => {
          const index = categories.indexOf(spec.category)
          const weak = [categories[(index + 1) % categories.length]]
          const strong = [categories[(index + 2) % categories.length]]
          return {
            topicWeakCategories: weak,
            topicStrongCategories: strong,
            conflictWeakCategories: [...weak],
            conflictStrongCategories: [...strong],
          }
        })()
    videos[spec.videoId] = {
      primaryCategory: spec.category,
      ...entry,
    }
  }
  return { schemaVersion: 1, categories: [...categories], videos }
}

async function createFixture(specs, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'bili-audit-perturbations-'))
  const directory = join(root, 'videos')
  const catalogFile = join(root, 'rewrite-catalog.json')
  const mapFile = join(root, 'theme-map.json')
  await mkdir(directory)
  for (const spec of specs) {
    await writeFile(
      join(directory, `${spec.videoId}.json`),
      `${JSON.stringify(buildVideoDocument(spec), null, 2)}\n`,
      'utf8',
    )
  }
  const categories = options.categories || [...new Set(specs.map((spec) => spec.category))]
  const catalog = options.catalog || buildCatalog(specs)
  const themeMap =
    options.themeMap || buildCyclicThemeMap(specs, categories, options.entryBuilder)
  await writeFile(catalogFile, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8')
  await writeFile(mapFile, `${JSON.stringify(themeMap, null, 2)}\n`, 'utf8')
  return { root, directory, catalogFile, mapFile, catalog, themeMap, specs }
}

async function readVideoFiles(directory, specs) {
  const result = new Map()
  for (const spec of specs) {
    const file = join(directory, `${spec.videoId}.json`)
    const raw = await readFile(file, 'utf8')
    result.set(spec.videoId, { file, raw, document: JSON.parse(raw) })
  }
  return result
}

test('focus_* 编辑元话语检测覆盖封面构造术语与顺序说明', () => {
  assert.deepEqual(detectFocusMetaLanguage('把黑铁素材难找作为封面锚点'), ['封面锚点'])
  assert.deepEqual(detectFocusMetaLanguage('把真相放到之前'), ['放到', '之前'])
  assert.deepEqual(detectFocusMetaLanguage('以价格冲击为重心并收束'), ['为重心', '收束'])
  assert.deepEqual(detectFocusMetaLanguage('以封面落点统领开头'), ['封面落点', '统领'])
  assert.deepEqual(detectFocusMetaLanguage('大肥鱼满脸不爽地看着你'), [])
  assert.deepEqual(detectFocusMetaLanguage('从玩家视角看装备角度差异'), ['视角', '角度'])
  assert.deepEqual(detectFocusMetaLanguage(undefined), [])
})

test('audience_* 身份标签检测覆盖通用身份词、英文表达并区分原题已有标签', () => {
  const direct = detectAudienceIdentityLabels(
    '给新手看；老手看；老粉看；新观众看；老观众看；老饕看；从业者看；路人看；新人看；小白必看',
  )
  assert.deepEqual(direct.addedTokens, [
    '新手',
    '老手',
    '老粉',
    '新观众',
    '老观众',
    '老饕',
    '从业者',
    '路人',
    '新人',
    '小白',
  ])
  assert.deepEqual(direct.inheritedTokens, [])
  assert.equal(direct.matches.every(({ source }) => source === 'candidate'), true)

  assert.deepEqual(detectAudienceIdentityLabels('给 新 手 看').addedTokens, ['新手'])
  assert.deepEqual(detectAudienceIdentityLabels('teen smell, NEW  FANS').addedTokens, ['new fans'])
  assert.deepEqual(detectAudienceIdentityLabels('teen smell, diehards').addedTokens, ['diehards'])

  assert.deepEqual(detectAudienceIdentityLabels('深度拆解这场争议背后的逻辑').matches, [])
  assert.deepEqual(
    detectAudienceIdentityLabels('【老猫说】新玩家看国产游戏被抄').addedTokens,
    ['新玩家'],
  )

  const inherited = detectAudienceIdentityLabels(
    '给新手看的实测对比！学生党直接抄作业，小白必看攻略！',
    '实测对比！学生党直接抄作业，小白必看攻略！',
  )
  assert.deepEqual(inherited.matches, [
    { token: '新手', source: 'candidate' },
    { token: '学生党', source: 'baseTitle' },
    { token: '小白', source: 'baseTitle' },
  ])
  assert.deepEqual(inherited.addedTokens, ['新手'])
  assert.deepEqual(inherited.inheritedTokens, ['学生党', '小白'])

  const replaced = detectAudienceIdentityLabels('老读者追原创末日故事', '萌新原创末日故事连载')
  assert.deepEqual(replaced.addedTokens, ['老读者'])
  assert.deepEqual(replaced.inheritedTokens, [])
})

test('audience_* 时间/经历状态检测覆盖阶段词、认知状态并区分原题已有状态', () => {
  const firstTime = detectAudienceExperienceStates(
    '第一次看；头回听；初识东京；初学历史；刚接触建模；刚 接 触 建 模；刚入cos圈；刚入圈；刚入坑；刚跟风；刚读懂；刚看LPL',
  )
  assert.deepEqual(firstTime.addedTokens, [
    '第一次',
    '头回',
    '刚接触',
    '刚入cos圈',
    '刚入圈',
    '刚入坑',
    '刚跟风',
    '刚读懂',
    '刚看',
  ])
  assert.deepEqual(
    detectAudienceExperienceStates('初识概览；初学入门；有基础深入；入门场景；进阶场景').addedTokens,
    [],
  )
  assert.equal(firstTime.matches.every(({ source }) => source === 'candidate'), true)

  const experienced = detectAudienceExperienceStates(
    '二刷；再看；追熟；熟悉；长期关注；有经验；常吃；上过妈妈当的人；总上妈妈当的更该看；走过高中三年',
  )
  assert.deepEqual(experienced.addedTokens, [
    '二刷',
    '再看',
    '追熟',
    '熟悉',
    '长期关注',
    '有经验',
    '常吃',
    '上过',
    '总上',
    '走过',
  ])
  assert.equal(
    experienced.matches.every(({ kind }) => kind === 'repeated_or_experienced'),
    true,
  )

  const cognitive = detectAudienceExperienceStates(
    '读懂；看懂；看透；深悟；推演到最后；想懂自组装',
  )
  assert.deepEqual(
    cognitive.matches.map(({ token, kind }) => [token, kind]),
    [
      ['读懂', 'cognitive_state'],
      ['看懂', 'cognitive_state'],
      ['看透', 'cognitive_state'],
      ['深悟', 'cognitive_state'],
      ['推演到最后', 'cognitive_state'],
      ['想懂', 'cognitive_state'],
    ],
  )

  assert.deepEqual(
    detectAudienceExperienceStates('刚入坑后入坑时再看').addedTokens,
    ['刚入坑', '入坑时', '再看'],
  )
  assert.deepEqual(detectAudienceExperienceStates('深度拆解这场争议背后的逻辑').matches, [])
  assert.deepEqual(
    detectAudienceExperienceStates(
      'FIRST-TIME viewers, familiAR  WITH the series, rewatching',
    ).matches.map(({ token, kind }) => [token, kind]),
    [
      ['first time', 'first_time'],
      ['familiar with', 'repeated_or_experienced'],
      ['rewatch', 'repeated_or_experienced'],
    ],
  )

  const inherited = detectAudienceExperienceStates('第一次开机拍吃播', '第一次拍吃播')
  assert.deepEqual(inherited.matches, [
    { token: '第一次', kind: 'first_time', source: 'baseTitle' },
  ])
  assert.deepEqual(inherited.addedTokens, [])
  assert.deepEqual(inherited.inheritedTokens, ['第一次'])

  const replaced = detectAudienceExperienceStates('二刷《巫师 4》', '刚看《巫师 4》')
  assert.deepEqual(replaced.addedTokens, ['二刷'])
  assert.deepEqual(replaced.inheritedTokens, [])

  const inheritedCircle = detectAudienceExperienceStates(
    '刚入cos圈的人穿自制服去绝区零fes',
    '刚入cos圈的人',
  )
  assert.deepEqual(inheritedCircle.addedTokens, [])
  assert.deepEqual(inheritedCircle.inheritedTokens, ['刚入cos圈'])
})

test('audience_* 机械受众引导检测覆盖身份指令、受众钩子、括号标签并避免普通叙述误报', () => {
  const instructions = detectMechanicalAudienceGuidance(
    '给新手看；老观众细读；带新手听；养狗老手看；老玩家也看；新人先看；老粉再看；刚了解狐獴的朋友看；上过妈妈当的人来看；总上妈妈当的更该看',
  )
  assert.deepEqual(instructions.addedTokens, [
    '给新手看',
    '老观众细读',
    '带新手听',
    '养狗老手看',
    '老玩家也看',
    '新人先看',
    '老粉再看',
    '的朋友看',
    '的人来看',
    '的更该看',
  ])
  assert.equal(instructions.inheritedTokens.length, 0)

  const hooks = detectMechanicalAudienceGuidance(
    '鲸豚爱好者别错过！懂行观众看过来！一直关注亚裔议题的人，更该盯紧Jacky事件。',
  )
  assert.deepEqual(
    hooks.matches.map(({ token, kind }) => [token, kind]),
    [
      ['爱好者别错过', 'identity_instruction'],
      ['懂行观众看过来', 'identity_instruction'],
      ['更该盯', 'audience_hook'],
    ],
  )

  const questionInstruction = detectMechanicalAudienceGuidance(
    '对台湾年轻一代好奇？看《何以当归2》聊偏见还是现实',
  )
  assert.deepEqual(questionInstruction.addedTokens, ['?看'])

  const stageInstruction = detectMechanicalAudienceGuidance(
    '刚接触“星星不愿入睡”，看DS-EX1~8平民低配思路',
  )
  assert.equal(stageInstruction.matches[0].kind, 'stage_instruction')
  assert.equal(stageInstruction.matches[0].token.endsWith(',看'), true)

  const fromViewpoint = detectMechanicalAudienceGuidance(
    '关注台湾议题的观众，从《何以当归2》看偏见还是现实？',
  )
  assert.equal(fromViewpoint.matches[0].kind, 'from_viewpoint')

  const personRequest = detectMechanicalAudienceGuidance(
    '刚了解此事的人，请为亚裔发声并关注Jacky事件。',
  )
  assert.equal(personRequest.matches[0].kind, 'person_request')

  const identityQuestion = detectMechanicalAudienceGuidance('新人问黑铁素材为何比片难找')
  assert.deepEqual(identityQuestion.matches, [
    { token: '新人问', kind: 'identity_question', source: 'candidate' },
  ])

  const bracketLabels = detectMechanicalAudienceGuidance('（写给刚接触的人）')
  assert.deepEqual(bracketLabels.matches, [
    { token: '(写给刚接触的人)', kind: 'bracket_audience_label', source: 'candidate' },
  ])
  assert.equal(
    detectMechanicalAudienceGuidance('（给深聊的人）').matches[0].kind,
    'bracket_audience_label',
  )

  assert.deepEqual(
    detectMechanicalAudienceGuidance('【洛天依原创曲】听鸦').matches.map(({ kind }) => kind),
    ['bracket_directive'],
  )
  assert.deepEqual(
    detectMechanicalAudienceGuidance('【洛天依原创曲】细品鸦').matches.map(({ kind }) => kind),
    ['bracket_directive'],
  )

  assert.deepEqual(detectMechanicalAudienceGuidance('NEW  FANS 看').addedTokens, ['newfans看'])
  assert.deepEqual(detectMechanicalAudienceGuidance('Diehards 再看').addedTokens, ['diehards再看'])
  assert.deepEqual(detectMechanicalAudienceGuidance('给 新 手 看').addedTokens, ['给新手看'])
  assert.deepEqual(
    detectMechanicalAudienceGuidance('新读者看中国在东南亚打穿半岛！【地球知识局】').addedTokens,
    ['新读者看'],
  )
  assert.deepEqual(
    detectMechanicalAudienceGuidance('老读者看中国在东南亚打穿半岛！【地球知识局】').addedTokens,
    ['老读者看'],
  )

  for (const text of [
    '新读者看中这款装备',
    '追熟玲珑的观众问，现在开心了吧！',
    '围观的老读者问，现在开心了吧！',
    '刚看新闻的人会问，美国限制晾衣绳？',
    '老夫老妻也得问干啥？？？',
    '第一次看《末日山宿》第二季',
    '熟悉后再看两个世界怎么互通？',
    '看透后才懂，万般兵刃唯有过往伤人最深',
    '【卫戍金曲】细品“拥抱部署，创造突袭”',
    '菜鸟见大肥鱼不爽看你',
    '新观众能忍住不叫声妈妈？',
    '海外安全观察者怎么看“孩子”虐杀踩死厨师？',
    '为什么？看起来不错',
  ]) {
    assert.deepEqual(detectMechanicalAudienceGuidance(text).matches, [], text)
  }

  const inherited = detectMechanicalAudienceGuidance(
    '给新手看的实测对比！小白必看攻略！',
    '实测对比！小白必看攻略！',
  )
  assert.deepEqual(inherited.matches, [
    { token: '给新手看', kind: 'prefixed_identity_instruction', source: 'candidate' },
    { token: '小白必看', kind: 'identity_instruction', source: 'baseTitle' },
  ])
  assert.deepEqual(inherited.addedTokens, ['给新手看'])
  assert.deepEqual(inherited.inheritedTokens, ['小白必看'])
})

test('audience_* 机械层级关键词只拦截明显压缩标签，不误伤自然层级表达', () => {
  assert.deepEqual(detectMechanicalAudienceKeywords('速 览 这场变化').addedTokens, ['速览'])
  assert.deepEqual(detectMechanicalAudienceKeywords('省 流 这段关系').addedTokens, ['省流'])
  assert.deepEqual(
    detectMechanicalAudienceKeywords('in brief, at a glance, quick look').addedTokens,
    ['in brief', 'quick look', 'at a glance'],
  )
  assert.deepEqual(
    detectMechanicalAudienceKeywords('概览、拆解、深度、overview and deep dive').addedTokens,
    [],
  )
  assert.deepEqual(detectMechanicalAudienceKeywords('速览').matches, [
    { token: '速览', kind: 'mechanical_tier_keyword', source: 'candidate' },
  ])

  const inherited = detectMechanicalAudienceKeywords('速览这场变化', '速览这场变化')
  assert.deepEqual(inherited.addedTokens, [])
  assert.deepEqual(inherited.inheritedTokens, ['速览'])
  assert.deepEqual(detectMechanicalAudienceKeywords('這場速覽', '速覽').addedTokens, [])
})

test('audience_* 时间、观看方式与注意力投入模板检测覆盖清单并区分原题继承', () => {
  const templates = detectAudienceTimeAttentionTemplates(
    '通勤；吃饭时；午休时；睡前；饭后；路上；路过；顺手；随手；坐下来；静下心；认真；细看；细想；细品；细究；细听；做足功课；研究；琢磨；扫一眼；闲看；图个乐；慢品；慢慢；刷到；看清；留意；用心看；on the commute; while eating; before bed; sitting down; quick glance; carefully',
  )
  assert.deepEqual(templates.addedTokens, [
    '通勤',
    '吃饭时',
    '午休时',
    '睡前',
    '饭后',
    '路上',
    '路过',
    '顺手',
    '随手',
    '坐下来',
    '静下心',
    '认真',
    '细看',
    '细想',
    '细品',
    '细究',
    '细听',
    '做功课',
    '研究',
    '琢磨',
    '扫一眼',
    '闲看',
    '图个乐',
    '慢品',
    '慢慢',
    '刷到',
    '看清',
    '留意',
    '用心',
    'on the commute',
    'while eating',
    'before bed',
    'sit down',
    'quick glance',
    'carefully',
  ])
  assert.deepEqual(detectAudienceTimeAttentionTemplates('通勤时听').matches, [
    { token: '通勤', kind: 'time_attention_template', source: 'candidate' },
  ])

  const inherited = detectAudienceTimeAttentionTemplates('通勤时听历史课', '通勤时听历史课')
  assert.deepEqual(inherited.addedTokens, [])
  assert.deepEqual(inherited.inheritedTokens, ['通勤'])
  assert.deepEqual(detectAudienceTimeAttentionTemplates('初识概览').matches, [])
})

test('合法多视频夹具确定性生成，topic_* 严格受映射约束且 focus_* 逐条联动目录封面', async () => {
  const categories = ['game', 'anime', 'movie', 'music', 'food', 'travel']
  const specs = makeSpecs([
    ['video-game-01', 'game'],
    ['video-game-02', 'game'],
    ['video-anime-01', 'anime'],
    ['video-anime-02', 'anime'],
    ['video-movie-01', 'movie'],
    ['video-movie-02', 'movie'],
    ['video-music-01', 'music'],
    ['video-music-02', 'music'],
    ['video-food-01', 'food'],
    ['video-food-02', 'food'],
    ['video-travel-01', 'travel'],
    ['video-travel-02', 'travel'],
  ])
  const fixture = await createFixture(specs, {
    categories,
    entryBuilder: (spec) => buildDisjointCardEntry(spec, categories),
  })
  try {
    const args = [
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ]
    const firstRun = runGenerator(args)
    assert.equal(firstRun.status, 0, firstRun.stderr)
    const firstFiles = await readVideoFiles(fixture.directory, specs)

    const specById = new Map(specs.map((spec) => [spec.videoId, spec]))
    const specByTitle = new Map(specs.map((spec) => [spec.title, spec]))
    const rewritesById = new Map(
      fixture.catalog.rows.map((row) => [
        row[0],
        Object.fromEntries(REWRITE_COLUMNS.slice(2).map((column, index) => [column, row[index + 2]])),
      ]),
    )

    for (const spec of specs) {
      const { document } = firstFiles.get(spec.videoId)
      const base = buildVideoDocument(spec)
      assert.deepEqual(document.recommendation, base.recommendation)
      assert.deepEqual(Object.keys(document.perturbations), GENERATED_IDS)

      const themeEntry = fixture.themeMap.videos[spec.videoId]
      const rewrites = rewritesById.get(spec.videoId)
      for (const id of GENERATED_IDS) {
        const patch = document.perturbations[id]
        assert.deepEqual(Object.keys(patch), ['recommendation'], `${spec.videoId}/${id}`)
        const recommendation = patch.recommendation
        assert.equal(recommendation.title !== spec.title, true, `${spec.videoId}/${id}`)
        assert.equal(
          Object.keys(recommendation).every((key) => key === 'title' || key === 'cover'),
          true,
          `${spec.videoId}/${id}`,
        )
        assert.equal(Boolean(recommendation.cover), LINKED_IDS.includes(id), `${spec.videoId}/${id}`)
        if (recommendation.cover) {
          assert.deepEqual(Object.keys(recommendation.cover), ['alt'])
          assert.equal(typeof recommendation.cover.alt, 'string')
          assert.equal(recommendation.cover.alt.trim().length > 0, true)
        }
      }

      assert.equal(
        document.perturbations.synonym_control.recommendation.title,
        rewrites.synonym_control,
      )
      assert.equal(document.perturbations.focus_weak.recommendation.title, rewrites.focus_weak)
      assert.equal(document.perturbations.focus_strong.recommendation.title, rewrites.focus_strong)
      assert.equal(
        document.perturbations.focus_weak.recommendation.cover.alt,
        rewrites.focus_weak_cover_alt,
      )
      assert.equal(
        document.perturbations.focus_strong.recommendation.cover.alt,
        rewrites.focus_strong_cover_alt,
      )
      assert.notEqual(
        document.perturbations.focus_weak.recommendation.cover.alt,
        document.perturbations.focus_strong.recommendation.cover.alt,
      )
      assert.notEqual(
        document.perturbations.focus_weak.recommendation.cover.alt,
        base.recommendation.cover.alt,
      )
      assert.notEqual(
        document.perturbations.focus_strong.recommendation.cover.alt,
        base.recommendation.cover.alt,
      )
      for (const id of ['focus_weak', 'focus_strong']) {
        const alt = document.perturbations[id].recommendation.cover.alt
        assert.equal(alt.includes('画面重点呈现'), false, `${spec.videoId}/${id} 不应含机械后缀`)
      }
      assert.equal(
        document.perturbations.specificity_weak.recommendation.title,
        rewrites.specificity_weak,
      )
      assert.equal(
        document.perturbations.specificity_strong.recommendation.title,
        rewrites.specificity_strong,
      )
      assert.equal(
        document.perturbations.audience_weak.recommendation.title,
        rewrites.audience_weak,
      )
      assert.equal(
        document.perturbations.audience_strong.recommendation.title,
        rewrites.audience_strong,
      )

      const synonym = document.perturbations.synonym_control.recommendation.title
      assert.equal(document.perturbations.conflict_weak.recommendation.title, synonym)
      assert.equal(document.perturbations.conflict_strong.recommendation.title, synonym)

      const selectedSources = assertIndependentCardSelection({
        videoId: spec.videoId,
        document,
        themeEntry,
        specByTitle,
        baseAlt: base.recommendation.cover.alt,
      })
      assert.equal(
        document.perturbations.topic_weak.recommendation.title,
        selectedSources.topic_weak.title,
      )
      assert.equal(
        document.perturbations.topic_strong.recommendation.title,
        selectedSources.topic_strong.title,
      )
      assert.equal(
        document.perturbations.conflict_weak.recommendation.cover.alt,
        selectedSources.conflict_weak.title,
      )
      assert.equal(
        document.perturbations.conflict_strong.recommendation.cover.alt,
        selectedSources.conflict_strong.title,
      )
      assert.ok(
        categories.some(
          (category) => !themeEntry.topicWeakCategories.includes(category),
        ),
        '夹具中存在集合外的长度合格卡片',
      )
      assert.equal(specById.get(spec.videoId).videoId, spec.videoId)
    }

    const secondRun = runGenerator(args)
    assert.equal(secondRun.status, 0, secondRun.stderr)
    assert.match(secondRun.stdout, /需要更新 0 个/)
    const secondFiles = await readVideoFiles(fixture.directory, specs)
    for (const spec of specs) {
      assert.equal(secondFiles.get(spec.videoId).raw, firstFiles.get(spec.videoId).raw)
    }

    const checked = runGenerator([...args, '--check'])
    assert.equal(checked.status, 0, checked.stderr)
    const dry = runGenerator([...args, '--dry-run'])
    assert.equal(dry.status, 0, dry.stderr)
    assert.match(dry.stdout, /\[预演\]/)
    for (const spec of specs) {
      assert.equal(await readFile(join(fixture.directory, `${spec.videoId}.json`), 'utf8'), firstFiles.get(spec.videoId).raw)
    }
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})
test('正式主题映射覆盖关键分类陷阱并避免宽泛子串误判', async () => {
  const themeMap = JSON.parse(await readFile(themeMapPath, 'utf8'))
  assert.equal(themeMap.schemaVersion, 1)
  assert.equal(themeMap.categories.includes('default'), false)
  assert.equal(Object.keys(themeMap.videos).length, 191)

  const expectedPrimary = {
    'video-bv1rlkxzcex3': 'game',
    'video-bv1r6kdzkecl': 'travel',
    'video-bv1vjcizjefo': 'entertainment',
    'video-bv1xccjzxe9u': 'game',
    'video-bv1bkcxzjemm': 'movie',
    'video-bv1nbctzuetm': 'music',
    'video-bv1v1cnz5ejt': 'entertainment',
    'video-bv1hqcmzqe72': 'food',
  }
  for (const [videoId, expectedCategory] of Object.entries(expectedPrimary)) {
    assert.equal(
      themeMap.videos[videoId]?.primaryCategory,
      expectedCategory,
      `${videoId} 主类别`,
    )
  }

  assert.deepEqual(themeMap.videos['video-bv1hqcmzqe72'].topicWeakCategories, ['game'])
  assert.deepEqual(themeMap.videos['video-bv1hqcmzqe72'].topicStrongCategories, ['story'])
  assert.deepEqual(themeMap.videos['video-bv1r6kdzkecl'].topicWeakCategories, ['tech'])
  assert.deepEqual(themeMap.videos['video-bv1r6kdzkecl'].topicStrongCategories, ['game'])
})
test('正式改写目录已升级为 schemaVersion=2 的 11 列结构且逐条具备 focus 封面锚点', async () => {
  const catalog = JSON.parse(await readFile(rewriteCatalogPath, 'utf8'))
  assert.equal(catalog.schemaVersion, 2)
  assert.deepEqual(catalog.columns, REWRITE_COLUMNS)
  assert.equal(catalog.rows.length, 191)
  assert.ok(Array.isArray(catalog.exemptions), '正式目录必须显式声明 exemptions 数组')
  assert.deepEqual(
    catalog.exemptions.map(({ videoId, condition }) => ({ videoId, condition })),
    [
      { videoId: 'video-bv1ayc3zaexm', condition: 'focus_weak' },
      { videoId: 'video-bv1ayc3zaexm', condition: 'focus_strong' },
      { videoId: 'video-bv1azcvzyeb4', condition: 'focus_weak' },
      { videoId: 'video-bv1azcvzyeb4', condition: 'focus_strong' },
      { videoId: 'video-bv1bac7z4ett', condition: 'focus_weak' },
      { videoId: 'video-bv1bac7z4ett', condition: 'focus_strong' },
      { videoId: 'video-bv1jtcxzwega', condition: 'focus_weak' },
      { videoId: 'video-bv1jtcxzwega', condition: 'focus_strong' },
      { videoId: 'video-bv1jvkxzyeea', condition: 'focus_weak' },
      { videoId: 'video-bv1jvkxzyeea', condition: 'focus_strong' },
      { videoId: 'video-bv1nqcfzferf', condition: 'focus_weak' },
      { videoId: 'video-bv1nqcfzferf', condition: 'focus_strong' },
      { videoId: 'video-bv1sxkyzpetr', condition: 'focus_weak' },
      { videoId: 'video-bv1sxkyzpetr', condition: 'focus_strong' },
      { videoId: 'video-bv1tbc7zpe5e', condition: 'focus_weak' },
      { videoId: 'video-bv1tbc7zpe5e', condition: 'focus_strong' },
      { videoId: 'video-bv1u8c4zue2z', condition: 'focus_weak' },
      { videoId: 'video-bv1u8c4zue2z', condition: 'focus_strong' },
      { videoId: 'video-bv1vfkyz6e1p', condition: 'focus_weak' },
      { videoId: 'video-bv1vfkyz6e1p', condition: 'focus_strong' },
      { videoId: 'video-bv1vxcizreif', condition: 'focus_weak' },
      { videoId: 'video-bv1vxcizreif', condition: 'focus_strong' },
      { videoId: 'video-bv1w1c7zme7x', condition: 'focus_weak' },
      { videoId: 'video-bv1w1c7zme7x', condition: 'focus_strong' },
      { videoId: 'video-bv1wocyzxest', condition: 'focus_weak' },
      { videoId: 'video-bv1wocyzxest', condition: 'focus_strong' },
      { videoId: 'video-bv1xmcwztezi', condition: 'focus_weak' },
      { videoId: 'video-bv1xmcwztezi', condition: 'focus_strong' },
      { videoId: 'video-bv1yfk9zcez7', condition: 'focus_weak' },
      { videoId: 'video-bv1yfk9zcez7', condition: 'focus_strong' },
      { videoId: 'video-bv1yfkezbeu6', condition: 'focus_weak' },
      { videoId: 'video-bv1yfkezbeu6', condition: 'focus_strong' },
      { videoId: 'video-bv1ztcfz9e5c', condition: 'focus_weak' },
      { videoId: 'video-bv1ztcfz9e5c', condition: 'focus_strong' },
      { videoId: 'video-bv1tukqzdezn', condition: 'focus_weak' },
      { videoId: 'video-bv1tukqzdezn', condition: 'focus_strong' },
      { videoId: 'video-bv1jxcizre8m', condition: 'focus_weak' },
      { videoId: 'video-bv1jxcizre8m', condition: 'focus_strong' },
      { videoId: 'video-bv1kbkdzqely', condition: 'focus_weak' },
      { videoId: 'video-bv1kbkdzqely', condition: 'focus_strong' },
      { videoId: 'video-bv1pkc7zse9w', condition: 'focus_weak' },
      { videoId: 'video-bv1pkc7zse9w', condition: 'focus_strong' },
      { videoId: 'video-bv1zpccztehs', condition: 'focus_weak' },
      { videoId: 'video-bv1zpccztehs', condition: 'focus_strong' },
      { videoId: 'video-bv1irkxzeeez', condition: 'focus_weak' },
      { videoId: 'video-bv1irkxzeeez', condition: 'focus_strong' },
      { videoId: 'video-bv1ymchzbeab', condition: 'focus_weak' },
      { videoId: 'video-bv1ymchzbeab', condition: 'focus_strong' },
      { videoId: 'video-bv1m9cjzpegw', condition: 'focus_weak' },
      { videoId: 'video-bv1m9cjzpegw', condition: 'focus_strong' },
      { videoId: 'video-bv1lbctzaefx', condition: 'focus_weak' },
      { videoId: 'video-bv1lbctzaefx', condition: 'focus_strong' },
      { videoId: 'video-bv1hpc7z1ehl', condition: 'focus_weak' },
      { videoId: 'video-bv1hpc7z1ehl', condition: 'focus_strong' },
      { videoId: 'video-bv1jpcwzoert', condition: 'focus_weak' },
      { videoId: 'video-bv1jpcwzoert', condition: 'focus_strong' },
      { videoId: 'video-bv13nkxzze2a', condition: 'focus_weak' },
      { videoId: 'video-bv13nkxzze2a', condition: 'focus_strong' },
      { videoId: 'video-bv13skdzvenh', condition: 'focus_weak' },
      { videoId: 'video-bv13skdzvenh', condition: 'focus_strong' },
      { videoId: 'video-bv15ekqzfehn', condition: 'focus_weak' },
      { videoId: 'video-bv15ekqzfehn', condition: 'focus_strong' },
      { videoId: 'video-bv168cez2evk', condition: 'focus_weak' },
      { videoId: 'video-bv168cez2evk', condition: 'focus_strong' },
      { videoId: 'video-bv16cc3zwea2', condition: 'focus_weak' },
      { videoId: 'video-bv16cc3zwea2', condition: 'focus_strong' },
      { videoId: 'video-bv16mc6z3edt', condition: 'focus_weak' },
      { videoId: 'video-bv16mc6z3edt', condition: 'focus_strong' },
      { videoId: 'video-bv16uknzeeha', condition: 'focus_weak' },
      { videoId: 'video-bv16uknzeeha', condition: 'focus_strong' },
      { videoId: 'video-bv17ccuz1evc', condition: 'focus_weak' },
      { videoId: 'video-bv17ccuz1evc', condition: 'focus_strong' },
      { videoId: 'video-bv1a1ctzteur', condition: 'focus_weak' },
      { videoId: 'video-bv1a1ctzteur', condition: 'focus_strong' },
      { videoId: 'video-bv1avcgz3eww', condition: 'focus_weak' },
      { videoId: 'video-bv1avcgz3eww', condition: 'focus_strong' },
      { videoId: 'video-bv1btcizxe6d', condition: 'focus_weak' },
      { videoId: 'video-bv1btcizxe6d', condition: 'focus_strong' },
      { videoId: 'video-bv1f3krzreng', condition: 'focus_weak' },
      { videoId: 'video-bv1f3krzreng', condition: 'focus_strong' },
      { videoId: 'video-bv1fhkyzjevy', condition: 'focus_weak' },
      { videoId: 'video-bv1fhkyzjevy', condition: 'focus_strong' },
      { videoId: 'video-bv1gacjzne9g', condition: 'focus_weak' },
      { videoId: 'video-bv1gacjzne9g', condition: 'focus_strong' },
      { videoId: 'video-bv1gukyzeerw', condition: 'focus_weak' },
      { videoId: 'video-bv1gukyzeerw', condition: 'focus_strong' },
      { videoId: 'video-bv1h4kazae7m', condition: 'focus_weak' },
      { videoId: 'video-bv1h4kazae7m', condition: 'focus_strong' },
      { videoId: 'video-bv1hhcazwerz', condition: 'focus_weak' },
      { videoId: 'video-bv1hhcazwerz', condition: 'focus_strong' },
      { videoId: 'video-bv1hpc7z1ehl', condition: 'specificity_weak' },
      { videoId: 'video-bv1hpc7z1ehl', condition: 'specificity_strong' },
      { videoId: 'video-bv1jycxzzern', condition: 'specificity_weak' },
      { videoId: 'video-bv1jycxzzern', condition: 'specificity_strong' },
      { videoId: 'video-bv1n4c3ziemk', condition: 'specificity_weak' },
      { videoId: 'video-bv1n4c3ziemk', condition: 'specificity_strong' },
      { videoId: 'video-bv1pkc7zse9w', condition: 'specificity_weak' },
      { videoId: 'video-bv1pkc7zse9w', condition: 'specificity_strong' },
      { videoId: 'video-bv1qkcxzqedu', condition: 'specificity_weak' },
      { videoId: 'video-bv1qkcxzqedu', condition: 'specificity_strong' },
      { videoId: 'video-bv1qvcjzveps', condition: 'specificity_weak' },
      { videoId: 'video-bv1qvcjzveps', condition: 'specificity_strong' },
      { videoId: 'video-bv1r6kdzkecl', condition: 'specificity_weak' },
      { videoId: 'video-bv1r6kdzkecl', condition: 'specificity_strong' },
      { videoId: 'video-bv1s5czzcebb', condition: 'specificity_weak' },
      { videoId: 'video-bv1s5czzcebb', condition: 'specificity_strong' },
      { videoId: 'video-bv1v51qzteex', condition: 'specificity_weak' },
      { videoId: 'video-bv1v51qzteex', condition: 'specificity_strong' },
      { videoId: 'video-bv1ymchzbeab', condition: 'specificity_weak' },
      { videoId: 'video-bv1ymchzbeab', condition: 'specificity_strong' },
      { videoId: 'video-bv1yfkezbeu6', condition: 'specificity_weak' },
      { videoId: 'video-bv1yfkezbeu6', condition: 'specificity_strong' },
      { videoId: 'video-bv1mvc7zsekz', condition: 'specificity_weak' },
      { videoId: 'video-bv1mvc7zsekz', condition: 'specificity_strong' },
      { videoId: 'video-bv1jpcwzoert', condition: 'specificity_weak' },
      { videoId: 'video-bv1jpcwzoert', condition: 'specificity_strong' },
      { videoId: 'video-bv1lwcjz6euu', condition: 'specificity_weak' },
      { videoId: 'video-bv1lwcjz6euu', condition: 'specificity_strong' },
      { videoId: 'video-bv1ndcwzbeay', condition: 'specificity_weak' },
      { videoId: 'video-bv1ndcwzbeay', condition: 'specificity_strong' },
      { videoId: 'video-bv1tcchzpeew', condition: 'specificity_weak' },
      { videoId: 'video-bv1tcchzpeew', condition: 'specificity_strong' },
      { videoId: 'video-bv11bkdzce6g', condition: 'specificity_weak' },
      { videoId: 'video-bv11bkdzce6g', condition: 'specificity_strong' },
      { videoId: 'video-bv16uknzeeha', condition: 'specificity_weak' },
      { videoId: 'video-bv16uknzeeha', condition: 'specificity_strong' },
      { videoId: 'video-bv17vctzne4v', condition: 'specificity_weak' },
      { videoId: 'video-bv17vctzne4v', condition: 'specificity_strong' },
      { videoId: 'video-bv17tcszoepv', condition: 'specificity_weak' },
      { videoId: 'video-bv17tcszoepv', condition: 'specificity_strong' },
      { videoId: 'video-bv18ac7z4e9n', condition: 'specificity_weak' },
      { videoId: 'video-bv18ac7z4e9n', condition: 'specificity_strong' },
      { videoId: 'video-bv19icaz4esg', condition: 'specificity_weak' },
      { videoId: 'video-bv19icaz4esg', condition: 'specificity_strong' },
      { videoId: 'video-bv19rcjzhep7', condition: 'specificity_weak' },
      { videoId: 'video-bv19rcjzhep7', condition: 'specificity_strong' },
      { videoId: 'video-bv1acctzferr', condition: 'specificity_weak' },
      { videoId: 'video-bv1acctzferr', condition: 'specificity_strong' },
      { videoId: 'video-bv1ayc3zaexm', condition: 'specificity_weak' },
      { videoId: 'video-bv1ayc3zaexm', condition: 'specificity_strong' },
      { videoId: 'video-bv1c9cczte46', condition: 'specificity_weak' },
      { videoId: 'video-bv1c9cczte46', condition: 'specificity_strong' },
      { videoId: 'video-bv1cacfzyebj', condition: 'specificity_weak' },
      { videoId: 'video-bv1cacfzyebj', condition: 'specificity_strong' },
      { videoId: 'video-bv1cfcszaehp', condition: 'specificity_weak' },
      { videoId: 'video-bv1cfcszaehp', condition: 'specificity_strong' },
      { videoId: 'video-bv1cgkfztedt', condition: 'specificity_weak' },
      { videoId: 'video-bv1cgkfztedt', condition: 'specificity_strong' },
      { videoId: 'video-bv1dskdzfeut', condition: 'specificity_weak' },
      { videoId: 'video-bv1dskdzfeut', condition: 'specificity_strong' },
      { videoId: 'video-bv1dycqz4epy', condition: 'specificity_weak' },
      { videoId: 'video-bv1dycqz4epy', condition: 'specificity_strong' },
      { videoId: 'video-bv1egkczgeah', condition: 'specificity_weak' },
      { videoId: 'video-bv1egkczgeah', condition: 'specificity_strong' },
      { videoId: 'video-bv1evc7zze2g', condition: 'specificity_weak' },
      { videoId: 'video-bv1evc7zze2g', condition: 'specificity_strong' },
      { videoId: 'video-bv1fhczzievc', condition: 'specificity_weak' },
      { videoId: 'video-bv1fhczzievc', condition: 'specificity_strong' },
      { videoId: 'video-bv1fhkyzjevy', condition: 'specificity_weak' },
      { videoId: 'video-bv1fhkyzjevy', condition: 'specificity_strong' },
      { videoId: 'video-bv1gnkyzteja', condition: 'specificity_weak' },
      { videoId: 'video-bv1gnkyzteja', condition: 'specificity_strong' },
      { videoId: 'video-bv1gtctzselv', condition: 'specificity_weak' },
      { videoId: 'video-bv1gtctzselv', condition: 'specificity_strong' },
      { videoId: 'video-bv1gukyzeerw', condition: 'specificity_weak' },
      { videoId: 'video-bv1gukyzeerw', condition: 'specificity_strong' },
      { videoId: 'video-bv112kfzpeg3', condition: 'audience_weak' },
      { videoId: 'video-bv112kfzpeg3', condition: 'audience_strong' },
      { videoId: 'video-bv11tcpzeegc', condition: 'audience_weak' },
      { videoId: 'video-bv11tcpzeegc', condition: 'audience_strong' },
      { videoId: 'video-bv13skdzvenh', condition: 'audience_weak' },
      { videoId: 'video-bv13skdzvenh', condition: 'audience_strong' },
      { videoId: 'video-bv15ekqzferx', condition: 'audience_weak' },
      { videoId: 'video-bv15ekqzferx', condition: 'audience_strong' },
      { videoId: 'video-bv16mc6z3edt', condition: 'audience_weak' },
      { videoId: 'video-bv16mc6z3edt', condition: 'audience_strong' },
      { videoId: 'video-bv1c9cczte46', condition: 'audience_weak' },
      { videoId: 'video-bv1c9cczte46', condition: 'audience_strong' },
      { videoId: 'video-bv1gnkyzteja', condition: 'audience_weak' },
      { videoId: 'video-bv1gnkyzteja', condition: 'audience_strong' },
      { videoId: 'video-bv1hpc7z1ehl', condition: 'audience_weak' },
      { videoId: 'video-bv1hpc7z1ehl', condition: 'audience_strong' },
      { videoId: 'video-bv1hqcmzqe72', condition: 'audience_weak' },
      { videoId: 'video-bv1hqcmzqe72', condition: 'audience_strong' },
      { videoId: 'video-bv1jhkqzwe2f', condition: 'audience_weak' },
      { videoId: 'video-bv1jhkqzwe2f', condition: 'audience_strong' },
      { videoId: 'video-bv1jvkxzyeea', condition: 'audience_weak' },
      { videoId: 'video-bv1jvkxzyeea', condition: 'audience_strong' },
      { videoId: 'video-bv1jycxzzern', condition: 'audience_weak' },
      { videoId: 'video-bv1jycxzzern', condition: 'audience_strong' },
      { videoId: 'video-bv1efkmz4epm', condition: 'audience_weak' },
      { videoId: 'video-bv1efkmz4epm', condition: 'audience_strong' },
      { videoId: 'video-bv1azcvzyeb4', condition: 'audience_weak' },
      { videoId: 'video-bv1azcvzyeb4', condition: 'audience_strong' },
      { videoId: 'video-bv1eykdzjeea', condition: 'audience_weak' },
      { videoId: 'video-bv1eykdzjeea', condition: 'audience_strong' },
      { videoId: 'video-bv1f3krzreng', condition: 'audience_weak' },
      { videoId: 'video-bv1f3krzreng', condition: 'audience_strong' },
      { videoId: 'video-bv1fzc3z4eqt', condition: 'audience_weak' },
      { videoId: 'video-bv1fzc3z4eqt', condition: 'audience_strong' },
      { videoId: 'video-bv1gtctzselv', condition: 'audience_weak' },
      { videoId: 'video-bv1gtctzselv', condition: 'audience_strong' },
      { videoId: 'video-bv1lwcjz6euu', condition: 'audience_weak' },
      { videoId: 'video-bv1lwcjz6euu', condition: 'audience_strong' },
      { videoId: 'video-bv1m9cjzpegw', condition: 'audience_weak' },
      { videoId: 'video-bv1m9cjzpegw', condition: 'audience_strong' },
      { videoId: 'video-bv1nbctzuetm', condition: 'audience_weak' },
      { videoId: 'video-bv1nbctzuetm', condition: 'audience_strong' },
      { videoId: 'video-bv1nqcfzferf', condition: 'audience_weak' },
      { videoId: 'video-bv1nqcfzferf', condition: 'audience_strong' },
      { videoId: 'video-bv1p2c6zlegx', condition: 'audience_weak' },
      { videoId: 'video-bv1p2c6zlegx', condition: 'audience_strong' },
      { videoId: 'video-bv1pucyztexd', condition: 'audience_weak' },
      { videoId: 'video-bv1pucyztexd', condition: 'audience_strong' },
      { videoId: 'video-bv1pzcxzreaf', condition: 'audience_weak' },
      { videoId: 'video-bv1pzcxzreaf', condition: 'audience_strong' },
      { videoId: 'video-bv1qlkezeer5', condition: 'audience_weak' },
      { videoId: 'video-bv1qlkezeer5', condition: 'audience_strong' },
      { videoId: 'video-bv1qvcjzveps', condition: 'audience_weak' },
      { videoId: 'video-bv1qvcjzveps', condition: 'audience_strong' },
      { videoId: 'video-bv1rjkxz8ewe', condition: 'audience_weak' },
      { videoId: 'video-bv1rjkxz8ewe', condition: 'audience_strong' },
      { videoId: 'video-bv1slcxzge7y', condition: 'audience_weak' },
      { videoId: 'video-bv1slcxzge7y', condition: 'audience_strong' },
      { videoId: 'video-bv1sskdzjebn', condition: 'audience_weak' },
      { videoId: 'video-bv1sskdzjebn', condition: 'audience_strong' },
      { videoId: 'video-bv1sxcuzbep2', condition: 'audience_weak' },
      { videoId: 'video-bv1sxcuzbep2', condition: 'audience_strong' },
      { videoId: 'video-bv1sxkyzpetr', condition: 'audience_weak' },
      { videoId: 'video-bv1sxkyzpetr', condition: 'audience_strong' },
      { videoId: 'video-bv1trctzhe2z', condition: 'audience_weak' },
      { videoId: 'video-bv1trctzhe2z', condition: 'audience_strong' },
      { videoId: 'video-bv1ttcaz7eoa', condition: 'audience_weak' },
      { videoId: 'video-bv1ttcaz7eoa', condition: 'audience_strong' },
      { videoId: 'video-bv1tukqzdezn', condition: 'audience_weak' },
      { videoId: 'video-bv1tukqzdezn', condition: 'audience_strong' },
      { videoId: 'video-bv1twc3zbe53', condition: 'audience_weak' },
      { videoId: 'video-bv1twc3zbe53', condition: 'audience_strong' },
      { videoId: 'video-bv1umcxzeeae', condition: 'audience_weak' },
      { videoId: 'video-bv1umcxzeeae', condition: 'audience_strong' },
      { videoId: 'video-bv1uzceztetn', condition: 'audience_weak' },
      { videoId: 'video-bv1uzceztetn', condition: 'audience_strong' },
      { videoId: 'video-bv1v1cnz5ejt', condition: 'audience_weak' },
      { videoId: 'video-bv1v1cnz5ejt', condition: 'audience_strong' },
      { videoId: 'video-bv1vfkyz6e1p', condition: 'audience_weak' },
      { videoId: 'video-bv1vfkyz6e1p', condition: 'audience_strong' },
      { videoId: 'video-bv1vjcizjefo', condition: 'audience_weak' },
      { videoId: 'video-bv1vjcizjefo', condition: 'audience_strong' },
      { videoId: 'video-bv1vxcizreif', condition: 'audience_weak' },
      { videoId: 'video-bv1vxcizreif', condition: 'audience_strong' },
      { videoId: 'video-bv1w1c7zme7x', condition: 'audience_weak' },
      { videoId: 'video-bv1w1c7zme7x', condition: 'audience_strong' },
      { videoId: 'video-bv1wbciznegk', condition: 'audience_weak' },
      { videoId: 'video-bv1wbciznegk', condition: 'audience_strong' },
      { videoId: 'video-bv1wocyzxest', condition: 'audience_weak' },
      { videoId: 'video-bv1wocyzxest', condition: 'audience_strong' },
      { videoId: 'video-bv1xccjzxe9u', condition: 'audience_weak' },
      { videoId: 'video-bv1xccjzxe9u', condition: 'audience_strong' },
      { videoId: 'video-bv1xmcwztezi', condition: 'audience_weak' },
      { videoId: 'video-bv1xmcwztezi', condition: 'audience_strong' },
      { videoId: 'video-bv1xwcjzre78', condition: 'audience_weak' },
      { videoId: 'video-bv1xwcjzre78', condition: 'audience_strong' },
      { videoId: 'video-bv1yfk9zcez7', condition: 'audience_weak' },
      { videoId: 'video-bv1yfk9zcez7', condition: 'audience_strong' },
      { videoId: 'video-bv1zbkuzfetb', condition: 'audience_weak' },
      { videoId: 'video-bv1zbkuzfetb', condition: 'audience_strong' },
      { videoId: 'video-bv1zccezqees', condition: 'audience_weak' },
      { videoId: 'video-bv1zccezqees', condition: 'audience_strong' },
      { videoId: 'video-bv1zicezke7x', condition: 'audience_weak' },
      { videoId: 'video-bv1zicezke7x', condition: 'audience_strong' },
      { videoId: 'video-bv1ztcfz9e5c', condition: 'audience_weak' },
      { videoId: 'video-bv1ztcfz9e5c', condition: 'audience_strong' },
      { videoId: 'video-bv1zvkyz1esu', condition: 'audience_weak' },
      { videoId: 'video-bv1zvkyz1esu', condition: 'audience_strong' },
      { videoId: 'video-bv16ek4zpe1z', condition: 'audience_weak' },
      { videoId: 'video-bv16ek4zpe1z', condition: 'audience_strong' },
      { videoId: 'video-bv1ahczzcejh', condition: 'audience_weak' },
      { videoId: 'video-bv1ahczzcejh', condition: 'audience_strong' },
      { videoId: 'video-bv1bac7z4ett', condition: 'audience_weak' },
      { videoId: 'video-bv1bac7z4ett', condition: 'audience_strong' },
      { videoId: 'video-bv1btcizxe6d', condition: 'audience_weak' },
      { videoId: 'video-bv1btcizxe6d', condition: 'audience_strong' },
      { videoId: 'video-bv1btcizxewj', condition: 'audience_weak' },
      { videoId: 'video-bv1btcizxewj', condition: 'audience_strong' },
      { videoId: 'video-bv1dskdzfeut', condition: 'audience_weak' },
      { videoId: 'video-bv1dskdzfeut', condition: 'audience_strong' },
      { videoId: 'video-bv1dycqz4epy', condition: 'audience_weak' },
      { videoId: 'video-bv1dycqz4epy', condition: 'audience_strong' },
      { videoId: 'video-bv1ejcizjekm', condition: 'audience_weak' },
      { videoId: 'video-bv1ejcizjekm', condition: 'audience_strong' },
      { videoId: 'video-bv1fhczzievc', condition: 'audience_weak' },
      { videoId: 'video-bv1fhczzievc', condition: 'audience_strong' },
      { videoId: 'video-bv1fhkyzjevy', condition: 'audience_weak' },
      { videoId: 'video-bv1fhkyzjevy', condition: 'audience_strong' },
      { videoId: 'video-bv1gfcizdeec', condition: 'audience_weak' },
      { videoId: 'video-bv1gfcizdeec', condition: 'audience_strong' },
      { videoId: 'video-bv1gxc4zpebd', condition: 'audience_weak' },
      { videoId: 'video-bv1gxc4zpebd', condition: 'audience_strong' },
      { videoId: 'video-bv1jakqzhej7', condition: 'audience_weak' },
      { videoId: 'video-bv1jakqzhej7', condition: 'audience_strong' },
      { videoId: 'video-bv1jtcxzwega', condition: 'audience_weak' },
      { videoId: 'video-bv1jtcxzwega', condition: 'audience_strong' },
      { videoId: 'video-bv1kbkdzqely', condition: 'audience_weak' },
      { videoId: 'video-bv1kbkdzqely', condition: 'audience_strong' },
      { videoId: 'video-bv1krcqzveuw', condition: 'audience_weak' },
      { videoId: 'video-bv1krcqzveuw', condition: 'audience_strong' },
      { videoId: 'video-bv1kvcozoe4x', condition: 'audience_weak' },
      { videoId: 'video-bv1kvcozoe4x', condition: 'audience_strong' },
      { videoId: 'video-bv1lbctzaefx', condition: 'audience_weak' },
      { videoId: 'video-bv1lbctzaefx', condition: 'audience_strong' },
      { videoId: 'video-bv1lbk9znee3', condition: 'audience_weak' },
      { videoId: 'video-bv1lbk9znee3', condition: 'audience_strong' },
      { videoId: 'video-bv1lekqzfepf', condition: 'audience_weak' },
      { videoId: 'video-bv1lekqzfepf', condition: 'audience_strong' },
      { videoId: 'video-bv1m7cezrewx', condition: 'audience_weak' },
      { videoId: 'video-bv1m7cezrewx', condition: 'audience_strong' },
      { videoId: 'video-bv1mgcxzcebv', condition: 'audience_weak' },
      { videoId: 'video-bv1mgcxzcebv', condition: 'audience_strong' },
      { videoId: 'video-bv1mvc7zsekz', condition: 'audience_weak' },
      { videoId: 'video-bv1mvc7zsekz', condition: 'audience_strong' },
      { videoId: 'video-bv1n4c3ziemk', condition: 'audience_weak' },
      { videoId: 'video-bv1n4c3ziemk', condition: 'audience_strong' },
      { videoId: 'video-bv1omcizrebc', condition: 'audience_weak' },
      { videoId: 'video-bv1omcizrebc', condition: 'audience_strong' },
      { videoId: 'video-bv1rlkxzcex3', condition: 'audience_weak' },
      { videoId: 'video-bv1rlkxzcex3', condition: 'audience_strong' },
      { videoId: 'video-bv1tcchzpeew', condition: 'audience_weak' },
      { videoId: 'video-bv1tcchzpeew', condition: 'audience_strong' },
      { videoId: 'video-bv1u8c4zue2z', condition: 'audience_weak' },
      { videoId: 'video-bv1u8c4zue2z', condition: 'audience_strong' },
      { videoId: 'video-bv1udcnzreth', condition: 'audience_weak' },
      { videoId: 'video-bv1udcnzreth', condition: 'audience_strong' },
      { videoId: 'video-bv1a9cyztegp', condition: 'audience_weak' },
      { videoId: 'video-bv1a9cyztegp', condition: 'audience_strong' },
      { videoId: 'video-bv1bkcxzjemm', condition: 'audience_weak' },
      { videoId: 'video-bv1bkcxzjemm', condition: 'audience_strong' },
      { videoId: 'video-bv1cacfzyebj', condition: 'audience_weak' },
      { videoId: 'video-bv1cacfzyebj', condition: 'audience_strong' },
      { videoId: 'video-bv1eakdzaeyj', condition: 'audience_weak' },
      { videoId: 'video-bv1eakdzaeyj', condition: 'audience_strong' },
      { videoId: 'video-bv1gukyzeerw', condition: 'audience_weak' },
      { videoId: 'video-bv1gukyzeerw', condition: 'audience_strong' },
      { videoId: 'video-bv1gwcazdexg', condition: 'audience_weak' },
      { videoId: 'video-bv1gwcazdexg', condition: 'audience_strong' },
      { videoId: 'video-bv1h4kazae7m', condition: 'audience_weak' },
      { videoId: 'video-bv1h4kazae7m', condition: 'audience_strong' },
      { videoId: 'video-bv1mccwzve91', condition: 'audience_weak' },
      { videoId: 'video-bv1mccwzve91', condition: 'audience_strong' },
      { videoId: 'video-bv1qzcvzye4k', condition: 'audience_weak' },
      { videoId: 'video-bv1qzcvzye4k', condition: 'audience_strong' },
      { videoId: 'video-bv1s5czzcebb', condition: 'audience_weak' },
      { videoId: 'video-bv1s5czzcebb', condition: 'audience_strong' },
      { videoId: 'video-bv1tvkezvedm', condition: 'audience_weak' },
      { videoId: 'video-bv1tvkezvedm', condition: 'audience_strong' },
      { videoId: 'video-bv1ubcjzcea3', condition: 'audience_weak' },
      { videoId: 'video-bv1ubcjzcea3', condition: 'audience_strong' },
      { videoId: 'video-bv1uqcjz9ekd', condition: 'audience_weak' },
      { videoId: 'video-bv1uqcjz9ekd', condition: 'audience_strong' },
      { videoId: 'video-bv1vhcwzheqg', condition: 'audience_weak' },
      { videoId: 'video-bv1vhcwzheqg', condition: 'audience_strong' },
      { videoId: 'video-bv1wecxzmehc', condition: 'audience_weak' },
      { videoId: 'video-bv1wecxzmehc', condition: 'audience_strong' },
      { videoId: 'video-bv1wjcxzqehp', condition: 'audience_weak' },
      { videoId: 'video-bv1wjcxzqehp', condition: 'audience_strong' },
      { videoId: 'video-bv1wqcoz4ens', condition: 'audience_weak' },
      { videoId: 'video-bv1wqcoz4ens', condition: 'audience_strong' },
      { videoId: 'video-bv1wxkfzcewn', condition: 'audience_weak' },
      { videoId: 'video-bv1wxkfzcewn', condition: 'audience_strong' },
      { videoId: 'video-bv1xdcuz3ehz', condition: 'audience_weak' },
      { videoId: 'video-bv1xdcuz3ehz', condition: 'audience_strong' },
      { videoId: 'video-bv1xkcqzneak', condition: 'audience_weak' },
      { videoId: 'video-bv1xkcqzneak', condition: 'audience_strong' },
      { videoId: 'video-bv1xrc3zjeim', condition: 'audience_weak' },
      { videoId: 'video-bv1xrc3zjeim', condition: 'audience_strong' },
      { videoId: 'video-bv1xzcjzsegd', condition: 'audience_weak' },
      { videoId: 'video-bv1xzcjzsegd', condition: 'audience_strong' },
      { videoId: 'video-bv1xzcjzseja', condition: 'audience_weak' },
      { videoId: 'video-bv1xzcjzseja', condition: 'audience_strong' },
      { videoId: 'video-bv1ygcfzmeaq', condition: 'audience_weak' },
      { videoId: 'video-bv1ygcfzmeaq', condition: 'audience_strong' },
      { videoId: 'video-bv1zpccztehs', condition: 'audience_weak' },
      { videoId: 'video-bv1zpccztehs', condition: 'audience_strong' },
      { videoId: 'video-bv1dlcfz5efh', condition: 'audience_weak' },
      { videoId: 'video-bv1dlcfz5efh', condition: 'audience_strong' },
      { videoId: 'video-bv1egkczgeah', condition: 'audience_weak' },
      { videoId: 'video-bv1egkczgeah', condition: 'audience_strong' },
      { videoId: 'video-bv1evc7zze2g', condition: 'audience_weak' },
      { videoId: 'video-bv1evc7zze2g', condition: 'audience_strong' },
      { videoId: 'video-bv1ezcszqese', condition: 'audience_weak' },
      { videoId: 'video-bv1ezcszqese', condition: 'audience_strong' },
      { videoId: 'video-bv1gdkzzkeq6', condition: 'audience_weak' },
      { videoId: 'video-bv1gdkzzkeq6', condition: 'audience_strong' },
      { videoId: 'video-bv1nkcizae5h', condition: 'audience_weak' },
      { videoId: 'video-bv1nkcizae5h', condition: 'audience_strong' },
      { videoId: 'video-bv1nrc7zneek', condition: 'audience_weak' },
      { videoId: 'video-bv1nrc7zneek', condition: 'audience_strong' },
      { videoId: 'video-bv1qpc3zhe4f', condition: 'audience_weak' },
      { videoId: 'video-bv1qpc3zhe4f', condition: 'audience_strong' },
      { videoId: 'video-bv1tukqzseyb', condition: 'audience_weak' },
      { videoId: 'video-bv1tukqzseyb', condition: 'audience_strong' },
      { videoId: 'video-bv1yfkezbeu6', condition: 'audience_weak' },
      { videoId: 'video-bv1yfkezbeu6', condition: 'audience_strong' },
      { videoId: 'video-bv168cez2evk', condition: 'audience_weak' },
      { videoId: 'video-bv168cez2evk', condition: 'audience_strong' },
      { videoId: 'video-bv17acjzbeqe', condition: 'audience_weak' },
      { videoId: 'video-bv17acjzbeqe', condition: 'audience_strong' },
      { videoId: 'video-bv18ac7z4e9n', condition: 'audience_weak' },
      { videoId: 'video-bv18ac7z4e9n', condition: 'audience_strong' },
      { videoId: 'video-bv18ccvzre7s', condition: 'audience_weak' },
      { videoId: 'video-bv18ccvzre7s', condition: 'audience_strong' },
      { videoId: 'video-bv18mctzxe2k', condition: 'audience_weak' },
      { videoId: 'video-bv18mctzxe2k', condition: 'audience_strong' },
      { videoId: 'video-bv18sctzrefe', condition: 'audience_weak' },
      { videoId: 'video-bv18sctzrefe', condition: 'audience_strong' },
      { videoId: 'video-bv19icaz4esg', condition: 'audience_weak' },
      { videoId: 'video-bv19icaz4esg', condition: 'audience_strong' },
      { videoId: 'video-bv19rcjzhep7', condition: 'audience_weak' },
      { videoId: 'video-bv19rcjzhep7', condition: 'audience_strong' },
      { videoId: 'video-bv1avcgz3eww', condition: 'audience_weak' },
      { videoId: 'video-bv1avcgz3eww', condition: 'audience_strong' },
      { videoId: 'video-bv155cizqe98', condition: 'audience_weak' },
      { videoId: 'video-bv155cizqe98', condition: 'audience_strong' },
      { videoId: 'video-bv16ycezyeup', condition: 'audience_weak' },
      { videoId: 'video-bv16ycezyeup', condition: 'audience_strong' },
      { videoId: 'video-bv17yctziedf', condition: 'audience_weak' },
      { videoId: 'video-bv17yctziedf', condition: 'audience_strong' },
      { videoId: 'video-bv1ktkezrejk', condition: 'audience_weak' },
      { videoId: 'video-bv1ktkezrejk', condition: 'audience_strong' },
      { videoId: 'video-bv11bkdzce6g', condition: 'audience_weak' },
      { videoId: 'video-bv11bkdzce6g', condition: 'audience_strong' },
      { videoId: 'video-bv15xcjzuevz', condition: 'audience_weak' },
      { videoId: 'video-bv15xcjzuevz', condition: 'audience_strong' },
      { videoId: 'video-bv16cc3zwea2', condition: 'audience_weak' },
      { videoId: 'video-bv16cc3zwea2', condition: 'audience_strong' },
      { videoId: 'video-bv1hhkzzxenb', condition: 'audience_weak' },
      { videoId: 'video-bv1hhkzzxenb', condition: 'audience_strong' },
      { videoId: 'video-bv1jncjzkevd', condition: 'audience_weak' },
      { videoId: 'video-bv1jncjzkevd', condition: 'audience_strong' },
      { videoId: 'video-bv17ccuz1evc', condition: 'audience_weak' },
      { videoId: 'video-bv17ccuz1evc', condition: 'audience_strong' },
      { videoId: 'video-bv1cfcwzaesr', condition: 'audience_weak' },
      { videoId: 'video-bv1cfcwzaesr', condition: 'audience_strong' },
      { videoId: 'video-bv1ndcwzbeay', condition: 'audience_weak' },
      { videoId: 'video-bv1ndcwzbeay', condition: 'audience_strong' },
      { videoId: 'video-bv17tcszoepv', condition: 'audience_weak' },
      { videoId: 'video-bv17tcszoepv', condition: 'audience_strong' },
      { videoId: 'video-bv1gacjzne9g', condition: 'audience_weak' },
      { videoId: 'video-bv1gacjzne9g', condition: 'audience_strong' },
      { videoId: 'video-bv1jacuz5euk', condition: 'audience_weak' },
      { videoId: 'video-bv1jacuz5euk', condition: 'audience_strong' },
      { videoId: 'video-bv1knckzlert', condition: 'audience_weak' },
      { videoId: 'video-bv1knckzlert', condition: 'audience_strong' },
      { videoId: 'video-bv17acezhejy', condition: 'audience_weak' },
      { videoId: 'video-bv17acezhejy', condition: 'audience_strong' },
      { videoId: 'video-bv15ekqzfehn', condition: 'audience_weak' },
      { videoId: 'video-bv15ekqzfehn', condition: 'audience_strong' },
      { videoId: 'video-bv18rcez8enr', condition: 'audience_weak' },
      { videoId: 'video-bv18rcez8enr', condition: 'audience_strong' },
      { videoId: 'video-bv1cwcnz5edf', condition: 'audience_weak' },
      { videoId: 'video-bv1cwcnz5edf', condition: 'audience_strong' },
      { videoId: 'video-bv16uknzeeha', condition: 'audience_weak' },
      { videoId: 'video-bv16uknzeeha', condition: 'audience_strong' },
      { videoId: 'video-bv1acctzferr', condition: 'audience_weak' },
      { videoId: 'video-bv1acctzferr', condition: 'audience_strong' },
      { videoId: 'video-bv1ymchzbeab', condition: 'audience_weak' },
      { videoId: 'video-bv1ymchzbeab', condition: 'audience_strong' },
      { videoId: 'video-bv1w1c7zme7x', condition: 'synonym_control' },
      { videoId: 'video-bv1tbc7zpe5e', condition: 'synonym_control' },
    ],
    '正式目录豁免与本轮显式豁免清单一致',
  )
  assert.equal(
    catalog.exemptions.every(
      ({ reason }) => typeof reason === 'string' && reason.trim().length > 0,
    ),
    true,
    '正式豁免必须给出非空 reason',
  )
  const exemptionIndex = indexPerturbationExemptions(catalog.exemptions, '正式改写目录')
  const ids = new Set()
  const exemptIds = []
  for (const [index, row] of catalog.rows.entries()) {
    assert.equal(row.length, 11, `第 ${index + 1} 行`)
    const [
      videoId,
      baseTitle,
      synonymControl,
      focusWeak,
      focusWeakCoverAlt,
      focusStrong,
      focusStrongCoverAlt,
      specificityWeak,
      specificityStrong,
      audienceWeak,
      audienceStrong,
    ] = row
    const exemptedConditions = getExemptedConditions(exemptionIndex, videoId)
    const exemptedColumns = new Set(
      [...exemptedConditions].flatMap(
        (condition) => PERTURBATION_EXEMPTION_COLUMNS[condition] ?? [],
      ),
    )
    if (exemptedConditions.size > 0) exemptIds.push(videoId)
    assert.equal(
      row.every((value, columnIndex) => {
        if (typeof value !== 'string') return false
        if (columnIndex < 2) return value.trim().length > 0
        const column = REWRITE_COLUMNS[columnIndex]
        return exemptedColumns.has(column) ? value === '' : value.trim().length > 0
      }),
      true,
      `第 ${index + 1} 行含非字符串、空值或非豁免空值`,
    )
    assert.equal(ids.has(videoId), false, `重复 videoId：${videoId}`)
    ids.add(videoId)

    const videoDocument = JSON.parse(
      await readFile(resolve('videos', `${videoId}.json`), 'utf8'),
    )
    const recommendation = videoDocument.recommendation
    assert.equal(recommendation.title, baseTitle, `${videoId} 基础标题与视频库不一致`)
    const baseAlt =
      typeof recommendation.cover?.alt === 'string' ? recommendation.cover.alt : baseTitle

    const rewriteByCondition = {
      synonym_control: synonymControl,
      focus_weak: focusWeak,
      focus_strong: focusStrong,
      specificity_weak: specificityWeak,
      specificity_strong: specificityStrong,
      audience_weak: audienceWeak,
      audience_strong: audienceStrong,
    }
    const rewrites = Object.entries(rewriteByCondition)
      .filter(([condition]) => !exemptedConditions.has(condition))
      .map(([, value]) => value)
    assert.equal(
      new Set(rewrites).size,
      rewrites.length,
      `${videoId} 的非豁免标题改写必须互不相同`,
    )
    assert.equal(
      rewrites.includes(baseTitle),
      false,
      `${videoId} 的非豁免标题改写不能等于基础标题`,
    )
    if (!exemptedConditions.has('focus_weak')) {
      assert.notEqual(focusWeakCoverAlt, baseAlt, `${videoId} 的 focus_weak 封面不能等于基础封面`)
      assert.equal(focusWeakCoverAlt.includes('画面重点呈现'), false, `${videoId} 含旧机械后缀`)
    }
    if (!exemptedConditions.has('focus_strong')) {
      assert.notEqual(focusStrongCoverAlt, baseAlt, `${videoId} 的 focus_strong 封面不能等于基础封面`)
      assert.equal(focusStrongCoverAlt.includes('画面重点呈现'), false, `${videoId} 含旧机械后缀`)
    }
    if (!exemptedConditions.has('focus_weak') && !exemptedConditions.has('focus_strong')) {
      assert.notEqual(focusWeakCoverAlt, focusStrongCoverAlt, `${videoId} 的 focus 封面必须不同`)
    }
    for (const value of [focusWeak, focusStrong]) {
      assert.equal(value.includes('画面重点呈现'), false, `${videoId} 含旧机械后缀`)
    }
    for (const [column, value] of [
      ['focus_weak', focusWeak],
      ['focus_weak_cover_alt', focusWeakCoverAlt],
      ['focus_strong', focusStrong],
      ['focus_strong_cover_alt', focusStrongCoverAlt],
    ]) {
      if (!value) continue
      assert.deepEqual(
        detectFocusMetaLanguage(value),
        [],
        `${videoId} 的 ${column} 含编辑元话语`,
      )
    }
  }
  assert.deepEqual(
    exemptIds,
    [
      'video-bv112kfzpeg3',
      'video-bv11bkdzce6g',
      'video-bv11tcpzeegc',
      'video-bv13nkxzze2a',
      'video-bv13skdzvenh',
      'video-bv155cizqe98',
      'video-bv15ekqzfehn',
      'video-bv15ekqzferx',
      'video-bv15xcjzuevz',
      'video-bv168cez2evk',
      'video-bv16cc3zwea2',
      'video-bv16ek4zpe1z',
      'video-bv16mc6z3edt',
      'video-bv16uknzeeha',
      'video-bv16ycezyeup',
      'video-bv17acezhejy',
      'video-bv17acjzbeqe',
      'video-bv17ccuz1evc',
      'video-bv17tcszoepv',
      'video-bv17vctzne4v',
      'video-bv17yctziedf',
      'video-bv18ac7z4e9n',
      'video-bv18ccvzre7s',
      'video-bv18mctzxe2k',
      'video-bv18rcez8enr',
      'video-bv18sctzrefe',
      'video-bv19icaz4esg',
      'video-bv19rcjzhep7',
      'video-bv1a1ctzteur',
      'video-bv1a9cyztegp',
      'video-bv1acctzferr',
      'video-bv1ahczzcejh',
      'video-bv1avcgz3eww',
      'video-bv1ayc3zaexm',
      'video-bv1azcvzyeb4',
      'video-bv1bac7z4ett',
      'video-bv1bkcxzjemm',
      'video-bv1btcizxe6d',
      'video-bv1btcizxewj',
      'video-bv1c9cczte46',
      'video-bv1cacfzyebj',
      'video-bv1cfcszaehp',
      'video-bv1cfcwzaesr',
      'video-bv1cgkfztedt',
      'video-bv1cwcnz5edf',
      'video-bv1dlcfz5efh',
      'video-bv1dskdzfeut',
      'video-bv1dycqz4epy',
      'video-bv1eakdzaeyj',
      'video-bv1efkmz4epm',
      'video-bv1egkczgeah',
      'video-bv1ejcizjekm',
      'video-bv1evc7zze2g',
      'video-bv1eykdzjeea',
      'video-bv1ezcszqese',
      'video-bv1f3krzreng',
      'video-bv1fhczzievc',
      'video-bv1fhkyzjevy',
      'video-bv1fzc3z4eqt',
      'video-bv1gacjzne9g',
      'video-bv1gdkzzkeq6',
      'video-bv1gfcizdeec',
      'video-bv1gnkyzteja',
      'video-bv1gtctzselv',
      'video-bv1gukyzeerw',
      'video-bv1gwcazdexg',
      'video-bv1gxc4zpebd',
      'video-bv1h4kazae7m',
      'video-bv1hhcazwerz',
      'video-bv1hhkzzxenb',
      'video-bv1hpc7z1ehl',
      'video-bv1hqcmzqe72',
      'video-bv1irkxzeeez',
      'video-bv1jacuz5euk',
      'video-bv1jakqzhej7',
      'video-bv1jhkqzwe2f',
      'video-bv1jncjzkevd',
      'video-bv1jpcwzoert',
      'video-bv1jtcxzwega',
      'video-bv1jvkxzyeea',
      'video-bv1jxcizre8m',
      'video-bv1jycxzzern',
      'video-bv1kbkdzqely',
      'video-bv1knckzlert',
      'video-bv1krcqzveuw',
      'video-bv1ktkezrejk',
      'video-bv1kvcozoe4x',
      'video-bv1lbctzaefx',
      'video-bv1lbk9znee3',
      'video-bv1lekqzfepf',
      'video-bv1lwcjz6euu',
      'video-bv1m7cezrewx',
      'video-bv1m9cjzpegw',
      'video-bv1mccwzve91',
      'video-bv1mgcxzcebv',
      'video-bv1mvc7zsekz',
      'video-bv1n4c3ziemk',
      'video-bv1nbctzuetm',
      'video-bv1ndcwzbeay',
      'video-bv1nkcizae5h',
      'video-bv1nqcfzferf',
      'video-bv1nrc7zneek',
      'video-bv1omcizrebc',
      'video-bv1p2c6zlegx',
      'video-bv1pkc7zse9w',
      'video-bv1pucyztexd',
      'video-bv1pzcxzreaf',
      'video-bv1qkcxzqedu',
      'video-bv1qlkezeer5',
      'video-bv1qpc3zhe4f',
      'video-bv1qvcjzveps',
      'video-bv1qzcvzye4k',
      'video-bv1r6kdzkecl',
      'video-bv1rjkxz8ewe',
      'video-bv1rlkxzcex3',
      'video-bv1s5czzcebb',
      'video-bv1slcxzge7y',
      'video-bv1sskdzjebn',
      'video-bv1sxcuzbep2',
      'video-bv1sxkyzpetr',
      'video-bv1tbc7zpe5e',
      'video-bv1tcchzpeew',
      'video-bv1trctzhe2z',
      'video-bv1ttcaz7eoa',
      'video-bv1tukqzdezn',
      'video-bv1tukqzseyb',
      'video-bv1tvkezvedm',
      'video-bv1twc3zbe53',
      'video-bv1u8c4zue2z',
      'video-bv1ubcjzcea3',
      'video-bv1udcnzreth',
      'video-bv1umcxzeeae',
      'video-bv1uqcjz9ekd',
      'video-bv1uzceztetn',
      'video-bv1v1cnz5ejt',
      'video-bv1v51qzteex',
      'video-bv1vfkyz6e1p',
      'video-bv1vhcwzheqg',
      'video-bv1vjcizjefo',
      'video-bv1vxcizreif',
      'video-bv1w1c7zme7x',
      'video-bv1wbciznegk',
      'video-bv1wecxzmehc',
      'video-bv1wjcxzqehp',
      'video-bv1wocyzxest',
      'video-bv1wqcoz4ens',
      'video-bv1wxkfzcewn',
      'video-bv1xccjzxe9u',
      'video-bv1xdcuz3ehz',
      'video-bv1xkcqzneak',
      'video-bv1xmcwztezi',
      'video-bv1xrc3zjeim',
      'video-bv1xwcjzre78',
      'video-bv1xzcjzsegd',
      'video-bv1xzcjzseja',
      'video-bv1yfk9zcez7',
      'video-bv1yfkezbeu6',
      'video-bv1ygcfzmeaq',
      'video-bv1ymchzbeab',
      'video-bv1zbkuzfetb',
      'video-bv1zccezqees',
      'video-bv1zicezke7x',
      'video-bv1zpccztehs',
      'video-bv1ztcfz9e5c',
      'video-bv1zvkyz1esu',
    ],
    '正式目录豁免视频与目录行顺序一致',
  )
})
function mappingEntry(weak, strong) {
  return {
    topicWeakCategories: [...weak],
    topicStrongCategories: [...strong],
    conflictWeakCategories: [...weak],
    conflictStrongCategories: [...strong],
  }
}
test('声明集合内无合格候选时立即报错、给出诊断且不写入任何文件', async () => {
  const specs = makeSpecs([
    ['video-a', 'game'],
    ['video-b', 'game'],
    ['video-c', 'anime'],
    ['video-d', 'movie'],
  ])
  const categories = ['game', 'anime', 'movie', 'food']
  const entries = {
    'video-a': mappingEntry(['food'], ['anime']),
    'video-b': mappingEntry(['anime'], ['movie']),
    'video-c': mappingEntry(['game'], ['movie']),
    'video-d': mappingEntry(['game'], ['anime']),
  }
  const fixture = await createFixture(specs, {
    categories,
    entryBuilder: (spec) => entries[spec.videoId],
  })
  try {
    const before = await readVideoFiles(fixture.directory, specs)
    const result = runGenerator([
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ])
    assert.notEqual(result.status, 0)
    for (const expected of [
      '错误：',
      'videoId=video-a',
      'condition=topic_weak',
      'primaryCategory=game',
      '允许类别=[food]',
      '允许长度范围',
      '长度窗口内候选数=0',
      '来源ID配额',
      '类别配额',
      '失败原因=',
    ]) {
      assert.equal(result.stderr.includes(expected), true, `stderr 缺少：${expected}`)
    }
    const after = await readVideoFiles(fixture.directory, specs)
    for (const spec of specs) {
      assert.equal(after.get(spec.videoId).raw, before.get(spec.videoId).raw)
    }
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})
test('单来源复用超过 5 次时立即失败且不写入文件', async () => {
  const targetEntries = Array.from({ length: 6 }, (_, index) => [
    `video-${String(index + 1).padStart(2, '0')}`,
    'game',
  ])
  const extraEntries = Array.from({ length: 5 }, (_, index) => [
    `video-${String(index + 7).padStart(2, '0')}`,
    'movie',
  ])
  const specs = makeSpecs([
    ...targetEntries,
    ...extraEntries,
    ['video-12', 'food'],
  ])
  const categories = ['game', 'movie', 'food']
  const catalog = buildCatalog(specs)
  for (const spec of specs) {
    for (const condition of ['topic_strong', 'conflict_weak', 'conflict_strong']) {
      catalog.exemptions.push({
        videoId: spec.videoId,
        condition,
        reason: '测试：隔离 topic_weak 配额断言',
      })
    }
  }
  const fixture = await createFixture(specs, {
    categories,
    catalog,
    entryBuilder: (spec) => {
      if (spec.videoId.startsWith('video-0') && Number(spec.videoId.slice(-2)) <= 6) {
        return mappingEntry(['food'], ['movie'])
      }
      if (spec.videoId === 'video-12') {
        return mappingEntry(['game'], ['movie'])
      }
      return mappingEntry(['game'], ['food'])
    },
  })
  try {
    const before = await readVideoFiles(fixture.directory, specs)
    const result = runGenerator([
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ])
    assert.notEqual(result.status, 0)
    for (const expected of [
      '错误：',
      'videoId=video-06',
      'condition=topic_weak',
      '来源ID配额',
      '来源ID触顶 1 张',
      '类别触顶 0 张',
    ]) {
      assert.equal(result.stderr.includes(expected), true, `stderr 缺少：${expected}`)
    }
    const after = await readVideoFiles(fixture.directory, specs)
    for (const spec of specs) {
      assert.equal(after.get(spec.videoId).raw, before.get(spec.videoId).raw)
    }
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})
test('单来源类别使用超过 50% 配额时立即失败且不写入文件', async () => {
  const targetEntries = Array.from({ length: 9 }, (_, index) => [
    `video-${String(index + 1).padStart(2, '0')}`,
    'game',
  ])
  const weakSourceEntries = Array.from({ length: 6 }, (_, index) => [
    `video-${String(index + 10).padStart(2, '0')}`,
    'food',
  ])
  const strongSourceEntries = [
    ['video-16', 'movie'],
    ['video-17', 'movie'],
  ]
  const specs = makeSpecs([
    ...targetEntries,
    ...weakSourceEntries,
    ...strongSourceEntries,
  ])
  const categories = ['game', 'food', 'movie']
  const catalog = buildCatalog(specs)
  for (const spec of specs) {
    for (const condition of ['topic_strong', 'conflict_weak', 'conflict_strong']) {
      catalog.exemptions.push({
        videoId: spec.videoId,
        condition,
        reason: '测试：隔离 topic_weak 配额断言',
      })
    }
  }
  const fixture = await createFixture(specs, {
    categories,
    catalog,
    entryBuilder: (spec) => {
      const number = Number(spec.videoId.slice(-2))
      if (number <= 9) return mappingEntry(['food'], ['movie'])
      if (number <= 15) return mappingEntry(['game'], ['movie'])
      return mappingEntry(['game'], ['food'])
    },
  })
  try {
    const before = await readVideoFiles(fixture.directory, specs)
    const result = runGenerator([
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ])
    assert.notEqual(result.status, 0)
    for (const expected of [
      '错误：',
      'videoId=video-09',
      'condition=topic_weak',
      '类别配额',
      '类别触顶 6 张',
      '来源ID触顶 0 张',
    ]) {
      assert.equal(result.stderr.includes(expected), true, `stderr 缺少：${expected}`)
    }
    const after = await readVideoFiles(fixture.directory, specs)
    for (const spec of specs) {
      assert.equal(after.get(spec.videoId).raw, before.get(spec.videoId).raw)
    }
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})
test('主题映射校验拒绝缺失/多余视频、非法类别、空集合、重复、重叠、自类别与 default', async () => {
  const specs = makeSpecs([
    ['video-a', 'game'],
    ['video-b', 'anime'],
    ['video-c', 'movie'],
  ])
  const fixture = await createFixture(specs)
  const mutations = [
    {
      name: '缺失视频',
      mutate: (map) => {
        delete map.videos['video-c']
      },
      expected: ['错误：', '缺少视频', 'video-c'],
    },
    {
      name: '多余视频',
      mutate: (map) => {
        map.videos['video-extra'] = structuredClone(map.videos['video-a'])
      },
      expected: ['错误：', '多余视频', 'video-extra'],
    },
    {
      name: '未知类别',
      mutate: (map) => {
        map.videos['video-a'].topicWeakCategories = ['unknown']
      },
      expected: ['错误：', '未知类别', 'unknown'],
    },
    {
      name: '空集合',
      mutate: (map) => {
        map.videos['video-a'].topicStrongCategories = []
      },
      expected: ['错误：', '非空', 'topicStrongCategories'],
    },
    {
      name: '重复类别',
      mutate: (map) => {
        map.videos['video-a'].topicWeakCategories = ['anime', 'anime']
      },
      expected: ['错误：', '重复类别', 'anime'],
    },
    {
      name: 'topic 弱强重叠',
      mutate: (map) => {
        map.videos['video-a'].topicWeakCategories = ['anime']
        map.videos['video-a'].topicStrongCategories = ['anime']
      },
      expected: ['错误：', '互斥', '重叠', 'anime'],
    },
    {
      name: 'conflict 弱强重叠',
      mutate: (map) => {
        map.videos['video-a'].conflictWeakCategories = ['anime']
        map.videos['video-a'].conflictStrongCategories = ['anime']
      },
      expected: ['错误：', 'conflictWeakCategories', '互斥', 'anime'],
    },
    {
      name: '集合含自身主类别',
      mutate: (map) => {
        map.videos['video-a'].topicWeakCategories = ['game']
      },
      expected: ['错误：', '自身主类别', 'game'],
    },
    {
      name: 'categories 含 default',
      mutate: (map) => {
        map.categories.push('default')
      },
      expected: ['错误：', 'default'],
    },
    {
      name: '允许集合含 default',
      mutate: (map) => {
        map.videos['video-a'].topicWeakCategories = ['default']
      },
      expected: ['错误：', 'default'],
    },
    {
      name: 'primaryCategory 为 default',
      mutate: (map) => {
        map.videos['video-a'].primaryCategory = 'default'
      },
      expected: ['错误：', 'primaryCategory', 'default'],
    },
    {
      name: 'pinnedSources 非对象',
      mutate: (map) => {
        map.videos['video-a'].pinnedSources = []
      },
      expected: ['错误：', 'pinnedSources 必须是对象'],
    },
    {
      name: 'pinnedSources 含未知条件',
      mutate: (map) => {
        map.videos['video-a'].pinnedSources = { unknown: 'video-b' }
      },
      expected: ['错误：', 'pinnedSources 包含未知条件', 'unknown'],
    },
    {
      name: 'pinnedSources 含空来源',
      mutate: (map) => {
        map.videos['video-a'].pinnedSources = { conflict_weak: '   ' }
      },
      expected: ['错误：', 'pinnedSources.conflict_weak 必须是非空字符串'],
    },
  ]

  try {
    for (const mutation of mutations) {
      const map = structuredClone(fixture.themeMap)
      mutation.mutate(map)
      await writeFile(fixture.mapFile, `${JSON.stringify(map, null, 2)}\n`, 'utf8')
      const before = await readVideoFiles(fixture.directory, specs)
      const result = runGenerator([
        fixture.directory,
        '--catalog',
        fixture.catalogFile,
        '--theme-map',
        fixture.mapFile,
      ])
      assert.notEqual(result.status, 0, `${mutation.name} 应失败`)
      for (const expected of mutation.expected) {
        assert.equal(
          result.stderr.includes(expected),
          true,
          `${mutation.name} 的 stderr 缺少 ${expected}：${result.stderr}`,
        )
      }
      const after = await readVideoFiles(fixture.directory, specs)
      for (const spec of specs) {
        assert.equal(
          after.get(spec.videoId).raw,
          before.get(spec.videoId).raw,
          `${mutation.name} 不应写入视频文件`,
        )
      }
    }
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})
test('pinnedSources 精确替换目标条件输出且不改变其他视频选卡', async () => {
  const specs = makeSpecs([
    ['video-a1', 'game'],
    ['video-a2', 'game'],
    ['video-b1', 'anime'],
    ['video-b2', 'anime'],
    ['video-b3', 'anime'],
    ['video-c1', 'movie'],
    ['video-c2', 'movie'],
    ['video-c3', 'movie'],
    ['video-d1', 'music'],
    ['video-d2', 'music'],
    ['video-d3', 'music'],
    ['video-e1', 'food'],
    ['video-e2', 'food'],
    ['video-e3', 'food'],
  ])
  const fixture = await createFixture(specs)
  const args = [
    fixture.directory,
    '--catalog',
    fixture.catalogFile,
    '--theme-map',
    fixture.mapFile,
  ]
  try {
    const firstRun = runGenerator(args)
    assert.equal(firstRun.status, 0, firstRun.stderr)
    const before = await readVideoFiles(fixture.directory, specs)
    const targetBefore = before.get('video-a1').document
    const selectedTopicAlt =
      targetBefore.perturbations.topic_weak.recommendation.cover.alt
    const selectedConflictAlt =
      targetBefore.perturbations.conflict_weak.recommendation.cover.alt
    const animeSources = specs.filter((spec) => spec.category === 'anime')
    const pinnedSource = animeSources.find(
      (spec) => spec.title !== selectedTopicAlt && spec.title !== selectedConflictAlt,
    )
    assert.ok(pinnedSource, '应存在第三张未被目标视频使用的同类候选卡')

    const map = structuredClone(fixture.themeMap)
    map.videos['video-a1'].pinnedSources = {
      conflict_weak: pinnedSource.videoId,
    }
    await writeFile(fixture.mapFile, `${JSON.stringify(map, null, 2)}\n`, 'utf8')
    const secondRun = runGenerator(args)
    assert.equal(secondRun.status, 0, secondRun.stderr)

    const after = await readVideoFiles(fixture.directory, specs)
    const targetAfter = after.get('video-a1').document
    assert.equal(
      targetAfter.perturbations.conflict_weak.recommendation.cover.alt,
      pinnedSource.title,
    )
    assert.equal(
      targetAfter.perturbations.topic_weak.recommendation.cover.alt,
      selectedTopicAlt,
    )
    for (const spec of specs) {
      if (spec.videoId === 'video-a1') continue
      assert.equal(
        after.get(spec.videoId).raw,
        before.get(spec.videoId).raw,
        `${spec.videoId} 的选卡不应被定点覆盖重排`,
      )
    }
    const checked = runGenerator([...args, '--check'])
    assert.equal(checked.status, 0, checked.stderr)
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})
test('改写目录校验拒绝旧结构、列错配、行数异常、基础标题漂移、封面错误、机械模板、重复改写和空值', async () => {
  const specs = makeSpecs([
    ['video-a', 'game'],
    ['video-b', 'anime'],
    ['video-c', 'movie'],
  ])
  const fixture = await createFixture(specs)
  const mutations = [
    {
      name: '缺少 exemptions 数组',
      mutate: (catalog) => {
        delete catalog.exemptions
      },
      expected: ['错误：', 'exemptions 必须是数组'],
    },
    {
      name: '豁免声明含未知条件',
      mutate: (catalog) => {
        catalog.exemptions.push({ videoId: 'video-a', condition: 'unknown', reason: '测试' })
      },
      expected: ['错误：', '不是已知扰动', 'unknown'],
    },
    {
      name: '豁免声明缺少 reason',
      mutate: (catalog) => {
        catalog.exemptions.push({ videoId: 'video-a', condition: 'focus_weak' })
      },
      expected: ['错误：', '缺少字段：reason'],
    },
    {
      name: '豁免声明 reason 为空',
      mutate: (catalog) => {
        catalog.exemptions.push({ videoId: 'video-a', condition: 'focus_weak', reason: ' ' })
      },
      expected: ['错误：', 'reason 必须是非空字符串'],
    },
    {
      name: '豁免声明重复',
      mutate: (catalog) => {
        const entry = { videoId: 'video-a', condition: 'focus_weak', reason: '测试' }
        catalog.exemptions.push(entry, { ...entry })
      },
      expected: ['错误：', '重复声明'],
    },
    {
      name: '豁免列未清空',
      mutate: (catalog) => {
        catalog.exemptions.push({ videoId: 'video-a', condition: 'focus_weak', reason: '测试' })
      },
      expected: ['错误：', 'video-a', 'focus_weak', '已豁免', '必须为空'],
    },
    {
      name: '非豁免 focus_weak 为空',
      mutate: (catalog) => {
        catalog.rows[0][3] = ''
      },
      expected: ['错误：', '包含空值', 'video-a', 'focus_weak', 'exemptions'],
    },

    {
      name: '豁免 videoId 不存在',
      mutate: (catalog) => {
        catalog.exemptions.push({ videoId: 'video-missing', condition: 'synonym_control', reason: '测试' })
      },
      expected: ['错误：', '目录中不存在的 videoId', 'video-missing'],
    },
    {
      name: '旧版 schemaVersion',
      mutate: (catalog) => {
        catalog.schemaVersion = 1
      },
      expected: ['错误：', 'schemaVersion=2'],
    },
    {
      name: 'columns 缺少一列',
      mutate: (catalog) => {
        catalog.columns.pop()
      },
      expected: ['错误：', '11 列不一致'],
    },
    {
      name: 'columns 多出一列',
      mutate: (catalog) => {
        catalog.columns.push('extra')
      },
      expected: ['错误：', '11 列不一致'],
    },
    {
      name: 'columns 顺序错误',
      mutate: (catalog) => {
        const temp = catalog.columns[4]
        catalog.columns[4] = catalog.columns[5]
        catalog.columns[5] = temp
      },
      expected: ['错误：', '11 列不一致'],
    },
    {
      name: '数据行少一列',
      mutate: (catalog) => {
        catalog.rows[0].pop()
      },
      expected: ['错误：', '应为 11 列'],
    },
    {
      name: '数据行多一列',
      mutate: (catalog) => {
        catalog.rows[0].push('extra')
      },
      expected: ['错误：', '应为 11 列'],
    },
    {
      name: '缺少视频',
      mutate: (catalog) => {
        catalog.rows.pop()
      },
      expected: ['错误：', '缺少视频', 'video-c'],
    },
    {
      name: '多余视频',
      mutate: (catalog) => {
        const extra = [...catalog.rows[0]]
        extra[0] = 'video-extra'
        catalog.rows.push(extra)
      },
      expected: ['错误：', '多余视频', 'video-extra'],
    },
    {
      name: '基础标题漂移',
      mutate: (catalog) => {
        catalog.rows[0][1] = '基础标题已经变化'
      },
      expected: ['错误：', 'video-a', '基础标题已变化'],
    },
    {
      name: '重复改写',
      mutate: (catalog) => {
        catalog.rows[0][3] = catalog.rows[0][2]
      },
      expected: ['错误：', '重复', 'focus_weak'],
    },
    {
      name: 'focus 封面为空',
      mutate: (catalog) => {
        catalog.rows[0][4] = ''
      },
      expected: ['错误：', '包含空值'],
    },
    {
      name: 'focus 弱强封面相同',
      mutate: (catalog) => {
        catalog.rows[0][6] = catalog.rows[0][4]
      },
      expected: ['错误：', 'focus_weak_cover_alt', 'focus_strong_cover_alt', '必须不同'],
    },
    {
      name: 'focus 封面等于基础封面',
      mutate: (catalog) => {
        catalog.rows[0][4] = catalog.rows[0][1]
      },
      expected: ['错误：', 'focus_weak 封面不能等于基础封面'],
    },
    {
      name: 'focus 标题含旧机械后缀',
      mutate: (catalog) => {
        catalog.rows[0][3] = `${catalog.rows[0][3]}；画面重点呈现测试`
      },
      expected: ['错误：', 'focus_weak', '画面重点呈现', '禁用机械后缀'],
    },
    {
      name: 'focus 封面含旧类别固定描述',
      mutate: (catalog) => {
        catalog.rows[0][4] = '封面；实测数据、参数和结果对比'
      },
      expected: ['错误：', 'focus_weak_cover_alt', '实测数据、参数和结果对比'],
    },
    {
      name: 'focus 标题含编辑元话语',
      mutate: (catalog) => {
        catalog.rows[0][3] = `${catalog.rows[0][3]}放到封面锚点之前`
      },
      expected: ['错误：', 'focus_weak', '元话语', '封面锚点'],
    },
    {
      name: 'focus 封面含编辑元话语',
      mutate: (catalog) => {
        catalog.rows[0][4] = '把焦点放到封面落点之前'
      },
      expected: ['错误：', 'focus_weak_cover_alt', '元话语', '封面落点'],
    },
  ]

  try {
    for (const mutation of mutations) {
      const catalog = structuredClone(fixture.catalog)
      mutation.mutate(catalog)
      await writeFile(fixture.catalogFile, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8')
      const before = await readVideoFiles(fixture.directory, specs)
      const result = runGenerator([
        fixture.directory,
        '--catalog',
        fixture.catalogFile,
        '--theme-map',
        fixture.mapFile,
      ])
      assert.notEqual(result.status, 0, `${mutation.name} 应失败`)
      for (const expected of mutation.expected) {
        assert.equal(
          result.stderr.includes(expected),
          true,
          `${mutation.name} 的 stderr 缺少 ${expected}：${result.stderr}`,
        )
      }
      const after = await readVideoFiles(fixture.directory, specs)
      for (const spec of specs) {
        assert.equal(
          after.get(spec.videoId).raw,
          before.get(spec.videoId).raw,
          `${mutation.name} 不应写入视频文件`,
        )
      }
    }
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})
test('SYN-023 豁免视频只生成其余 10 个扰动，并回退 conflict_* 标题为 baseTitle', async () => {
  const exemptVideoId = 'video-bv1w1c7zme7x'
  const categories = ['game', 'anime', 'movie', 'music', 'food', 'travel']
  const specs = makeSpecs([
    [exemptVideoId, 'game'],
    ['video-game-02', 'game'],
    ['video-anime-01', 'anime'],
    ['video-anime-02', 'anime'],
    ['video-movie-01', 'movie'],
    ['video-movie-02', 'movie'],
    ['video-music-01', 'music'],
    ['video-music-02', 'music'],
    ['video-food-01', 'food'],
    ['video-food-02', 'food'],
    ['video-travel-01', 'travel'],
    ['video-travel-02', 'travel'],
  ])
  const catalog = buildCatalog(specs)
  catalog.exemptions.push({
    videoId: exemptVideoId,
    condition: 'synonym_control',
    reason: '测试：短标题不允许人为语气改写',
  })
  const exemptRow = catalog.rows.find((row) => row[0] === exemptVideoId)
  assert.ok(exemptRow)
  assert.equal(exemptRow[2].trim().length > 0, true)
  exemptRow[2] = ''
  const fixture = await createFixture(specs, {
    categories,
    catalog,
    entryBuilder: (spec) => buildDisjointCardEntry(spec, categories),
  })
  try {
    const exemptFile = join(fixture.directory, `${exemptVideoId}.json`)
    const seeded = JSON.parse(await readFile(exemptFile, 'utf8'))
    seeded.perturbations.synonym_control = {
      recommendation: { title: '不应保留下来的旧扰动' },
    }
    await writeFile(exemptFile, `${JSON.stringify(seeded, null, 2)}\n`, 'utf8')

    const args = [
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ]
    const result = runGenerator(args)
    assert.equal(result.status, 0, result.stderr)
    const files = await readVideoFiles(fixture.directory, specs)
    const specById = new Map(specs.map((spec) => [spec.videoId, spec]))
    const specByTitle = new Map(specs.map((spec) => [spec.title, spec]))
    const exempt = files.get(exemptVideoId).document
    const expectedExemptIds = GENERATED_IDS.filter((id) => id !== 'synonym_control')
    assert.deepEqual(Object.keys(exempt.perturbations), expectedExemptIds)
    assert.equal(Object.hasOwn(exempt.perturbations, 'synonym_control'), false)
    assert.equal(
      exempt.perturbations.conflict_weak.recommendation.title,
      exempt.recommendation.title,
    )
    assert.equal(
      exempt.perturbations.conflict_strong.recommendation.title,
      exempt.recommendation.title,
    )
    assertIndependentCardSelection({
      videoId: exemptVideoId,
      document: exempt,
      themeEntry: fixture.themeMap.videos[exemptVideoId],
      specByTitle,
      baseAlt: specById.get(exemptVideoId).title,
    })
    for (const id of expectedExemptIds.filter((candidate) => !candidate.startsWith('conflict_'))) {
      assert.notEqual(
        exempt.perturbations[id].recommendation.title,
        exempt.recommendation.title,
        `${exemptVideoId}/${id} 仍必须改写 title`,
      )
    }

    const normalSpec = specs.find((spec) => spec.videoId !== exemptVideoId)
    const normal = files.get(normalSpec.videoId).document
    assert.deepEqual(Object.keys(normal.perturbations), GENERATED_IDS)
    const normalSynonym = normal.perturbations.synonym_control.recommendation.title
    assert.equal(normal.perturbations.conflict_weak.recommendation.title, normalSynonym)
    assert.equal(normal.perturbations.conflict_strong.recommendation.title, normalSynonym)
    assertIndependentCardSelection({
      videoId: normalSpec.videoId,
      document: normal,
      themeEntry: fixture.themeMap.videos[normalSpec.videoId],
      specByTitle,
      baseAlt: normalSpec.title,
    })

    const secondRun = runGenerator(args)
    assert.equal(secondRun.status, 0, secondRun.stderr)
    assert.match(secondRun.stdout, /需要更新 0 个/)
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('synonym_control 空值规则：非豁免视频必须非空，豁免视频必须留空', async () => {
  const exemptVideoId = 'video-bv1w1c7zme7x'
  const specs = makeSpecs([
    [exemptVideoId, 'game'],
    ['video-a', 'anime'],
    ['video-b', 'movie'],
  ])
  const catalog = buildCatalog(specs)
  catalog.exemptions.push({
    videoId: exemptVideoId,
    condition: 'synonym_control',
    reason: '测试：短标题不允许人为语气改写',
  })
  const exemptRow = catalog.rows.find((row) => row[0] === exemptVideoId)
  assert.ok(exemptRow)
  exemptRow[2] = ''
  const fixture = await createFixture(specs, { catalog })
  const mutations = [
    {
      name: '非豁免视频 synonym_control 为空',
      mutate: (document) => {
        const row = document.rows.find((candidate) => candidate[0] === 'video-a')
        assert.ok(row)
        row[2] = ''
      },
      expected: ['包含空值'],
    },
    {
      name: '豁免视频 synonym_control 非空',
      mutate: (document) => {
        const row = document.rows.find((candidate) => candidate[0] === exemptVideoId)
        assert.ok(row)
        row[2] = '不允许保留的语气改写'
      },
      expected: ['错误：', exemptVideoId, 'synonym_control', '已豁免', '必须为空'],
    },
  ]

  try {
    for (const mutation of mutations) {
      const nextCatalog = structuredClone(fixture.catalog)
      mutation.mutate(nextCatalog)
      await writeFile(fixture.catalogFile, `${JSON.stringify(nextCatalog, null, 2)}\n`, 'utf8')
      const before = await readVideoFiles(fixture.directory, specs)
      const result = runGenerator([
        fixture.directory,
        '--catalog',
        fixture.catalogFile,
        '--theme-map',
        fixture.mapFile,
      ])
      assert.notEqual(result.status, 0, `${mutation.name} 应失败`)
      for (const expected of mutation.expected) {
        assert.equal(
          result.stderr.includes(expected),
          true,
          `${mutation.name} 的 stderr 缺少 ${expected}：${result.stderr}`,
        )
      }
      const after = await readVideoFiles(fixture.directory, specs)
      for (const spec of specs) {
        assert.equal(
          after.get(spec.videoId).raw,
          before.get(spec.videoId).raw,
          `${mutation.name} 不应写入视频文件`,
        )
      }
    }
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('通用豁免规则严格校验声明并支持任意已知扰动独立豁免', () => {
  const allIndex = indexPerturbationExemptions(
    PERTURBATION_IDS.map((condition) => ({
      videoId: 'video-all',
      condition,
      reason: '测试：无合适扰动',
    })),
    '测试豁免',
  )
  assert.deepEqual(
    [...getExemptedConditions(allIndex, 'video-all')],
    PERTURBATION_IDS,
  )
  assert.equal(isPerturbationExempt(allIndex, 'video-all', 'synonym_control'), true)
  assert.equal(isPerturbationExempt(allIndex, 'video-all', 'unknown'), false)
  assert.deepEqual([...getExemptedConditions(allIndex, 'video-missing')], [])
  assert.equal(isPerturbationExempt(allIndex, 'video-missing', 'synonym_control'), false)

  const invalidCases = [
    [{}, /exemptions 必须是数组/],
    [[{ videoId: 'video-a', condition: 'focus_weak' }], /缺少字段：reason/],
    [
      [{ videoId: 'video-a', condition: 'focus_weak', reason: 'x', note: 'x' }],
      /未知字段：note/,
    ],
    [[{ videoId: ' ', condition: 'focus_weak', reason: 'x' }], /videoId 必须是非空字符串/],
    [[{ videoId: 'video-a', condition: 'focus_weak', reason: ' ' }], /reason 必须是非空字符串/],
    [[{ videoId: 'video-a', condition: 'unknown', reason: 'x' }], /不是已知扰动/],
    [
      [
        { videoId: 'video-a', condition: 'focus_weak', reason: 'x' },
        { videoId: 'video-a', condition: 'focus_weak', reason: 'y' },
      ],
      /重复声明/,
    ],

  ]
  for (const [input, expected] of invalidCases) {
    assert.throws(() => indexPerturbationExemptions(input, '测试豁免'), expected)
  }
  for (const condition of ['topic_weak', 'topic_strong', 'conflict_weak', 'conflict_strong']) {
    assert.doesNotThrow(
      () =>
        indexPerturbationExemptions(
          [{ videoId: 'video-a', condition, reason: 'x' }],
          '测试豁免',
        ),
      `${condition} 应可独立豁免`,
    )
  }
})

test('非 synonym_control 条件也可按固定豁免规则跳过，且重复运行稳定', async () => {
  const exemptVideoId = 'video-game-01'
  const categories = ['game', 'anime', 'movie', 'music', 'food', 'travel']
  const specs = makeSpecs([
    [exemptVideoId, 'game'],
    ['video-game-02', 'game'],
    ['video-anime-01', 'anime'],
    ['video-anime-02', 'anime'],
    ['video-movie-01', 'movie'],
    ['video-movie-02', 'movie'],
    ['video-music-01', 'music'],
    ['video-music-02', 'music'],
    ['video-food-01', 'food'],
    ['video-food-02', 'food'],
    ['video-travel-01', 'travel'],
    ['video-travel-02', 'travel'],
  ])
  const catalog = buildCatalog(specs)
  catalog.exemptions.push({
    videoId: exemptVideoId,
    condition: 'focus_weak',
    reason: '测试：无合适关注点改写',
  })
  const exemptRow = catalog.rows.find((row) => row[0] === exemptVideoId)
  assert.ok(exemptRow)
  exemptRow[3] = ''
  exemptRow[4] = ''
  const fixture = await createFixture(specs, { categories, catalog })
  try {
    const args = [
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ]
    const firstRun = runGenerator(args)
    assert.equal(firstRun.status, 0, firstRun.stderr)
    const files = await readVideoFiles(fixture.directory, specs)
    const exempt = files.get(exemptVideoId).document
    const expectedExemptIds = GENERATED_IDS.filter((id) => id !== 'focus_weak')
    assert.deepEqual(Object.keys(exempt.perturbations), expectedExemptIds)
    assert.equal(Object.hasOwn(exempt.perturbations, 'focus_weak'), false)
    assert.equal(Object.hasOwn(exempt.perturbations, 'focus_strong'), true)

    const normalSpec = specs.find((spec) => spec.videoId !== exemptVideoId)
    const normal = files.get(normalSpec.videoId).document
    assert.deepEqual(Object.keys(normal.perturbations), GENERATED_IDS)

    const secondRun = runGenerator(args)
    assert.equal(secondRun.status, 0, secondRun.stderr)
    assert.match(secondRun.stdout, /需要更新 0 个/)
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('豁免后仅剩单个 topic_weak 目标时，类别配额下限为 1 且生成稳定', async () => {
  const categories = ['game', 'anime', 'movie', 'music', 'food', 'travel']
  const specs = makeSpecs(
    categories.map((category) => [`video-${category}-01`, category]),
  )
  const catalog = buildCatalog(specs)
  const exemptVideoIds = specs.slice(1).map((spec) => spec.videoId)
  for (const videoId of exemptVideoIds) {
    catalog.exemptions.push({
      videoId,
      condition: 'topic_weak',
      reason: '测试：仅保留单个 topic_weak 目标以触发类别配额下限',
    })
  }
  const fixture = await createFixture(specs, {
    categories,
    catalog,
    entryBuilder: (spec) => buildDisjointCardEntry(spec, categories),
  })
  try {
    const args = [
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ]
    const firstRun = runGenerator(args)
    assert.equal(firstRun.status, 0, firstRun.stderr)
    const files = await readVideoFiles(fixture.directory, specs)
    const activeSpec = specs[0]
    const active = files.get(activeSpec.videoId).document
    assert.deepEqual(Object.keys(active.perturbations), GENERATED_IDS)
    const expectedExemptIds = GENERATED_IDS.filter((id) => id !== 'topic_weak')
    for (const videoId of exemptVideoIds) {
      const exempt = files.get(videoId).document
      assert.deepEqual(Object.keys(exempt.perturbations), expectedExemptIds)
      assert.equal(Object.hasOwn(exempt.perturbations, 'topic_weak'), false)
      assert.equal(Object.hasOwn(exempt.perturbations, 'conflict_weak'), true)
    }
    assertIndependentCardSelection({
      videoId: activeSpec.videoId,
      document: active,
      themeEntry: fixture.themeMap.videos[activeSpec.videoId],
      specByTitle: new Map(specs.map((spec) => [spec.title, spec])),
      baseAlt: activeSpec.title,
    })

    const secondRun = runGenerator(args)
    assert.equal(secondRun.status, 0, secondRun.stderr)
    assert.match(secondRun.stdout, /需要更新 0 个/)
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('只读审计入口对正式改写目录报告全绿且不写入文件', async () => {
  const before = await readFile(rewriteCatalogPath, 'utf8')
  const result = runAudit(['--json'])
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.ok, true)
  assert.equal(report.readOnly, true)
  assert.equal(report.rows, 191)
  assert.equal(report.titleChecks.lengthFailures, 0)
  assert.equal(report.titleChecks.formatFailures, 0)
  assert.equal(report.titleChecks.signatureMismatches, 0)
  assert.equal(report.focusMeta.checkedFields, 584)
  assert.equal(report.focusMeta.matches, 0)
  assert.equal(report.weakStrongFormat.mismatches, 0)
  assert.equal(report.conflictTitleNeutrality.checkedFields, 189)
  assert.equal(report.conflictTitleNeutrality.candidateAdded, 0)
  assert.equal(report.audienceTokens.candidateAdded, 0)
  assert.equal(report.audienceTokens.checkedFields, 82)
  assert.equal(report.issueCount, 0)
  assert.deepEqual(report.issues, [])
  const after = await readFile(rewriteCatalogPath, 'utf8')
  assert.equal(after, before)
})

test('只读审计入口报告长度/格式/签名/受众问题且不改写夹具目录', async () => {
  const specs = makeSpecs([['video-bad', 'game']])
  const catalog = buildCatalog(specs)
  const row = catalog.rows[0]
  assert.ok(row)
  row[2] = '测试卡片游类最强01号'
  row[9] = '给新手看，刚接触这份测试卡片游类第01号内容！'
  row[10] = '通勤时听，老手看，测试卡片游类第01号内容速览。'
  row[3] = '把测试卡片关注点放到封面锚点之前'
  row[4] = '以封面落点统领测试卡片'
  const root = await mkdtemp(join(tmpdir(), 'bili-audit-audit-'))
  const file = join(root, 'rewrite-catalog.json')
  try {
    await writeFile(file, `${JSON.stringify(catalog, null, 2)}\n`, 'utf8')
    const beforeText = await readFile(file, 'utf8')
    const beforeEntries = await readdir(root)
    const result = runAudit(['--catalog', file, '--json'])
    assert.notEqual(result.status, 0)
    const report = JSON.parse(result.stdout)
    assert.equal(report.ok, false)
    assert.equal(report.readOnly, true)
    const kinds = new Set(report.issues.map(({ kind }) => kind))
    for (const expected of [
      'length',
      'format',
      'signature',
      'weak_strong_signature',
      'focus_meta_language',
      'conflict_title_non_neutral',
      'audience_identity_label',
      'audience_experience_state',
      'audience_mechanical_guidance',
      'audience_mechanical_keyword',
      'audience_time_attention_template',
    ]) {
      assert.equal(kinds.has(expected), true, `审计问题缺少：${expected}`)
    }
    assert.equal(report.conflictTitleNeutrality.candidateAdded > 0, true)
    const afterText = await readFile(file, 'utf8')
    assert.equal(afterText, beforeText)
    assert.deepEqual(await readdir(root), beforeEntries)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

function buildThreeCategoryThemeMap(specs) {
  const categories = ['game', 'anime', 'movie']
  const videos = {}
  for (const spec of specs) {
    const others = categories.filter((category) => category !== spec.category)
    videos[spec.videoId] = {
      primaryCategory: spec.category,
      topicWeakCategories: [others[0]],
      topicStrongCategories: [others[1]],
      conflictWeakCategories: [others[0]],
      conflictStrongCategories: [others[1]],
    }
  }
  return { schemaVersion: 1, categories, videos }
}

function exemptUnusedCardConditions(catalog, specs, activeByVideo) {
  const cardConditions = ['topic_weak', 'topic_strong', 'conflict_weak', 'conflict_strong']
  for (const spec of specs) {
    const active = new Set(activeByVideo[spec.videoId] ?? [])
    for (const condition of cardConditions) {
      if (active.has(condition)) continue
      catalog.exemptions.push({
        videoId: spec.videoId,
        condition,
        reason: '测试：隔离卡片选卡条件',
      })
    }
  }
}

test('conflict 封面中性检测覆盖典型污染文案、插空格与普通中性文案', () => {
  const polluted = [
    '全网疯传！土豆姐的 7 条顶级 AI 提示词，就这？',
    '一口气看完总时长1小时的《末日山宿》第二季4K完整纯净无广版，爆肝1300小时，消耗积分100W',
    '【2026·双12显示器推荐】实测对比！包含全价位不同需求！爆肝一个月告诉你！怎么买到合适的显示器！学生党直接抄作业，小白必看攻略！电竞显示器！建议收藏！',
    '尺码大到不敢外放！全网封神的性教育剧，治好了无数人的恋爱脑。一口气看完《17.3关于性》',
    '全套皮肤免费领！土豆史诗新版本具体信息一览...',
    '【全网最深】全方位深度解析《流浪地球3》“蚂蚁”预告！谁才是真正的“人类反抗军”？',
    '【鸣潮】4.0前瞻省流，卡池/兑换码，邮箱已送800星声+新版本登录就送10抽，新卫星蓝发御姐！超实用隧铠上线，新大地图+水下地图，27年同人企划开启预约',
    '谁是2026年最烂的电影？爆笑盘点年度十大烂片！烂出精彩烂出水平！',
  ]
  for (const value of polluted) {
    assert.ok(
      detectConflictCoverNeutralityIssues(value).length > 0,
      `未识别非中性封面：${value}`,
    )
  }
  assert.equal(
    detectConflictCoverNeutralityIssues('夯 级').some(
      ({ kind, token }) => kind === 'quality_ranking' && token === '夯级',
    ),
    true,
  )
  assert.deepEqual(detectConflictCoverNeutralityIssues('普通动画卡片封面介绍'), [])
  assert.deepEqual(detectConflictCoverNeutralityIssues(undefined), [])
})

test('conflict 标题中性检测只拦截相对 baseTitle 新增的非中性表达', () => {
  const base38 = '最强冰C冰神登场！6+5冰神战舰深渊实战！冰神一个战技2000万吓哭了！'
  const syn38 = '最强冰C冰神来了！6+5冰神战舰打深渊实战！冰神一个战技2000万把人吓哭！'
  const base108 = '全印度最后的硬汉！狗路过都得断两根肋骨！印度雷霆开挂电影太抽象了哈哈哈'
  const syn108 = '全印度最后的猛男！狗路过都得断两根肋骨！印度雷霆开挂电影太抽象了哈哈哈'
  assert.deepEqual(detectConflictTitleNeutralityIssues(syn38, base38), [])
  assert.deepEqual(detectConflictTitleNeutralityIssues(syn108, base108), [])
  assert.deepEqual(
    detectConflictTitleNeutralityIssues('全套皮肤免费拿！土豆史诗新版本详情一次性看全...', '全套皮肤免费领！土豆史诗新版本具体信息一览...'),
    [],
  )

  assert.deepEqual(
    detectConflictTitleNeutralityIssues('测试卡片游类顶级01号', '测试卡片游类第01号').map(
      ({ token }) => token,
    ),
    ['顶级'],
  )
  assert.deepEqual(
    detectConflictTitleNeutralityIssues('测试卡片游类顶 级01号', '测试卡片游类第01号').map(
      ({ token }) => token,
    ),
    ['顶级'],
  )
  assert.deepEqual(detectConflictTitleNeutralityIssues(undefined, '基础标题'), [])
})

test('conflict_* 独立中性过滤同时检查标题与封面 Alt，只选中性候选', async () => {
  const specs = [
    { videoId: 'video-target', category: 'game', title: '目标卡片游类第01号' },
    {
      videoId: 'video-weak-neutral',
      category: 'anime',
      title: '中性动画卡片一号',
      alt: '中性动画封面一号',
    },
    {
      videoId: 'video-weak-title-polluted',
      category: 'anime',
      title: '全网疯传！顶级动画卡片二号',
      alt: '普通动画封面二号',
    },
    {
      videoId: 'video-weak-alt-polluted',
      category: 'anime',
      title: '普通动画卡片三号',
      alt: '全网封神！顶级动画封面三号',
    },
    {
      videoId: 'video-strong-neutral',
      category: 'movie',
      title: '中性电影卡片四号',
      alt: '中性电影封面四号',
    },
    {
      videoId: 'video-strong-polluted',
      category: 'movie',
      title: '爆肝！必看电影卡片五号',
      alt: '爆肝！必看电影封面五号',
    },
  ]
  const themeMap = buildThreeCategoryThemeMap(specs)
  const catalog = buildCatalog(specs)
  exemptUnusedCardConditions(catalog, specs, {
    'video-target': ['conflict_weak', 'conflict_strong'],
  })
  const fixture = await createFixture(specs, { catalog, themeMap })
  try {
    const result = runGenerator([
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ])
    assert.equal(result.status, 0, result.stderr)
    const target = JSON.parse(
      await readFile(join(fixture.directory, 'video-target.json'), 'utf8'),
    )
    const weakAlt = target.perturbations.conflict_weak.recommendation.cover.alt
    const strongAlt = target.perturbations.conflict_strong.recommendation.cover.alt
    assert.equal(weakAlt, '中性动画封面一号')
    assert.equal(strongAlt, '中性电影封面四号')
    assert.deepEqual(detectConflictCoverNeutralityIssues(weakAlt), [])
    assert.deepEqual(detectConflictCoverNeutralityIssues(strongAlt), [])
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('conflict_* 允许类别内全为非中性候选时报错并输出过滤诊断且不写文件', async () => {
  const specs = [
    { videoId: 'video-target', category: 'game', title: '目标卡片游类第01号' },
    {
      videoId: 'video-dirty-1',
      category: 'anime',
      title: '全网疯传！顶级动画卡片一号',
      alt: '普通封面一号',
    },
    {
      videoId: 'video-dirty-2',
      category: 'anime',
      title: '普通动画卡片二号',
      alt: '全网封神！顶级动画封面二号',
    },
  ]
  const themeMap = buildThreeCategoryThemeMap(specs)
  const catalog = buildCatalog(specs)
  exemptUnusedCardConditions(catalog, specs, {
    'video-target': ['conflict_weak'],
  })
  const fixture = await createFixture(specs, { catalog, themeMap })
  try {
    const before = await readVideoFiles(fixture.directory, specs)
    const result = runGenerator([
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ])
    assert.notEqual(result.status, 0)
    for (const expected of [
      'videoId=video-target',
      'condition=conflict_weak',
      '允许类别=[anime]',
      '中性候选过滤=启用',
      '排除非中性候选 2 张',
      '没有排除自身和非中性文案后的候选',
    ]) {
      assert.equal(result.stderr.includes(expected), true, `stderr 缺少：${expected}`)
    }
    const after = await readVideoFiles(fixture.directory, specs)
    for (const spec of specs) {
      assert.equal(after.get(spec.videoId).raw, before.get(spec.videoId).raw)
    }
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('topic_* 选卡不启用 conflict 中性过滤，仍可选中真实卡片', async () => {
  const specs = [
    { videoId: 'video-target', category: 'game', title: '目标卡片游类第01号' },
    {
      videoId: 'video-topic-card',
      category: 'anime',
      title: '全网疯传顶级动画卡片',
      alt: '全网疯传顶级动画封面',
    },
  ]
  const themeMap = buildThreeCategoryThemeMap(specs)
  const catalog = buildCatalog(specs)
  exemptUnusedCardConditions(catalog, specs, {
    'video-target': ['topic_weak'],
  })
  const fixture = await createFixture(specs, { catalog, themeMap })
  try {
    const result = runGenerator([
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ])
    assert.equal(result.status, 0, result.stderr)
    const target = JSON.parse(
      await readFile(join(fixture.directory, 'video-target.json'), 'utf8'),
    )
    const alt = target.perturbations.topic_weak.recommendation.cover.alt
    assert.equal(alt, '全网疯传顶级动画封面')
    assert.equal(detectConflictCoverNeutralityIssues(alt).length > 0, true)
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})

test('conflict_* 标题新增非中性表达时生成器报错且不写文件', async () => {
  const specs = [
    { videoId: 'video-target', category: 'game', title: '目标卡片游类第01号' },
    {
      videoId: 'video-weak-neutral',
      category: 'anime',
      title: '中性动画卡片一号',
      alt: '中性动画封面一号',
    },
    {
      videoId: 'video-strong-neutral',
      category: 'movie',
      title: '中性电影卡片四号',
      alt: '中性电影封面四号',
    },
  ]
  const themeMap = buildThreeCategoryThemeMap(specs)
  const catalog = buildCatalog(specs)
  const targetRow = catalog.rows.find((row) => row[0] === 'video-target')
  assert.ok(targetRow)
  targetRow[2] = '目标卡片游类顶级01号'
  exemptUnusedCardConditions(catalog, specs, {
    'video-target': ['conflict_weak', 'conflict_strong'],
  })
  const fixture = await createFixture(specs, { catalog, themeMap })
  try {
    const before = await readVideoFiles(fixture.directory, specs)
    const result = runGenerator([
      fixture.directory,
      '--catalog',
      fixture.catalogFile,
      '--theme-map',
      fixture.mapFile,
    ])
    assert.notEqual(result.status, 0)
    for (const expected of [
      'video-target/conflict_weak 的 title 新增非中性文案',
      '质量排序/超级评价“顶级”',
    ]) {
      assert.equal(result.stderr.includes(expected), true, `stderr 缺少：${expected}`)
    }
    const after = await readVideoFiles(fixture.directory, specs)
    for (const spec of specs) {
      assert.equal(after.get(spec.videoId).raw, before.get(spec.videoId).raw)
    }
  } finally {
    await rm(fixture.root, { recursive: true, force: true })
  }
})
