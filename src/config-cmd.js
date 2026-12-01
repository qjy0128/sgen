import fs from 'node:fs'
import readline from 'node:readline'
import {
  configPath,
  configuredDefaultModel,
  readRawConfig,
  saveRawConfig,
  loadConfig,
  PROVIDER_ENV_KEYS,
  AGNES_CHINA_HINT,
  parseMinimaxOrder,
} from './config.js'
import { DEFAULT_IMAGE_MODEL, DEFAULT_VIDEO_MODEL, findModel, unsupportedModelReason, PROVIDERS } from './catalog.js'
import { maskKey } from './keys.js'
import { usageErr } from './errors.js'
import { httpTimeoutMs } from './api.js'
import { parseArgs } from './args.js'

const PROVIDER_IDS = Object.keys(PROVIDERS)

function splitKeys(input) {
  return input
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function askInteractive(rl, question) {
  return new Promise((resolve) => {
    let done = false
    const finish = (ans) => {
      if (!done) {
        done = true
        resolve((ans ?? '').trim())
      }
    }
    rl.on('close', () => finish(''))
    rl.question(question, finish)
  })
}

// 逐个提问：终端里交互作答；管道/重定向时一次性读完 stdin 按行取用
//（readline 的 question 在管道 EOF 时会抛 "readline was closed"，故分两条路径）
async function askAll(questions) {
  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    const answers = []
    for (const q of questions) answers.push(await askInteractive(rl, q))
    rl.close()
    return answers
  }
  const input = await new Promise((resolve) => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (c) => (data += c))
    process.stdin.on('end', () => resolve(data))
    process.stdin.on('error', () => resolve(data))
  })
  const lines = input.split('\n')
  return questions.map((q, i) => {
    process.stdout.write(q)
    return (lines[i] ?? '').trim()
  })
}

const isYes = (input) => ['y', 'yes', '是'].includes(input.toLowerCase())

async function configInit() {
  const raw = readRawConfig()
  const [snInput, agnesInput, inChinaInput, mmCnInput, mmIoInput, mmOrderInput] = await askAll([
    '商汤 API Key（多把用英文逗号分隔，回车保留已有配置）：',
    'Agnes API Key（多把用英文逗号分隔，回车保留已有配置）：',
    '是否在中国境内？（Agnes 区域，只跟接入的 API 域名相关，功能完全一致）[Y/N，回车默认 N]：',
    'MiniMax 国内版 API Key（minimaxcn，api.minimax.cn，回车跳过或保留已有配置）：',
    'MiniMax 国际版 API Key（minimax，api.minimax.io，回车跳过或保留已有配置）：',
    'MiniMax 使用优先级（minimaxcn,minimax / minimax,minimaxcn / minimaxcn / minimax，回车保留/默认国内优先）：',
  ])
  const region = isYes(inChinaInput) ? 'china' : 'international'

  const providers = { ...(raw.providers ?? {}) }
  const mergeKeys = (pid, val, extra = {}) => {
    const old = providers[pid] ?? {}
    providers[pid] = {
      ...old,
      api_keys: val ? splitKeys(val) : (old.api_keys ?? []),
      ...extra,
    }
  }
  mergeKeys('sensenova', snInput)
  mergeKeys('agnes', agnesInput, { region })
  mergeKeys('minimaxcn', mmCnInput)
  mergeKeys('minimax', mmIoInput)

  const next = { ...raw, providers }
  if (mmOrderInput) {
    next.minimax_order = parseMinimaxOrder(mmOrderInput)
  }
  saveRawConfig(next)

  console.log(`已写入 ${configPath()}`)
  if (region === 'china') console.error(AGNES_CHINA_HINT)
  return 0
}

