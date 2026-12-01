import { parseArgs } from './args.js'
import { usageErr } from './errors.js'
import { configuredDefaultModel, resolveProviderTargets } from './config.js'
import { findModel, DEFAULT_VIDEO_MODEL, providerForModelId, PROVIDERS, MINIMAX_PROVIDERS } from './catalog.js'
import { createVideoTask, queryVideoTask } from './agnes.js'
import { createH3VideoTask, queryH3VideoTask } from './minimax.js'
import { callWithKeyPool, callWithProviderFailover, fingerprintKey } from './keys.js'
import { prepareOutPath, downloadTo } from './save.js'
import { buildVideoPlan } from './video-plan.js'
import { rememberVideoTask, findVideoTask } from './state.js'
import { httpTimeoutMs } from './api.js'

const POLL_INTERVAL_MS = 3000
const DEFAULT_TIMEOUT_S = 600

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function parseTimeoutMs(value) {
  if (value === undefined) return DEFAULT_TIMEOUT_S * 1000
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) throw usageErr(`--timeout 须为正数秒（当前：${value}）`)
  return n * 1000
}

const VIDEO_FLAGS = {
  flags: ['model', 'provider', 'seconds', 'size', 'ratio', 'timeout', 'out', 'first-frame', 'last-frame', 'generate-audio'],
  booleans: ['json', 'no-wait', 'force'],
  multi: ['ref-image', 'ref-audio', 'ref-video'],
}

function recoveryCommand(videoId, model, providerId) {
  const providerFlag = MINIMAX_PROVIDERS.includes(providerId) ? ` --provider ${providerId}` : ''
  return `sgen status ${videoId} --model ${model}${providerFlag} --wait`
}

function timeoutError(timeoutMs, videoId, model, providerId) {
  return Object.assign(
    new Error(
      `等待超时（${Math.round(timeoutMs / 1000)} 秒），任务仍在进行。video_id=${videoId}\n稍后运行：${recoveryCommand(videoId, model, providerId)} 继续等待并下载`,
    ),
    { kind: 'api' },
  )
}

// 按请求族取对应的创建/查询函数：Agnes 走 /agnesapi，MiniMax H3 走 /v2
const CREATE_BY_FAMILY = {
  'agnes-v25': createVideoTask,
  'minimax-h3': createH3VideoTask,
}

const QUERY_BY_FAMILY = {
  'agnes-v25': queryVideoTask,
  'minimax-h3': queryH3VideoTask,
}

async function waitUntilDone({ baseUrl, apiKey, videoId, model, providerId, timeoutMs, queryFn = queryVideoTask }) {
  const deadline = Date.now() + timeoutMs
  let backoffMs = 0
  for (;;) {
    const remainingMs = deadline - Date.now()
    if (remainingMs <= 0) throw timeoutError(timeoutMs, videoId, model, providerId)

    let info
    try {
      info = await queryFn({
        baseUrl,
        apiKey,
        videoId,
        model,
        timeoutMs: Math.max(1, Math.min(httpTimeoutMs(), remainingMs)),
      })
    } catch (err) {
      if (err.status === 429) {
        backoffMs = backoffMs ? Math.min(backoffMs * 2, 15000) : 3000
        const delay = Math.min(backoffMs, deadline - Date.now())
        if (delay <= 0) throw timeoutError(timeoutMs, videoId, model, providerId)
        console.error('  查询过快被限流，退避重试…')
        await sleep(delay)
        continue
      }
      if (Date.now() >= deadline) throw timeoutError(timeoutMs, videoId, model, providerId)
      throw err
    }
    if (info.status === 'completed') return info
    if (info.status === 'failed') {
      const detail = info.error?.message ?? info.error ?? ''
      throw Object.assign(new Error(`视频生成失败${detail ? '：' + detail : ''}`), { kind: 'api' })
    }
    const progress = info.progress !== undefined ? `（${info.progress}%）` : ''
    console.error(`  任务状态：${info.status ?? '未知'}${progress}`)

    const delay = Math.min(POLL_INTERVAL_MS, deadline - Date.now())
    if (delay <= 0) throw timeoutError(timeoutMs, videoId, model, providerId)
    await sleep(delay)
  }
}

function requireSinglePositional(positionals, label) {
  if (!positionals[0]) throw usageErr(`缺少 <${label}>`)
  if (positionals.length > 1) throw usageErr(`多余参数：${positionals.slice(1).join(' ')}（包含空格的内容请用引号包住）`)
  return positionals[0]
}

