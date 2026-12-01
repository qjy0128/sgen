import { readProviderCursor, writeProviderCursor } from './state.js'
import { createHash } from 'node:crypto'
import { PROVIDERS } from './catalog.js'

// 触发同供应商换 Key 的状态码：鉴权失败（Key 坏了）与限流（额度撞了）
const ROTATE_ON_STATUS = [401, 403, 429]

// 触发跨地区故障切换（如 minimaxcn → minimax）的状态码：仅限明确未执行生成的响应，绝不对网络超时/断连做切换
const FAILOVER_ON_STATUS = [401, 402, 403, 429]

export function maskKey(key) {
  if (key.length <= 8) return `${key.slice(0, 2)}***`
  return `${key.slice(0, 3)}***${key.slice(-4)}`
}

export function fingerprintKey(key) {
  return createHash('sha256').update(key).digest('hex').slice(0, 16)
}

// Key 池：按持久化游标轮转起步（跨调用分摊额度）；
// 401/403/429 自动换下一把重试一轮，全部失败才抛错并逐把汇总；网络错误不换 Key。
// 游标策略：发生轮换后，下次调用从本次成功的好 Key 起步（跳过已知坏 Key，不再每次浪费一次请求）
export async function callWithKeyPool({ providerId, label, keys, preferredKey, fn }) {
  const preferredIndex = preferredKey ? keys.indexOf(preferredKey) : -1
  const cursor = preferredIndex >= 0 ? preferredIndex : readProviderCursor(providerId) % keys.length
  const order = [...keys.slice(cursor), ...keys.slice(0, cursor)]
  const failures = []

  for (const key of order) {
    try {
      const result = await fn(key)
      writeProviderCursor(providerId, failures.length ? keys.indexOf(key) : (keys.indexOf(key) + 1) % keys.length)
      return result
    } catch (err) {
      if (err.kind === 'api' && ROTATE_ON_STATUS.includes(err.status) && err.rotatable !== false) {
        failures.push(`  · ${maskKey(key)}：${err.message.split('\n')[0]}`)
        writeProviderCursor(providerId, (keys.indexOf(key) + 1) % keys.length)
        continue
      }
      throw err
    }
  }

  const lines = [
    `${label}全部 ${keys.length} 把 Key 均失败：`,
    ...failures,
    '请运行 sgen config init 或 sgen config test 检查配置；Agnes 两版接口域名不同，MiniMax 国内版（minimaxcn）与国际版（minimax）账号独立。',
  ]
  throw Object.assign(new Error(lines.join('\n')), { kind: 'api', failoverable: true })
}

// 多地区候选链调用（如 minimaxcn → minimax）：按优先级依次尝试；
// 仅当某地区返回明确的 401/402/403/429（或整池 Key 均失败）且未进入不确定状态时，自动切往下一候选地区
export async function callWithProviderFailover({ targets, fn }) {
  if (targets.length === 1) {
    const target = targets[0]
    return callWithKeyPool({
      providerId: target.providerId,
      label: PROVIDERS[target.providerId].label,
      keys: target.cfg.api_keys,
      fn: (apiKey) => fn({ providerId: target.providerId, cfg: target.cfg, apiKey }),
    })
  }

  const failures = []
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i]
    const label = PROVIDERS[target.providerId].label
    try {
      return await callWithKeyPool({
        providerId: target.providerId,
        label,
        keys: target.cfg.api_keys,
        fn: (apiKey) => fn({ providerId: target.providerId, cfg: target.cfg, apiKey }),
      })
    } catch (err) {
      const canFailover =
        err.kind === 'api' &&
        !err.uncertain &&
        err.failoverable !== false &&
        (err.failoverable === true || FAILOVER_ON_STATUS.includes(err.status))
      if (!canFailover) throw err

      const summary = err.message.split('\n')[0]
      failures.push(`  · ${label}（${target.providerId}）：${summary}`)
      const next = targets[i + 1]
      if (next) {
        console.error(`⚠ ${label}不可用（${summary}），自动切换至${PROVIDERS[next.providerId].label}…`)
      }
    }
  }

  const lines = [
    '全部已配置的 MiniMax 地区均失败：',
    ...failures,
    '请运行 sgen config test 逐把检查 Key，或到对应平台检查余额 / M Plan 额度。',
  ]
  throw Object.assign(new Error(lines.join('\n')), { kind: 'api' })
}
