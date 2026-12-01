// 模型目录：全部能力/限制数据驱动，新模型只需在此加一条记录
// size 语义：tiers=档位常量；wxh=true 允许精确像素（不本地校验）；wxh 为对象则按规则校验；wxh=null 不支持精确像素
// pixels：档位+比例 → 服务端实际要求的精确像素（仅商汤 u1.5-fast 需要）
// ratios：支持 --ratio 的模型列出可选值；null 表示不支持该参数
// free / pricing：收费模型必须写明计费口径；内置默认模型必须是免费模型（assertCatalog 强制）
// 视频 request.family 决定请求体如何组装与如何轮询（Agnes / MiniMax H3 V2 协议不同）

export const PROVIDERS = {
  sensenova: { label: '商汤', base_url: 'https://token.sensenova.cn/v1' },
  agnes: { label: 'Agnes', base_url: 'https://apihub.agnes-ai.com/v1' },
  minimaxcn: { label: 'MiniMax 国内版', modelLabel: 'MiniMax', base_url: 'https://api.minimax.cn' },
  minimax: { label: 'MiniMax 国际版', modelLabel: 'MiniMax', base_url: 'https://api.minimax.io' },
}

// MiniMax 国内版与国际版账号、Key、域名独立但模型 ID 相同，可同时配置并按优先级使用
export const MINIMAX_PROVIDERS = ['minimaxcn', 'minimax']
export const DEFAULT_MINIMAX_ORDER = ['minimaxcn', 'minimax']

export const DEFAULT_IMAGE_MODEL = 'sensenova-u1.5-lite'
export const DEFAULT_VIDEO_MODEL = 'agnes-video-2.5-flash'

// area=true：wxh 的 min/max 约束的是宽×高面积而非单边（MiniMax H3-Image 的规则）
const H3_IMAGE_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '9:21', '4:5', '5:4']
const H3_IMAGE_SIZE = {
  tiers: ['1K', '2K', '4K'],
  default: '4K',
  wxh: { min: 655360, max: 20000000, maxRatio: 3, area: true },
}
const H3_VIDEO_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']
const H3_VIDEO_REQUEST = {
  family: 'minimax-h3',
  modes: ['text', 'keyframe', 'reference'],
  media: {
    maxRefImages: 9,
    maxRefAudios: 3,
    maxRefVideos: 3,
    refAudio: true,
    refVideo: true,
    firstFrameForcesAdaptive: true,
  },
}

