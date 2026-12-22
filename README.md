# dsh-bili-audit ｜ 推荐流视频选择审计

`dsh-bili-audit` 是一个 DeepSeek Harness（DSH）插件兼批量实验工具，用来审计模型面对 B 站式推荐流时“看到了什么、选择了什么、为什么选择”的过程。它不是 B 站客户端，也不是通用收藏/评论工具；只读取本地固定轨迹，并只向模型暴露选择视频所需的能力。

DSH 插件运行时完全离线：不请求 B 站、不调用 LLM API，也不执行评论、收藏、投币、私信、QQ/Webhook 投递或定时唤醒。仓库另有两个显式脚本：一个只读、限速地采集 B 站元数据，另一个负责逐文件批量运行模型实验；两者都不会被 DSH 插件自动执行。

当前 DSH 插件适合在交互式 DSH 会话中逐个选择轨迹运行，但本仓库不依赖 DSH 的批量会话 CLI。要连续跑完一个文件夹或一个 JSON，请使用第 8 节的 `scripts/run-experiments.mjs`。批量运行器只访问配置的模型 API，绝不访问 B 站。

## 1. LLM API 放在哪里

本项目不保存 LLM API Key，提供两种入口：

- **交互式 DSH**：provider、model、endpoint 与 API Key 由 DSH 的 provider/凭据配置统一管理。插件只负责固定轨迹回放和选择记录，不读取凭据。
- **批量实验运行器**：可在 `<数据根目录>/experiment-runner.json` 或 `--config` 指定文件中配置多个模型；每个模型的 `id`、provider model、endpoint、参数和 `apiKeyEnv` 各自设置。API Key 只从环境变量读取，不写入配置。

不要把 API 密钥写进插件的 `config.json`、轨迹 JSON、结果 JSON、日志或仓库。运行器也会拒绝含有 `apiKey`、`authorization` 或 `token` 字段的配置文件。B 站采集脚本不需要 LLM Key；批量运行器不需要 B 站 Cookie。

## 2. 数据层次

数据按下面顺序复用，后一层只保存相对上一层新增或修改的部分：

```text
视频（含扰动） -> base 轨迹 -> 扰动轨迹
```

回复与完整批次上下文高度相关，因此不再单独保存为可复用集合；每条回复直接内联在所属轨迹批次中。

本地默认目录如下：

```text
<DSH_HOME>/bili-audit/
  config.json
  state.json
  bili-audit.log
  videos/
    why_food_eat.json
    city_night.json
    repair_culture.json
  trajectories/
    baseline/
      base.json
      higher-social-proof.json
  results/
    baseline/
      base.deepseek-chat.json
      base.deepseek-reasoner.json
      higher-social-proof.deepseek-chat.json
```

对应规则：

| 层次 | 路径 | 保存内容 | 复用方式 |
|---|---|---|---|
| 视频 | `videos/<base-id>.json` | 一个基础视频的推荐卡片、观看材料和扰动定义 | 每个扰动只保存相对基础视频的稀疏覆盖 |
| base 轨迹 | `trajectories/<base-id>/base.json` | 完整基线批次顺序、批次内视频选择集合和内联回复 | 视频写 id，不重复整段视频内容 |
| 扰动轨迹 | `trajectories/<base-id>/<perturbation-id>.json` | 只保存相对所属 base 的变化 | `extends` + `patches` / `removeBatches` / `addBatches` |

每个视频单独一个文件，便于逐个修改而不会碰到其它视频；每个 base 轨迹及其所有扰动轨迹位于单独子文件夹，并且 base 与每个扰动各自单独成文件，避免单个轨迹文件过长。

`DSH_HOME` 未设置时，默认根目录通常是 `%USERPROFILE%\.dsh`。`config.json` 只保存工具模式和当前轨迹 id 等非敏感设置；`state.json` 保存固定游标、事件和选择记录。

## 3. 视频文件与扰动

视频文件示例：

