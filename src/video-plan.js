import { findModel, providerForModelId, unsupportedModelReason } from './catalog.js'
import { usageErr } from './errors.js'
import { validateVideoParams, validateVideoModes } from './validate.js'
import { imageToDataUri, audioToDataUri, videoToDataUri } from './media.js'

function hasItems(value) {
  return Array.isArray(value) && value.length > 0
}

function parseGenerateAudio(value) {
  if (value === undefined) return undefined
  if (value === 'true') return true
  if (value === 'false') return false
  throw usageErr(`--generate-audio 可选值：true / false（当前：${value}）`)
}

function buildUnknownPlan(modelId, prompt, values) {
  const hasMedia =
    values['first-frame'] !== undefined ||
    values['last-frame'] !== undefined ||
    hasItems(values['ref-image']) ||
    hasItems(values['ref-audio']) ||
    hasItems(values['ref-video'])
  if (hasMedia) {
    throw usageErr(`未知模型 ${modelId} 无法校验媒体参数，请使用内置模型（sgen models 查看）`)
  }

  const providerId = providerForModelId(modelId)
  const warning = `⚠ ${modelId} 不在内置模型目录中，无法判断是否收费，请先到平台确认价格。`

  if (providerId === 'minimax') {
    const duration = values.seconds === undefined ? 5 : Number(values.seconds)
    const resolution = values.size ?? '768P'
    const ratio = values.ratio ?? '16:9'
    const payload = {
      model: modelId,
      content: [{ type: 'text', text: prompt }],
      resolution,
      duration,
      ratio,
    }
    const genAudio = parseGenerateAudio(values['generate-audio'])
    if (genAudio !== undefined) payload.generate_audio = genAudio
    return {
      modelId,
      model: null,
      providerId,
      family: 'minimax-h3',
      payload,
      mode: 'text',
      warning,
      normalized: { size: resolution, ratio, seconds: duration },
    }
  }

  const payload = { model: modelId, prompt, mode: 'text' }
  if (values.seconds !== undefined) payload.seconds = values.seconds
  if (values.size !== undefined) payload.size = values.size
  if (values.ratio !== undefined) payload.aspect_ratio = values.ratio
  return {
    modelId,
    model: null,
    providerId,
    family: 'agnes-v25',
    payload,
    mode: 'text',
    warning,
    normalized: {
      size: values.size ?? null,
      ratio: values.ratio ?? null,
      seconds: values.seconds === undefined ? null : Number(values.seconds),
    },
  }
}

// 公共部分：推导模式、校验互斥与上限、规范化时长/尺寸/比例
function resolveCommon(model, values) {
  const firstPath = values['first-frame']
  const lastPath = values['last-frame']
  const refImagePaths = values['ref-image'] ?? []
  const refAudioPaths = values['ref-audio'] ?? []
  const refVideoPaths = values['ref-video'] ?? []
  if (lastPath !== undefined && firstPath === undefined) throw usageErr('--last-frame 必须与 --first-frame 一起使用')

  const hasKey = firstPath !== undefined
  const hasRef = refImagePaths.length > 0 || refAudioPaths.length > 0 || refVideoPaths.length > 0
  if (hasKey && hasRef) {
    throw usageErr('首尾帧（--first-frame/--last-frame）与参考素材（--ref-image/--ref-audio/--ref-video）互斥，请二选一')
  }
  const mode = hasKey ? 'keyframe' : hasRef ? 'reference' : 'text'
  validateVideoModes(model, mode, {
    refImages: refImagePaths.length,
    refAudios: refAudioPaths.length,
    refVideos: refVideoPaths.length,
  })

  const validated = validateVideoParams(model, {
    seconds: values.seconds,
    size: values.size,
    ratio: values.ratio,
  })
  return {
    mode,
    firstPath,
    lastPath,
    refImagePaths,
    refAudioPaths,
    refVideoPaths,
    seconds: validated.seconds,
    size: validated.size,
    ratio: validated.ratio,
  }
}