// 视频请求族 → 该族的创建/查询函数（兼容 plan 对象与 catalog 模型对象）
function resolveVideoFamily(modelId, planOrModel) {
  const explicit = planOrModel?.family ?? planOrModel?.request?.family
  if (explicit) return explicit
  if (providerForModelId(modelId) === 'minimax') return 'minimax-h3'
  return 'agnes-v25'
}

export async function videoCmd(argv) {
  const args = parseArgs(argv, { ...VIDEO_FLAGS, flags: [...VIDEO_FLAGS.flags] })
  const prompt = requireSinglePositional(args.positionals, '提示词')
  const values = args.values
  const modelId = values.model ?? configuredDefaultModel('video') ?? DEFAULT_VIDEO_MODEL
  const plan = buildVideoPlan({ modelId, prompt, values })
  if (plan.providerId === 'sensenova') {
    throw usageErr('商汤没有开放视频 API，sgen video 仅支持 Agnes / MiniMax 视频模型（sgen models 查看）')
  }
  if (plan.model && !plan.model.free) {
    console.error(`⚠ ${modelId} 是收费模型：${plan.model.pricing}。本次调用将产生费用（或扣减 M Plan 额度）。`)
  }

  const noWait = Boolean(values['no-wait'])
  const force = Boolean(values.force)
  const outPath = noWait ? null : prepareOutPath(values.out, 'mp4', { force })
  const timeoutMs = parseTimeoutMs(values.timeout)
  const targets = resolveProviderTargets(plan.providerId, values.provider)
  if (plan.warning) console.error(plan.warning)

  const family = resolveVideoFamily(modelId, plan)
  const queryFn = QUERY_BY_FAMILY[family]
  const createFn = CREATE_BY_FAMILY[family]

  const startedAt = Date.now()
  const firstLabel = plan.providerId === 'minimax' ? `，${PROVIDERS[targets[0].providerId].label}` : ''
  console.error(`正在创建视频任务（${modelId}，${plan.mode} 模式${firstLabel}）…`)

  // 仅创建阶段参与 Key 轮换与跨地区故障切换；任务一旦创建成功即锁定该地区与该 Key
  const created = await callWithProviderFailover({
    targets,
    fn: async ({ providerId, cfg, apiKey }) => {
      const task = await createFn({ baseUrl: cfg.base_url, apiKey, payload: plan.payload })
      rememberVideoTask(task.videoId, modelId, fingerprintKey(apiKey), providerId)
      console.error(
        `任务已创建：video_id=${task.videoId}；中断后可运行：${recoveryCommand(task.videoId, modelId, providerId)}`,
      )
      return { ...task, providerId, cfg, apiKey }
    },
  })

  if (noWait) {
    const hint = `运行 ${recoveryCommand(created.videoId, modelId, created.providerId)} 继续等待并下载`
    if (values.json) {
      console.log(
        JSON.stringify({
          ok: true,
          model: modelId,
          provider: created.providerId,
          video_id: created.videoId,
          status: created.status,
          mode: plan.mode,
          ...plan.normalized,
          hint,
        }),
      )
    } else {
      console.log(created.videoId)
      console.error(`任务已提交。${hint}`)
    }
    return 0
  }

  const done = await waitUntilDone({
    baseUrl: created.cfg.base_url,
    apiKey: created.apiKey,
    videoId: created.videoId,
    model: modelId,
    providerId: created.providerId,
    timeoutMs,
    queryFn,
  })
  const url = done.metadata?.url ?? done.url ?? null
  if (!url) {
    throw Object.assign(
      new Error(`任务已完成但返回中没有视频 URL，原始响应：${JSON.stringify(done).slice(0, 400)}`),
      { kind: 'api' },
    )
  }

  const file = await downloadTo(url, outPath, { force, expectedKind: 'video' })
  const elapsedMs = Date.now() - startedAt
  const output = {
    ok: true,
    model: modelId,
    provider: created.providerId,
    video_id: created.videoId,
    mode: plan.mode,
    file,
    elapsed_ms: elapsedMs,
    ...plan.normalized,
  }
  if (values.json) console.log(JSON.stringify(output))
  else console.log(file)
  return 0
}