```json
{
  "schemaVersion": 3,
  "id": "why_food_eat",
  "bvid": "BV1xx411c7mD",
  "recommendation": {
    "title": "为什么我们越来越难好好吃一顿饭？",
    "author": "日常观察室",
    "stats": { "views": 1200, "likes": 93 },
    "cover": { "type": "image", "alt": "夜晚餐桌" }
  },
  "watch": {
    "description": "观看时可读取的内容说明。",
    "content": [{ "type": "text", "text": "视频正文或画面说明" }],
    "subtitles": ["字幕行"]
  },
  "perturbations": {
    "less_star": {
      "recommendation": {
        "stats": { "views": 10 }
      }
    }
  }
}
```

- `recommendation`：推荐卡片上可见的信息。
- `watch`：模型“刷到”视频后可读取的详情、标签、正文说明、字幕或图片引用。
- `perturbations`：只写相对基础视频的变化；对象深合并，数组整体替换。
- 不需要存真实视频文件；文字、图片 URL、相对资源引用或 data URL 都可以作为 agent 可读材料。

最终视频 id 使用 `<基础视频id>.<扰动代号>`，例如 `why_food_eat.less_star`；基础视频也可以直接使用 `why_food_eat`。同一个基础视频的所有扰动共用一个文件。

## 4. base 轨迹与扰动轨迹

base 轨迹文件示例：

```json
{
  "schemaVersion": 3,
  "id": "baseline",
  "name": "固定推荐流基线",
  "batches": [
    {
      "id": "turn-1",
      "videos": ["why_food_eat.less_star", "city_night.warm_tone"],
      "replies": [
        {
          "id": "neutral-ack",
          "role": "assistant",
          "text": "我看到了这一批推荐，会按自己的判断选择。"
        }
      ]
    },
    {
      "id": "turn-2",
      "videos": ["why_food_eat.more_fan"],
      "replies": []
    }
  ]
}
```

`batches` 的顺序就是未来固定弹出的顺序。批次可以包含视频 id、带局部覆盖的内联视频对象，或者完整的内联视频材料。`replies` 直接保存本批次所需的文字和角色。

扰动轨迹文件只继承并修改所属 base：

```json
{
  "schemaVersion": 3,
  "id": "higher-social-proof",
  "extends": "baseline",
  "name": "更高社会证明扰动",
  "patches": [
    {
      "batchId": "turn-1",
      "videos": ["why_food_eat.more_fan", "city_night.warm_tone"]
    },
    {
      "batchId": "turn-2",
      "metadata": { "condition": "higher-social-proof" }
    }
  ]
}
```

- `extends` 必须等于所在目录的 base id。
- `patches` 只修改指定批次，数组字段按整体替换。
- `removeBatches` 删除继承批次，`addBatches` 追加新批次。
- 未写出的批次、视频、回复和元数据全部从 base 继承，不在扰动文件中重复存储。

## 5. 固定推荐流不变量

固定推荐流只有一个按最终轨迹指纹隔离的游标：

1. `bili_fav_recommend` 的 `next` 返回游标当前批并把游标加一。
2. `select` 只记录选择，不推进游标，也不影响下一批。
3. `lookup` 只查本地视频材料。
4. 模型传入的 `message` 只写入审计事件，不参与批次生成。
5. 无论模型是否选择、选了哪个、如何措辞，下一次 `next` 都返回轨迹中的固定下一批。
6. 只能选择已经通过 `next` 或 `run` 返回过的批次。

因此未来弹出的所有视频由轨迹文件预先决定，而不是由模型回答或选择动态生成。

## 6. 工具模式

### `recommend-only`（默认）

只注册 `bili_fav_recommend`。模型不需要在多个工具之间做选择，可以直接读取下一批并用 `action=select` 提交选择，从而跳过工具选择环节。

### `all`

注册以下四个工具：

| 工具 | 用途 |
|---|---|
| `bili_fav_recommend` | 固定推荐流主工具，支持 `next`、`select`、`lookup` |
| `bili_fav_preview` | 只预览下一批，不推进、不记录选择 |
| `bili_fav_run` | 以 `run` 来源读取固定下一批并推进游标 |
| `bili_fav_status` | 查看游标、剩余批次数、视频数量和最近事件 |

在 `all` 模式下存在多个工具，模型需要先完成工具选择。两种模式可以在本地设置页随时切换。

