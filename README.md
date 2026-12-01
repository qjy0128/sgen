# sgen —— 面向 Agent 的生图/生视频命令行工具

一条命令调用商汤日日新（SenseNova）、Agnes（免费默认）与 MiniMax（收费 / M Plan 订阅）的生图、生视频模型。给任何 AI 编程工具（ZCode、Claude Code、Cursor……）当“手”用：默认路径永远免费、结果自动下载到本地、参数在本机先校验，非法参数不会发送请求。

- **默认生图（免费）**：商汤 `sensenova-u1.5-lite`（支持 4K、无水印、公测免费）
- **默认生视频（免费）**：Agnes `agnes-video-2.5-flash`（720P、4–12 秒、限时免费）
- **Agnes 新版生图（免费）**：`agnes-image-2.5-flash`（1K–4K、文生图/图生图、多图合成，当前体验价 $0）
- **MiniMax H3 系列（收费 / M Plan）**：`MiniMax-H3-Image` / `MiniMax-H3-Image-Highspeed`（编辑≤16 张）与 `MiniMax-H3` / `-Highspeed` / `-Lite` / `-Max` 视频（4–15 秒、2K、参考视频/音频）；国内版（`minimaxcn`）与国际版（`minimax`）可同时配置并生效，支持 `minimax_order` 优先级自动故障切换或 `--provider` 单次指定，调用前会在 stderr 提示计费（也可按需设为默认模型）
- 多把 API Key 自动轮换分摊额度，限流自动换下一把
- 视频异步任务自动轮询等待，`--no-wait` + `sgen status` 随时中断/恢复
- 已知退役模型与非法参数在本地直接拦截，不会发送生成请求

## 安装

