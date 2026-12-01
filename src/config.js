import os from 'node:os'
import path from 'node:path'
import { usageErr } from './errors.js'
import { PROVIDERS, MINIMAX_PROVIDERS, DEFAULT_MINIMAX_ORDER } from './catalog.js'
import { readJsonFile, writeJsonFile } from './json-store.js'

export const DEFAULT_BASE_URLS = {
  sensenova: PROVIDERS.sensenova.base_url,
  agnes: PROVIDERS.agnes.base_url,
  minimaxcn: PROVIDERS.minimaxcn.base_url,
  minimax: PROVIDERS.minimax.base_url,
}

// 各供应商 Key 对应的环境变量名（兜底单 Key；报错提示也用同一份）
export const PROVIDER_ENV_KEYS = {
  sensenova: 'SENSENOVA_API_KEY',
  agnes: 'AGNES_API_KEY',
  minimaxcn: 'MINIMAXCN_API_KEY',
  minimax: 'MINIMAX_API_KEY',
}

// Agnes 双区：国际版与中国版接口域名不同（Key 目前通用，官方未承诺长期保持）
export const AGNES_REGIONS = {
  international: DEFAULT_BASE_URLS.agnes,
  china: 'https://api.agnes-ai.cn/v1',
}

export const AGNES_CHINA_HINT =
  '提示：Agnes 中国版接口为 api.agnes-ai.cn（国际版为 apihub.agnes-ai.com）；两版 Key 目前通用，官方未承诺长期保持。'

export function configPath() {
  return path.join(os.homedir(), '.sgen', 'config.json')
}

export function readRawConfig() {
  return readJsonFile(configPath(), {})
}

export function saveRawConfig(config) {
  writeJsonFile(configPath(), config)
}

// 解析 minimax_order（逗号分隔字符串或数组）：允许 minimaxcn,minimax / minimax,minimaxcn / minimaxcn / minimax
export function parseMinimaxOrder(value) {
  if (value === '') return ''
  const rawList = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : null
  if (!rawList) {
    throw usageErr('minimax_order 可选值：minimaxcn,minimax（默认，国内优先）/ minimax,minimaxcn（国际优先）/ minimaxcn（仅国内）/ minimax（仅国际）')
  }
  const items = rawList.map((s) => String(s).trim()).filter(Boolean)
  if (!items.length) return ''
  const seen = new Set()
  for (const item of items) {
    if (!MINIMAX_PROVIDERS.includes(item)) {
      throw usageErr(
        `minimax_order 包含无效项：${item}。可选：minimaxcn,minimax（国内优先）/ minimax,minimaxcn（国际优先）/ minimaxcn（仅国内）/ minimax（仅国际）`,
      )
    }
    if (seen.has(item)) {
      throw usageErr(`minimax_order 包含重复项：${item}`)
    }
    seen.add(item)
  }
  return items
}

export function configuredMinimaxOrder(raw = readRawConfig()) {
  const value = raw.minimax_order
  if (!value) return [...DEFAULT_MINIMAX_ORDER]
  try {
    const parsed = parseMinimaxOrder(value)
    return Array.isArray(parsed) && parsed.length ? parsed : [...DEFAULT_MINIMAX_ORDER]
  } catch {
    return [...DEFAULT_MINIMAX_ORDER]
  }
}