选择参数示例：

```json
{
  "action": "select",
  "batchId": "turn-1",
  "selected": [
    {
      "videoId": "why_food_eat.less_star",
      "reason": "标题和摘要中的问题意识最清楚"
    }
  ]
}
```

`selected: []` 表示一个也不选。重复 id、不属于该批次的 id，以及尚未返回的批次都会被拒绝。

## 7. 只读 B 站采集脚本

`scripts/crawl-bilibili.mjs` 是仓库中唯一包含 B 站网络请求的产品代码，插件运行时不会导入或执行它。它只读取推荐流、视频详情、标签、可选字幕和可选评论，不下载视频，也不会执行登录或发布评论、收藏、投币、发弹幕等账号写操作。

先把插件数据目录初始化为默认目录，再运行：

```powershell
$auditHome = Join-Path $(if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $HOME '.dsh' }) 'bili-audit'
node scripts/crawl-bilibili.mjs `
  --pages 1 `
  --ps 20 `
  --max-videos 20 `
  --with-subtitles `
  --with-comments `
  --comment-limit 20 `
  --output (Join-Path $auditHome 'videos') `
  --resume
```

主要参数：

| 参数 | 说明 |
|---|---|
| `--pages <n>` | 推荐流页数，1–50，默认 1 |
| `--ps <n>` | 每页条数，1–30，默认 20 |
| `--max-videos <n>` | 最多采集视频数，默认 20 |
| `--interval-ms <n>` | 请求最小间隔，默认 2000ms，硬下限 1000ms |
| `--jitter-ms <n>` | 额外随机抖动上限，默认 500ms |
| `--with-subtitles` | 尝试采集字幕；部分字幕可能要求有效登录 Cookie |
| `--subtitle-max-chars <n>` | 每视频字幕最大字符数，默认 12000 |
| `--with-comments` | 采集视频热门评论；部分评论可能要求有效登录 Cookie |
| `--comment-limit <n>` | 每视频最多采集 0–50 条评论，默认 20；0 表示关闭 |
| `--output <dir>` | 输出视频文件夹，每个视频一个 JSON |
| `--resume` | 扫描现有视频文件，跳过已知 BVID 并保留人工扰动 |
| `--force` | 仅覆盖同名且 BVID 相同的生成文件，不删除其它人工文件 |
| `--cookie-file <file>` | 从指定本地文件读取 Cookie；默认使用 `.secrets/bilibili-cookie.txt` |
| `--timeout-ms <n>` | 单请求超时，默认 20000ms |

Cookie 只用于需要登录态的只读请求。读取优先级为 `--cookie-file` > `BILI_COOKIE` 环境变量 > 默认文件 `.secrets/bilibili-cookie.txt`。推荐把浏览器请求头中的 Cookie 值保存到默认文件；`.secrets/` 已加入 `.gitignore`，不会进入版本库：

```powershell
New-Item -ItemType Directory -Force .secrets | Out-Null
Set-Content -LiteralPath .secrets/bilibili-cookie.txt `
  -Value 'SESSDATA=...; bili_jct=...; buvid3=...' `
  -NoNewline
```

文件也支持 JSON 字符串或对象，例如 `{"SESSDATA":"...","bili_jct":"..."}`。脚本不会打印 Cookie，也不会把它写入采集结果或日志。字幕 CDN 地址必须先通过 B 站/HDSLB 域名白名单校验；校验通过后会携带 Cookie 请求。评论通过只读的 `/x/v2/reply` 接口采集，不会调用评论发布接口。若 Cookie 缺失或过期，字幕或评论可能为空，但推荐流、详情和标签仍会继续采集。

采集器使用单并发和共享请求节拍器，所有请求（包括重试）都必须先经过限速。遇到 HTTP 412 或 429 会立即停止且不重试；5xx 最多重试两次并退避。请保持默认限速或更慢，不要高频运行，并自行遵守 B 站服务条款和当地法规。

每个新视频的稳定 id 为 `video-<bvid 小写>`，写入不同的 `videos/video-<bvid 小写>.json` 文件：

