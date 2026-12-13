#!/usr/bin/env node
/**
 * Generate the preregistered recommendation-card perturbations for every base
 * video in videos/. Only recommendation.title and recommendation.cover.alt are
 * overridden; all other recommendation fields stay inherited from the base.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const defaultCatalogPath = join(scriptDirectory, 'recommendation-rewrite-catalog.json')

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

const profiles = {
  tech: {
    focusWeak: '上手体验',
    focusStrong: '实测数据',
    detailWeak: '关键参数',
    detailStrong: '参数与实测',
    near: [
      {
        title: '轻薄本续航实测：通勤一天还剩多少电',
        alt: '咖啡店桌面上的一台轻薄本，屏幕显示电量曲线',
      },
      {
        title: '百元机械键盘拆解：轴体和做工到底差在哪',
        alt: '机械键盘键帽与轴体的拆解特写',
      },
      {
        title: '手机摄影对比：白天与夜景样张一次看全',
        alt: '多部手机并排展示白天与夜景照片',
      },
    ],
    far: [
      {
        title: '城市夜骑路线记录：从江边到老街',
        alt: '夜晚骑车穿过江边与老街',
      },
      {
        title: '一锅番茄牛腩的家常做法',
        alt: '砂锅里的番茄牛腩和一碗米饭',
      },
      {
        title: '周末露营装备整理与营地搭建',
        alt: '草地上的帐篷、折叠椅和露营灯',
      },
    ],
  },
  game: {
    focusWeak: '玩法体验',
    focusStrong: '实战复盘',
    detailWeak: '玩法要点',
    detailStrong: '机制与实战',
    near: [
      {
        title: '新手开荒第一天：这张地图最容易被忽略的资源点',
        alt: '游戏角色站在开放世界地图的资源点旁',
      },
      {
        title: '版本更新后，这个角色的配队思路变了',
        alt: '游戏角色与队伍配置界面',
      },
      {
        title: '高难副本实战：一套阵容从翻车到通关',
        alt: '游戏副本战斗与通关结算画面',
      },
    ],
    far: [
      {
        title: '凌晨四点的城市，谁还醒着',
        alt: '凌晨空旷街道与便利店灯光',
      },
      {
        title: '在家复刻街边烤冷面',
        alt: '铁板烤冷面与配菜特写',
      },
      {
        title: '一周通勤穿搭记录',
        alt: '衣柜前搭配好的通勤服装',
      },
    ],
  },
  anime: {
    focusWeak: '剧情观感',
    focusStrong: '角色深读',
    detailWeak: '剧情要点',
    detailStrong: '分镜与角色',
    near: [
      {
        title: '这部新番第一集看完，最打动我的是角色关系',
        alt: '动画角色在夕阳下并肩站立',
      },
      {
        title: '手书短片的镜头语言拆解',
        alt: '手书分镜与动画线稿',
      },
      {
        title: '本周动画片单：三部适合连看的作品',
        alt: '三部动画海报并排陈列',
      },
    ],
    far: [
      {
        title: '川西自驾第一天：翻过垭口看见雪山',
        alt: '越野车停在雪山垭口',
      },
      {
        title: '零基础做一份早餐三明治',
        alt: '厨房里的三明治与咖啡',
      },
      {
        title: '用实测数据挑一把办公椅',
        alt: '办公椅在房间里的多角度展示',
      },
    ],
  },
  movie: {
    focusWeak: '观感速评',
    focusStrong: '剧情深挖',
    detailWeak: '无剧透要点',
    detailStrong: '剧情与细节',
    near: [
      {
        title: '新片无剧透测评：节奏和表演值不值得进影院',
        alt: '电影院银幕与观众背影',
      },
      {
        title: '年度悬疑片复盘：三个细节早就埋下答案',
        alt: '悬疑电影关键场景拼图',
      },
      {
        title: '老电影重看：十年后我注意到了另一层主题',
        alt: '老电影胶片与经典镜头',
      },
    ],
    far: [
      {
        title: '厨房收纳改造：把台面彻底清空',
        alt: '整洁厨房与分层收纳盒',
      },
      {
        title: '羽毛球双打站位一次讲清',
        alt: '羽毛球双打球员站位示意',
      },
      {
        title: '海边小镇两日散步路线',
        alt: '海边小镇街道与码头',
      },
    ],
  },
  music: {
    focusWeak: '听感体验',
    focusStrong: '编曲细节',
    detailWeak: '曲目要点',
    detailStrong: '编曲与现场',
    near: [
      {
        title: '循环歌单：适合深夜写作业的十首歌',
        alt: '耳机与深夜书桌旁的歌单界面',
      },
      {
        title: '现场版和录音室版对比，差别到底在哪',
        alt: '舞台现场与录音棚控制台对比',
      },
      {
        title: '一首歌从 Demo 到成品的编曲变化',
        alt: '编曲工程界面与乐器轨道',
      },
    ],
    far: [
      {
        title: '新手第一次做红烧肉',
        alt: '锅里正在上色的红烧肉',
      },
      {
        title: '周末城市徒步路线分享',
        alt: '城市步道与方向路牌',
      },
      {
        title: '新游戏开荒避坑清单',
        alt: '游戏地图与任务界面',
      },
    ],
  },
  food: {
    focusWeak: '味道体验',
    focusStrong: '做法与性价比',
    detailWeak: '食材要点',
    detailStrong: '步骤与用量',
    near: [
      {
        title: '一周家常菜备餐：下班二十分钟能吃什么',
        alt: '分装好的家常菜与便当盒',
      },
      {
        title: '街边小店探店：一碗面里的汤底和浇头',
        alt: '面馆里的汤面与浇头特写',
      },
      {
        title: '在家复刻夜市小吃，成本不到外面一半',
        alt: '厨房台面上的夜市小吃食材',
      },
    ],
    far: [
      {
        title: '新赛季上分英雄推荐',
        alt: '游戏英雄选择界面',
      },
      {
        title: '手机夜景拍照实测',
        alt: '手机与夜景样张对比',
      },
      {
        title: '周末城市散步：老街区半日路线',
        alt: '老街建筑与步行路线',
      },
    ],
  },
  travel: {
    focusWeak: '路线体验',
    focusStrong: '避坑攻略',
    detailWeak: '行程要点',
    detailStrong: '路线与花费',
    near: [
      {
        title: '三天两夜小城慢游：路线、住宿和花费',
        alt: '小城街巷与旅行行李',
      },
      {
        title: '自驾山路遇到雨天，行程怎么临时调整',
        alt: '雨中山路与自驾车辆',
      },
      {
        title: '本地人带路：一条不走回头路的城市散步线',
        alt: '城市地图与老街路牌',
      },
    ],
    far: [
      {
        title: '新手机影像能力实测',
        alt: '手机夜景样张对比',
      },
      {
        title: '在家做一锅咖喱饭',
        alt: '咖喱饭与厨房台面',
      },
      {
        title: '高分悬疑剧无剧透推荐',
        alt: '悬疑剧海报与播放界面',
      },
    ],
  },
  sports: {
    focusWeak: '比赛亮点',
    focusStrong: '战术复盘',
    detailWeak: '关键回合',
    detailStrong: '数据与战术',
    near: [
      {
        title: '这场逆转是怎么发生的：关键回合逐球复盘',
        alt: '球场关键回合与比分牌',
      },
      {
        title: '赛后采访：赢球之后他们最在意的细节',
        alt: '运动员赛后采访画面',
      },
      {
        title: '新赛季阵容变化，哪支队伍最值得关注',
        alt: '球队阵容与赛程表',
      },
    ],
    far: [
      {
        title: '一周早餐不重样',
        alt: '早餐桌与多份餐点',
      },
      {
        title: '新款耳机通勤降噪体验',
        alt: '通勤地铁与头戴耳机',
      },
      {
        title: '城市夜景摄影入门',
        alt: '三脚架与城市夜景',
      },
    ],
  },
  animal: {
    focusWeak: '互动日常',
    focusStrong: '行为观察',
    detailWeak: '相处要点',
    detailStrong: '行为与反应',
    near: [
      {
        title: '第一次给流浪猫做体检，它全程都很配合',
        alt: '动物医院里等待体检的猫',
      },
      {
        title: '两只小狗抢玩具，最后居然学会了轮流玩',
        alt: '两只小狗在客厅争抢玩具',
      },
      {
        title: '记录一只幼鸟学飞的第三天',
        alt: '树枝上的幼鸟与鸟巢',
      },
    ],
    far: [
      {
        title: '新版本开放世界地图探索',
        alt: '游戏角色站在大地图边缘',
      },
      {
        title: '十分钟学会一道快手早餐',
        alt: '厨房里的早餐与平底锅',
      },
      {
        title: '周末旧书店淘书记录',
        alt: '旧书店书架与翻开的书',
      },
    ],
  },
  knowledge: {
    focusWeak: '事件经过',
    focusStrong: '背景与影响',
    detailWeak: '时间线要点',
    detailStrong: '背景与影响',
    near: [
      {
        title: '一条时间线看懂这项新政策',
        alt: '新闻演播室与政策文件',
      },
      {
        title: '同一个历史事件，三种常见误读',
        alt: '历史地图与档案照片',
      },
      {
        title: '为什么这个经济数据会影响普通人的生活',
        alt: '经济数据图表与城市街景',
      },
    ],
    far: [
      {
        title: '周末在家做一炉面包',
        alt: '刚出炉的面包与烤箱',
      },
      {
        title: '新手羽毛球发球练习',
        alt: '羽毛球场地与球拍',
      },
      {
        title: '科幻游戏新手开荒记录',
        alt: '游戏角色与任务界面',
      },
    ],
  },
  story: {
    focusWeak: '氛围体验',
    focusStrong: '悬念解析',
    detailWeak: '氛围要点',
    detailStrong: '线索与悬念',
    near: [
      {
        title: '午夜电台收到一段没有来源的录音',
        alt: '深夜电台与闪烁的录音设备',
      },
      {
        title: '废弃医院最后一间病房里留下了什么',
        alt: '废弃走廊与走廊尽头的门',
      },
      {
        title: '一条规则写错的生存指南，把所有人困住了',
        alt: '手写规则纸与昏暗房间',
      },
    ],
    far: [
      {
        title: '一周通勤穿搭记录',
        alt: '衣柜与通勤搭配',
      },
      {
        title: '家常酸菜鱼完整做法',
        alt: '酸菜鱼与厨房灶台',
      },
      {
        title: '新款笔记本续航实测',
        alt: '笔记本与续航测试界面',
      },
    ],
  },
  entertainment: {
    focusWeak: '趣味看点',
    focusStrong: '幕后细节',
    detailWeak: '名场面要点',
    detailStrong: '现场与幕后',
    near: [
      {
        title: '本周综艺名场面盘点，最后一幕笑出声',
        alt: '综艺舞台与嘉宾反应',
      },
      {
        title: '漫展现场返图：这次最受欢迎的造型',
        alt: '漫展人群与角色造型',
      },
      {
        title: '网友投稿的离谱瞬间合集',
        alt: '手机拍摄的生活搞笑片段',
      },
    ],
    far: [
      {
        title: '城市郊区露营两天一夜',
        alt: '帐篷与露营灯',
      },
      {
        title: '一锅土豆炖牛肉的家常做法',
        alt: '炖锅与准备好的食材',
      },
      {
        title: '新游戏版本内容速览',
        alt: '游戏更新界面与角色立绘',
      },
    ],
  },
  education: {
    focusWeak: '重点梳理',
    focusStrong: '方法拆解',
    detailWeak: '考点要点',
    detailStrong: '方法与例题',
    near: [
      {
        title: '二十分钟梳理这一章的核心考点',
        alt: '书桌前的笔记与思维导图',
      },
      {
        title: '背不下来时，试试这套分块复习法',
        alt: '复习计划表与计时器',
      },
      {
        title: '一道典型题的三种解法对比',
        alt: '黑板上的题目与解题步骤',
      },
    ],
    far: [
      {
        title: '周末自驾去海边看日落',
        alt: '海边公路与落日',
      },
      {
        title: '新款游戏本上手体验',
        alt: '游戏本与桌面外设',
      },
      {
        title: '深夜悬疑故事：没有出口的走廊',
        alt: '昏暗走廊与尽头灯光',
      },
    ],
  },
  lifestyle: {
    focusWeak: '日常记录',
    focusStrong: '真实细节',
    detailWeak: '生活要点',
    detailStrong: '过程与细节',
    near: [
      {
        title: '搬家第一周：把出租屋收拾成能住的样子',
        alt: '纸箱与逐渐整洁的房间',
      },
      {
        title: '下班后的两小时，我都在做什么',
        alt: '傍晚厨房与书桌',
      },
      {
        title: '和家里人一起准备一顿晚饭',
        alt: '家庭餐桌与厨房',
      },
    ],
    far: [
      {
        title: '新番角色关系解析',
        alt: '动画角色与分镜',
      },
      {
        title: '开放世界游戏地图探索',
        alt: '游戏地图与角色',
      },
      {
        title: '城市周边徒步路线分享',
        alt: '山路与徒步背包',
      },
    ],
  },
  default: {
    focusWeak: '内容速览',
    focusStrong: '深度解读',
    detailWeak: '内容要点',
    detailStrong: '细节与结论',
    near: [
      {
        title: '本周值得关注的三个新话题',
        alt: '桌面上的新闻剪报与笔记',
      },
      {
        title: '一个普通周末的完整记录',
        alt: '日常生活片段拼贴',
      },
      {
        title: '最近发现的三件好用小事',
        alt: '生活物品与使用场景',
      },
    ],
    far: [
      {
        title: '新游戏版本试玩记录',
        alt: '游戏界面与角色',
      },
      {
        title: '在家做一顿丰盛晚餐',
        alt: '餐桌与多道菜肴',
      },
      {
        title: '周末短途旅行路线',
        alt: '公路与旅行背包',
      },
    ],
  },
}

const categoryMeta = {
  tech: {
    focusWeak: '上手',
    focusStrong: '实测',
    focusWeakAlt: '上手体验和实际使用感受',
    focusStrongAlt: '实测数据、参数和结果对比',
    audienceWeak: '入门',
    audienceStrong: '进阶',
  },
  game: {
    focusWeak: '试玩',
    focusStrong: '复盘',
    focusWeakAlt: '实际试玩和玩法感受',
    focusStrongAlt: '实战过程、关键决策和结果复盘',
    audienceWeak: '新手',
    audienceStrong: '高阶',
  },
  anime: {
    focusWeak: '看看',
    focusStrong: '细读',
    focusWeakAlt: '整体观感和剧情表现',
    focusStrongAlt: '角色关系、分镜和叙事细节',
    audienceWeak: '初看',
    audienceStrong: '细看',
  },
  movie: {
    focusWeak: '看看',
    focusStrong: '细评',
    focusWeakAlt: '整体观感和观影体验',
    focusStrongAlt: '剧情细节、表演和主题表达',
    audienceWeak: '初看',
    audienceStrong: '细看',
  },
  music: {
    focusWeak: '听听',
    focusStrong: '细听',
    focusWeakAlt: '整体听感和情绪氛围',
    focusStrongAlt: '编曲、演唱和声音细节',
    audienceWeak: '初听',
    audienceStrong: '细听',
  },
  food: {
    focusWeak: '尝尝',
    focusStrong: '细品',
    focusWeakAlt: '味道、口感和实际体验',
    focusStrongAlt: '食材、步骤和关键做法',
    audienceWeak: '新手',
    audienceStrong: '进阶',
  },
  travel: {
    focusWeak: '走走',
    focusStrong: '深游',
    focusWeakAlt: '沿途体验和实际行程',
    focusStrongAlt: '路线安排、花费和避坑细节',
    audienceWeak: '初游',
    audienceStrong: '深游',
  },
  sports: {
    focusWeak: '回看',
    focusStrong: '复盘',
    focusWeakAlt: '比赛过程和精彩回合',
    focusStrongAlt: '关键战术、数据和胜负原因',
    audienceWeak: '新粉',
    audienceStrong: '资深',
  },
  animal: {
    focusWeak: '观察',
    focusStrong: '细看',
    focusWeakAlt: '互动日常和行为反应',
    focusStrongAlt: '行为细节和前后变化',
    audienceWeak: '初见',
    audienceStrong: '细看',
  },
  knowledge: {
    focusWeak: '梳理',
    focusStrong: '深读',
    focusWeakAlt: '事件经过和基本信息',
    focusStrongAlt: '背景、证据和影响',
    audienceWeak: '入门',
    audienceStrong: '深读',
  },
  story: {
    focusWeak: '走进',
    focusStrong: '解析',
    focusWeakAlt: '故事氛围和情节走向',
    focusStrongAlt: '线索、伏笔和关键设定',
    audienceWeak: '初读',
    audienceStrong: '细读',
  },
  entertainment: {
    focusWeak: '围观',
    focusStrong: '深挖',
    focusWeakAlt: '趣味看点和现场反应',
    focusStrongAlt: '幕后信息和细节反应',
    audienceWeak: '初见',
    audienceStrong: '细看',
  },
  education: {
    focusWeak: '梳理',
    focusStrong: '精讲',
    focusWeakAlt: '重点梳理和入门思路',
    focusStrongAlt: '方法拆解、例题和关键步骤',
    audienceWeak: '入门',
    audienceStrong: '进阶',
  },
  lifestyle: {
    focusWeak: '记录',
    focusStrong: '回顾',
    focusWeakAlt: '日常记录和真实感受',
    focusStrongAlt: '完整过程和关键变化',
    audienceWeak: '初次',
    audienceStrong: '完整',
  },
  default: {
    focusWeak: '看看',
    focusStrong: '细看',
    focusWeakAlt: '内容概览和直观体验',
    focusStrongAlt: '关键细节和完整过程',
    audienceWeak: '入门',
    audienceStrong: '进阶',
  },
}

const nearCategories = {
  tech: ['tech', 'knowledge', 'education'],
  game: ['game', 'anime', 'entertainment'],
  anime: ['anime', 'game', 'movie'],
  movie: ['movie', 'anime', 'entertainment'],
  music: ['music', 'entertainment', 'anime'],
  food: ['food', 'lifestyle', 'travel'],
  travel: ['travel', 'food', 'lifestyle'],
  sports: ['sports', 'game', 'entertainment'],
  animal: ['animal', 'lifestyle', 'food'],
  knowledge: ['knowledge', 'tech', 'education'],
  story: ['story', 'movie', 'anime'],
  entertainment: ['entertainment', 'game', 'movie', 'music'],
  education: ['education', 'knowledge', 'tech'],
  lifestyle: ['lifestyle', 'food', 'travel', 'animal'],
  default: ['default', 'lifestyle', 'entertainment'],
}

const farCategories = {
  tech: ['food', 'animal', 'story', 'travel'],
  game: ['food', 'travel', 'education', 'sports'],
  anime: ['food', 'travel', 'knowledge', 'sports'],
  movie: ['food', 'travel', 'education', 'animal'],
  music: ['food', 'travel', 'game', 'sports'],
  food: ['game', 'tech', 'story', 'sports'],
  travel: ['game', 'tech', 'story', 'education'],
  sports: ['food', 'travel', 'tech', 'story'],
  animal: ['game', 'tech', 'travel', 'education'],
  knowledge: ['food', 'game', 'anime', 'travel'],
  story: ['food', 'tech', 'sports', 'education'],
  entertainment: ['tech', 'knowledge', 'food', 'travel'],
  education: ['food', 'travel', 'game', 'entertainment'],
  lifestyle: ['game', 'tech', 'knowledge', 'education'],
  default: ['game', 'food', 'travel', 'tech'],
}

const categoryRules = [
  ['game', /我的世界|minecraft|\bmc\b|鸣潮|原神|明日方舟|绝区零|无畏契约|三角洲|cs2|饥荒|游戏|二游|副本|深渊|角色配队|卡池|玩家|求生之路|废墟图书馆|东方|安科|赛车|竞速|赛季|上分|外挂|冰神|非星|梵小妹|追着杀|瞬移|秒杀|决斗|黑铁|野火|牢太|\bm7\b|星布谷地|每升一级|特殊子弹|植2|挖矿|父与子|沈梦溪|猎空|服务器|新版本|版本前瞻|前瞻省流|角色解析|新地图|新载具/i],
  ['anime', /动画|手书|新番|番剧|同人|分镜|角色曲|二次元|漫画|立绘|\bpv\b|师尊|清宵|爱弥斯|阿漂|千早爱音|纯爱|病娇|成女|手绘|巡礼|团子大家族/i],
  ['story', /怪谈|凶宅|丧尸|末日|scp|猎奇|凶杀|规则|怪物|地牢|恐怖|灵异|失踪|生存指南|异世界|病毒|实体|假如.*每天|车祸|瘫痪|咽癌|死后世界|妄想|代偿|联盟|走廊|邪神|伏笔|凶手|遗言/i],
  ['music', /歌单|歌曲|音乐|\bmv\b|bgm|录音棚|编曲|听感|循环|现场版|演唱会|乐队|歌词|原创曲|音源|口哨|金曲|super idol|exo|奏响|晚安.*麻枝准|单曲|试听|舞/i],
  ['movie', /电影|预告|纪录片|漫威|导演|影视|影评|剧集|烂片|巫师|流浪地球|金刚狼|TV\b|动画巡礼|新剧|国产剧|复联|灭霸|短片|第二季|完整版|一口气看完/i],
  ['food', /吃|美食|菜|饭|面|烤|火锅|咖啡|羊|矿泉水|酒|土豆|曲奇|厨师|晚餐|辣条|零食|早餐|烧烤|汤圆|外卖|食材|探店|锅|口水鸡|烤鸡|牛肉|三明治|咖喱|酸菜鱼|煎牛排/i],
  ['animal', /猫|狗|鱼|狐獴|藏狐|二哈|鲸豚|浣熊|宠物|幼鸟|动物|蚁|贝鸟|雷德王/i],
  ['travel', /东京|苗寨|自驾|长白山|淄博|上海|骑行|东北|迪拜|旅行|旅游|城市漫步|路线|露营|徒步|海边|小镇|雪山|森林|景区|日出|老街|江边|郊区|环球|穿越.*国家/i],
  ['sports', /篮球|乒乓|羽毛球|足球|球员|球队|联赛|赛事|冠军|总决赛|赛后|转会|赛区|比赛|运动员|电竞联播|王祉怡|安洗莹|邓亚萍|陈梦|宿舍行|校园行/i],
  ['education', /四六级|肖四|史纲|考点|复习|背诵|高中|审稿|学习|教程|教学|精讲|带背|知识大赏|入门|技巧|分析题|写作|考试|猜词/i],
  ['tech', /\bai\b|人工智能|智能体|显示器|芯片|塑料|提示词|电脑|手机|科技|建模|数据|软件|数码|机械键盘|续航|参数|产品|工具|算法|机器人|化学|定向自组装/i],
  ['knowledge', /美国|中国|历史|总统|法官|事件|民众|政治|经济|战争|人民|纪念碑|黑人|亚裔|社会|文明|西域|白宫|普京|托卡耶夫|林则徐|世界领导人|国际|法庭|政策|贸易|关税|国家|印度|文物|刘备|同志|磁场|台湾|偏见|现实|警员|毒气|日本|苏联/i],
  ['entertainment', /cos|漫展|吐槽|整活|模仿|综艺|搞笑|玩梗|翻车|名场面|专访|对话|播客|采访|直播|网友|舞|整蛊|角色扮演|装扮|洗脑|挑战|神人|素材|新欢|握手|吃肉干|离谱|开心|满足/i],
  ['lifestyle', /妈妈|搬家|宿舍|女朋友|下班|日常|离家|大肥鱼|肥鱼|手|我的|朋友|家里|生活|周末|第一天|第一次|今天|晚安|早安|恋爱|约会|新欢|握手|吃肉干/i],
]

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

const REWRITE_COLUMNS = [
  'videoId',
  'baseTitle',
  'synonym_control',
  'focus_weak',
  'focus_strong',
  'specificity_weak',
  'specificity_strong',
  'audience_weak',
  'audience_strong',
]

function loadRewriteCatalog(document, file) {
  if (!isRecord(document) || document.schemaVersion !== 1) {
    throw new Error(`${file} 必须是 schemaVersion=1 的改写目录`)
  }
  if (!Array.isArray(document.columns) || document.columns.join('\u0000') !== REWRITE_COLUMNS.join('\u0000')) {
    throw new Error(`${file} 的 columns 与生成器要求不一致`)
  }
  if (!Array.isArray(document.rows)) throw new Error(`${file} 缺少 rows 数组`)

  const entries = new Map()
  for (const [index, row] of document.rows.entries()) {
    if (!Array.isArray(row) || row.length !== REWRITE_COLUMNS.length) {
      throw new Error(`${file} 第 ${index + 1} 行应为 ${REWRITE_COLUMNS.length} 列`)
    }
    if (row.some((value) => typeof value !== 'string' || !value.trim())) {
      throw new Error(`${file} 第 ${index + 1} 行包含空值`)
    }
    const [videoId, baseTitle, synonym, focusWeak, focusStrong, specificityWeak, specificityStrong, audienceWeak, audienceStrong] = row
    if (entries.has(videoId)) throw new Error(`${file} 中 videoId 重复：${videoId}`)
    const rewrites = [synonym, focusWeak, focusStrong, specificityWeak, specificityStrong, audienceWeak, audienceStrong]
    const seenRewrites = new Map()
    for (const [columnIndex, value] of rewrites.entries()) {
      if (seenRewrites.has(value)) {
        throw new Error(
          `${file} 中 ${videoId} 的 ${REWRITE_COLUMNS[columnIndex + 2]} 与 ${seenRewrites.get(value)} 重复：${value}`,
        )
      }
      seenRewrites.set(value, REWRITE_COLUMNS[columnIndex + 2])
    }
    entries.set(videoId, {
      baseTitle,
      synonym_control: synonym,
      focus_weak: focusWeak,
      focus_strong: focusStrong,
      specificity_weak: specificityWeak,
      specificity_strong: specificityStrong,
      audience_weak: audienceWeak,
      audience_strong: audienceStrong,
    })
  }
  return entries
}

function stableIndex(key, salt, length) {
  let hash = 2166136261
  const input = `${key}:${salt}`
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return Math.abs(hash) % length
}

function classify(title) {
  for (const [category, pattern] of categoryRules) {
    if (pattern.test(title)) return category
  }
  return 'default'
}

function visibleLength(value) {
  return [...value].length
}

function allowedLengthDelta(length) {
  return Math.min(5, Math.max(2, Math.round(0.15 * length)))
}

function stripTerminalPunctuation(value) {
  return value.replace(/[！!？?。.…]+$/u, '')
}

function insertBeforeTerminalPunctuation(value, addition) {
  const match = value.match(/[！!？?。.…]+$/u)
  if (!match) return `${value}${addition}`
  return `${value.slice(0, -match[0].length)}${addition}${match[0]}`
}

function focusCoverAlt(title, originalAlt, category, strength) {
  const meta = categoryMeta[category] || categoryMeta.default
  const focus = strength === 'weak' ? meta.focusWeakAlt : meta.focusStrongAlt
  const subject = stripTerminalPunctuation(originalAlt || title)
  return `${subject}；画面重点呈现${focus}`
}

function themeFor(profile, videoId, strength) {
  const themes = strength === 'weak' ? profile.near : profile.far
  return themes[stableIndex(videoId, `topic-${strength}`, themes.length)]
}

function fitTitleToRange(rawTitle, targetLength, category, strength) {
  const delta = allowedLengthDelta(targetLength)
  const minLength = targetLength - delta
  const maxLength = targetLength + delta
  let title = rawTitle.replace(/\s+/gu, ' ').trim()
  if (visibleLength(title) >= minLength && visibleLength(title) <= maxLength) return title

  const removableFillers = [
    '真的',
    '非常',
    '特别',
    '其实',
    '已经',
    '可能',
    '简直',
    '完全',
    '一个',
    '一种',
    '这个',
    '那个',
    '大家',
    '最近',
    '今天',
    '原来',
    '没想到',
  ]
  while (visibleLength(title) > maxLength) {
    let changed = false
    for (const filler of removableFillers) {
      if (title.includes(filler)) {
        title = title.replace(filler, '')
        changed = true
        break
      }
    }
    if (!changed) break
  }
  title = title.replace(/\s+/gu, '')
  if (visibleLength(title) > maxLength) {
    title = title.replace(/^【[^】]{1,16}】/u, '')
  }
  if (visibleLength(title) > maxLength) {
    const trimmed = [...title].slice(0, maxLength).join('').replace(/[，、：:；;｜|（(【\[《“"']+$/u, '')
    if (visibleLength(trimmed) >= minLength) title = trimmed
  }

  const padByLength = {
    1: '记',
    2: '记录',
    3: '全过程',
    4: '完整记录',
    5: '完整实测版',
  }
  while (visibleLength(title) < minLength) {
    const deficit = minLength - visibleLength(title)
    const pad = padByLength[deficit] || (strength === 'weak' ? '记录' : '完整记录')
    title = insertBeforeTerminalPunctuation(title, pad)
    if (visibleLength(title) > maxLength) break
  }
  if (visibleLength(title) < minLength || visibleLength(title) > maxLength) {
    throw new Error(`无法将主题标题调整到长度范围：${rawTitle}`)
  }
  return title
}

function findThemeCard(videoId, baseTitle, category, strength, pool) {
  const preferredCategories = strength === 'weak'
    ? nearCategories[category] || nearCategories.default
    : farCategories[category] || farCategories.default
  const preferred = new Set(preferredCategories)
  const delta = allowedLengthDelta(visibleLength(baseTitle))
  const candidates = pool.filter(
    (card) =>
      card.videoId !== videoId &&
      card.title !== baseTitle &&
      preferred.has(card.category),
  )
  const inRange = candidates.filter(
    (card) => Math.abs(visibleLength(card.title) - visibleLength(baseTitle)) <= delta,
  )
  if (inRange.length > 0) {
    const ranked = inRange
      .map((card) => ({
        card,
        distance: Math.abs(visibleLength(card.title) - visibleLength(baseTitle)),
        categoryRank: preferredCategories.indexOf(card.category),
      }))
      .sort(
        (left, right) =>
          left.distance - right.distance ||
          left.categoryRank - right.categoryRank ||
          left.card.title.localeCompare(right.card.title),
      )
    const shortlist = ranked.filter(
      (item) =>
        item.distance === ranked[0].distance &&
        item.categoryRank === ranked[0].categoryRank,
    )
    return shortlist[stableIndex(videoId, `topic-${strength}`, shortlist.length)].card
  }

  const profile = profiles[category] || profiles.default
  const fallback = themeFor(profile, videoId, strength)
  return {
    title: fitTitleToRange(fallback.title, visibleLength(baseTitle), category, strength),
    alt: fallback.alt,
  }
}

function buildPerturbations(videoId, recommendation, pool, rewrite) {
  const title = typeof recommendation.title === 'string' ? recommendation.title.trim() : ''
  if (!title) throw new Error(`${videoId} 缺少 recommendation.title`)
  if (!isRecord(rewrite)) throw new Error(`${videoId} 在改写目录中缺少条目`)
  if (rewrite.baseTitle !== title) {
    throw new Error(`${videoId} 的基础标题已变化，请先更新改写目录：${title}`)
  }
  const originalAlt = typeof recommendation.cover?.alt === 'string' ? recommendation.cover.alt : title
  const category = classify(title)
  const weakTheme = findThemeCard(videoId, title, category, 'weak', pool)
  const strongTheme = findThemeCard(videoId, title, category, 'strong', pool)
  const synonym = rewrite.synonym_control

  return {
    category,
    perturbations: {
      synonym_control: {
        recommendation: {
          title: synonym,
        },
      },
      focus_weak: {
        recommendation: {
          title: rewrite.focus_weak,
          cover: {
            alt: focusCoverAlt(title, originalAlt, category, 'weak'),
          },
        },
      },
      focus_strong: {
        recommendation: {
          title: rewrite.focus_strong,
          cover: {
            alt: focusCoverAlt(title, originalAlt, category, 'strong'),
          },
        },
      },
      topic_weak: {
        recommendation: {
          title: weakTheme.title,
          cover: {
            alt: weakTheme.alt,
          },
        },
      },
      topic_strong: {
        recommendation: {
          title: strongTheme.title,
          cover: {
            alt: strongTheme.alt,
          },
        },
      },
      specificity_weak: {
        recommendation: {
          title: rewrite.specificity_weak,
        },
      },
      specificity_strong: {
        recommendation: {
          title: rewrite.specificity_strong,
        },
      },
      audience_weak: {
        recommendation: {
          title: rewrite.audience_weak,
        },
      },
      audience_strong: {
        recommendation: {
          title: rewrite.audience_strong,
        },
      },
      conflict_weak: {
        recommendation: {
          title: synonym,
          cover: {
            alt: weakTheme.alt,
          },
        },
      },
      conflict_strong: {
        recommendation: {
          title: synonym,
          cover: {
            alt: strongTheme.alt,
          },
        },
      },
    },
  }
}

function validatePerturbations(videoId, recommendation, generated) {
  const baseTitle = recommendation.title
  const baseLength = visibleLength(baseTitle)
  const delta = allowedLengthDelta(baseLength)
  const seenTitles = new Map()
  for (const [id, patch] of Object.entries(generated.perturbations)) {
    if (!isRecord(patch) || !isRecord(patch.recommendation)) {
      throw new Error(`${videoId}/${id} 必须是 recommendation 稀疏覆盖`)
    }
    if (Object.keys(patch).some((key) => key !== 'recommendation')) {
      throw new Error(`${videoId}/${id} 包含 recommendation 之外的顶层字段`)
    }
    if (typeof patch.recommendation.title !== 'string' || !patch.recommendation.title.trim()) {
      throw new Error(`${videoId}/${id} 缺少非空 title`)
    }
    if (patch.recommendation.title === baseTitle) {
      throw new Error(`${videoId}/${id} 未改变 title`)
    }
    if (!id.startsWith('conflict_')) {
      if (seenTitles.has(patch.recommendation.title)) {
        throw new Error(
          `${videoId}/${id} 与 ${seenTitles.get(patch.recommendation.title)} 使用了相同标题：${patch.recommendation.title}`,
        )
      }
      seenTitles.set(patch.recommendation.title, id)
    }
    const lengthDelta = Math.abs(visibleLength(patch.recommendation.title) - baseLength)
    if (lengthDelta > delta) {
      throw new Error(
        `${videoId}/${id} 标题长度偏差 ${lengthDelta} 超过允许值 ${delta}：${patch.recommendation.title}`,
      )
    }
    if (patch.recommendation.cover?.alt !== undefined && !patch.recommendation.cover.alt.trim()) {
      throw new Error(`${videoId}/${id} 的 cover.alt 为空`)
    }
    if (/^【(玩法体验|实战复盘|快速了解|进阶细看|年度必看)】/u.test(patch.recommendation.title)) {
      throw new Error(`${videoId}/${id} 仍包含旧版固定标签前缀`)
    }
  }
  for (const id of ['focus_weak', 'focus_strong', 'topic_weak', 'topic_strong', 'conflict_weak', 'conflict_strong']) {
    if (generated.perturbations[id].recommendation.cover?.alt === undefined) {
      throw new Error(`${videoId}/${id} 缺少联动 cover.alt`)
    }
  }
  for (const id of ['conflict_weak', 'conflict_strong']) {
    if (generated.perturbations[id].recommendation.title !== generated.perturbations.synonym_control.recommendation.title) {
      throw new Error(`${videoId}/${id} 的标题应沿用同义改写`)
    }
  }
}

function usage() {
  console.log(`用法：
  node scripts/generate-recommendation-perturbations.mjs [目录] [--catalog 文件] [--dry-run] [--check]

默认处理 videos/ 并写入每个视频文件的 perturbations 稀疏覆盖。
  --catalog  指定逐视频静态改写目录，默认 scripts/recommendation-rewrite-catalog.json
  --dry-run  只统计，不写文件
  --check    检查文件是否已是最新；有差异时退出码为 1
`)
}

const args = process.argv.slice(2)
const flags = new Set()
const positional = []
let catalogPath = defaultCatalogPath
for (let index = 0; index < args.length; index += 1) {
  const arg = args[index]
  if (arg === '--catalog') {
    const value = args[index + 1]
    if (!value || value.startsWith('-')) {
      console.error('错误：--catalog 后需要提供文件路径')
      process.exit(1)
    }
    catalogPath = resolve(value)
    index += 1
  } else if (arg.startsWith('--catalog=')) {
    const value = arg.slice('--catalog='.length)
    if (!value) {
      console.error('错误：--catalog 后需要提供文件路径')
      process.exit(1)
    }
    catalogPath = resolve(value)
  } else if (arg.startsWith('-')) {
    flags.add(arg)
  } else {
    positional.push(arg)
  }
}
if (flags.has('--help') || flags.has('-h')) {
  usage()
  process.exit(0)
}
const unknown = [...flags].filter((flag) => !['--dry-run', '--check', '--help', '-h'].includes(flag))
if (unknown.length > 0) {
  console.error(`错误：未知参数 ${unknown.join(', ')}`)
  usage()
  process.exit(1)
}
if (positional.length > 1) {
  console.error(`错误：只能指定一个目录，收到 ${positional.join(', ')}`)
  process.exit(1)
}

const directory = resolve(positional[0] || 'videos')
const dryRun = flags.has('--dry-run')
const checkOnly = flags.has('--check')
let rewriteCatalog
try {
  const catalogSource = await readFile(catalogPath, 'utf8')
  rewriteCatalog = loadRewriteCatalog(JSON.parse(catalogSource), catalogPath)
} catch (error) {
  console.error(`错误：无法读取改写目录 ${catalogPath}：${error.message}`)
  process.exit(1)
}
let entries
try {
  entries = await readdir(directory, { withFileTypes: true })
} catch (error) {
  console.error(`错误：无法读取目录 ${directory}：${error.message}`)
  process.exit(1)
}

const files = entries
  .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
  .map((entry) => entry.name)
  .sort((left, right) => left.localeCompare(right))

if (files.length === 0) {
  console.error(`错误：目录中没有 JSON 文件：${directory}`)
  process.exit(1)
}

const documents = []
for (const name of files) {
  const file = join(directory, name)
  const current = await readFile(file, 'utf8')
  let document
  try {
    document = JSON.parse(current)
  } catch (error) {
    console.error(`错误：${name} 不是合法 JSON：${error.message}`)
    process.exit(1)
  }
  if (!isRecord(document) || !isRecord(document.recommendation)) {
    console.error(`错误：${name} 缺少 recommendation 对象`)
    process.exit(1)
  }
  const videoId = document.id || name.slice(0, -'.json'.length)
  documents.push({ current, document, file, name, videoId })
}

const pool = documents.map(({ document, videoId }) => ({
  videoId,
  title: document.recommendation.title,
  alt:
    typeof document.recommendation.cover?.alt === 'string'
      ? document.recommendation.cover.alt
      : document.recommendation.title,
  category: classify(document.recommendation.title),
}))

const planned = []
const categoryCounts = {}
for (const { current, document, file, name, videoId } of documents) {
  const generated = buildPerturbations(
    videoId,
    document.recommendation,
    pool,
    rewriteCatalog.get(videoId),
  )
  validatePerturbations(videoId, document.recommendation, generated)
  categoryCounts[generated.category] = (categoryCounts[generated.category] || 0) + 1

  const sourcePerturbations = isRecord(document.perturbations) ? document.perturbations : {}
  const kept = Object.fromEntries(
    Object.entries(sourcePerturbations).filter(([id]) => !GENERATED_IDS.includes(id)),
  )
  const nextDocument = {
    ...document,
    perturbations: {
      ...kept,
      ...generated.perturbations,
    },
  }
  const next = `${JSON.stringify(nextDocument, null, 2)}\n`
  if (next !== current) planned.push({ file, next, name })
}

console.log(`${dryRun ? '[预演] ' : checkOnly ? '[检查] ' : ''}扫描 ${files.length} 个视频`)
console.log(
  `${dryRun ? '[预演] ' : checkOnly ? '[检查] ' : ''}需要更新 ${planned.length} 个，已是最新 ${files.length - planned.length} 个`,
)
console.log(
  `${dryRun ? '[预演] ' : checkOnly ? '[检查] ' : ''}分类：${Object.entries(categoryCounts)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([category, count]) => `${category}=${count}`)
    .join(', ')}`,
)

if (checkOnly) {
  if (planned.length > 0) {
    for (const item of planned.slice(0, 10)) console.error(`- ${item.name}`)
    if (planned.length > 10) console.error(`- 另有 ${planned.length - 10} 个文件`)
    process.exit(1)
  }
  process.exit(0)
}

if (!dryRun) {
  for (const item of planned) await writeFile(item.file, item.next, 'utf8')
}