// 配置来源：~/.sgen/config.json 优先，环境变量作为单 Key 兜底
export function loadConfig() {
  const raw = readRawConfig()
  const providers = raw.providers ?? {}
  const envKeys = {
    sensenova: process.env.SENSENOVA_API_KEY?.trim(),
    agnes: process.env.AGNES_API_KEY?.trim(),
    minimaxcn: process.env.MINIMAXCN_API_KEY?.trim() || process.env.MINIMAX_CN_API_KEY?.trim(),
    minimax: process.env.MINIMAX_API_KEY?.trim(),
  }

  const out = {}
  for (const providerId of Object.keys(PROVIDERS)) {
    const stored = providers[providerId] ?? {}
    const keys = [...(stored.api_keys ?? [])]
    if (!keys.length && envKeys[providerId]) keys.push(envKeys[providerId])

    if (providerId === 'agnes') {
      const region = stored.region === 'china' ? 'china' : 'international'
      out.agnes = {
        api_keys: keys.filter(Boolean),
        base_url: (stored.base_url || AGNES_REGIONS[region]).replace(/\/+$/, ''),
        region,
      }
    } else {
      out[providerId] = {
        api_keys: keys.filter(Boolean),
        base_url: (stored.base_url || DEFAULT_BASE_URLS[providerId]).replace(/\/+$/, ''),
      }
    }
  }
  out.minimax_order = configuredMinimaxOrder(raw)
  return out
}

export function configuredDefaultModel(kind) {
  const key = kind === 'image' ? 'default_image_model' : 'default_video_model'
  const value = readRawConfig()[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

// 取某供应商配置；无 Key 时报错并指出对应配置命令与环境变量名
export function resolveProviderConfig(providerId) {
  const cfg = loadConfig()[providerId]
  if (!cfg || !cfg.api_keys.length) {
    throw usageErr(
      `未找到${PROVIDERS[providerId].label} API Key。请运行 sgen config set ${providerId}.api_keys <Key>（或 sgen config init）配置，或设置环境变量 ${PROVIDER_ENV_KEYS[providerId]}。`,
    )
  }
  return cfg
}

// 按模型所属供应商 + 可选显式 --provider + minimax_order，返回待尝试的 [{ providerId, cfg }, ...] 候选链
export function resolveProviderTargets(modelProvider, explicitProvider) {
  if (explicitProvider !== undefined) {
    if (!PROVIDERS[explicitProvider]) {
      throw usageErr(`未知的 --provider：${explicitProvider}。可选：${Object.keys(PROVIDERS).join('、')}`)
    }
    if (modelProvider === 'minimax') {
      if (!MINIMAX_PROVIDERS.includes(explicitProvider)) {
        throw usageErr(`MiniMax 模型仅支持 --provider minimaxcn（国内版）或 minimax（国际版），不支持 ${explicitProvider}`)
      }
    } else if (explicitProvider !== modelProvider) {
      throw usageErr(`当前模型属于${PROVIDERS[modelProvider].label}，不能配合 --provider ${explicitProvider} 使用`)
    }
    return [{ providerId: explicitProvider, cfg: resolveProviderConfig(explicitProvider) }]
  }

  if (modelProvider !== 'minimax') {
    return [{ providerId: modelProvider, cfg: resolveProviderConfig(modelProvider) }]
  }

  const all = loadConfig()
  const order = all.minimax_order
  if (order.length === 1) {
    const pinned = order[0]
    if (!all[pinned].api_keys.length) {
      const other = MINIMAX_PROVIDERS.find((id) => id !== pinned)
      const hint = all[other]?.api_keys.length
        ? `\n（当前 minimax_order 仅允许 ${pinned}；若要使用已配置的 ${other}，请传 --provider ${other} 或调整 sgen config set minimax_order）`
        : ''
      throw usageErr(
        `未找到${PROVIDERS[pinned].label} API Key。请运行 sgen config set ${pinned}.api_keys <Key> 配置，或设置环境变量 ${PROVIDER_ENV_KEYS[pinned]}。${hint}`,
      )
    }
    return [{ providerId: pinned, cfg: all[pinned] }]
  }

  const configured = order
    .filter((id) => all[id].api_keys.length > 0)
    .map((id) => ({ providerId: id, cfg: all[id] }))

  if (!configured.length) {
    throw usageErr(
      '未找到 MiniMax API Key。请配置国内版（sgen config set minimaxcn.api_keys <Key> 或环境变量 MINIMAXCN_API_KEY）或国际版（sgen config set minimax.api_keys <Key> 或环境变量 MINIMAX_API_KEY），也可运行 sgen config init。',
    )
  }
  return configured
}
