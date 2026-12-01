import { postJson, httpTimeoutMs, networkErrText } from './api.js'

const LABEL = 'MiniMax'

// H3-Image：size=WxH 与 aspect_ratio+area 二选一（同时传会被 400 拒绝）
// 档位（1K/2K/4K）由 validateH3ImageParams 归一化后经 area 字段传入；精确像素经 size 传入
export async function generateH3Image({
  baseUrl,
  apiKey,
  model,
  prompt,
  size,
  area,
  ratio,
  images,
  outputFormat = 'png',
}) {
  const body = {
    model,
    prompt,
    n: 1,
    response_format: 'url',
    output_format: outputFormat,
    aigc_watermark: false,
  }
  if (size) {
    body.size = size
  } else {
    if (ratio) body.aspect_ratio = ratio
    if (area) body.area = area
  }
  if (images?.length) body.images = images.map((uri) => ({ image_url: uri }))

  const endpoint = images?.length ? '/v1/images/edits' : '/v1/images/generations'
  const json = await postJson(`${baseUrl}${endpoint}`, { apiKey, body, label: LABEL })
  return pickH3Image(json, model)
}

function pickH3Image(json, model) {
  const first = json?.data?.[0]
  // HTTP 200 不代表每张都成功：失败项只带 error，需逐项检查
  if (first?.error) {
    throw Object.assign(
      new Error(`MiniMax 图片生成失败（${model}）：${first.error.message ?? '未知原因'}（code ${first.error.code ?? '-'}）`),
      { kind: 'api', rotatable: false },
    )
  }
  const url = first?.url
  if (!url) throw Object.assign(new Error('MiniMax 返回中没有图片 URL'), { kind: 'api', rotatable: false })
  return url
}

// H3 视频（V2）：POST /v2/video_generation（异步），content 为多模态数组，role 标记首尾帧/参考素材
export async function createH3VideoTask({ baseUrl, apiKey, payload }) {
  const json = await postJson(`${baseUrl}/v2/video_generation`, { apiKey, body: payload, label: LABEL })
  const taskId = json?.task_id
  if (!taskId) {
    throw Object.assign(new Error('MiniMax 创建视频任务失败（返回缺少 task_id）'), { kind: 'api', rotatable: false })
  }
  return { videoId: String(taskId), taskId: String(taskId), status: 'queued' }
}

// H3 视频任务查询（V2）：GET /v2/query/video_generation/{task_id}
// 统一归一化成 sgen 内部的 completed/failed/in_progress + url
export async function queryH3VideoTask({ baseUrl, apiKey, videoId, timeoutMs = httpTimeoutMs() }) {
  let res
  try {
    res = await fetch(`${baseUrl}/v2/query/video_generation/${encodeURIComponent(videoId)}`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw Object.assign(new Error(`无法查询 MiniMax 视频任务：${networkErrText(err)}`), { kind: 'network' })
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw Object.assign(
      new Error(`查询 MiniMax 视频任务失败（HTTP ${res.status}）${text ? '：' + text.slice(0, 200) : ''}`),
      { kind: 'api', status: res.status, rotatable: false },
    )
  }
  const json = await res.json()
  const task = json?.task ?? json
  if (task.status === 'succeeded') return { status: 'completed', url: task.content?.url ?? null, raw: task }
  if (task.status === 'failed' || task.status === 'cancelled') {
    return { status: 'failed', error: task.error?.message ?? task.error ?? '任务失败', raw: task }
  }
  return { status: 'in_progress', raw: task }
}
