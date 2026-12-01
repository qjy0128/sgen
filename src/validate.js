import { usageErr } from './errors.js'

const H3_RATIO_OK = /^[1-9]\d{0,2}:[1-9]\d{0,2}$/

// 图片参数本地校验：只拦截目录中明确知道的限制；未知取值透传给 API（见规格"补充说明"）
// 返回 { size }：档位/比例可能被换算成 API 要求的精确像素
export function validateImageParams(model, { size, ratio } = {}) {
  if (ratio !== undefined && !model.ratios) {
    throw usageErr(`${model.id} 不支持 --ratio（请用 --size 直接指定尺寸）`)
  }
  if (ratio !== undefined && model.ratios && !model.ratios.includes(ratio)) {
    throw usageErr(`--ratio ${ratio} 不被 ${model.id} 支持。可选：${model.ratios.join('、')}`)
  }

  const rules = model.size ?? {}

  if (size === undefined) {
    if (model.pixels) return { size: model.pixels[rules.tiers[0]][ratio ?? '1:1'] }
    return {}
  }

  if (rules.tiers?.includes(size)) {
    if (model.pixels) return { size: model.pixels[size][ratio ?? '1:1'] }
    return { size }
  }

  // 档位常量（1K/2K/4K）→ 长边像素 + 比例换算为精确 WxH（真实接口只收 auto/WxH）
  const kLong = rules.kTiers?.[size.toUpperCase()]
  if (kLong !== undefined) {
    const [rw, rh] = (ratio ?? '1:1').split(':').map(Number)
    const round32 = (n) => Math.round(n / 32) * 32
    const clamp = (n) => Math.min(Math.max(round32(n), rules.wxh.min), rules.wxh.max)
    const [w, h] = rw >= rh ? [clamp(kLong), clamp((kLong * rh) / rw)] : [clamp((kLong * rw) / rh), clamp(kLong)]
    return { size: `${w}x${h}` }
  }

  const wxh = size.match(/^(\d+)[x×](\d+)$/i)
  if (wxh) {
    if (rules.wxh === null || rules.wxh === undefined) {
      throw usageErr(`${model.id} 不支持精确像素写法。--size 可选：${rules.tiers.join('、')}`)
    }
    if (typeof rules.wxh === 'object') {
      const w = Number(wxh[1])
      const h = Number(wxh[2])
      const { min, max, multipleOf, maxRatio, area } = rules.wxh
      const problems = []
      // area=true 时 min/max 约束的是宽×高的面积（MiniMax H3-Image），否则分别约束宽和高
      if (area) {
        const pixels = w * h
        if (pixels < min || pixels > max) {
          problems.push(`宽×高面积须在 ${min.toLocaleString('en-US')}–${max.toLocaleString('en-US')} 像素之间`)
        }
      } else {
        if (w < min || h < min || w > max || h > max) problems.push(`宽高范围 ${min}–${max}`)
      }
      if (multipleOf && (w % multipleOf !== 0 || h % multipleOf !== 0)) problems.push(`宽高须为 ${multipleOf} 的倍数`)
      if (maxRatio && Math.max(w / h, h / w) > maxRatio) problems.push(`宽高比不能超过 ${maxRatio}:1`)
      if (problems.length) {
        throw usageErr(`--size ${size} 不满足 ${model.id} 的限制：${problems.join('；')}`)
      }
    }
    return { size }
  }

  // 非档位、非 WxH 的未知取值（如新档位常量）：该模型支持自由写法时透传，否则拦截
  if (rules.kTiers) {
    const w = rules.wxh
    const wxhDesc = `或 WxH（宽高 ${w.min}–${w.max}、${w.multipleOf} 的倍数、比例≤${w.maxRatio}:1）`
    const opts = [...Object.keys(rules.kTiers), ...rules.tiers, wxhDesc]
    throw usageErr(`--size ${size} 不被 ${model.id} 支持。可选：${opts.join('、')}`)
  }
  if (rules.tiers && !rules.wxh) {
    throw usageErr(`--size ${size} 不被 ${model.id} 支持。可选：${rules.tiers.join('、')}`)
  }
  return { size }
}