function resolveStatusContext(videoId, explicitModel, explicitProvider) {
  const task = findVideoTask(videoId)
  const modelId = explicitModel ?? task?.model ?? configuredDefaultModel('video') ?? DEFAULT_VIDEO_MODEL
  const known = findModel(modelId)
  if (known && known.type !== 'video') throw usageErr(`${modelId} 是图片模型，不能用于查询视频任务`)
  const modelProvider = known?.provider ?? providerForModelId(modelId)
  if (modelProvider === 'sensenova') throw usageErr('商汤没有开放视频 API，无法查询视频任务')

  // 优先采用显式 --provider，其次用 state.json 记住的创建地区，最后按优先级取首个已配地区
  const chosenProvider = explicitProvider ?? task?.provider
  const target = resolveProviderTargets(modelProvider, chosenProvider)[0]
  return {
    modelId,
    task,
    providerId: target.providerId,
    cfg: target.cfg,
    family: resolveVideoFamily(modelId, known),
  }
}

export async function statusCmd(argv) {
  const args = parseArgs(argv, {
    flags: ['model', 'provider', 'timeout', 'out'],
    booleans: ['json', 'wait', 'force'],
    multi: [],
  })
  const videoId = requireSinglePositional(args.positionals, 'video_id')
  const { modelId, task, providerId, cfg, family } = resolveStatusContext(
    videoId,
    args.values.model,
    args.values.provider,
  )
  if (args.values.model || args.values.provider) rememberVideoTask(videoId, modelId, undefined, providerId)
  const preferredKey = task?.key_fingerprint
    ? cfg.api_keys.find((key) => fingerprintKey(key) === task.key_fingerprint)
    : undefined
  const timeoutMs = parseTimeoutMs(args.values.timeout)
  const queryFn = QUERY_BY_FAMILY[family] ?? queryVideoTask
  const queryOnce = (apiKey) => queryFn({ baseUrl: cfg.base_url, apiKey, videoId, model: modelId })

  let info
  if (args.values.wait) {
    const force = Boolean(args.values.force)
    const outPath = prepareOutPath(args.values.out, 'mp4', { force })
    info = await callWithKeyPool({
      providerId,
      label: PROVIDERS[providerId].label,
      keys: cfg.api_keys,
      preferredKey,
      fn: (apiKey) =>
        waitUntilDone({ baseUrl: cfg.base_url, apiKey, videoId, model: modelId, providerId, timeoutMs, queryFn }),
    })
    const url = info.metadata?.url ?? info.url
    if (!url) {
      throw Object.assign(
        new Error(`任务已完成但返回中没有视频 URL，原始响应：${JSON.stringify(info).slice(0, 400)}`),
        { kind: 'api' },
      )
    }
    const file = await downloadTo(url, outPath, { force, expectedKind: 'video' })
    if (args.values.json) {
      console.log(JSON.stringify({ ok: true, model: modelId, provider: providerId, video_id: videoId, status: 'completed', file }))
    } else {
      console.log(file)
    }
    return 0
  }

  info = await callWithKeyPool({
    providerId,
    label: PROVIDERS[providerId].label,
    keys: cfg.api_keys,
    preferredKey,
    fn: queryOnce,
  })
  if (info.status === 'failed') {
    const detail = info.error?.message ?? info.error ?? ''
    throw Object.assign(new Error(`视频生成失败${detail ? '：' + detail : ''}`), { kind: 'api' })
  }
  if (info.status !== 'completed') {
    const progress = info.progress !== undefined ? `（${info.progress}%）` : ''
    if (args.values.json) {
      console.log(
        JSON.stringify({
          ok: true,
          model: modelId,
          provider: providerId,
          video_id: videoId,
          status: info.status,
          progress: info.progress ?? null,
        }),
      )
    } else {
      console.log(`视频任务 ${videoId}：${info.status}${progress}`)
      console.error(`继续等待：${recoveryCommand(videoId, modelId, providerId)}`)
    }
    return 0
  }

  const force = Boolean(args.values.force)
  const outPath = prepareOutPath(args.values.out, 'mp4', { force })
  const url = info.metadata?.url ?? info.url
  if (!url) throw Object.assign(new Error('任务已完成但返回中没有视频 URL'), { kind: 'api' })
  const file = await downloadTo(url, outPath, { force, expectedKind: 'video' })
  if (args.values.json) {
    console.log(JSON.stringify({ ok: true, model: modelId, provider: providerId, video_id: videoId, status: 'completed', file }))
  } else {
    console.log(file)
  }
  return 0
}
