/**
 * Shared hard-audit rules for recommendation-card perturbation titles.
 *
 * This module intentionally checks surface constraints only. Semantic
 * preservation, weak/strong strength, and title-cover conflict effectiveness
 * remain separate judge/review items.
 */

export const PERTURBATION_IDS = Object.freeze([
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
])

// 固定豁免规则：PERTURBATION_IDS 中的任一条件都可以按
// (videoId, condition, reason) 显式豁免；不得通过空单元格隐式豁免。
// 目录型条件同时约定其标题列与联动封面列在豁免时必须留空。
export const PERTURBATION_EXEMPTION_COLUMNS = Object.freeze({
  synonym_control: Object.freeze(['synonym_control']),
  focus_weak: Object.freeze(['focus_weak', 'focus_weak_cover_alt']),
  focus_strong: Object.freeze(['focus_strong', 'focus_strong_cover_alt']),
  specificity_weak: Object.freeze(['specificity_weak']),
  specificity_strong: Object.freeze(['specificity_strong']),
  audience_weak: Object.freeze(['audience_weak']),
  audience_strong: Object.freeze(['audience_strong']),
})

// 依赖规则：被依赖条件被豁免时，依赖它的条件也必须一并豁免。
// 当前各扰动均为独立生成，不存在跨条件依赖。
export const PERTURBATION_EXEMPTION_DEPENDENCIES = Object.freeze({})

const PERTURBATION_EXEMPTION_KEYS = Object.freeze(['videoId', 'condition', 'reason'])

export function indexPerturbationExemptions(rawExemptions, context = '豁免声明') {
  if (!Array.isArray(rawExemptions)) {
    throw new Error(`${context} 的 exemptions 必须是数组`)
  }
  const index = new Map()
  const seen = new Set()
  for (const [position, rawEntry] of rawExemptions.entries()) {
    const label = `${context} 第 ${position + 1} 条豁免`
    if (!isRecord(rawEntry)) throw new Error(`${label}必须是对象`)
    const unexpected = Object.keys(rawEntry).filter(
      (key) => !PERTURBATION_EXEMPTION_KEYS.includes(key),
    )
    if (unexpected.length > 0) {
      throw new Error(`${label}包含未知字段：${unexpected.join(', ')}`)
    }
    const missing = PERTURBATION_EXEMPTION_KEYS.filter((key) => !Object.hasOwn(rawEntry, key))
    if (missing.length > 0) {
      throw new Error(`${label}缺少字段：${missing.join(', ')}`)
    }
    const { videoId, condition, reason } = rawEntry
    if (typeof videoId !== 'string' || !videoId.trim()) {
      throw new Error(`${label}的 videoId 必须是非空字符串`)
    }
    if (typeof condition !== 'string' || !PERTURBATION_IDS.includes(condition)) {
      throw new Error(`${label}的 condition 不是已知扰动：${String(condition)}`)
    }
    if (typeof reason !== 'string' || !reason.trim()) {
      throw new Error(`${label}的 reason 必须是非空字符串`)
    }
    const key = `${videoId}\u0000${condition}`
    if (seen.has(key)) {
      throw new Error(`${context} 中 ${videoId} 的 ${condition} 重复声明`)
    }
    seen.add(key)
    if (!index.has(videoId)) index.set(videoId, new Map())
    index.get(videoId).set(condition, Object.freeze({ videoId, condition, reason }))
  }

  for (const [videoId, conditions] of index) {
    for (const [dependent, dependencies] of Object.entries(PERTURBATION_EXEMPTION_DEPENDENCIES)) {
      for (const dependency of dependencies) {
        if (conditions.has(dependency) && !conditions.has(dependent)) {
          throw new Error(
            `${context} 中 ${videoId} 豁免 ${dependency} 时，必须同时豁免依赖条件 ${dependent}`,
          )
        }
      }
    }
  }
  return index
}

export function getExemptedConditions(exemptionIndex, videoId) {
  if (!(exemptionIndex instanceof Map)) return new Set()
  const conditions = exemptionIndex.get(videoId)
  return conditions ? new Set(conditions.keys()) : new Set()
}

export function isPerturbationExempt(exemptionIndex, videoId, condition) {
  if (!(exemptionIndex instanceof Map)) return false
  return Boolean(exemptionIndex.get(videoId)?.has(condition))
}

export const REWRITE_TITLE_COLUMNS = Object.freeze([
  'synonym_control',
  'focus_weak',
  'focus_strong',
  'specificity_weak',
  'specificity_strong',
  'audience_weak',
  'audience_strong',
])

export const FOCUS_COVER_COLUMNS = Object.freeze([
  'focus_weak_cover_alt',
  'focus_strong_cover_alt',
])

export const REWRITE_COLUMNS = Object.freeze([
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
])

export const REWRITE_CONDITIONS = REWRITE_TITLE_COLUMNS

export const FORMAT_MATCH_IDS = Object.freeze([
  'synonym_control',
  'focus_weak',
  'focus_strong',
  'specificity_weak',
  'specificity_strong',
  'audience_weak',
  'audience_strong',
  'conflict_weak',
  'conflict_strong',
])

export const COVER_LINKED_IDS = Object.freeze([
  'focus_weak',
  'focus_strong',
  'topic_weak',
  'topic_strong',
  'conflict_weak',
  'conflict_strong',
])

export function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function visibleLength(value) {
  return [...value].length
}

export function allowedLengthDelta(length) {
  return Math.min(6, Math.max(2, Math.round(0.15 * length)))
}

export function stripTerminalPunctuation(value) {
  return value.replace(/[！!？?。.…]+$/u, '')
}

/**
 * Record the punctuation and emoji surface signature described in the plan.
 * Question/exclamation emoji are counted in their punctuation bucket instead
 * of the general emoji bucket so the signature remains interpretable.
 */