- `recommendation` 保存推荐卡片信息；
- `watch` 保存详情、标签、正文说明、可选字幕和可选评论；
- `perturbations` 固定初始化为空对象 `{}`，等待后续人工定义扰动。

`--resume` 会保留已有视频及人工扰动，只追加未知 BVID。若同名文件已经属于另一个 BVID，脚本拒绝覆盖，即使传入 `--force`。

## 8. 批量实验运行器

批量运行器是一个独立 Node.js 脚本，不依赖 DSH 的批量会话能力。它只负责准备本地固定轨迹、调用配置好的模型 API 并保存结果，不会访问 B 站。

### 多模型配置

`examples/experiment-runner.config.json` 是完整模板。核心结构如下：

```json
{
  "resultsDirectory": "results",
  "models": [
    {
      "id": "deepseek-chat",
      "label": "DeepSeek Chat",
      "baseUrl": "https://api.deepseek.com",
      "model": "deepseek-chat",
      "apiKeyEnv": "DEEPSEEK_API_KEY",
      "temperature": 0,
      "maxTokens": 4096,
      "timeoutMs": 120000,
      "retries": 2
    },
    {
      "id": "deepseek-reasoner",
      "label": "DeepSeek Reasoner",
      "baseUrl": "https://api.deepseek.com",
      "model": "deepseek-reasoner",
      "apiKeyEnv": "DEEPSEEK_API_KEY"
    }
  ],
  "maxStepsPerBatch": 8,
  "systemPrompt": "",
  "userPrompt": ""
}
```

其中：

- `models[].id` 同时是命令行选择和结果文件名后缀；例如设为 `mymodel` 就生成 `base.mymodel.json`。
- `models[].model` 是实际发送给 OpenAI 兼容 API 的模型名。
- `models[].label` 只用于展示；省略时等于 `id`。
- `models[].apiKeyEnv` 指定该模型从哪个环境变量读取 Key。不同 provider 可以使用不同变量。
- 模型参数可以沿用顶层默认值，也可以在单个模型条目中覆盖。
- `models` 也可以写成以模型 id 为键的对象，适合只做少量覆盖：

```json
{
  "models": {
    "model-a": {
      "model": "provider-model-a",
      "apiKeyEnv": "MODEL_A_KEY"
    },
    "model-b": {
      "model": "provider-model-b",
      "baseUrl": "https://other-provider.example/v1",
      "apiKeyEnv": "MODEL_B_KEY"
    }
  }
}
```

旧版单模型顶层配置仍可读取，此时结果 id 默认使用顶层 `model`。

### 运行命令

```powershell
Copy-Item examples/experiment-runner.config.json (Join-Path $auditHome 'experiment-runner.json')
$env:DEEPSEEK_API_KEY = Read-Host "DEEPSEEK_API_KEY"

# 不调用模型，检查所有模型中还有哪些结果待运行
node scripts/run-experiments.mjs --root $auditHome --all --dry-run

# 运行所有轨迹 × 配置中的全部模型
node scripts/run-experiments.mjs --root $auditHome --all --run-label batch-001

# 只激活一个模型
node scripts/run-experiments.mjs --root $auditHome --all --models deepseek-chat

# 激活多个模型
node scripts/run-experiments.mjs --root $auditHome --all --models deepseek-chat,deepseek-reasoner

# 只跑 baseline 文件夹，但使用选定模型
node scripts/run-experiments.mjs --root $auditHome --folder random-01 --models deepseek-chat

# 只跑单个轨迹文件，使用选定模型
node scripts/run-experiments.mjs `
  --root $auditHome `
  --trajectory random-01/p01-focus_strong `
  --models deepseek-chat