// MiniMax H3-Image：档位（或 auto）→ area（服务端默认 4K），精确像素 → size，二者互斥；ratio 原样映射为 aspect_ratio
// 返回 { size, area, ratio }；size 与 area 不会同时有值
export function validateH3ImageParams(model, { size, ratio } = {}) {
  if (ratio !== undefined) {
    if (!H3_RATIO_OK.test(ratio)) {
      throw usageErr(`--ratio ${ratio} 格式应为 X:Y（X、Y 为 1–300 的整数，比例在 1:3 到 3:1 之间）`)
    }
    const [rw, rh] = ratio.split(':').map(Number)
    if (rw > 300 || rh > 300) {
      throw usageErr(`--ratio ${ratio} 超出 ${model.id} 的限制：X、Y 须为 1–300 的整数`)
    }
    if (Math.max(rw / rh, rh / rw) > 3) {
      throw usageErr(`--ratio ${ratio} 超出 ${model.id} 的限制：比例须在 1:3 到 3:1 之间`)
    }
  }
  if (size === undefined || size === 'auto') return { area: model.size.default, ratio }
  if (model.size.tiers.includes(size)) return { area: size, ratio }

  const wxh = String(size).match(/^(\d+)[x×](\d+)$/i)
  if (!wxh) {
    const opts = [...model.size.tiers, 'auto', 'WxH 精确像素（面积 655,360–20,000,000，比例 1:3–3:1）']
    throw usageErr(`--size ${size} 不被 ${model.id} 支持。可选：${opts.join('、')}`)
  }
  if (ratio !== undefined) {
    throw usageErr(`${model.id} 的 --size 用精确像素时不能再传 --ratio（服务端会 400 拒绝）；要去掉 --ratio，或改用档位写法如 --size 2K`)
  }
  const v = validateImageParams(model, { size })
  return { size: v.size, ratio: undefined }
}

// 视频参数本地校验：时长范围与尺寸档位来自目录 limits；返回规范化后的取值
export function validateVideoParams(model, { seconds, size, ratio } = {}) {
  if (ratio !== undefined) {
    if (!model.ratios) throw usageErr(`${model.id} 不支持 --ratio`)
    // MiniMax H3：图生视频（首/尾帧）比例强制 adaptive，用户传的比例会在 plan 层处理
    if (ratio !== 'adaptive' && !model.ratios.includes(ratio)) {
      throw usageErr(`--ratio ${ratio} 不被 ${model.id} 支持。可选：${model.ratios.join('、')}`)
    }
  }

  const tiers = model.size?.tiers
  if (size !== undefined && tiers && !tiers.includes(size)) {
    throw usageErr(`--size ${size} 不被 ${model.id} 支持。可选：${tiers.join('、')}`)
  }

  let secondsOut
  const rule = model.limits?.seconds
  if (seconds !== undefined) {
    if (!rule) {
      secondsOut = seconds
    } else {
      const n = Number(seconds)
      if (!Number.isInteger(n) || n < rule.min || n > rule.max) {
        throw usageErr(`--seconds ${seconds} 不被 ${model.id} 支持。可选：${rule.min}–${rule.max} 的整数（默认 ${rule.default}）`)
      }
      secondsOut = String(n)
    }
  }
  return { seconds: secondsOut, size, ratio }
}

// 一次视频请求里的各模式互斥关系与媒体上限（目录 request.media 驱动）
export function validateVideoModes(model, mode, { refImages = 0, refAudios = 0, refVideos = 0 } = {}) {
  if (!model.request.modes.includes(mode)) throw usageErr(`${model.id} 不支持 ${mode} 模式`)
  const media = model.request.media ?? {}
  if (refAudios && !media.refAudio) throw usageErr(`${model.id} 不支持 --ref-audio`)
  if (refVideos && !media.refVideo) throw usageErr(`${model.id} 不支持 --ref-video`)
  if (media.maxRefImages !== null && media.maxRefImages !== undefined && refImages > media.maxRefImages) {
    throw usageErr(`--ref-image 最多 ${media.maxRefImages} 张（当前 ${refImages} 张）`)
  }
  if (media.maxRefAudios !== null && media.maxRefAudios !== undefined && refAudios > media.maxRefAudios) {
    throw usageErr(`--ref-audio 最多 ${media.maxRefAudios} 个（当前 ${refAudios} 个）`)
  }
  if (media.maxRefVideos !== null && media.maxRefVideos !== undefined && refVideos > media.maxRefVideos) {
    throw usageErr(`--ref-video 最多 ${media.maxRefVideos} 个（当前 ${refVideos} 个）`)
  }
  return true
}