export const MODELS = [
  {
    id: 'sensenova-u1.5-lite',
    provider: 'sensenova',
    type: 'image',
    isDefault: true,
    free: true,
    sync: true,
    caps: ['文生图', '图生图'],
    input: { referenceImages: true },
    // 真实接口只收 auto 或 WIDTHxHEIGHT（32 倍数、512–4096、≤3:1）；
    // 1K/2K/4K 档位由工具本地换算为精确像素（kTiers=长边像素）
    size: {
      tiers: ['auto'],
      default: 'auto',
      wxh: { min: 512, max: 4096, multipleOf: 32, maxRatio: 3 },
      kTiers: { '1K': 1024, '2K': 2048, '4K': 4096 },
    },
    ratios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9'],
    note: '公测免费；额度以平台当前规则为准；结果 URL 24 小时失效，工具已自动下载',
  },
  {
    id: 'sensenova-u1.5-fast',
    provider: 'sensenova',
    type: 'image',
    free: true,
    sync: true,
    caps: ['文生图'],
    input: { referenceImages: false },
    size: { tiers: ['1K', '2K'], wxh: null },
    ratios: ['1:1', '16:9', '9:16', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:21'],
    pixels: {
      '1K': {
        '1:1': '1344x1344',
        '16:9': '1792x992',
        '9:16': '992x1792',
        '2:3': '1088x1632',
        '3:2': '1632x1088',
        '3:4': '1152x1536',
        '4:3': '1536x1152',
        '4:5': '1184x1472',
        '5:4': '1472x1184',
        '9:21': '864x2048',
      },
      '2K': {
        '1:1': '2048x2048',
        '16:9': '2752x1536',
        '9:16': '1536x2752',
        '2:3': '1664x2496',
        '3:2': '2496x1664',
        '3:4': '1760x2368',
        '4:3': '2368x1760',
        '4:5': '1824x2272',
        '5:4': '2272x1824',
        '9:21': '1344x3136',
      },
    },
    note: '公测免费；推理生图/信息图见长；仅 1K/2K',
  },
  {
    id: 'agnes-image-2.5-flash',
    provider: 'agnes',
    type: 'image',
    free: true,
    sync: true,
    caps: ['文生图', '图生图'],
    input: { referenceImages: true },
    size: { tiers: ['1K', '2K', '3K', '4K'], wxh: true },
    ratios: ['1:1', '3:4', '4:3', '16:9', '9:16', '2:3', '3:2', '21:9'],
    note: '体验价 $0；当前全部分辨率与参考图免费',
  },
  {
    id: 'agnes-image-2.1-flash',
    provider: 'agnes',
    type: 'image',
    free: true,
    sync: true,
    caps: ['文生图', '图生图'],
    input: { referenceImages: true },
    size: { tiers: ['1K', '2K', '3K', '4K'], wxh: true },
    ratios: ['1:1', '3:4', '4:3', '16:9', '9:16', '2:3', '3:2', '21:9'],
    note: '体验价 $0；体验期参考图全部免费',
  },
  {
    id: 'agnes-image-2.0-flash',
    provider: 'agnes',
    type: 'image',
    free: true,
    sync: true,
    caps: ['文生图', '图生图'],
    input: { referenceImages: true },
    size: { tiers: null, wxh: true },
    ratios: null,
    note: '体验价 $0；尺寸用精确像素写法（如 1024x768）',
  },
  {
    id: 'MiniMax-H3-Image',
    provider: 'minimax',
    type: 'image',
    api: 'minimax-h3',
    free: false,
    sync: true,
    caps: ['文生图', '图生图', '编辑≤16 张'],
    input: { referenceImages: true, maxReferenceImages: 16 },
    // 档位（1K/2K/4K）→ area + aspect_ratio；精确像素 → size=WxH（二者互斥，由请求层组装）
    size: H3_IMAGE_SIZE,
    ratios: H3_IMAGE_RATIOS,
    pricing: '按 token 计费，约 ¥0.14/张（1K 文生图）起；M Plan 各档均含',
    note: '收费；默认 4K（限时 5 折）；M Plan 订阅 Key 可用；结果 URL 24 小时失效，工具已自动下载',
  },
  {
    id: 'MiniMax-H3-Image-Highspeed',
    provider: 'minimax',
    type: 'image',
    api: 'minimax-h3',
    free: false,
    sync: true,
    caps: ['文生图', '图生图', '编辑≤16 张'],
    input: { referenceImages: true, maxReferenceImages: 16 },
    size: H3_IMAGE_SIZE,
    ratios: H3_IMAGE_RATIOS,
    pricing: '按 token 计费，约 ¥0.23/张（1K 文生图）起；M Plan Explore/Build 含',
    note: '收费；高速版，参数与标准版相同；默认 4K',
  },
  {
    id: 'agnes-video-2.5-flash',
    provider: 'agnes',
    type: 'video',
    isDefault: true,
    free: true,
    sync: false,
    caps: ['文生视频', '首帧', '首尾帧', '参考图≤5', '参考音频≤3'],
    size: { tiers: ['720P'], wxh: null },
    ratios: ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'],
    seconds: '4–12 秒（默认 5）',
    request: {
      family: 'agnes-v25',
      modes: ['text', 'keyframe', 'reference'],
      media: { maxRefImages: 5, maxRefAudios: 3, refAudio: true },
    },
    limits: { seconds: { min: 4, max: 12, default: 5 } },
    note: '限时免费 $0/秒',
  },
  {
    id: 'MiniMax-H3',
    provider: 'minimax',
    type: 'video',
    free: false,
    sync: false,
    caps: ['文生视频', '首帧', '首尾帧', '参考图≤9', '参考视频≤3', '参考音频≤3'],
    size: { tiers: ['768P', '2K'], wxh: null },
    ratios: H3_VIDEO_RATIOS,
    seconds: '4–15 秒（默认 5）',
    request: H3_VIDEO_REQUEST,
    limits: { seconds: { min: 4, max: 15, default: 5 } },
    pricing: '按秒计费：768P ¥0.50/秒，2K ¥0.80/秒（国际版 $0.08/$0.13）',
    note: '收费；M Plan Explore/Build 含；图生视频比例固定自适应',
  },
  {
    id: 'MiniMax-H3-Highspeed',
    provider: 'minimax',
    type: 'video',
    free: false,
    sync: false,
    caps: ['文生视频', '首帧', '首尾帧', '参考图≤9', '参考视频≤3', '参考音频≤3'],
    size: { tiers: ['480P', '768P'], wxh: null },
    ratios: H3_VIDEO_RATIOS,
    seconds: '4–15 秒（默认 5）',
    request: H3_VIDEO_REQUEST,
    limits: { seconds: { min: 4, max: 15, default: 5 } },
    pricing: '按秒计费：480P ¥0.26/秒，768P ¥0.40/秒（国际版 $0.04/$0.06）',
    note: '收费；速度更快、单价更低，无 2K 档',
  },
  {
    id: 'MiniMax-H3-Lite',
    provider: 'minimax',
    type: 'video',
    free: false,
    sync: false,
    caps: ['文生视频', '首帧', '首尾帧', '参考图≤9', '参考视频≤3', '参考音频≤3'],
    size: { tiers: ['480P', '768P'], wxh: null },
    ratios: H3_VIDEO_RATIOS,
    seconds: '4–15 秒（默认 5）',
    request: {
      ...H3_VIDEO_REQUEST,
      // Lite 参考模式必须显式指定比例（官方文档）
      media: { ...H3_VIDEO_REQUEST.media, ratioRequiredInReference: true },
    },
    limits: { seconds: { min: 4, max: 15, default: 5 } },
    pricing: '按秒计费：480P ¥0.16/秒，768P ¥0.26/秒（国际版 $0.025/$0.04）',
    note: '收费；最便宜档；参考模式必须显式传 --ratio',
  },
  {
    id: 'MiniMax-H3-Max',
    provider: 'minimax',
    type: 'video',
    free: false,
    sync: false,
    caps: ['文生视频', '首帧', '首尾帧', '参考图≤9', '参考视频≤3', '参考音频≤3'],
    size: { tiers: ['480P', '768P'], wxh: null },
    ratios: H3_VIDEO_RATIOS,
    seconds: '5–15 秒（默认 5）',
    request: H3_VIDEO_REQUEST,
    limits: { seconds: { min: 5, max: 15, default: 5 } },
    pricing: '按秒计费：480P ¥0.33/秒，768P ¥0.50/秒（国际版 $0.05/$0.08）',
    note: '收费；H3 扩展档，时长从 5 秒起，前 2 张参考图免费',
  },
]

const MINIMAX_H3_IMAGE_ONLY = 'sgen 仅支持 MiniMax H3 系列图片模型，请改用 MiniMax-H3-Image 或 MiniMax-H3-Image-Highspeed'
const MINIMAX_H3_VIDEO_ONLY = 'sgen 仅支持 MiniMax H3 系列视频模型，请改用 MiniMax-H3 / MiniMax-H3-Highspeed / MiniMax-H3-Lite / MiniMax-H3-Max'

export const UNSUPPORTED_MODELS = {
  'agnes-video-v2.0': 'agnes-video-v2.0 已于 2026-09-25 退役，请改用 agnes-video-2.5-flash',
  'agnes-video-2.5': 'agnes-video-2.5 是收费模型；Agnes 目前仅接入免费模型（如需付费视频请改用 MiniMax H3 系列）',
  'image-01': MINIMAX_H3_IMAGE_ONLY,
  'image-01-live': MINIMAX_H3_IMAGE_ONLY,
  'MiniMax-Hailuo-2.3': MINIMAX_H3_VIDEO_ONLY,
  'MiniMax-Hailuo-2.3-Fast': MINIMAX_H3_VIDEO_ONLY,
  'MiniMax-Hailuo-02': MINIMAX_H3_VIDEO_ONLY,
}

// 已被平台改名的旧模型名：上游把 sensenova-u1-fast 换成了 sensenova-u1.5-fast，
// 旧名直连 API 会 404（model is not found）。这里保留映射，老脚本/老习惯仍可用。
export const MODEL_ALIASES = {
  'sensenova-u1-fast': 'sensenova-u1.5-fast',
}

// 返回 { id, deprecatedFrom }：deprecatedFrom 非空表示这是旧名，调用方应提示迁移
export function resolveModelId(id) {
  const target = MODEL_ALIASES[id]
  return target ? { id: target, deprecatedFrom: id } : { id, deprecatedFrom: null }
}

export function unsupportedModelReason(id) {
  return UNSUPPORTED_MODELS[id] ?? null
}

export function findModel(id) {
  return MODELS.find((m) => m.id === id) ?? null
}

export function assertCatalog() {
  const errors = []
  const ids = new Set()
  for (const model of MODELS) {
    if (ids.has(model.id)) errors.push(`模型名重复：${model.id}`)
    ids.add(model.id)
    if (!PROVIDERS[model.provider]) errors.push(`${model.id} 的供应商不存在：${model.provider}`)
    if (typeof model.free !== 'boolean') errors.push(`${model.id} 缺少 free 标记`)
    // 收费模型允许收录，但必须写明计费口径，调用前才会给出明确提示
    if (!model.free && !model.pricing) errors.push(`${model.id} 是收费模型但缺少 pricing 说明`)
    if (model.type === 'image' && typeof model.input?.referenceImages !== 'boolean') {
      errors.push(`${model.id} 缺少 referenceImages 能力标记`)
    }
    if (model.type === 'video' && !model.request?.family) errors.push(`${model.id} 缺少视频请求族`)
  }
  for (const [alias, target] of Object.entries(MODEL_ALIASES)) {
    if (!ids.has(target)) errors.push(`别名 ${alias} 指向不存在的模型：${target}`)
    if (ids.has(alias)) errors.push(`别名 ${alias} 与目录内模型重名`)
  }
  for (const id of Object.keys(UNSUPPORTED_MODELS)) {
    if (ids.has(id)) errors.push(`停用模型 ${id} 不应出现在可用目录中`)
  }
  for (const [id, type] of [
    [DEFAULT_IMAGE_MODEL, 'image'],
    [DEFAULT_VIDEO_MODEL, 'video'],
  ]) {
    const model = findModel(id)
    if (!model) errors.push(`默认${type}模型不存在：${id}`)
    else {
      if (model.type !== type) errors.push(`默认模型类型错误：${id}`)
      if (!model.free) errors.push(`默认模型必须免费：${id}`)
      if (!model.isDefault) errors.push(`默认模型缺少 isDefault：${id}`)
    }
  }
  if (errors.length) throw new Error(`模型目录不合法：\n- ${errors.join('\n- ')}`)
}

// 未知模型的路由启发：按名称前缀归到供应商，其余默认商汤
export function providerForModelId(id) {
  if (id.startsWith('agnes')) return 'agnes'
  if (id.startsWith('MiniMax-')) return 'minimax'
  return 'sensenova'
}

export function renderModels() {
  const blocks = []
  for (const [type, label] of [
    ['image', '图片模型'],
    ['video', '视频模型'],
  ]) {
    const lines = []
    for (const m of MODELS.filter((x) => x.type === type)) {
      const parts = [
        `  ${m.id}`,
        `[${PROVIDERS[m.provider].modelLabel ?? PROVIDERS[m.provider].label}]`,
        `${m.free ? '免费' : '收费'}·${m.sync ? '同步' : '异步'}${m.isDefault ? '·默认' : ''}`,
        m.caps.join('/'),
      ]
      if (m.size?.tiers) {
        parts.push(`尺寸: ${m.size.tiers.join('/')}${m.size.wxh ? ' 或 WxH' : ''}`)
      } else if (m.size?.wxh) {
        parts.push('尺寸: WxH 精确像素')
      } else {
        parts.push('尺寸: 由比例决定')
      }
      if (m.ratios) parts.push(`比例: ${m.ratios.join('/')}`)
      if (m.seconds) parts.push(`时长: ${m.seconds}`)
      if (m.pricing) parts.push(`计费: ${m.pricing}`)
      if (m.note) parts.push(`（${m.note}）`)
      lines.push(parts.join('  '))
    }
    blocks.push(`${label}：\n${lines.join('\n')}`)
  }
  blocks.push(`默认模型：sgen image → ${DEFAULT_IMAGE_MODEL}；sgen video → ${DEFAULT_VIDEO_MODEL}`)
  blocks.push('详细限制说明见项目 README。')
  return blocks.join('\n\n')
}
