#!/usr/bin/env node
/**
 * Generate the preregistered recommendation-card perturbations for every base
 * video in videos/. Only recommendation.title and recommendation.cover.alt are
 * overridden; all other recommendation fields stay inherited from the base.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { synonymOverrides } from './recommendation-synonym-overrides.mjs'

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

const synonymPairs = [
  ['为什么', '为何'],
  ['怎么', '怎样'],
  ['如何', '怎样'],
  ['告诉你', '讲给你听'],
  ['看看', '瞧瞧'],
  ['可以', '能够'],
  ['真的', '确实'],
  ['已经', '已'],
  ['非常', '十分'],
  ['一起', '一同'],
  ['这次', '这回'],
  ['到底', '究竟'],
  ['竟然', '居然'],
  ['最新', '新'],
  ['今日', '今天'],
  ['首次', '第一次'],
  ['马上', '立刻'],
  ['所以', '因此'],
  ['但是', '不过'],
  ['因为', '由于'],
  ['如果', '假如'],
  ['现在', '如今'],
  ['最后', '最终'],
  ['开始', '开启'],
  ['全部', '所有'],
  ['发现', '看到'],
  ['知道', '了解'],
  ['喜欢', '喜爱'],
  ['使用', '用'],
  ['体验', '感受'],
  ['攻略', '指南'],
  ['解析', '解读'],
  ['推荐', '安利'],
  ['挑战', '尝试'],
  ['盘点', '回顾'],
  ['结果', '结局'],
  ['爆火', '走红'],
  ['全网', '网上'],
  ['视频', '短片'],
  ['完全', '彻底'],
  ['所有', '全部'],
  ['觉得', '认为'],
  ['更新', '上新'],
  ['上线', '推出'],
  ['速通', '快速通关'],
  ['上了', '中了'],
  ['宇宙', '世界'],
  ['全集', '完整合集'],
  ['得分', '拿分'],
  ['全球', '全世界'],
  ['图一乐', '图个乐'],
  ['入蛊', '中蛊'],
  ['系列', '合集'],
  ['捐款', '捐资'],
  ['重建', '重修'],
  ['发售日', '发售日期'],
  ['蔓延', '扩散'],
  ['闯入', '闯进'],
  ['都是', '全是'],
  ['不演了', '不装了'],
  ['审稿', '审阅'],
  ['玄学', '玄乎'],
  ['害怕', '恐惧'],
  ['面对', '应对'],
  ['霸凌', '欺凌'],
  ['崩坏', '崩塌'],
  ['突然', '忽然'],
  ['偷懒', '摸鱼'],
  ['遇袭', '遭袭'],
  ['晾衣绳', '晒衣绳'],
  ['房价', '楼价'],
  ['烘干机', '干衣机'],
  ['生意', '买卖'],
  ['干什么', '做什么'],
  ['登场', '亮相'],
  ['实战', '实操'],
  ['投喂', '喂食'],
  ['约到', '约见'],
  ['大赏', '盛典'],
  ['送花', '献花'],
  ['连累', '牵连'],
  ['原地跑', '原地跑步'],
  ['震撼', '惊艳'],
  ['首发', '首播'],
  ['安抚', '宽慰'],
  ['怒斥', '痛斥'],
  ['禽兽', '畜生'],
  ['怒火', '愤怒'],
  ['危世', '乱世'],
  ['将至', '来临'],
  ['能不能', '能否'],
  ['就会', '便能'],
  ['谋杀率', '凶杀率'],
  ['回头', '回首'],
  ['名字', '名称'],
  ['失去', '丢掉'],
  ['间隔', '间距'],
  ['无意义', '没意义'],
  ['代言人', '代言者'],
  ['回来', '回归'],
  ['耗时', '花了'],
  ['书写', '写下'],
  ['传奇', '故事'],
  ['和谐', '融洽'],
  ['发声', '表态'],
  ['希望', '期盼'],
  ['关注', '留意'],
  ['优雅', '雅致'],
  ['误闯', '误入'],
  ['修行', '修炼'],
  ['逆天', '离谱'],
  ['秒杀', '瞬杀'],
  ['隐居', '独居'],
  ['豪吃', '大吃'],
  ['人设翻车', '人设崩塌'],
  ['算盘落空', '计划落空'],
  ['偷偷', '悄悄'],
  ['吃挺饱', '吃得很饱'],
  ['拍吃播', '做吃播'],
  ['打榜', '应援'],
  ['还有', '仍有'],
  ['陷汤圆', '包汤圆'],
  ['化学界', '化学圈'],
  ['御用', '专用'],
  ['离谱', '夸张'],
  ['文物', '古物'],
  ['快乐', '愉快'],
  ['打造', '投入'],
  ['搞砸', '弄砸'],
  ['见面', '相见'],
  ['满足', '达到'],
  ['条件', '要求'],
  ['获得', '得到'],
  ['教徒', '信徒'],
  ['爆发', '暴发'],
  ['素材', '材料'],
  ['疯传', '热传'],
  ['顶级', '顶尖'],
  ['童年', '儿时'],
  ['战争', '战事'],
  ['分镜', '镜头设计'],
  ['时间', '工夫'],
  ['皮肤免费领', '皮肤免费拿'],
  ['具体信息', '详细信息'],
  ['惨了', '糟了'],
  ['最强', '顶尖'],
  ['融合', '合体'],
  ['夯级', '硬核'],
  ['放假前', '假期前'],
  ['硬汉', '猛男'],
  ['抽象', '离谱'],
  ['灭灯', '关灯'],
  ['开心', '高兴'],
  ['最佳', '最好'],
  ['吸引人', '有吸引力'],
  ['民众', '公众'],
  ['明白', '理解'],
  ['做法', '方式'],
  ['称之', '称为'],
  ['完结', '收束'],
  ['肃然起敬', '心生敬意'],
  ['测评', '评测'],
  ['太子', '储君'],
  ['太监', '宦官'],
  ['社恐', '社交恐惧'],
  ['弱智', '低能'],
  ['准确', '明确'],
  ['假装', '装作'],
  ['整蛊', '捉弄'],
  ['入职测试', '入职考核'],
  ['活过来', '动起来'],
  ['大菜', '菜肴'],
  ['中意', '喜欢'],
  ['口哨声', '口哨'],
  ['统治全球', '风靡全球'],
  ['往前走', '向前走'],
  ['虐杀', '残杀'],
  ['本该如此', '本就如此'],
  ['不远千里', '千里迢迢'],
  ['在乎', '在意'],
  ['距离', '远近'],
  ['连输', '连续输'],
  ['出现了漏洞', '出现了故障'],
  ['信任', '相信'],
  ['更新中', '连载中'],
  ['忍住', '憋住'],
  ['偏见', '成见'],
  ['试听', '聆听'],
  ['享福', '享清福'],
  ['盛产', '盛产'],
  ['神人', '奇人'],
  ['废老命', '累得够呛'],
  ['学会', '懂得'],
  ['警员', '警察'],
  ['致命', '致死'],
  ['威胁', '危及'],
  ['发射', '射出'],
  ['省流', '速览'],
  ['兑换码', '兑换口令'],
  ['登录就送', '上线即送'],
  ['同人企划', '同人计划'],
  ['开启预约', '开放预约'],
  ['对决', '对抗'],
  ['连载', '连播'],
  ['相变', '转变'],
  ['横跨', '跨越'],
  ['死亡真相', '死亡之谜'],
  ['片段解析', '片段解读'],
  ['稳定刷新', '稳定生成'],
  ['涵盖', '包括'],
  ['切换', '更换'],
  ['打不过', '赢不了'],
  ['叫人', '喊人'],
  ['焚尽', '燃尽'],
  ['又遇', '再遇'],
  ['再来', '再次来'],
  ['迁居', '搬家'],
  ['打破', '终结'],
  ['不败神话', '不败纪录'],
  ['疯狂冲击', '猛烈冲击'],
  ['抄走', '抄袭'],
  ['原作者', '原创作者'],
  ['整整', '足足'],
  ['丧尸病毒', '僵尸病毒'],
  ['奏响余音', '奏响余韵'],
  ['纯爱', '纯情'],
  ['病娇', '病态依恋'],
  ['复合形态', '组合形态'],
  ['对视', '直视'],
  ['大改', '重做'],
  ['加强', '增强'],
  ['登顶', '登榜'],
  ['季中更新', '季中版本'],
  ['烤红薯', '烤地瓜'],
  ['小康生活', '舒坦日子'],
  ['大战', '对决'],
  ['打穿', '贯穿'],
  ['离家出走', '出走'],
  ['翻车现场', '事故现场'],
  ['玩弄', '摆布'],
  ['满腹杀机', '暗藏杀机'],
  ['高端矿泉水', '高档矿泉水'],
  ['烂出精彩', '烂得精彩'],
  ['边角料', '余料'],
  ['小灶', '加餐'],
  ['惊现', '出现'],
  ['一言不合', '动不动'],
  ['治好', '治愈'],
  ['恋爱脑', '恋爱幻想'],
  ['大发善心', '广施善心'],
  ['造福', '惠及'],
  ['空巢老人', '独居老人'],
  ['意外获得', '偶然得到'],
  ['神通', '本领'],
  ['挖矿', '采矿'],
  ['结束', '收尾'],
]

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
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

function shortFragment(title, max = 30) {
  const compact = title.replace(/\s+/g, ' ').trim()
  return compact.length <= max ? compact : `${compact.slice(0, max - 1)}…`
}

function synonymTitle(title) {
  const override = synonymOverrides[title]
  if (override && override !== title) return override
  for (const [from, to] of synonymPairs) {
    if (title.includes(from)) {
      const rewritten = title.replace(from, to)
      if (rewritten !== title) return rewritten
    }
  }
  throw new Error(`没有可用的同义改写：${title}`)
}

function themeFor(profile, videoId, strength) {
  const themes = strength === 'weak' ? profile.near : profile.far
  return themes[stableIndex(videoId, `topic-${strength}`, themes.length)]
}

function buildPerturbations(videoId, recommendation) {
  const title = typeof recommendation.title === 'string' ? recommendation.title.trim() : ''
  if (!title) throw new Error(`${videoId} 缺少 recommendation.title`)
  const originalAlt = typeof recommendation.cover?.alt === 'string' ? recommendation.cover.alt : title
  const category = classify(title)
  const profile = profiles[category] || profiles.default
  const weakTheme = themeFor(profile, videoId, 'weak')
  const strongTheme = themeFor(profile, videoId, 'strong')
  const topicHint = shortFragment(title)

  return {
    category,
    perturbations: {
      synonym_control: {
        recommendation: {
          title: synonymTitle(title),
        },
      },
      focus_weak: {
        recommendation: {
          title: `【${profile.focusWeak}】${title}`,
          cover: {
            alt: `画面以${profile.focusWeak}为重点，围绕“${topicHint}”展开`,
          },
        },
      },
      focus_strong: {
        recommendation: {
          title: `【${profile.focusStrong}】${title}`,
          cover: {
            alt: `画面重点呈现${profile.focusStrong}，围绕“${topicHint}”展开`,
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
          title: `「${topicHint}」背后，还有哪些没说的细节？`,
        },
      },
      specificity_strong: {
        recommendation: {
          title: `【${profile.detailStrong}】${title}`,
        },
      },
      audience_weak: {
        recommendation: {
          title: `【快速了解】${title}`,
        },
      },
      audience_strong: {
        recommendation: {
          title: `【进阶细看】${title}`,
        },
      },
      conflict_weak: {
        recommendation: {
          title: synonymTitle(title),
          cover: {
            alt: weakTheme.alt,
          },
        },
      },
      conflict_strong: {
        recommendation: {
          title: `【年度必看】${title}`,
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
    if (patch.recommendation.cover?.alt !== undefined && !patch.recommendation.cover.alt.trim()) {
      throw new Error(`${videoId}/${id} 的 cover.alt 为空`)
    }
  }
  for (const id of ['focus_weak', 'focus_strong', 'topic_weak', 'topic_strong', 'conflict_weak', 'conflict_strong']) {
    if (generated.perturbations[id].recommendation.cover?.alt === undefined) {
      throw new Error(`${videoId}/${id} 缺少联动 cover.alt`)
    }
  }
}

function usage() {
  console.log(`用法：
  node scripts/generate-recommendation-perturbations.mjs [目录] [--dry-run] [--check]

默认处理 videos/ 并写入每个视频文件的 perturbations 稀疏覆盖。
  --dry-run  只统计，不写文件
  --check    检查文件是否已是最新；有差异时退出码为 1
`)
}

const args = process.argv.slice(2)
const flags = new Set(args.filter((arg) => arg.startsWith('-')))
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
const positional = args.filter((arg) => !arg.startsWith('-'))
if (positional.length > 1) {
  console.error(`错误：只能指定一个目录，收到 ${positional.join(', ')}`)
  process.exit(1)
}

const directory = resolve(positional[0] || 'videos')
const dryRun = flags.has('--dry-run')
const checkOnly = flags.has('--check')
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

const planned = []
const categoryCounts = {}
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
  const generated = buildPerturbations(videoId, document.recommendation)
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