function parseBaseUrl(value) {
  const text = value.trim()
  if (!text) return ''
  let url
  try {
    url = new URL(text)
  } catch {
    throw usageErr(`接口地址无效：${text}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw usageErr('接口地址只支持 http:// 或 https://')
  }
  return text.replace(/\/+$/, '')
}

function parseDefaultModel(value, kind) {
  const id = value.trim()
  if (!id) return ''
  const unsupported = unsupportedModelReason(id)
  if (unsupported) throw usageErr(unsupported)
  const model = findModel(id)
  if (model && model.type !== kind) {
    throw usageErr(`${id} 是${model.type === 'image' ? '图片' : '视频'}模型，不能设为默认${kind === 'image' ? '图片' : '视频'}模型`)
  }
  return id
}

// 可设项注册表：解析函数 + 帮助文案（含义与示例），帮助文本由同一份数据渲染
const SETTABLE = {
  'sensenova.api_keys': {
    parse: (v) => splitKeys(v),
    desc: '商汤 Key 列表，多把用英文逗号分隔',
    example: 'sgen config set sensenova.api_keys sk-aaa,sk-bbb',
  },
  'agnes.api_keys': {
    parse: (v) => splitKeys(v),
    desc: 'Agnes Key 列表，多把用英文逗号分隔',
    example: 'sgen config set agnes.api_keys ak-aaa,ak-bbb',
  },
  'agnes.region': {
    parse: (v) => {
      if (v !== 'international' && v !== 'china') {
        throw usageErr('agnes.region 可选值：international（默认，国际版域名）/ china（中国版域名）')
      }
      return v
    },
    desc: '接入域名：international=国际版（默认）/ china=中国版\n                         只影响请求走哪个域名，功能完全一致，Key 目前通用',
    example: 'sgen config set agnes.region china',
  },
  'minimaxcn.api_keys': {
    parse: (v) => splitKeys(v),
    desc: 'MiniMax 国内版 Key 列表（api.minimax.cn，按量 Key 或 M Plan 订阅 Key）',
    example: 'sgen config set minimaxcn.api_keys sk-cp-cn1,sk-api-cn2',
  },
  'minimax.api_keys': {
    parse: (v) => splitKeys(v),
    desc: 'MiniMax 国际版 Key 列表（api.minimax.io，按量 Key 或 M Plan 订阅 Key）',
    example: 'sgen config set minimax.api_keys sk-cp-io1,sk-api-io2',
  },
  minimax_order: {
    parse: parseMinimaxOrder,
    desc: 'MiniMax 地区优先级/限定：minimaxcn,minimax（默认，国内优先）/ minimax,minimaxcn（国际优先）\n                         也可填单个值 minimaxcn（仅国内）或 minimax（仅国际）；空值恢复默认',
    example: 'sgen config set minimax_order minimaxcn,minimax',
  },
  'sensenova.base_url': {
    parse: parseBaseUrl,
    desc: '进阶：覆写商汤接口地址；空值恢复默认',
    example: 'sgen config set sensenova.base_url https://token.sensenova.cn/v1',
  },
  'agnes.base_url': {
    parse: parseBaseUrl,
    desc: '进阶：覆写 Agnes 接口地址；空值恢复默认',
    example: 'sgen config set agnes.base_url https://apihub.agnes-ai.com/v1',
  },
  'minimaxcn.base_url': {
    parse: parseBaseUrl,
    desc: '进阶：覆写 MiniMax 国内版接口地址；空值恢复默认',
    example: 'sgen config set minimaxcn.base_url https://api.minimax.cn',
  },
  'minimax.base_url': {
    parse: parseBaseUrl,
    desc: '进阶：覆写 MiniMax 国际版接口地址；空值恢复默认',
    example: 'sgen config set minimax.base_url https://api.minimax.io',
  },
  default_image_model: {
    parse: (v) => parseDefaultModel(v, 'image'),
    desc: '默认图片模型 ID；空值恢复内置默认（商汤免费模型）',
    example: 'sgen config set default_image_model sensenova-u1.5-lite',
  },
  default_video_model: {
    parse: (v) => parseDefaultModel(v, 'video'),
    desc: '默认视频模型 ID；空值恢复内置默认（Agnes 免费模型）',
    example: 'sgen config set default_video_model agnes-video-2.5-flash',
  },
  update_check: {
    parse: (v) => {
      if (v !== 'true' && v !== 'false') {
        throw usageErr('update_check 可选值：true（默认，每天检查一次新版本）/ false（禁用）')
      }
      return v === 'true'
    },
    desc: '自动更新检查：true（默认）/ false（禁用；也可用 SGEN_NO_UPDATE_CHECK=1 临时禁用）',
    example: 'sgen config set update_check false',
  },
}

function renderSettable() {
  return Object.entries(SETTABLE)
    .map(([key, def]) => `    ${key.padEnd(20)} ${def.desc}\n                         例：${def.example}`)
    .join('\n')
}

async function configSet(args) {
  if (!args.length || args.length % 2 !== 0) {
    throw usageErr(`用法：sgen config set <路径> <值> [路径 值 …]\n${renderSettable()}`)
  }
  const updates = []
  for (let index = 0; index < args.length; index += 2) {
    const keyPath = args[index]
    const item = SETTABLE[keyPath]
    if (!item) {
      const hint = keyPath === 'minimax.region'
        ? '\n提示：MiniMax 不再使用 region 切换，请分别配置 minimaxcn.api_keys（国内版）和 minimax.api_keys（国际版），并用 minimax_order 设置优先级。'
        : ''
      throw usageErr(`不可设置的路径：${keyPath}${hint}\n${renderSettable()}`)
    }
    updates.push({ keyPath, parsed: item.parse(args[index + 1]) })
  }

  let next = readRawConfig()
  for (const { keyPath, parsed } of updates) {
    const [providerId, field] = keyPath.split('.')
    if (field === undefined) {
      next = { ...next }
      if (parsed === '') delete next[keyPath]
      else next[keyPath] = parsed
    } else {
      const providers = { ...(next.providers ?? {}) }
      const provider = { ...(providers[providerId] ?? {}) }
      if (parsed === '') delete provider[field]
      else provider[field] = parsed
      providers[providerId] = provider
      next = { ...next, providers }
    }
  }
  saveRawConfig(next)

  for (const { keyPath, parsed } of updates) {
    console.log(`已设置 ${keyPath}${parsed === '' ? '（已恢复默认）' : ''}`)
    if (keyPath === 'agnes.region' && parsed === 'china') console.error(AGNES_CHINA_HINT)
    if ((keyPath === 'default_image_model' || keyPath === 'default_video_model') && parsed) {
      const model = findModel(parsed)
      if (model && !model.free) {
        console.error(`⚠ ${parsed} 是收费模型（${model.pricing}），设为默认后未传 --model 也会触发计费（或扣减 M Plan 额度）。`)
      }
    }
  }
  return 0
}

function formatMinimaxOrder(order) {
  if (order.length === 1) return `仅使用 ${order[0]}（${PROVIDERS[order[0]].label}）`
  return order.map((id) => `${id}（${PROVIDERS[id].label}）`).join(' → ')
}

function configList(argv) {
  const args = parseArgs(argv, { booleans: ['json'] })
  if (args.positionals.length) throw usageErr(`config list 不接受位置参数：${args.positionals.join(' ')}`)
  const file = configPath()
  const raw = readRawConfig()
  const cfg = loadConfig()
  const summary = {
    ok: true,
    config_path: file,
    config_exists: fs.existsSync(file),
    providers: Object.fromEntries(
      PROVIDER_IDS.map((pid) => {
        const c = cfg[pid]
        const entry = { keys: c.api_keys.length, base_url: c.base_url }
        if (c.region) entry.region = c.region
        return [pid, entry]
      }),
    ),
    minimax_order: cfg.minimax_order,
    env: Object.fromEntries(
      PROVIDER_IDS.map((pid) => [PROVIDER_ENV_KEYS[pid], Boolean(process.env[PROVIDER_ENV_KEYS[pid]]?.trim())]),
    ),
    default_models: {
      image: configuredDefaultModel('image') ?? DEFAULT_IMAGE_MODEL,
      video: configuredDefaultModel('video') ?? DEFAULT_VIDEO_MODEL,
    },
    update_check: raw.update_check !== false,
  }
  if (args.values.json) {
    console.log(JSON.stringify(summary))
    return 0
  }

  const lines = [`配置文件：${file}`]
  for (const pid of PROVIDER_IDS) {
    const c = cfg[pid]
    const label = PROVIDERS[pid].label
    const masked = c.api_keys.map(maskKey)
    const keysPart = masked.length ? `${masked.length} 把 Key（${masked.join('、')}）` : '未配置 Key'
    const regionPart = c.region ? `  区域：${c.region}` : ''
    lines.push(`${label}（${pid}）：${keysPart}${regionPart}  接口：${c.base_url}`)
  }
  lines.push(`MiniMax 优先级：${formatMinimaxOrder(cfg.minimax_order)}`)
  lines.push(`默认图片模型：${summary.default_models.image}；默认视频模型：${summary.default_models.video}`)
  const envParts = PROVIDER_IDS.map((pid) => {
    const name = PROVIDER_ENV_KEYS[pid]
    return `${name} ${process.env[name]?.trim() ? '已设置' : '未设置'}`
  })
  lines.push(`环境变量兜底：${envParts.join('；')}`)
  lines.push(`更新检查：${summary.update_check ? '开启（每天一次，仅提示）' : '关闭（update_check=false）'}`)
  console.log(lines.join('\n'))
  return 0
}

// 各家鉴权探测端点：商汤/Agnes 走 OpenAI 风格 /models；MiniMax 国内/国际版走官方文档只读列表接口
const PROBE_PATH = {
  minimaxcn: '/v2/query/video_generation?page_num=1&page_size=1',
  minimax: '/v2/query/video_generation?page_num=1&page_size=1',
}

// 连通性检查：逐把 Key 探测只读端点（只看通不通与鉴权，不产生生成费用）
async function configTest(argv) {
  const args = parseArgs(argv, { booleans: ['json'] })
  if (args.positionals.length) throw usageErr(`config test 不接受位置参数：${args.positionals.join(' ')}`)
  const cfg = loadConfig()
  const results = []
  let failed = false
  let checked = 0
  for (const pid of PROVIDER_IDS) {
    const c = cfg[pid]
    const label = PROVIDERS[pid].label
    if (!c.api_keys.length) {
      const item = { provider: pid, label, status: 'skipped', message: '未配置 Key，跳过' }
      results.push(item)
      if (!args.values.json) console.log(`${label}：${item.message}`)
      continue
    }
    for (const key of c.api_keys) {
      checked++
      const maskedKey = maskKey(key)
      const probeUrl = `${c.base_url}${PROBE_PATH[pid] ?? '/models'}`
      let status
      try {
        const res = await fetch(probeUrl, {
          headers: { authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(httpTimeoutMs()),
        })
        status = res.status
      } catch (err) {
        failed = true
        const item = {
          provider: pid,
          label,
          key: maskedKey,
          status: 'network_error',
          message: `无法连接（${String(err.message).split('\n')[0]}）`,
        }
        results.push(item)
        if (!args.values.json) console.log(`${label} ${maskedKey}：✗ ${item.message}`)
        continue
      }
      if (status === 401 || status === 403) {
        failed = true
        const item = {
          provider: pid,
          label,
          key: maskedKey,
          status: 'auth_failed',
          http_status: status,
          message: `鉴权失败（HTTP ${status}），Key 可能无效`,
        }
        results.push(item)
        if (!args.values.json) console.log(`${label} ${maskedKey}：✗ ${item.message}`)
      } else if (status >= 200 && status < 300) {
        const item = {
          provider: pid,
          label,
          key: maskedKey,
          status: 'ok',
          http_status: status,
          message: `连通（HTTP ${status}）`,
        }
        results.push(item)
        if (!args.values.json) console.log(`${label} ${maskedKey}：✓ ${item.message}`)
      } else {
        failed = true
        const item = {
          provider: pid,
          label,
          key: maskedKey,
          status: 'http_error',
          http_status: status,
          message: `接口异常（HTTP ${status}）`,
        }
        results.push(item)
        if (!args.values.json) console.log(`${label} ${maskedKey}：✗ ${item.message}`)
      }
    }
  }
  if (checked === 0) failed = true
  if (args.values.json) console.log(JSON.stringify({ ok: !failed, results }))
  return failed ? 1 : 0
}

export async function configCmd(argv) {
  const [sub, ...rest] = argv
  if (sub === 'init') return configInit()
  if (sub === 'set') return configSet(rest)
  if (sub === 'list') return configList(rest)
  if (sub === 'test') return configTest(rest)
  throw usageErr(
    [
      '用法：sgen config <子命令>',
      '  init  交互式引导创建配置（推荐首次使用，会一步步问你要填什么）',
      '  set   设置配置项：sgen config set <路径> <值>，可设置：',
      renderSettable(),
      '  list  查看当前配置（Key 打码显示；支持 --json 安全摘要）',
      '  test  逐把 Key 连通性检查（任一失败则退出码 1；支持 --json）',
    ].join('\n'),
  )
}
