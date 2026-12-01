---
name: sgen
description: "本地生图/生视频命令行工具（商汤 SenseNova + Agnes 免费默认，另支持 MiniMax 收费/M Plan 模型）。用户要生成图片、画图、海报、配图、插图、文生图、图生图、改图、多图合成，或生成视频、文生视频、图生视频（图片动起来）、首尾帧、参考图/音频/视频生视频时，直接运行 sgen 命令，不要自己写 HTTP 调用。编程过程中需要任何视觉素材也用它。反触发：图片理解/看图问答、界面截图，不用本工具。"
---

# sgen：生图与生视频（商汤 / Agnes 免费默认 + MiniMax）

## 何时使用

用户（或任务）需要**产出**图片/视频文件时。命令输出就是本地文件路径，拿到即可继续用（嵌入文档、预览、加工）。

前置检查：`which sgen`。不存在则到 `~/Coding/sgen` 运行 `npm link`；报缺 Key 则提示用户运行 `sgen config init`。

## 命令速查

```bash
# 生图（默认商汤 sensenova-u1.5-lite，公测免费、可 4K、无水印）
sgen image "一只戴宇航头盔的橘猫" --size 2K
sgen image "改成赛博朋克风" --image ./photo.png              # 图生图（本地路径，可多张 --image）
sgen image "海报" --model agnes-image-2.5-flash --ratio 16:9 --size 2K
sgen image "电影海报" --model MiniMax-H3-Image --size 2K --ratio 16:9   # MiniMax（按优先级选国内/国际版，也可加 --provider minimaxcn|minimax）

# 生视频（默认 Agnes agnes-video-2.5-flash，限时免费、720P、自动等待出片）
sgen video "日落海滩航拍" --seconds 8
sgen video "图片动起来" --first-frame a.png                 # 首帧生视频（可加 --last-frame 做首尾帧）
sgen video "按 <Picture 1> 风格" --ref-image a.png --ref-audio s.mp3   # 参考素材（图≤5 张）
sgen video "参考视频生成" --model MiniMax-H3 --ref-image a.png --ref-video clip.mp4 --generate-audio false
sgen video "长任务" --no-wait                                # 立即返回 video_id，并自动记住所用模型
sgen status <video_id> --wait                                # 回来续等并自动下载
```

通用：`--out <路径>` 指定输出；已有文件默认不覆盖，确认覆盖才加 `--force`；`--json` 成功和失败都输出结构化 JSON；`sgen models` 查全部模型与限制。
退出码：0 成功 / 2 参数或配置错 / 1 API 或网络错。

## 模型限制速查（非法参数会被本地拦截并列出可选值）

| 模型 | 用途 | 关键限制 | 当前价格 |
|---|---|---|---|
| `sensenova-u1.5-lite`（默认图） | 文/图生图 | 1K/2K/4K 或 WxH（512–4096、32 倍数、≤3:1）；--ratio 本地换算 | 公测免费 |
| `sensenova-u1.5-fast` | 文生图 | 1K/2K 两档原生分辨率；比例 16:9–9:21 共 10 档 | 公测免费 |
| `agnes-image-2.5-flash` | 文/图生图、多图合成 | 1K–4K + 8 档比例 | 体验价 $0 |
| `agnes-image-2.1-flash` | 文/图生图 | 1K–4K + 8 档比例 | 体验价 $0 |
| `agnes-image-2.0-flash` | 文/图生图 | 精确像素，无比例参数 | 体验价 $0 |
| `MiniMax-H3-Image` / `-Highspeed` | 文/图生图、编辑≤16 张 | 1K/2K/4K（默认 4K）或 WxH（面积 655k–20M，比例≤3:1，与 `--ratio` 互斥） | **收费**（M Plan 含） |
| `agnes-video-2.5-flash`（默认视频） | 文/首尾帧/参考生视频 | 仅 720P；4–12 秒；参考图≤5、音频≤3 | 限时免费 $0/秒 |
| `MiniMax-H3` / `-Highspeed` / `-Lite` / `-Max` | 文/首尾帧/参考生视频 | H3 支持 768P/2K、4–15 秒（Max 5–15 秒）；图≤9、音频≤3、视频≤3；支持 `--generate-audio` | **收费**（H3 含于 M Plan Explore/Build） |

`agnes-video-v2.0` 已退役，`agnes-video-2.5` 及 MiniMax 非 H3 历史模型（`image-01*` / `Hailuo*`）均在本地拦截。内置默认免费；不要在未经用户确认的情况下主动把免费任务切到收费模型。

## 常见报错自救

- `未找到 API Key` → 让用户跑 `sgen config init`，或分别设置 `minimaxcn.api_keys`（国内版）/ `minimax.api_keys`（国际版）
- `HTTP 401/403` → Key 无效或填错地区；MiniMax 国内版配 `minimaxcn.api_keys`、国际版配 `minimax.api_keys`（两区可同时配并用 `minimax_order` 设优先级，单次用 `--provider minimaxcn|minimax`）；`sgen config test` 逐把查
- `HTTP 402` → MiniMax 余额/积分不足，或当前 M Plan 档位不含该模型（Go 档不含 H3 视频；MiniMax Code 签到积分不含 H3/H3-Image）
- `全部 N 把 Key 均失败` → 额度撞限流，等窗口刷新或加 Key
- `生成请求未自动重试` → 结果可能不确定，先去平台控制台查任务/额度，不要直接重复提交
- `--xxx 不被支持` → 按报错里的可选值改参数；`sgen models` 查全量
- `HTTP 503: video queue is full` → Agnes 队列已满且未创建任务，稍后重试
- 视频等待超时 → 用报错里的 `sgen status <id> --wait` 恢复，不要重新提交浪费额度

## 注意

- 默认模型永远免费；MiniMax 全部收费（或扣 M Plan 订阅额度），调用前 stderr 会提示计费。
- 参考图/音频/视频一律传**本地路径**（自动转 Base64），不要先上传图床。
- 首尾帧（--first-frame/--last-frame）与参考素材（--ref-image/--ref-audio/--ref-video）互斥。
- 创建视频任务后会立刻打印并保存 `video_id → model`；中断后直接用提示里的 status 命令恢复。
- 详细参数与模型矩阵见 `~/Coding/sgen/README.md`。