// Agnes 2.5 系：mode + seconds + size + aspect_ratio，媒体字段平铺
function buildAgnesPlan(model, modelId, prompt, values) {
  if (values['generate-audio'] !== undefined) {
    throw usageErr(`${modelId} 不支持 --generate-audio（仅 MiniMax H3 视频模型支持）`)
  }
  const c = resolveCommon(model, values)

  const seconds = c.seconds ?? String(model.limits.seconds.default)
  const size = c.size ?? model.size.tiers[0]
  const payload = { model: modelId, prompt, mode: c.mode, seconds, size }
  if (c.ratio !== undefined) payload.aspect_ratio = c.ratio
  if (c.mode === 'keyframe') {
    payload.first_frame = imageToDataUri(c.firstPath)
    if (c.lastPath !== undefined) payload.last_frame = imageToDataUri(c.lastPath)
  }
  if (c.mode === 'reference') {
    const refImages = c.refImagePaths.map(imageToDataUri)
    const refAudios = c.refAudioPaths.map(audioToDataUri)
    if (refImages.length) payload.images = refImages
    if (refAudios.length) payload.audios = refAudios
  }

  return {
    modelId,
    model,
    providerId: model.provider,
    family: model.request.family,
    payload,
    mode: c.mode,
    warning: null,
    normalized: { size: size ?? null, ratio: c.ratio ?? null, seconds: Number(seconds) },
  }
}

// MiniMax H3（V2）：content[] 多模态数组 + resolution/duration/ratio；首尾帧与参考素材用 role 标记
function buildH3Plan(model, modelId, prompt, values) {
  const generateAudio = parseGenerateAudio(values['generate-audio'])
  const c = resolveCommon(model, values)
  const media = model.request.media ?? {}

  const seconds = Number(c.seconds ?? model.limits.seconds.default)
  const resolution = c.size ?? model.size.tiers[0]
  let ratio = c.ratio
  let warning = null
  if (media.firstFrameForcesAdaptive && c.mode === 'keyframe') {
    // 图生视频比例由首帧图决定，服务端强制 adaptive；用户显式传了比例会 400，这里忽略并提示
    ratio = 'adaptive'
    if (values.ratio !== undefined && values.ratio !== 'adaptive') {
      warning = `⚠ ${modelId} 图生视频的比例由首帧图决定，已忽略 --ratio ${values.ratio}。`
    }
  } else if (c.mode === 'text' && (ratio === undefined || ratio === 'adaptive')) {
    if (ratio === 'adaptive') {
      throw usageErr(`${modelId} 文生视频模式不支持 --ratio adaptive，请传具体比例（可选：${model.ratios.join('、')}）`)
    }
    ratio = '16:9'
  } else if (c.mode === 'reference' && ratio === undefined) {
    if (media.ratioRequiredInReference) {
      throw usageErr(`${modelId} 参考模式必须显式传 --ratio（可选：${model.ratios.join('、')}）`)
    }
    ratio = 'adaptive'
  }

  const content = [{ type: 'text', text: prompt }]
  if (c.mode === 'keyframe') {
    content.push({ type: 'image_url', image_url: { url: imageToDataUri(c.firstPath) }, role: 'first_frame' })
    if (c.lastPath !== undefined) {
      content.push({ type: 'image_url', image_url: { url: imageToDataUri(c.lastPath) }, role: 'last_frame' })
    }
  }
  if (c.mode === 'reference') {
    for (const p of c.refImagePaths) {
      content.push({ type: 'image_url', image_url: { url: imageToDataUri(p) }, role: 'reference_image' })
    }
    for (const p of c.refAudioPaths) {
      content.push({ type: 'audio_url', audio_url: { url: audioToDataUri(p) }, role: 'reference_audio' })
    }
    for (const p of c.refVideoPaths) {
      content.push({ type: 'video_url', video_url: { url: videoToDataUri(p) }, role: 'reference_video' })
    }
  }

  const payload = { model: modelId, content, resolution, duration: seconds, ratio, aigc_watermark: false }
  if (generateAudio !== undefined) payload.generate_audio = generateAudio

  return {
    modelId,
    model,
    providerId: model.provider,
    family: model.request.family,
    payload,
    mode: c.mode,
    warning,
    normalized: { size: resolution ?? null, ratio, seconds },
  }
}

const FAMILY_BUILDERS = {
  'agnes-v25': buildAgnesPlan,
  'minimax-h3': buildH3Plan,
}

export function buildVideoPlan({ modelId, prompt, values }) {
  const unsupported = unsupportedModelReason(modelId)
  if (unsupported) throw usageErr(unsupported)

  const model = findModel(modelId)
  if (!model) return buildUnknownPlan(modelId, prompt, values)
  if (model.provider === 'sensenova') {
    throw usageErr('商汤没有开放视频 API，sgen video 仅支持 Agnes / MiniMax H3 视频模型（sgen models 查看）')
  }
  if (model.type !== 'video') throw usageErr(`${modelId} 是图片模型，请使用 sgen image`)

  const builder = FAMILY_BUILDERS[model.request.family]
  if (!builder) throw usageErr(`${modelId} 的请求族 ${model.request.family} 尚未实现`)
  return builder(model, modelId, prompt, values)
}