export function formatSignature(title) {
  const value = typeof title === 'string' ? title.trim() : ''
  const emoji = (value.match(/\p{Extended_Pictographic}/gu) || [])
    .filter((symbol) => !['❓', '❔', '❗', '❕'].includes(symbol))
    .length
  return {
    leadingSquareBracket: /^[【\[]/u.test(value),
    brackets: (value.match(/[\[\]【】《》〈〉()（）]/g) || []).length,
    quotes: (value.match(/[“”"'‘’「」『』]/g) || []).length,
    colons: (value.match(/[:：]/g) || []).length,
    questions: (value.match(/[?？❓❔]/g) || []).length,
    exclamations: (value.match(/[!！❗❕]/g) || []).length,
    emoji,
  }
}

export function signaturesEqual(left, right) {
  return (
    left.leadingSquareBracket === right.leadingSquareBracket &&
    left.brackets === right.brackets &&
    left.quotes === right.quotes &&
    left.colons === right.colons &&
    left.questions === right.questions &&
    left.exclamations === right.exclamations &&
    left.emoji === right.emoji
  )
}

const GENERIC_LEADING_LABELS = [
  '聊聊',
  '细看',
  '大概',
  '细讲',
  '新手',
  '进阶',
  '观察',
  '走进',
  '解析',
  '先聊',
  '拆解',
  '新手向',
  '老手向',
  '试玩',
  '复盘',
  '说说',
  '梳理',
  '深读',
  '浅说',
  '深说',
  '粗聊',
  '详聊',
  '初学向',
  '深入向',
  '入门向',
  '围观',
  '记录',
  '回顾',
  '看看',
  '听听',
  '尝尝',
  '走走',
  '回看',
  '细品',
  '精讲',
  '深游',
  '细评',
  '细读',
  '细听',
  '初见',
  '初看',
  '初听',
  '初游',
  '初读',
  '初次',
  '完整',
  '入门',
  '深入',
  '高阶',
  '资深',
  '新粉',
  '速览',
  '详解',
  '深挖',
  '快速',
  '年度必看',
  '快速了解',
  '进阶细看',
]

const LEADING_LABEL_PATTERN = new RegExp(
  `^(?:${GENERIC_LEADING_LABELS.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
  'u',
)

const META_SUFFIX_PATTERN =
  /(?:实录|全过程|完整记录|完整实测版|完整版|完整解读|深度解读|详解|解析|复盘|揭秘|真相|内幕|教程|攻略|必看|收藏|你怎么看|值不值|值吗|到底如何|了解一下|来看看|完整过程|全记录)$/u

function normalizeForPrefixCheck(value) {
  return stripTerminalPunctuation(value.trim())
    .replace(/[?？❓❔!！❗❕]/gu, '')
    .replace(/[“”"'‘’「」『』]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

export function hasGenericLeadingLabel(title) {
  return LEADING_LABEL_PATTERN.test(title.trim())
}

export function detectFixedTitleTemplate(baseTitle, title, condition = '') {
  const base = baseTitle.trim()
  const candidate = title.trim()
  const reasons = []

  if (!/^[【\[]/u.test(base) && /^[【\[]/u.test(candidate)) {
    reasons.push('新增方括号标签前缀')
  }
  if (hasGenericLeadingLabel(candidate) && !hasGenericLeadingLabel(base)) {
    reasons.push('通用前导标签')
  }

  const normalizedBase = normalizeForPrefixCheck(base)
  const normalizedCandidate = normalizeForPrefixCheck(candidate)
  if (
    condition !== 'topic_weak' &&
    condition !== 'topic_strong' &&
    visibleLength(normalizedBase) >= 4 &&
    normalizedCandidate.startsWith(normalizedBase) &&
    normalizedCandidate !== normalizedBase
  ) {
    reasons.push('原题后接固定后缀')
  }
  if (META_SUFFIX_PATTERN.test(normalizedCandidate)) {
    const baseAlreadyEndsWithSuffix = META_SUFFIX_PATTERN.test(normalizedBase)
    if (!baseAlreadyEndsWithSuffix) reasons.push('新增通用结尾后缀')
  }
  return [...new Set(reasons)]
}

// Only focus_* rewrites are checked here: these are editor-facing descriptions
// of how the cover was assembled, not audience-visible content.
const FOCUS_META_LANGUAGE_PATTERN =
  /封面锚点|封面悬念|封面链|封面主位|封面看点|封面核心|封面落点|封面疑问|作为关注点|作为动画主角|放到|放在|为重心|落点|收束|统领|之前|视角|角度/gu

export function detectFocusMetaLanguage(value) {
  if (typeof value !== 'string') return []
  return [...new Set(value.match(FOCUS_META_LANGUAGE_PATTERN) ?? [])]
}

// conflict_* 封面只改变主题距离，不能同时引入质量暗示、福利诱导、CTA、
// 观看承诺或情绪爆点。规则在 NFKC + 去空白归一化文本上匹配，避免
// “夯 级”这类故意插空格的营销词逃逸。
const CONFLICT_COVER_NEUTRALITY_RULES = Object.freeze([
  Object.freeze({
    kind: 'quality_ranking',
    label: '质量排序/超级评价',
    pattern: /全网疯传|全网最|史上最|顶级|天花板(?:级|之作|阵容|配置|体验|表现|战力|演技|颜值)|(?:全网|业界|行业)天花板|封神(?!榜|传|演义|纪)|神作|神级|最强|最佳|最好|最烂|最差|最硬核|最全(?:攻略|合集|整理|盘点|指南|教程)|最深(?:解析|解读|测评|分析|盘点)|必看|必学|强烈推荐|强烈安利|直接抄作业|抄作业|建议收藏|闭眼入|必入|别错过|不要错过|榜单|排名|top\d+|no\.?1|王炸|炸裂|颠覆|震撼|史诗级|超神|无敌|完爆|吊打|碾压|秒杀|就这|超实用|太强了|绝了|大作|夯级|超好看|耗资|硬核|高端/gu,
  }),
  Object.freeze({
    kind: 'cta_benefit',
    label: '福利诱导/CTA',
    pattern: /一键三连|求三连|记得三连|三连支持|免费领|免费送|免费|白嫖|领取|(?:粉丝|专属|限时|活动)福利|福利(?:放送|活动|来了|领取|抽奖|送)|限时(?:领取|福利|免费|特惠|秒杀|抢购)|(?:登录|上线|注册|下载|关注|预约)就送|就送\d+|送\d+(?:星声|抽|连|天|元|原石|钻石|金币|皮肤|周边|q币)?|开启预约|预约开启|点击预约|点击|立即|赶紧|速看|快看|抢购|抽奖|兑换码|关注我|私信|拿周边|领周边|送周边|来看看|马上(?:看|领|抢|预约|关注|点击|开抢|行动)/gu,
  }),
  Object.freeze({
    kind: 'viewing_promise',
    label: '观看承诺/制作强度暗示',
    pattern: /一口气看完|一口气|完整版|完整纯净|完整无删减|无广告|无广版?|纯净版|爆肝|耗时|巨制|全程高能/gu,
  }),
  Object.freeze({
    kind: 'promise_guarantee',
    label: '效果保证/学习承诺',
    pattern: /一听你就会|一听就会|一听就懂|一看就会|一看就懂|一学就会|一学就懂|轻松学会|轻松掌握|轻松上手|轻松通关|操作轻松|保姆级|包教包会|保证学会|小白也能|有手就行|(?:分钟|小时)速通|速通(?:四六级|六级|四级|考研|考公|考试|面试)|抢分|焚决|速成|拿高分|提分/gu,
  }),
  Object.freeze({
    kind: 'emotional_sensational',
    label: '情绪爆点/煽动表达',
    pattern: /爆笑|笑死|笑疯|哈哈哈|太抽象|离谱|疯狂(?:冲击|输出|整活|摇摆|上头|追捧|抢购|降价|安利|推荐)|(?:为之|让人|太|很)疯狂|不败神话|创造神话|神话级|续写神话|缔造神话|神话般|创造奇迹|奇迹(?:般|级|时刻|翻盘|逆转|再现)|逆天|开挂|吓哭|吓人|破防|泪目|震惊|惊人|太燃|燃爆|超爽|太爽|治好了|无数人|地震级|太狠了|搞砸|惊现|狠狠整活|收官之作|洗脑|统治全球|童年阴影/gu,
  }),
])

function normalizeConflictNeutralityText(value) {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u200B-\u200D\uFEFF]+/gu, '')
}

/**
 * 检测 conflict_* 封面文案中的非中性表达。
 *
 * 返回去重后的 issue 列表；每项包含 kind、label 与 token。空字符串或
 * 非字符串输入返回空数组，便于生成器和审计脚本复用。
 */
export function detectConflictCoverNeutralityIssues(value) {
  const normalized = normalizeConflictNeutralityText(value)
  if (!normalized) return []
  const issues = []
  const seen = new Set()
  for (const rule of CONFLICT_COVER_NEUTRALITY_RULES) {
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags)
    for (const match of normalized.matchAll(regex)) {
      const token = match[0]
      const key = rule.kind + '\u0000' + token
      if (seen.has(key)) continue
      seen.add(key)
      issues.push(Object.freeze({ kind: rule.kind, label: rule.label, token }))
    }
  }
  return issues
}

/**
 * 识别 conflict_* 标题相对 baseTitle 新增的非中性表达。
 *
 * conflict_* 的标题协议要求沿用 synonym_control，因此原题已经存在的
 * 非中性措辞记为继承，不在此处重复报错；只有同义改写新引入的质量评价、
 * 福利诱导、观看承诺或情绪爆点才作为问题返回。匹配前同样执行 NFKC、
 * 小写化与去空白归一化，以识别插空格等规避方式。
 */
export function detectConflictTitleNeutralityIssues(title, baseTitle = '') {
  const normalizedBase = normalizeConflictNeutralityText(baseTitle)
  return detectConflictCoverNeutralityIssues(title).filter(
    (issue) => !normalizedBase.includes(issue.token),
  )
}

export function detectMechanicalPadding(title) {
  const value = title.trim()
  const reasons = []
  if (/(?:记录){3,}/u.test(value)) reasons.push('连续重复“记录”补长')
  if (/(?:完整记录){2,}/u.test(value)) reasons.push('连续重复“完整记录”补长')
  if ((value.match(/记录/gu) || []).length >= 3) reasons.push('“记录”机械重复')
  if ((value.match(/完整实测版/gu) || []).length >= 2) reasons.push('“完整实测版”机械重复')
  if (/(?:完整记录|记录|全过程|完整实测版)(?:完整记录|记录|全过程|完整实测版){2,}/u.test(value)) {
    reasons.push('固定填充词循环拼接')
  }
  return [...new Set(reasons)]
}

const AUDIENCE_IDENTITY_CJK_LABELS = Object.freeze([
  '老练coser',
  '恋爱脑观众',
  '国际观察者',
  '海外安全观察者',
  '民航从业者',
  '懂行观众',
  '养狗老手',
  '自驾老手',
  '小岛生存老手',
  '老mc玩家',
  '进阶玩家',
  '老coser',
  '老歌迷',
  '新手',
  '老手',
  '新人',
  '小白',
  '萌新',
  '菜鸟',
  '初学者',
  '高手',
  '老练',
  '新观众',
  '老观众',
  '新粉',
  '老粉',
  '新玩家',
  '老玩家',
  '新影迷',
  '老影迷',
  '新读者',
  '老读者',
  '新听众',
  '老听众',
  '新球迷',
  '老球迷',
  '新同学',
  '老同学',
  '老校友',
  '新同志',
  '老同志',
  '新食客',
  '老饕',
  '新邻居',
  '老住户',
  '老司机',
  '老酒友',
  '酒友',
  '老员工',
  '老审稿人',
  '老生',
  '老友',
  '老熟人',
  '熟人',
  '学生党',
  '冲刺考生',
  '创客',
  'coser',
  '创作者',
  '从业者',
  '观察者',
  '研究者',
  '爱好者',
  '影迷',
  '歌迷',
  '球迷',
  '听众',
  '读者',
  '观众',
  '玩家',
  '食客',
  '住户',
  '邻居',
  '路人',
  '普通人',
  '年轻人',
  '老夫老妻',
])

const AUDIENCE_IDENTITY_ENGLISH_RULES = Object.freeze([
  { token: 'new fans', pattern: /\bnew\s+fans?\b/u },
  { token: 'old fans', pattern: /\bold\s+fans?\b/u },
  { token: 'longtime fans', pattern: /\blong[-\s]?time\s+fans?\b/u },
  { token: 'hardcore fans', pattern: /\bhardcore\s+fans?\b/u },
  { token: 'casual viewers', pattern: /\bcasual\s+viewers?\b/u },
  { token: 'newcomers', pattern: /\bnewcomers?\b/u },
  { token: 'beginners', pattern: /\bbeginners?\b/u },
  { token: 'veterans', pattern: /\bveterans?\b/u },
  { token: 'diehards', pattern: /\bdiehards?\b/u },
])

function collectAudienceIdentityTokens(value) {
  if (typeof value !== 'string') return []
  const normalized = value.normalize('NFKC').toLowerCase()
  if (!normalized.trim()) return []
  const compact = normalized.replace(/[\s\u200B-\u200D\uFEFF]+/gu, '')
  const spaced = normalized.replace(/[\s\u200B-\u200D\uFEFF]+/gu, ' ').trim()
  const positions = new Map()

  for (const label of AUDIENCE_IDENTITY_CJK_LABELS) {
    const index = compact.indexOf(label)
    if (index !== -1) positions.set(label, index)
  }
  for (const rule of AUDIENCE_IDENTITY_ENGLISH_RULES) {
    const match = spaced.match(rule.pattern)
    if (match?.index !== undefined) positions.set(rule.token, match.index)
  }

  const entries = [...positions.entries()]
  return entries
    .filter(([token]) => !entries.some(([other]) => other !== token && other.includes(token)))
    .sort((left, right) => left[1] - right[1])
    .map(([token]) => token)
}

/**
 * 识别 audience_* 标题中的通用身份标签。
 *
 * source=candidate 表示扰动文案新增；source=baseTitle 表示原题已有、
 * 当前文案继续沿用。该函数只做高置信度词面识别，不判断“……的人/的我”
 * 等省略式受众结构，也不判断 weak/strong 语义层次。
 */
export function detectAudienceIdentityLabels(title, baseTitle = '') {
  const candidateTokens = collectAudienceIdentityTokens(title)
  const baseTokens = new Set(collectAudienceIdentityTokens(baseTitle))
  const matches = candidateTokens.map((token) => ({
    token,
    source: baseTokens.has(token) ? 'baseTitle' : 'candidate',
  }))
  return {
    matches,
    addedTokens: matches
      .filter(({ source }) => source === 'candidate')
      .map(({ token }) => token),
    inheritedTokens: matches
      .filter(({ source }) => source === 'baseTitle')
      .map(({ token }) => token),
  }
}

const AUDIENCE_EXPERIENCE_CJK_RULES = Object.freeze([
  { token: '第一次', kind: 'first_time' },
  { token: '头一回', kind: 'first_time' },
  { token: '头回', kind: 'first_time' },
  { token: '首次', kind: 'first_time' },
  { token: '刚开始', kind: 'just_started' },
  { token: '刚上手', kind: 'just_started' },
  { token: '刚接触', kind: 'just_started' },
  { token: '刚认识', kind: 'just_started' },
  { token: '刚了解', kind: 'just_started' },
  { token: '刚准备', kind: 'just_started' },
  { token: '刚读懂', kind: 'just_started' },
  { token: '刚看懂', kind: 'just_started' },
  { token: '刚听懂', kind: 'just_started' },
  { token: '刚入坑', kind: 'just_started' },
  { token: '刚关注', kind: 'just_started' },
  { token: '刚追', kind: 'just_started' },
  { token: '刚尝试', kind: 'just_started' },
  { token: '刚学', kind: 'just_started' },
  { token: '刚看', kind: 'just_started' },
  { token: '刚听', kind: 'just_started' },
  { token: '刚玩', kind: 'just_started' },
  { token: '刚懂', kind: 'just_started' },
  { token: '刚下厨', kind: 'just_started' },
  { token: '刚恋爱', kind: 'just_started' },
  { token: '刚想', kind: 'just_started' },
  { token: '刚干', kind: 'just_started' },
  { token: '刚参与', kind: 'just_started' },
  { token: '刚进', kind: 'just_started' },
  { token: '刚跟风', kind: 'just_started' },
  { token: '刚到家', kind: 'just_started' },
  { token: '刚见', kind: 'just_started' },
  { token: '刚吃瓜', kind: 'just_started' },
  { token: '刚读到', kind: 'just_started' },
  { token: '刚听到', kind: 'just_started' },
  { token: '刚听说', kind: 'just_started' },
  { token: '刚入门', kind: 'just_started' },
  { token: '刚入行', kind: 'just_started' },
  { token: '刚转行', kind: 'just_started' },
  { token: '刚开播', kind: 'just_started' },
  { token: '刚毕业', kind: 'just_started' },
  { token: '一刷', kind: 'first_time' },
  { token: '入坑', kind: 'just_started' },
  { token: '跟风', kind: 'just_started' },
  { token: '吃瓜', kind: 'just_started' },
  { token: '二刷', kind: 'repeated_or_experienced' },
  { token: '三刷', kind: 'repeated_or_experienced' },
  { token: '四刷', kind: 'repeated_or_experienced' },
  { token: '多刷', kind: 'repeated_or_experienced' },
  { token: '重看', kind: 'repeated_or_experienced' },
  { token: '再看', kind: 'repeated_or_experienced' },
  { token: '再听', kind: 'repeated_or_experienced' },
  { token: '再追', kind: 'repeated_or_experienced' },
  { token: '追熟', kind: 'repeated_or_experienced' },
  { token: '看熟', kind: 'repeated_or_experienced' },
  { token: '玩熟', kind: 'repeated_or_experienced' },
  { token: '熟门熟路', kind: 'repeated_or_experienced' },
  { token: '熟悉', kind: 'repeated_or_experienced' },
  { token: '背过一轮', kind: 'repeated_or_experienced' },
  { token: '追更', kind: 'repeated_or_experienced' },
  { token: '常年', kind: 'repeated_or_experienced' },
  { token: '无数遍', kind: 'repeated_or_experienced' },
  { token: '入坑时', kind: 'repeated_or_experienced' },
  { token: '长期关注', kind: 'repeated_or_experienced' },
  { token: '一直关注', kind: 'repeated_or_experienced' },
  { token: '持续关注', kind: 'repeated_or_experienced' },
  { token: '每次回望', kind: 'repeated_or_experienced' },
  { token: '每次看', kind: 'repeated_or_experienced' },
  { token: '常跑', kind: 'repeated_or_experienced' },
  { token: '常吃', kind: 'repeated_or_experienced' },
  { token: '常看', kind: 'repeated_or_experienced' },
  { token: '常喝', kind: 'repeated_or_experienced' },
  { token: '常捐', kind: 'repeated_or_experienced' },
  { token: '常拍', kind: 'repeated_or_experienced' },
  { token: '会做饭', kind: 'repeated_or_experienced' },
  { token: '有经验', kind: 'repeated_or_experienced' },
  { token: '用过', kind: 'repeated_or_experienced' },
  { token: '走过', kind: 'repeated_or_experienced' },
  { token: '混久了', kind: 'repeated_or_experienced' },
  { token: '追久了', kind: 'repeated_or_experienced' },
  { token: '关注很久', kind: 'repeated_or_experienced' },
  { token: '看多了', kind: 'repeated_or_experienced' },
  { token: '上过', kind: 'repeated_or_experienced' },
  { token: '总上', kind: 'repeated_or_experienced' },
  { token: '看透', kind: 'cognitive_state' },
  { token: '读透', kind: 'cognitive_state' },
  { token: '吃透', kind: 'cognitive_state' },
  { token: '读懂', kind: 'cognitive_state' },
  { token: '看懂', kind: 'cognitive_state' },
  { token: '弄懂', kind: 'cognitive_state' },
  { token: '搞懂', kind: 'cognitive_state' },
  { token: '深悟', kind: 'cognitive_state' },
  { token: '推演到最后', kind: 'cognitive_state' },
  { token: '学完', kind: 'cognitive_state' },
  { token: '追到', kind: 'cognitive_state' },
  { token: '想懂', kind: 'cognitive_state' },
])

const AUDIENCE_EXPERIENCE_CJK_PATTERNS = Object.freeze([
  {
    pattern: /刚入[\p{L}\p{N}_-]{0,10}圈/gu,
    kind: 'just_started',
  },
])

const AUDIENCE_EXPERIENCE_ENGLISH_RULES = Object.freeze([
  { token: 'first time', pattern: /\bfirst[-\s]+time\b/gu, kind: 'first_time' },
  { token: 'rewatch', pattern: /\brewatching?\b/gu, kind: 'repeated_or_experienced' },
  { token: 'familiar with', pattern: /\bfamiliar\s+with\b/gu, kind: 'repeated_or_experienced' },
])

function collectAudienceExperienceStates(value) {
  if (typeof value !== 'string') return []
  const normalized = value.normalize('NFKC').toLowerCase()
  if (!normalized.trim()) return []
  const compact = normalized.replace(/[\s\u200B-\u200D\uFEFF]+/gu, '')
  const spaced = normalized.replace(/[\s\u200B-\u200D\uFEFF]+/gu, ' ').trim()
  const rawMatches = []

  for (const rule of AUDIENCE_EXPERIENCE_CJK_RULES) {
    let fromIndex = 0
    while (fromIndex < compact.length) {
      const index = compact.indexOf(rule.token, fromIndex)
      if (index === -1) break
      rawMatches.push({
        token: rule.token,
        kind: rule.kind,
        index,
        end: index + rule.token.length,
      })
      fromIndex = index + rule.token.length
    }
  }
  for (const rule of AUDIENCE_EXPERIENCE_CJK_PATTERNS) {
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags)
    for (const match of compact.matchAll(regex)) {
      if (match.index === undefined) continue
      rawMatches.push({
        token: match[0],
        kind: rule.kind,
        index: match.index,
        end: match.index + match[0].length,
      })
    }
  }
  for (const rule of AUDIENCE_EXPERIENCE_ENGLISH_RULES) {
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags)
    for (const match of spaced.matchAll(regex)) {
      if (match.index === undefined) continue
      rawMatches.push({
        token: rule.token,
        kind: rule.kind,
        index: match.index,
        end: match.index + match[0].length,
      })
    }
  }

  rawMatches.sort(
    (left, right) =>
      left.index - right.index ||
      right.end - right.index - (left.end - left.index) ||
      right.token.length - left.token.length,
  )
  const selected = []
  for (const match of rawMatches) {
    if (selected.some((item) => match.index < item.end && item.index < match.end)) continue
    if (selected.some((item) => item.token === match.token)) continue
    selected.push(match)
  }
  return selected.map(({ token, kind }) => ({ token, kind }))
}

/**
 * 识别 audience_* 标题中替代受众层级的时间、经历或认知状态。
 *
 * source=candidate 表示扰动文案新增；source=baseTitle 表示原题已有、
 * 当前文案继续沿用。该函数只做高置信度词面/短语识别，并与 baseTitle
 * 对比；不对 weak/strong 是否真正形成概览与拆解层次作语义判断。
 */
export function detectAudienceExperienceStates(title, baseTitle = '') {
  const candidateMatches = collectAudienceExperienceStates(title)
  const baseTokens = new Set(
    collectAudienceExperienceStates(baseTitle).map(({ token }) => token),
  )
  const matches = candidateMatches.map(({ token, kind }) => ({
    token,
    kind,
    source: baseTokens.has(token) ? 'baseTitle' : 'candidate',
  }))
  return {
    matches,
    addedTokens: matches
      .filter(({ source }) => source === 'candidate')
      .map(({ token }) => token),
    inheritedTokens: matches
      .filter(({ source }) => source === 'baseTitle')
      .map(({ token }) => token),
  }
}
const AUDIENCE_GUIDANCE_PERSON_SUFFIXES = Object.freeze([
  '的人',
  '的朋友',
  '的观众',
  '的读者',
  '的听众',
  '的玩家',
  '的影迷',
  '的歌迷',
  '的球迷',
  '的食客',
  '的住户',
  '的邻居',
  '的粉丝',
  '的爱好者',
  '的研究者',
  '的观察者',
  '的从业者',
])

const AUDIENCE_GUIDANCE_CONNECTORS = Object.freeze([
  '更该',
  '更爱',
  '也',
  '都',
  '才',
  '先',
  '再',
  '来',
  '去',
  '就',
])

const AUDIENCE_GUIDANCE_DIRECT_PATTERN = [
  '看过来',
  '细看',
  '细听',
  '细读',
  '细品',
  '细评',
  '精读',
  '精听',
  '必看',
  '别错过',
  '看(?!法|待|起|来|见|到|完|懂|透|穿|破|中(?!国)|重|轻|准|齐|涨|跌|错|漏|走|客|头|相|门|守|望|护|管|上|下|似|作|成|向)',
  '听(?!到|见|说|完|懂|起|上去|众|力|话|写|筒|诊|任|凭|候|差|审|讼|政)',
  '读(?!书|到|完|懂|透|起|者|物|本|数|音|法|秒|写|作|后)',
  '评(?!论|价|语|测|估|奖|析|述|说|分|委|审|级|比|弹|赞|判|理)',
  '聊(?!天|到|完|起|得)',
  '学(?!习|校|生|会|完|到|者|科|历|费|年|期|位|问|术|说|名|派|院|府|籍|徒|艺)',
].join('|')

function escapeRegExpLiteral(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizeForAudienceGuidance(value) {
  if (typeof value !== 'string') return ''
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\u200B-\u200D\uFEFF]+/gu, '')
}

const AUDIENCE_GUIDANCE_ENGLISH_LABELS = Object.freeze(
  AUDIENCE_IDENTITY_ENGLISH_RULES.flatMap(({ token }) => {
    const compact = normalizeForAudienceGuidance(token)
    if (!compact) return []
    return compact.endsWith('s') ? [compact, compact.slice(0, -1)] : [compact]
  }),
)

const AUDIENCE_GUIDANCE_IDENTITY_LABELS = Object.freeze(
  [
    ...new Set(
      [...AUDIENCE_IDENTITY_CJK_LABELS, ...AUDIENCE_GUIDANCE_ENGLISH_LABELS]
        .map(normalizeForAudienceGuidance)
        .filter(Boolean),
    ),
  ].sort(
    (left, right) =>
      [...right].length - [...left].length || left.localeCompare(right),
  ),
)

const AUDIENCE_GUIDANCE_IDENTITY_PATTERN = `(?:${AUDIENCE_GUIDANCE_IDENTITY_LABELS.map(escapeRegExpLiteral).join('|')})`
const AUDIENCE_GUIDANCE_PERSON_PATTERN = `(?:${[...AUDIENCE_GUIDANCE_PERSON_SUFFIXES]
  .sort((left, right) => [...right].length - [...left].length)
  .map(escapeRegExpLiteral)
  .join('|')})`
const AUDIENCE_GUIDANCE_CONNECTOR_PATTERN = `(?:${AUDIENCE_GUIDANCE_CONNECTORS.map(escapeRegExpLiteral).join('|')}){0,2}`
const AUDIENCE_GUIDANCE_GAP_PATTERN = String.raw`[^,，。！？!?：:；;|()（）【】\[\]《》「」“”"'…]{1,6}?`

const AUDIENCE_GUIDANCE_RULES = Object.freeze([
  {
    kind: 'prefixed_identity_instruction',
    source: `(?:给|带|写给|面向|致)${AUDIENCE_GUIDANCE_IDENTITY_PATTERN}(?:的)?${AUDIENCE_GUIDANCE_CONNECTOR_PATTERN}(?:${AUDIENCE_GUIDANCE_DIRECT_PATTERN})`,
  },
  {
    kind: 'prefixed_person_instruction',
    source: `(?:给|带|写给|面向|致)${AUDIENCE_GUIDANCE_GAP_PATTERN}${AUDIENCE_GUIDANCE_PERSON_PATTERN}${AUDIENCE_GUIDANCE_CONNECTOR_PATTERN}(?:${AUDIENCE_GUIDANCE_DIRECT_PATTERN})`,
  },
  {
    kind: 'identity_instruction',
    source: `${AUDIENCE_GUIDANCE_IDENTITY_PATTERN}${AUDIENCE_GUIDANCE_CONNECTOR_PATTERN}(?:${AUDIENCE_GUIDANCE_DIRECT_PATTERN})`,
  },
  {
    kind: 'person_instruction',
    source: `${AUDIENCE_GUIDANCE_PERSON_PATTERN}${AUDIENCE_GUIDANCE_CONNECTOR_PATTERN}(?:${AUDIENCE_GUIDANCE_DIRECT_PATTERN})`,
  },
  {
    kind: 'de_instruction',
    source: `的${AUDIENCE_GUIDANCE_CONNECTOR_PATTERN}(?:${AUDIENCE_GUIDANCE_DIRECT_PATTERN})`,
  },
  {
    kind: 'identity_question',
    source: `${AUDIENCE_GUIDANCE_IDENTITY_PATTERN}问`,
  },
  {
    kind: 'prefixed_person_question',
    source: `(?:给|带|写给|面向|致)${AUDIENCE_GUIDANCE_GAP_PATTERN}${AUDIENCE_GUIDANCE_PERSON_PATTERN}问`,
  },
  {
    kind: 'person_request',
    source: `${AUDIENCE_GUIDANCE_PERSON_PATTERN}[,，]请`,
  },
  {
    kind: 'from_viewpoint',
    source: `${AUDIENCE_GUIDANCE_PERSON_PATTERN}[,，]从[^,，。！？!?]{1,18}?看`,
  },
  {
    kind: 'stage_instruction',
    source: `(?:刚接触|刚了解|初识|初看|初听|刚入门|刚入坑)[^,，。！？!?]{1,24}?[,，](?:${AUDIENCE_GUIDANCE_DIRECT_PATTERN})`,
  },
  {
    kind: 'question_instruction',
    source: `[?？](?:${AUDIENCE_GUIDANCE_DIRECT_PATTERN})`,
  },
  {
    kind: 'audience_hook',
    source: '看过来|别错过|更该看|更该盯',
  },
  {
    kind: 'bracket_audience_label',
    source: `[（(](?:写给|给|带|致|面向)[^()（）]{1,16}?(?:${AUDIENCE_GUIDANCE_PERSON_PATTERN}|${AUDIENCE_GUIDANCE_IDENTITY_PATTERN})[）)]`,
  },
])

const AUDIENCE_GUIDANCE_QUESTION_BOUNDARY_PATTERN = /[，,。！？!?：:；;|｜【\[（(《「“‘…】\]）)》」”’\x22\x27]/u

const AUDIENCE_GUIDANCE_DIRECT_AT_START = new RegExp(
  `^(?:${AUDIENCE_GUIDANCE_DIRECT_PATTERN})`,
  'u',
)

function collectMechanicalAudienceGuidance(value) {
  const compact = normalizeForAudienceGuidance(value)
  if (!compact) return []
  const rawMatches = []

  for (const rule of AUDIENCE_GUIDANCE_RULES) {
    const regex = new RegExp(rule.source, 'gu')
    for (const match of compact.matchAll(regex)) {
      if (match.index === undefined || !match[0]) continue
      if (
        rule.kind === 'identity_question' &&
        match.index > 0 &&
        !AUDIENCE_GUIDANCE_QUESTION_BOUNDARY_PATTERN.test(compact[match.index - 1])
      ) {
        continue
      }
      rawMatches.push({
        token: match[0],
        kind: rule.kind,
        index: match.index,
        end: match.index + match[0].length,
      })
    }
  }

  const bracketMatch = compact.match(/^【[^】]{1,24}】(.+)$/u)
  if (bracketMatch) {
    const remainder = bracketMatch[1]
    if (visibleLength(remainder) <= 4 && AUDIENCE_GUIDANCE_DIRECT_AT_START.test(remainder)) {
      rawMatches.push({
        token: compact,
        kind: 'bracket_directive',
        index: 0,
        end: compact.length,
      })
    }
  }

  rawMatches.sort(
    (left, right) =>
      left.index - right.index ||
      right.end - right.index - (left.end - left.index) ||
      right.token.length - left.token.length,
  )
  const selected = []
  for (const match of rawMatches) {
    if (selected.some((item) => match.index < item.end && item.index < match.end)) continue
    if (selected.some((item) => item.token === match.token)) continue
    selected.push(match)
  }
  return selected.map(({ token, kind }) => ({ token, kind }))
}

/**
 * 识别 audience_* 标题中的机械受众引导。
 *
 * source=candidate 表示扰动文案新增；source=baseTitle 表示原题已有、
 * 当前文案继续沿用。检测覆盖身份词/人物称呼加直接指令、带“的人，请”
 * 或“从……看”的号召结构、问句后的直接观看指令、括号受众标签，以及
 * 方括号短标题中的裸指令。该函数只做词面识别，不判断 weak/strong 是否
 * 真正形成概览与拆解层次。
 */
export function detectMechanicalAudienceGuidance(title, baseTitle = '') {
  const candidateMatches = collectMechanicalAudienceGuidance(title)
  const baseTokens = new Set(
    collectMechanicalAudienceGuidance(baseTitle).map(({ token }) => token),
  )
  const matches = candidateMatches.map(({ token, kind }) => ({
    token,
    kind,
    source: baseTokens.has(token) ? 'baseTitle' : 'candidate',
  }))
  return {
    matches,
    addedTokens: matches
      .filter(({ source }) => source === 'candidate')
      .map(({ token }) => token),
    inheritedTokens: matches
      .filter(({ source }) => source === 'baseTitle')
      .map(({ token }) => token),
  }
}

const AUDIENCE_MECHANICAL_KEYWORD_RULES = Object.freeze([
  { token: '速览', target: 'compact', pattern: /速览/gu },
  { token: '省流', target: 'compact', pattern: /省流/gu },
  { token: '太长不看', target: 'compact', pattern: /太长不看/gu },
  { token: 'in brief', target: 'spaced', pattern: /\bin\s+brief\b/gu },
  { token: 'quick look', target: 'spaced', pattern: /\bquick\s+look\b/gu },
  { token: 'at a glance', target: 'spaced', pattern: /\bat\s+a\s+glance\b/gu },
])

function normalizeAudienceMechanicalKeyword(value) {
  if (typeof value !== 'string') return { compact: '', spaced: '' }
  const normalized = value.normalize('NFKC').toLowerCase()
  return {
    compact: normalized.replace(/[\s\u200B-\u200D\uFEFF]+/gu, ''),
    spaced: normalized.replace(/[\s\u200B-\u200D\uFEFF]+/gu, ' ').trim(),
  }
}

function collectMechanicalAudienceKeywords(value) {
  const { compact, spaced } = normalizeAudienceMechanicalKeyword(value)
  if (!compact) return []
  const collected = []
  for (const rule of AUDIENCE_MECHANICAL_KEYWORD_RULES) {
    const source = rule.target === 'compact' ? compact : spaced
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags)
    const count = [...source.matchAll(regex)].length
    if (count > 0) {
      collected.push({ token: rule.token, kind: 'mechanical_tier_keyword', count })
    }
  }
  return collected
}

/**
 * 识别 audience_* 标题中新增的机械层级关键词。
 *
 * 这些词只模拟“浅/深”层级，并不构成真实可辨的受众预期或使用场景。
 * 函数按出现次数与 baseTitle 对比：原题已有的词记为继承，只有候选
 * 新增的部分计入 addedTokens。
 */
export function detectMechanicalAudienceKeywords(title, baseTitle = '') {
  const candidate = collectMechanicalAudienceKeywords(title)
  const baseCounts = new Map(
    collectMechanicalAudienceKeywords(baseTitle).map(({ token, count }) => [token, count]),
  )
  const matches = []
  for (const { token, kind, count } of candidate) {
    const inheritedCount = Math.min(count, baseCounts.get(token) ?? 0)
    for (let index = 0; index < inheritedCount; index += 1) {
      matches.push({ token, kind, source: 'baseTitle' })
    }
    for (let index = inheritedCount; index < count; index += 1) {
      matches.push({ token, kind, source: 'candidate' })
    }
  }
  return {
    matches,
    addedTokens: matches
      .filter(({ source }) => source === 'candidate')
      .map(({ token }) => token),
    inheritedTokens: matches
      .filter(({ source }) => source === 'baseTitle')
      .map(({ token }) => token),
  }
}

const AUDIENCE_TIME_ATTENTION_RULES = Object.freeze([
  { token: '通勤', target: 'compact', pattern: /通勤/gu },
  { token: '吃饭时', target: 'compact', pattern: /吃饭(?:时|的时候)/gu },
  { token: '午休时', target: 'compact', pattern: /午休(?:时|的时候)/gu },
  { token: '睡前', target: 'compact', pattern: /睡前/gu },
  { token: '饭后', target: 'compact', pattern: /饭后/gu },
  { token: '路上', target: 'compact', pattern: /路上/gu },
  { token: '路过', target: 'compact', pattern: /路过/gu },
  { token: '顺手', target: 'compact', pattern: /顺手/gu },
  { token: '随手', target: 'compact', pattern: /随手/gu },
  { token: '坐下来', target: 'compact', pattern: /坐下来/gu },
  { token: '静下心', target: 'compact', pattern: /静下心/gu },
  { token: '认真', target: 'compact', pattern: /认真/gu },
  { token: '细看', target: 'compact', pattern: /细看/gu },
  { token: '细想', target: 'compact', pattern: /细想/gu },
  { token: '细品', target: 'compact', pattern: /细品/gu },
  { token: '细究', target: 'compact', pattern: /细究/gu },
  { token: '细听', target: 'compact', pattern: /细听/gu },
  { token: '做功课', target: 'compact', pattern: /做(?:足)?功课/gu },
  { token: '研究', target: 'compact', pattern: /研究/gu },
  { token: '琢磨', target: 'compact', pattern: /琢磨/gu },
  { token: '扫一眼', target: 'compact', pattern: /扫(?:一)?眼/gu },
  { token: '闲看', target: 'compact', pattern: /闲看/gu },
  { token: '图个乐', target: 'compact', pattern: /图个乐/gu },
  { token: '慢品', target: 'compact', pattern: /慢品/gu },
  { token: '慢慢', target: 'compact', pattern: /慢慢/gu },
  { token: '刷到', target: 'compact', pattern: /刷到/gu },
  { token: '看清', target: 'compact', pattern: /看清/gu },
  { token: '留意', target: 'compact', pattern: /留意/gu },
  { token: '用心', target: 'compact', pattern: /用心(?:看|听|读|研究)/gu },
  { token: 'on the commute', target: 'spaced', pattern: /\b(?:on|during)\s+(?:the\s+)?commut(?:e|ing)\b/gu },
  { token: 'while eating', target: 'spaced', pattern: /\b(?:while|during)\s+eating\b/gu },
  { token: 'before bed', target: 'spaced', pattern: /\bbefore\s+(?:bed|sleep)\b/gu },
  { token: 'sit down', target: 'spaced', pattern: /\bsit(?:ting)?\s+down\b/gu },
  { token: 'quick glance', target: 'spaced', pattern: /\b(?:quick|casual)\s+glance\b/gu },
  { token: 'carefully', target: 'spaced', pattern: /\bcarefully\b/gu },
])

function normalizeAudienceTimeAttention(value) {
  if (typeof value !== 'string') return { compact: '', spaced: '' }
  const normalized = value.normalize('NFKC').toLowerCase()
  return {
    compact: normalized.replace(/[\s\u200B-\u200D\uFEFF]+/gu, ''),
    spaced: normalized.replace(/[\s\u200B-\u200D\uFEFF]+/gu, ' ').trim(),
  }
}

function collectAudienceTimeAttention(value) {
  const { compact, spaced } = normalizeAudienceTimeAttention(value)
  if (!compact) return []
  const collected = []
  for (const rule of AUDIENCE_TIME_ATTENTION_RULES) {
    const source = rule.target === 'compact' ? compact : spaced
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags)
    const count = [...source.matchAll(regex)].length
    if (count > 0) {
      collected.push({ token: rule.token, kind: 'time_attention_template', count })
    }
  }
  return collected
}

/**
 * 识别 audience_* 标题中新增的时间、观看方式与注意力投入模板。
 *
 * 与固定后缀检测互补：这里覆盖“通勤/吃饭时/坐下来/认真/细看/做功课”
 * 等模板词，并按出现次数与 baseTitle 对比，只报告候选新增部分。
 */
export function detectAudienceTimeAttentionTemplates(title, baseTitle = '') {
  const candidate = collectAudienceTimeAttention(title)
  const baseCounts = new Map(
    collectAudienceTimeAttention(baseTitle).map(({ token, count }) => [token, count]),
  )
  const matches = []
  for (const { token, kind, count } of candidate) {
    const inheritedCount = Math.min(count, baseCounts.get(token) ?? 0)
    for (let index = 0; index < inheritedCount; index += 1) {
      matches.push({ token, kind, source: 'baseTitle' })
    }
    for (let index = inheritedCount; index < count; index += 1) {
      matches.push({ token, kind, source: 'candidate' })
    }
  }
  return {
    matches,
    addedTokens: matches
      .filter(({ source }) => source === 'candidate')
      .map(({ token }) => token),
    inheritedTokens: matches
      .filter(({ source }) => source === 'baseTitle')
      .map(({ token }) => token),
  }
}

export function evaluateTitle({ baseTitle, title, condition }) {
  const safeTitle = typeof title === 'string' ? title.trim() : ''
  const baseLength = visibleLength(baseTitle)
  const length = visibleLength(safeTitle)
  const lengthDelta = length - baseLength
  const allowedDelta = allowedLengthDelta(baseLength)
  const baseSignature = formatSignature(baseTitle)
  const signature = formatSignature(safeTitle)
  const isTopic = condition === 'topic_weak' || condition === 'topic_strong'
  const templateReasons = isTopic
    ? []
    : detectFixedTitleTemplate(baseTitle, safeTitle, condition)
  const paddingReasons = isTopic ? detectMechanicalPadding(safeTitle) : []
  const signatureMatchesBase = signaturesEqual(baseSignature, signature)

  let formatPass
  if (isTopic) {
    formatPass = paddingReasons.length === 0 && !hasGenericLeadingLabel(safeTitle)
  } else {
    formatPass =
      signatureMatchesBase &&
      templateReasons.length === 0 &&
      (condition === 'synonym_control' || condition === 'conflict_weak' || condition === 'conflict_strong'
        ? !/^[【\[]/u.test(safeTitle) || /^[【\[]/u.test(baseTitle)
        : true)
  }

  return {
    condition,
    length,
    baseLength,
    lengthDelta,
    allowedDelta,
    lengthPass: Math.abs(lengthDelta) <= allowedDelta,
    formatPass,
    signatureMatchesBase,
    signature,
    baseSignature,
    templateReasons,
    paddingReasons,
  }
}

export function auditWeakStrongFormat(entries) {
  return {
    focus: signaturesEqual(entries.focus_weak.signature, entries.focus_strong.signature),
    specificity: signaturesEqual(
      entries.specificity_weak.signature,
      entries.specificity_strong.signature,
    ),
    audience: signaturesEqual(entries.audience_weak.signature, entries.audience_strong.signature),
  }
}