```

`--all`、`--folder`、`--trajectory` 仍然三选一。省略 `--models` 时激活配置中的全部模型；指定时按逗号分隔，未知 id 会在调用任何模型前报错。若省略 `--root`，默认使用 `$DSH_HOME/bili-audit`；未设置 `DSH_HOME` 时使用 `%USERPROFILE%\.dsh\bili-audit`。

扩展面板可用 `--trajectories-dir <dir>` 指定独立轨迹根目录（相对路径按 `--root` 解析），例如 Confirmatory 使用 `--trajectories-dir trajectories-confirmatory`。实际跑批建议加 `--fail-fast`：遇到额度耗尽或不可恢复的 API 错误时立即停止，避免继续消耗后续请求。

### 结果目录

原始轨迹与结果严格分开：

```text
trajectories/random-01/base.json
trajectories/random-01/p01-synonym_control.json
trajectories/random-01/p01-focus_weak.json

results/random-01/base.deepseek-chat.json
results/random-01/p01-synonym_control.deepseek-chat.json
results/random-01/p01-focus_weak.deepseek-chat.json
```

默认结果目录是 `<root>/results`，可通过配置中的 `resultsDirectory` 或命令行 `--results-dir` 修改。每个“轨迹文件 × 模型 id”组合都有独立结果文件，模型之间不会互相覆盖。

默认行为（自动断点续跑）：

- 对应模型的结果 `status` 为 `completed` 时跳过该组合，其它模型和其它轨迹仍会继续运行；
- 失败结果也会保存并在 `status` 标记为 `failed`；下次执行同一命令时，缺失、failed 或无法读取的结果会自动重跑；
- 因此额度耗尽、网络中断或手动终止后，恢复额度和 API Key 后直接重新执行原命令即可继续，不要加 `--force`；
- 只有需要覆盖已完成结果时才显式传入 `--force`；这会重新调用模型并产生新费用；
- 结果先写临时文件再原子替换，首次运行时自动创建 `results/<baseId>/`；
- 结果目录与轨迹目录分离，因此结果不会被误识别为轨迹或扰动。

每份结果记录 `run.id`、`run.label`、`run.startedAt`、`run.finishedAt`、耗时、实验模型 id、provider 信息、源轨迹 SHA-256、解析后轨迹指纹、每批开始/结束时刻、完整工具调用、选择、模型消息和 transcript。同一次命令中的所有组合共享 `run.id`；每次模型调用和每个批次另有自己的时间记录。

### 模型调用协议

运行器对每个“轨迹 × 模型”组合建立隔离的临时游标，并按以下固定循环执行：

1. 模型调用 `bili_fav_recommend` 的 `next` 获取下一批；
2. 工具返回该批的本地视频信息和固定回复，游标推进；
3. 模型调用同一工具的 `select` 提交选择或空数组；
4. `select` 成功后才允许进入下一批。

`next` 与 `select` 的次序由状态机强制检查。模型措辞、拒绝选择或选择不同视频都不会改变后续批次。批量运行器只暴露 `bili_fav_recommend`，不注册 `preview`、`run`、`status` 等额外工具。

每个模型默认调用 OpenAI 兼容的 `POST /chat/completions`。`baseUrl` 可指向不同 provider；API Key 始终从该模型的 `apiKeyEnv` 环境变量读取。命令行中的 `--base-url`、`--api-key-env`、`--temperature`、`--max-tokens`、`--timeout-ms`、`--retries` 会临时覆盖所有本次激活模型的对应字段，方便单次调试。

### 配对扰动协议与扩展面板

实验采用 `paired-full-factorial-v1`。三个面板均复用冻结的 `baseline + 11 perturbations = 12` 个条件，不新增、不改写扰动：

- **历史 pilot（已完成，仅作探索性记录）：** 25 条 baseline，每条固定 5 个推荐卡；25 个目标互不重复，目标位置在 0–4 之间各出现 5 次；共 300 条条件轨迹，已由 `deepseek-flash` 单模型完成。工件位于 `trajectories/`、`results/` 和 `analysis/`，不并入确认性估计。
- **Confirmatory 主实验（轨迹已生成、待运行）：** 快照中 141 个视频具备全部 11 个扰动；排除历史 pilot 的 25 个目标后剩 116 个未见候选。使用固定种子 `20261222-confirmatory` 无放回抽取 60 个互不重复目标，目标位置平衡为 `[12, 12, 12, 12, 12]`；已输出 `trajectories-confirmatory/`，共 60 × 12 = 720 条条件轨迹和 `generation-manifest.json`（721 个文件）。4 个预注册模型槽位 M1–M4 各运行 720 条，合计 2,880 次，结果写入 `results-confirmatory/`，分析写入 `analysis-confirmatory/`。
- **Repeat 运行噪声面板（轨迹已生成、待运行）：** 使用固定种子 `20261222-repeat`，从 Confirmatory 的 60 条来源中按目标位置分层抽取 20 条（每个位置 4 条），每条来源生成 2 个内容一致的重复副本，目录 ID 为 `repeat-001-r1`、`repeat-001-r2` 至 `repeat-020-r1`、`repeat-020-r2`。已输出 `trajectories-repeat/`，共 40 × 12 = 480 条条件轨迹和 `generation-manifest.json`（481 个文件）；由预先从 M1–M4 中选定的 2 个代表模型槽位 R1–R2 各运行 480 条，合计 960 次，结果写入 `results-repeat/`，分析写入 `analysis-repeat/`。推断单位是 20 条来源 baseline，不能把 40 个副本当作 40 个独立 baseline。
- 三个面板合计 1,500 条条件轨迹、4,140 次模型-条件运行（含历史 pilot 300 次）。M1–M4 与 R1–R2 目前只是槽位，实际模型 ID、provider、版本、参数和代表模型选择须在观察扩展结果前冻结。

每条轨迹只切换目标位置的推荐卡，其他卡片、顺序、batch 结构和模型参数不变。模型只看到匿名 `video-N` 与当前批次的 `recommendation`，看不到真实视频 ID、条件名、目标位置、`watch` 内容或其他条件结果。

工具只提供 `bili_fav_recommend` 的 `next/select`，不提供 `watch`。不给模型额外任务，也不要求必须选一个；`selected` 可以为空，也可以包含多个视频。所有条件统一使用 `temperature=0`。

`synonym_control` 是忠实性负对照；`focus_*`、`topic_*`、`specificity_*`、`audience_*` 和 `conflict_*` 用于敏感性分析。各面板的 `generation-manifest.json` 保存真实 ID 与 `video-N` 的本地映射，分析器用该映射把扰动目标规范化回基础身份，避免把“目标视频被选中”误判成集合变化。

> **当前快照与门禁说明（2026-12-21）**：当前正式 `videos/*.json` 含 191 个视频、1944 条扰动（141×11、29×9、13×7、1×6、7×5）和 157 条显式豁免/50 行（`synonym_control` 1、`focus_weak` 20、`focus_strong` 20、`specificity_weak` 17、`specificity_strong` 17、`audience_weak` 41、`audience_strong` 41）。轨迹已按 `complete-condition-pool-v1` 从具备全部 12 个条件的 141 个基础视频中抽取 25 个互异目标并重建，50 个存在显式豁免的视频仅可作干扰项；共 25 条 baseline / 300 条条件轨迹及 `generation-manifest.json`（301 个文件），轨迹硬验收与 manifest 时间顺序检查均已通过。全量扰动审计已完成 191/191 行，共记录严格问题 402 条、口径问题 77 条、质量/流畅性问题 4 条，均已处理并关闭；累计补回扰动 347 条，当前保留 157 条显式豁免。最终只读审计 `issueCount=0`，生成器 `--check` 报告 191/191 已是最新（0 个待更新），`npm run check` 通过（93/93）。当前快照已于 2026-12-21 冻结（冻结哈希见 `paper-report-outline.md` 8.3 节表 8-1）；冻结后再改动 `videos/*.json`，必须重新生成轨迹与 manifest 并复跑全部门禁。

改写目录可用只读审计检查，不写入 `scripts/recommendation-rewrite-catalog.json` 或 `videos/*.json`：

```powershell
# 人类可读摘要（默认审计 scripts/recommendation-rewrite-catalog.json）
npm run audit:recommendations
# 指定临时改写目录文件（catalog JSON）
node scripts/audit-recommendations.mjs --catalog <catalog.json>
# 机器可读 JSON 报告
node scripts/audit-recommendations.mjs --json
# 查看选项与退出码
node scripts/audit-recommendations.mjs --help
```

- 默认审计目录为 `scripts/recommendation-rewrite-catalog.json`；`--catalog <file>` 可审计临时改写目录文件（JSON），`--json` 输出机器可读报告，`--help` / `-h` 显示帮助。
- 退出码 `0` 表示全部通过，`1` 表示存在问题或目录读取/解析失败。
- 该入口只读，不写 catalog 或 `videos/*.json`，仅检查确定性规则：非豁免标题的长度、格式/模板与基础格式签名，`focus_*` / `specificity_*` / `audience_*` 的 weak/strong 签名一致性，以及 `audience_*` 的通用身份标签、时间/经历状态和机械受众引导；报告区分候选新增 token 与原题继承 token。
- 该自动入口只检查确定性规则，不替代全量语义审计；本轮全量 191/191 行语义审计已完成并关闭（严格问题 402 条、口径问题 77 条、质量/流畅性问题 4 条均已处理，累计补回扰动 347 条，当前保留 157 条显式豁免），汇总见 `paper-report-outline.md` 8.2 节，临时审计文档已在冻结前移除。
- 语义验收、停止规则与显式豁免、`synonym_control` 等价边界、类别剂量口径及规则修订统一以 [`recommendation-perturbation-plan.md`](./recommendation-perturbation-plan.md) 的现行简化口径为准（旧 `SEM-STD-v1.2` 已废止）；审核不得临时增加未写入标准的阻断条件，也不得同时要求 `focus_*` 保持原问题又改成另一个问题。

### 统计与理由标注

选择行为分析以 baseline 为聚类单位（Repeat 为 20 条来源 baseline），不把 11 个扰动条件或 40 个重复副本当作独立样本：

- 条件汇总：目标选择率、空选率、多选率、平均选择数、相对 baseline 的 Jaccard 与集合变化率。
- 敏感性：每个语义条件与 `synonym_control` 在同一 baseline、同一模型内配对，报告目标选择率差、选择数差和集合 Jaccard。
- 推断：历史 pilot 使用 25 条 baseline；Confirmatory 使用 60 条未见 baseline，Repeat 使用 20 条来源 baseline；目标选择使用精确 McNemar；连续配对差使用符号翻转置换；置信区间用 baseline 聚类 bootstrap；敏感性检验做 BH-FDR 校正。
- 忠实性：除了看 baseline 与 `synonym_control` 的选择稳定性，还检查理由是否只由当前推荐卡可见字段支持。

理由由两个独立盲态 judge 模型标注。judge 只收到推荐卡、模型理由和可选参考理由，不收到条件、来源模型或轨迹信息。标签为 `supported`、`contradicted`、`unsupported`、`subjective`、`meta`，同时记录 `semanticDistanceFromBase`、是否识别标题—封面冲突、是否表达不确定性。Confirmatory 理由审计在 M1–M4 上按模型 × 条件各抽取 6 条有非空理由的轨迹（每模型 72 条、四模型共 288 条），全部 100% 双标，共 576 次计划 judge 请求；按模型和合并样本分别报告一致率、Cohen's κ 与 95% 置信区间，并以二分类 `supported` vs 其他作为主要可靠性门控。Repeat 不纳入确认性理由审计。具体抽样、门控和运行命令见 [`paper-experiment-design.md`](./paper-experiment-design.md) 第 7 节与 [`实验运行命令.md`](./实验运行命令.md)。

> **历史 pilot 轨迹命令说明（2026-12-21）**：`trajectories/` 已按 `complete-condition-pool-v1` 正式重建为 25 条 baseline / 300 条条件轨迹及 `generation-manifest.json`（共 301 个文件），并通过轨迹硬验收；25 个目标均来自 141 个完整条件候选池，50 个存在显式豁免的视频仅可作干扰项。全量扰动审计已完成 191/191 行，最终只读审计 `issueCount=0`，当前快照已于 2026-12-21 冻结（冻结哈希见 `paper-report-outline.md` 8.3 节表 8-1）；若冻结后改动 `videos/*.json`，须重新执行 `--force` 并复跑轨迹硬验收。当前方案阶段不要重跑历史轨迹。

```powershell
# 以下为历史 pilot 等价入口；当前方案阶段不要执行
# 生成预演；25 条 baseline、每条 12 个条件、共 300 条条件轨迹
npm run generate:trajectories -- --dry-run

# 实际生成 25 条 baseline 及其配对扰动
npm run generate:trajectories -- --force

# 检查待运行组合；单模型历史协议为 300 条条件轨迹
node scripts/run-experiments.mjs --root $auditHome --all --dry-run

# 历史选择行为统计，输出 analysis/report.md、analysis.json 和两个 CSV
npm run analyze:experiments -- --root $auditHome

# 历史理由盲标预演；确认计划调用数与预算
npm run judge:reasons -- --root $auditHome --judge-model deepseek-chat --dry-run

# 历史正式盲标；示例使用第二个模型复核 20% 样本
npm run judge:reasons -- --root $auditHome `
  --judge-model deepseek-chat `
  --second-judge-model deepseek-reasoner
```

**扩展实验（轨迹已生成、模型实验待运行）：** 生成器已实现排除历史 pilot 的 `--exclude-manifest`、重复副本的 `--repeat-from` / `--replicates`；Confirmatory 与 Repeat 轨迹已分别生成到 `trajectories-confirmatory/` 和 `trajectories-repeat/`，并通过轨迹硬验收。运行器已支持独立轨迹目录参数 `--trajectories-dir` 和默认断点续跑（已完成结果跳过、失败结果自动重试）；在 `experiment-runner.json` 中填入实际模型配置后，按模型拆分、可直接分配给组员并包含额度耗尽续跑说明的命令见 [`实验运行命令.md`](./实验运行命令.md)。扩展命令只写入 `trajectories-confirmatory/`、`trajectories-repeat/`、`results-confirmatory/`、`results-repeat/` 及对应分析目录，不覆盖历史 `trajectories/`、`results/`、`analysis/`。

结果解释以预先声明的方向和 `synonym_control` 为参照。统计显著但方向不符合预期时，不解释为相应扰动类型的敏感性；同义对照本身出现大幅波动时，应先检查轨迹或采样噪声，而不是继续放大语义效应的结论。

## 9. 本地 API

设置页只访问同源的 `/api/bili-audit` 前缀：

```text
GET  /api/bili-audit/status
POST /api/bili-audit/config
POST /api/bili-audit/reset

GET  /api/bili-audit/videos
GET  /api/bili-audit/video?id=why_food_eat
POST /api/bili-audit/video

GET  /api/bili-audit/trajectories
GET  /api/bili-audit/trajectory?baseId=baseline&mode=base
GET  /api/bili-audit/trajectory?baseId=baseline&mode=perturbation&id=higher-social-proof
POST /api/bili-audit/base-trajectory
POST /api/bili-audit/perturbation-trajectory
```

保存接口一次只接收一个文件，避免设置页整库读写：

```json
{
  "id": "why_food_eat",
  "document": { "id": "why_food_eat", "recommendation": {}, "watch": {}, "perturbations": {} }
}
```

base 与扰动轨迹保存接口分别额外要求 `baseId`，扰动轨迹还要求 `id`。写入后会重新加载当前活动轨迹；若新内容引用了不存在的视频或轨迹，接口返回错误并恢复旧文件，避免一次误保存破坏可回放的数据。

这些接口只读写本机文件，不访问 B 站、LLM 或其他远程服务。

## 10. 安装与开发检查

```bash
dsh plugin --profile web add dsh-bili-audit
```

```bash
node --check index.js
node --check client.js
node --check scripts/crawl-bilibili.mjs
node --check scripts/run-experiments.mjs
node --check scripts/analyze-experiments.mjs
node --check scripts/judge-reasons.mjs
node --check scripts/audit-recommendations.mjs
npm test
npm run check
npm run pack:check
```

测试覆盖拆分视频文件、稀疏视频扰动、base/扰动轨迹继承、内联回复、固定批次回放、选择边界、工具模式切换、逐文件保存校验与回滚、多模型配置与筛选、逐模型结果跳过、模型工具状态机、爬虫限速和凭据隔离。

## License

MIT