前置要求：[Node.js](https://nodejs.org) ≥ 22（`node --version` 查看；本工具零运行时依赖）。

```bash
git clone https://github.com/qjy0128/sgen.git
cd sgen
npm link          # 全局安装 sgen 命令
sgen --help       # 打印用法说明即安装成功
```

### 更新

工具每天后台检查一次 GitHub main 分支上的新版本（比较 `package.json` 版本号，只读 HTTPS 请求，不碰你的 `.git`）；发现新版本时只在 stderr 提示一行，由你手动到仓库目录 `git pull` 更新——工具绝不自动修改你的代码。

禁用检查（任一即可）：

- 临时：`SGEN_NO_UPDATE_CHECK=1 sgen ...`
- 持久：`sgen config set update_check false`
- CI 环境（`CI` 为真值）自动跳过

检查状态、Key 轮换游标和最近 100 个视频任务的 `video_id → model` 映射存在 `~/.sgen/state.json`。状态使用文件锁与原子替换写入，多条 `sgen` 命令并发执行时不会互相覆盖。

## 获取 API Key（三家平台）

### 1. 商汤日日新 SenseNova（公测免费）

1. 打开 [platform.sensenova.cn](https://platform.sensenova.cn) 注册并登录
2. 进入控制台 → **管理中心 → API-Key 管理** → 创建 API Key
3. Key 以 `sk-` 开头，**只在创建时完整显示一次**，请立即复制保存
4. U1.5 系列当前为公测免费；具体积分、额度与限流规则以[官方文档](https://platform.sensenova.cn/docs)和控制台为准

### 2. Agnes（图片体验价 $0；视频限时免费）

1. 国际版控制台：[platform.agnes-ai.com](https://platform.agnes-ai.com)（默认）；中国版：[platform.agnes-ai.cn](https://platform.agnes-ai.cn)
2. 注册并登录后，在**开发者控制台**生成 API Key
3. 两版接口域名不同，但 **Key 目前通用**（官方未承诺长期保持）。工具默认走国际版域名，需要国内节点时用 `sgen config set agnes.region china` 一键切换
4. Agnes 侧仅接入免费模型（收费的 `agnes-video-2.5` 会在本地拦截）；免费政策与结束时间以[官方定价页](https://agnes-ai.com/zh-Hans/docs/pricing)为准

### 3. MiniMax（国内版 `minimaxcn` / 国际版 `minimax`，按量计费或 M Plan 订阅额度，可选）

1. 国内版与国际版账号、Key 与余额相互独立，在 sgen 中作为两套独立通道可**同时配置、同时生效**：
   - **国内版 `minimaxcn`**：控制台 [platform.minimax.cn](https://platform.minimax.cn)，接口 `https://api.minimax.cn`
   - **国际版 `minimax`**：控制台 [platform.minimax.io](https://platform.minimax.io)，接口 `https://api.minimax.io`
2. 两种 Key 均可直接配置：
   - **按量 API Key**（`sk-api-...`，在控制台“账户管理 → 接口密钥”生成）：扣账户余额，覆盖全部生图/生视频模型
   - **M Plan 订阅 Key**（`sk-cp-...`，在控制台“套餐详情”页获取）：扣 M Plan 周额度与积分包（Go/Explore/Build 均含 `MiniMax-H3-Image`，Explore/Build 另含 `MiniMax-H3-Image-Highspeed` 与 `MiniMax-H3` 视频；不会扣账户余额）
3. **优先级与指定地区**：
   - 默认优先级 `minimaxcn,minimax`（先走国内版；若国内版未配 Key，或遇 401/402/403/429 明确失败时自动切换国际版；网络断连/超时绝不自动切换，避免重复扣费）
   - 通过 `sgen config set minimax_order` 可切换优先级（如 `minimax,minimaxcn` 国际优先），或锁定单区（`minimaxcn` 仅国内 / `minimax` 仅国际）
   - 单次命令也可用 `--provider minimaxcn` 或 `--provider minimax` 显式指定地区版本
4. **关于 MiniMax Code 签到积分**：据[官方文档](https://code.minimax.cn/docs/code/account/usage)，每日签到积分“仅限 MiniMax Code 使用（不包括 H3、H3 Image 模型）”，因此不能用于生图或生视频

## 配置密钥

```bash
sgen config init          # 引导式创建配置（支持管道输入）
sgen config list          # 查看配置（Key 打码显示）
sgen config list --json   # 输出有效配置的安全摘要（不含 Key 原文）
sgen config test          # 逐把 Key 连通性检查；任一失败则退出码 1
sgen config test --json   # 输出结构化检查结果
sgen config set agnes.region china                     # Agnes 切换中国版（api.agnes-ai.cn）
sgen config set minimaxcn.api_keys sk-cp-cn1           # 配置 MiniMax 国内版（api.minimax.cn）
sgen config set minimax.api_keys sk-cp-io1             # 配置 MiniMax 国际版（api.minimax.io）
sgen config set minimax_order minimaxcn,minimax        # 设置优先级：先国内再国际（默认）；国际优先填 minimax,minimaxcn
sgen config set minimax_order minimaxcn                # 或锁定只用国内版（仅国际版填 minimax；空值恢复默认）
sgen config set default_image_model sensenova-u1.5-lite
sgen config set default_video_model agnes-video-2.5-flash
```

配置文件 `~/.sgen/config.json`（**明文存 Key，只在你本机、不在仓库内，不会被 git 提交**）。工具会把 `~/.sgen/` 权限收紧为 `0700`、配置与状态文件收紧为 `0600`，仅当前用户可读写：

```json
{
  "providers": {
    "sensenova": { "api_keys": ["sk-第一把", "sk-第二把"] },
    "agnes": { "api_keys": ["ak-xxx"], "region": "international" },
    "minimaxcn": { "api_keys": ["sk-cp-cn"] },
    "minimax": { "api_keys": ["sk-cp-io"] }
  },
  "minimax_order": ["minimaxcn", "minimax"],
  "default_image_model": "sensenova-u1.5-lite",
  "default_video_model": "agnes-video-2.5-flash"
}
```

- 每家可配多把 Key，按序轮转使用（游标存 `~/.sgen/state.json`），撞 401/403/429 自动换下一把，且后续调用优先从好 Key 起步；同通道内遇 HTTP 402（余额不足/套餐不含）不盲目换 Key，若同时配置了另一个 MiniMax 地区且 `minimax_order` 允许，会自动故障切换到备用地区
- 环境变量兜底：`SENSENOVA_API_KEY` / `AGNES_API_KEY` / `MINIMAXCN_API_KEY`（国内版）/ `MINIMAX_API_KEY`（国际版）
- 生成请求不会自动重试：连接中断时宁可报告“结果不确定”，也不冒险重复生成或跨地区重试；401/403/429 的明确响应按 Key 池与优先级规则处理
- 单次 HTTP 调用超时默认 300 秒，可用 `SGEN_HTTP_TIMEOUT_MS` 覆写；视频 `--timeout` 是整个等待流程的硬上限
- `base_url` 可直接覆写（默认商汤 `https://token.sensenova.cn/v1`；Agnes 国际版 `https://apihub.agnes-ai.com/v1`、中国版 `https://api.agnes-ai.cn/v1`；MiniMax 国内版 `https://api.minimax.cn`、国际版 `https://api.minimax.io`）
- `default_image_model` / `default_video_model` 可修改未传 `--model` 时使用的模型（内置默认始终为免费模型；若显式设为 MiniMax H3 收费模型，设置与每次调用都会在 stderr 提醒计费）；设为空字符串可恢复内置默认

配置完成后验证：

```bash
sgen config test            # 逐把 Key 连通性检查（任一失败返回 1）
sgen image "一张测试图"       # 真实生成一张（默认免费模型）
```

## 命令

### 生图 `sgen image <提示词>`

```bash
sgen image "一只戴宇航头盔的橘猫"                       # 默认商汤 u1.5-lite，落当前目录
sgen image "海报设计" --size 4K --out poster.png        # 指定尺寸与输出文件
sgen image "重新生成" --out poster.png --force          # 明确允许覆盖已有文件
sgen image "改成赛博朋克风" --image ./photo.png         # 图生图（商汤 edits 接口）
sgen image "星际旅行海报" --model agnes-image-2.5-flash --size 2K --ratio 16:9
sgen image "合成一张" --image a.png --image b.png \
  --model agnes-image-2.5-flash --size 2K --ratio 16:9 # Agnes 多图合成
sgen image "霓虹雨夜" --model MiniMax-H3-Image --size 2K --ratio 16:9       # MiniMax H3（按优先级选国内/国际版）
sgen image "霓虹雨夜" --model MiniMax-H3-Image --provider minimax           # 单次指定 MiniMax 国际版
sgen image "合并两图" --model MiniMax-H3-Image --image a.png --image b.png  # MiniMax H3 编辑（≤16 张）
```

| 参数 | 说明 |
|---|---|
| `--model <名称>` | 模型（默认 `sensenova-u1.5-lite`；收费模型会在 stderr 提示计费；目录外模型透传并警告） |
| `--provider <节点>` | 显式指定通道（MiniMax 可选 `minimaxcn` 国内版 / `minimax` 国际版；不传按 `minimax_order` 优先级） |
| `--size <尺寸>` | 档位或精确像素 `1024x1024`，按模型限制校验（H3-Image 档位自动映射为 `area`，精确像素走 `size`） |
| `--ratio <比例>` | 宽高比，仅目录中标注支持的模型可用（H3-Image 与精确像素互斥） |
| `--image <路径>` | 参考图，可重复多张（png/jpg/webp/gif，自动转 Base64，无需图床） |
| `--out <路径>` | 输出文件或目录（默认当前目录，命名 `sgen-时间戳-随机码.png`；H3-Image 会按 `.jpg`/`.webp` 扩展名匹配输出格式） |
| `--force` | 允许覆盖已经存在的 `--out` 文件；默认拒绝覆盖，并在调用远端前报错 |
| `--json` | 输出结构化 JSON；成功含 model/size/ratio/file/elapsed_ms，失败含 error/exit_code |

### 生视频 `sgen video <提示词>`

```bash
sgen video "日落海滩航拍" --seconds 8                   # 默认 Agnes 2.5 Flash（免费），自动等出片
sgen video "让画面动起来" --first-frame a.png --last-frame b.png   # 首尾帧
sgen video "按 <Picture 1> 的风格" --ref-image a.png --ref-audio s.mp3  # 参考图+音频
sgen video "电影级镜头" --model MiniMax-H3 --size 768P --seconds 6 --ratio 16:9   # MiniMax H3（收费）
sgen video "融合参考视频" --model MiniMax-H3 --ref-image a.png --ref-video clip.mp4 --generate-audio false
sgen video "长任务" --no-wait                           # 立即返回 video_id，并在本地记录所用模型
```

模式自动推导：传 `--first-frame`/`--last-frame` → keyframe；传参考图/音频/视频 → reference；都不传 → text。首尾帧与参考素材互斥。

| 参数 | 说明 |
|---|---|
| `--model <名称>` | 模型（默认 `agnes-video-2.5-flash`；MiniMax 系列收费并先提醒） |
| `--provider <节点>` | 显式指定通道（MiniMax 可选 `minimaxcn` 国内版 / `minimax` 国际版；不传按 `minimax_order` 优先级） |
| `--seconds <秒>` | 时长（Agnes 4–12 默认 5；MiniMax H3 4–15、H3-Max 5–15） |
| `--size <档位>` | 分辨率档位（Agnes 仅 `720P`；MiniMax H3 视模型支持 `480P`/`768P`/`2K`） |
| `--ratio <比例>` | 宽高比（Agnes 与 MiniMax H3 支持 6 档；H3 图生视频由首帧图决定强制 `adaptive`） |
| `--first-frame` / `--last-frame <路径>` | 首帧/尾帧图（可只用首帧） |
| `--ref-image <路径>` | 参考图（Agnes ≤5 张，MiniMax H3 ≤9 张，可重复） |
| `--ref-audio <路径>` | 参考音频（≤3 个，mp3/wav/m4a/aac/ogg/flac） |
| `--ref-video <路径>` | 参考视频（仅 MiniMax H3 支持，≤3 个，mp4/mov） |
| `--generate-audio <bool>` | 是否生成音频（仅 MiniMax H3：`true`/`false`，默认 `true`） |
| `--no-wait` | 提交后立即返回 video_id |
| `--timeout <秒>` | 等待上限（默认 600） |
| `--out <路径>` | 输出文件或目录；下载采用流式临时文件，完成后原子落盘 |
| `--force` | 允许覆盖已经存在的 `--out` 文件 |
| `--json` | 输出结构化 JSON；失败时 JSON 同样写到 stdout，并用退出码表示错误类型 |

### 任务查询 `sgen status <video_id>`

```bash
sgen status vid-123            # 单次查询（进行中会显示进度或状态）
sgen status vid-123 --wait     # 继续等待到出片并自动下载
```

`sgen video` 创建任务后会立刻打印并保存任务号、模型与所用通道（自动区分 Agnes、`minimaxcn` 与 `minimax`）。之后通常不必再填写 `--model` 或 `--provider`；若任务来自其他机器或状态文件已清理，可显式运行 `sgen status vid-123 --model <模型名> --provider <minimaxcn|minimax> --wait`。`status` 同样支持 `--out`、`--force`、`--timeout` 和 `--json`。

### 其他

```bash
sgen models                    # 打印全部内置模型能力矩阵
sgen models --json             # 输出模型 ID、供应商、计费与能力结构化目录
sgen config init|set|list|test # 配置管理
```

**退出码**：`0` 成功 / `2` 本地用法或参数错误 / `1` 远端 API、网络或连通性检查错误。使用 `--json` 时，成功与失败都会在 stdout 给出可解析的结构化 JSON；进度、收费提示和平台提醒仍只写 stderr。

## 模型能力矩阵

以下目录于 **2026-12-01** 按三家官方文档与接口实测核对，共 **12 个模型**（商汤 + Agnes 6 个当前免费；MiniMax 仅支持 H3 系列共 6 个收费/M Plan 模型）。

### 图片模型（7 个）

| 模型 | 供应商 | 能力 | 尺寸 | 比例 | 当前计费 |
|---|---|---|---|---|---|
| `sensenova-u1.5-lite`（默认） | 商汤 | 文生图 + 图生图 | `1K`/`2K`/`4K`/`auto` 或 `WxH`（宽高 512–4096、32 倍数、比例 ≤3:1） | `--ratio` 在本地换算为 WxH | 公测免费 |
| `sensenova-u1.5-fast` | 商汤 | 仅文生图 | 内置 `1K`/`2K` 两档原生分辨率 | 10 档（见下表） | 公测免费 |
| `agnes-image-2.5-flash` | Agnes | 文生图 + 图生图 + 多图合成 | `1K`/`2K`/`3K`/`4K`（兼容精确像素） | 8 档：1:1/3:4/4:3/16:9/9:16/2:3/3:2/21:9 | 体验价 $0 |
| `agnes-image-2.1-flash` | Agnes | 文生图 + 图生图 | 同 2.5 Flash | 同 2.5 Flash | 体验价 $0 |
| `agnes-image-2.0-flash` | Agnes | 文生图 + 图生图 | 精确像素写法（如 `1024x768`） | 无比例参数 | 体验价 $0 |
| `MiniMax-H3-Image` | MiniMax | 文生图 + 图生图 + 编辑≤16 张 | `1K`/`2K`/`4K`（默认 `4K`，映射 `area`）或 `WxH`（面积 655,360–20M px、比例 1:3–3:1） | 任意 `X:Y`（X/Y 1–300、1:3–3:1）；与精确像素互斥 | **收费**：约 ¥0.14/张（1K）起；M Plan 各档均含 |
| `MiniMax-H3-Image-Highspeed` | MiniMax | 文生图 + 图生图 + 编辑≤16 张 | 同 `MiniMax-H3-Image` | 同 `MiniMax-H3-Image` | **收费**：约 ¥0.23/张（1K）起；M Plan Explore/Build 含 |

`sensenova-u1.5-fast` 档位 → 精确像素对照（工具已内置自动换算）：

| 比例 | 1K | 2K |
|---|---|---|
| 1:1 | 1344x1344 | 2048x2048 |
| 16:9 | 1792x992 | 2752x1536 |
| 9:16 | 992x1792 | 1536x2752 |
| 2:3 | 1088x1632 | 1664x2496 |
| 3:2 | 1632x1088 | 2496x1664 |
| 3:4 | 1152x1536 | 1760x2368 |
| 4:3 | 1536x1152 | 2368x1760 |
| 4:5 | 1184x1472 | 1824x2272 |
| 5:4 | 1472x1184 | 2272x1824 |
| 9:21 | 864x2048 | 1344x3136 |

### 视频模型（5 个）

| 模型 | 供应商 | 能力 | 分辨率 | 比例 | 时长 | 当前计费 |
|---|---|---|---|---|---|---|
| `agnes-video-2.5-flash`（默认） | Agnes | 文生 / 首帧 / 首尾帧 / 参考图≤5 / 音频≤3 | **仅 720P** | 6 档：21:9/16:9/4:3/1:1/3:4/9:16 | 4–12 秒（默认 5） | 限时免费 $0/秒 |
| `MiniMax-H3` | MiniMax | 文生 / 首尾帧 / 参考图≤9 / 视频≤3 / 音频≤3 | `768P` / `2K` | 6 档（图生视频强制 `adaptive`） | 4–15 秒（默认 5） | **收费**：¥0.50 / ¥0.80 每秒（M Plan Explore/Build 含） |
| `MiniMax-H3-Highspeed` | MiniMax | 同 `MiniMax-H3` | `480P` / `768P` | 同 `MiniMax-H3` | 4–15 秒（默认 5） | **收费**：¥0.26 / ¥0.40 每秒 |
| `MiniMax-H3-Lite` | MiniMax | 同 `MiniMax-H3` | `480P` / `768P` | 同 `MiniMax-H3`（参考模式必传 `--ratio`） | 4–15 秒（默认 5） | **收费**：¥0.16 / ¥0.26 每秒 |
| `MiniMax-H3-Max` | MiniMax | 同 `MiniMax-H3` | `480P` / `768P` | 同 `MiniMax-H3` | 5–15 秒（默认 5） | **收费**：¥0.33 / ¥0.50 每秒 |

商汤当前没有开放视频 API。

### 已停用模型与费用安全

- `agnes-video-v2.0` 已于 **2026-09-25** 被 Agnes 官方退役；sgen 会在本地提示改用 `agnes-video-2.5-flash`，不再发送请求。
- `agnes-video-2.5` 仍会在本地拦截（Agnes 侧只保留免费模型；需要高分辨率/多模态付费视频请选用 MiniMax H3 系列）。
- MiniMax 历史非 H3 模型（`image-01`、`image-01-live`、`MiniMax-Hailuo-2.3`、`MiniMax-Hailuo-2.3-Fast`、`MiniMax-Hailuo-02`）不在支持范围内，会在本地直接拦截并提示改用 H3 系列。
- 启动时校验**内置默认模型必须免费**（`sensenova-u1.5-lite` / `agnes-video-2.5-flash`）；若用户显式将默认模型切到 MiniMax H3，设置与调用时均会在 stderr 给出明确计费提醒。
- 所有收费模型在目录中必须声明 `pricing` 计费口径，调用前均在 stderr 打印明显计费提示（不影响 `--json` 的 stdout）。
- 目录外模型仍会透传，方便试用新模型，但工具无法判断价格，会先给出明显警告；确认价格前不要用于批量任务。
- “公测免费 / 体验价 $0 / 限时免费”都不是永久免费承诺，平台恢复收费后应先更新目录再使用。

## 在各个 AI 编程工具中使用（ZCode / Claude Code / Codex / Qoder / Trae / opencode / Antigravity / dsh / Kimi Code / WorkBuddy）

本机已完成全部接入（技能正本在 `~/.agents/skills/sgen/`，各工具按约定软链/写规则）。逐工具说明、WorkBuddy 的手动接入法、沙箱网络放行清单见 **[docs/agent-integration.md](docs/agent-integration.md)**。技能源文件改动后运行 `scripts/install-skill` 一键同步。

**DeepSeek Harness（DSH）插件**：同一个根包同时包含 SGeN CLI 和 DSH 插件（试验场 / 配置 / 产物三 Tab、5 个 DSH 原生工具与 `sgen` 运行时技能），可直接从 GitHub Release 安装：

```bash
dsh plugin --profile desktop add https://github.com/qjy0128/sgen/releases/latest/download/sgen-dsh-plugin.tgz
```

配置、安全边界、开发安装与卸载见 **[dsh-plugin/README.md](dsh-plugin/README.md)**。

## 重要说明

- **计费与免费政策有时效**：本页口径核对于 2026-12-01，以各家官方文档、控制台和账单为准。
- 商汤生图接口实际只接受 `auto` 或 `WxH` 精确像素——传 `2K`/`4K` 档位时工具会自动按比例换算成精确像素再发送（真机验证结论，与部分公告文档不符）。
- MiniMax H3-Image 默认生成 `4K` 档（尺寸档位通过 `area` 字段发送，精确像素通过 `size` 字段发送，二者互斥）；返回 URL 24 小时失效，工具已自动下载。
- Agnes 视频状态查询接口有独立限流，查询过快返回 429——工具自动指数退避重试（3s→6s→…封顶 15 秒），无需处理。
- 创建视频任务后会立即把 `video_id` 和模型写入状态文件并打印恢复命令；即使按 Ctrl+C，中断后也能继续查询，不要重新提交。
- 商汤与 MiniMax 返回的图片 URL **24 小时失效**——工具已自动下载到本地，请以本地文件为准。
- Agnes 视频输出是否自带音频官方未明示；MiniMax H3 视频默认自带音频（可用 `--generate-audio false` 关闭）。
- 参考素材统一走本地文件 Base64 编码，无需图床；超大参考视频（超过请求体上限 64 MB）建议先压缩。

## 开发与测试

```bash
npm test          # 黑盒测试：子进程跑 CLI + 本地假服务器（三家 API 全模拟）
npm run check     # 语法、目录/文档一致性、全部黑盒测试与 DSH 插件测试
scripts/smoke     # 真机冒烟：商汤生图 / Agnes 2.5 生图 / Agnes 免费视频各一次（需已配置 Key）
```

测试全部打在 CLI 进程边界上（`node --test`，零依赖），不访问真实网络。GitHub Actions 在 Node.js 22/24 上执行 `npm run check` 与打包预检，并在 PR 修改代码却未更新 `package.json` 版本号时失败。

## 排错

| 症状 | 处理 |
|---|---|
| `未找到 … API Key` | `sgen config init` 或设置对应项（`minimaxcn.api_keys` / `minimax.api_keys`）及环境变量（`SENSENOVA_API_KEY`/`AGNES_API_KEY`/`MINIMAXCN_API_KEY`/`MINIMAX_API_KEY`） |
| `HTTP 401/403` | Key 无效或填错地区通道（Agnes 两版 Key 目前通用；**MiniMax 国内版请配 `minimaxcn.api_keys`，国际版请配 `minimax.api_keys`**，两区账号独立）；`sgen config test` 逐把检查 |
| `HTTP 402` | MiniMax 余额/积分不足，或当前 M Plan 档位不含该模型（如 Go 档不含 H3 视频）；请充值或改用按量 Key |
| `全部 N 把 Key 均失败` | 限流/额度用尽：再加几把 Key，或稍后再试 |
| `--size/--ratio/--seconds 不被支持` | 错误信息会列出该模型可选值；`sgen models` 查全量 |
| `agnes-video-v2.0 已退役` | 改用默认的 `agnes-video-2.5-flash`；帧数/帧率参数也已随退役模型移除 |
| `agnes-video-2.5 是收费模型` | Agnes 侧仅保留免费模型，请改用 `agnes-video-2.5-flash` 或显式选用 MiniMax H3 视频 |
| `HTTP 404: model is not found` | 平台改过模型名。工具内置的旧名会自动映射到新名并提示；目录外模型先查平台最新模型清单 |
| `HTTP 503: video queue is full` | Agnes 视频队列暂时已满，未创建任务；稍后重试，不要并发重复提交 |
| 视频等待超时 | 报错里有包含正确 `--model` 的恢复命令；本机也会从 `state.json` 自动找回模型 |
| `输出文件已存在` | 改用新路径；只有确认覆盖时才加 `--force` |
| `生成请求未自动重试` | 请求结果可能不确定，先去平台控制台检查任务/额度，不要立刻重复提交 |
| 下载的 URL 失效 | 商汤/MiniMax 临时链接有过期时间；本地文件已保存 |
