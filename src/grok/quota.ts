/**
 * Grok 额度：官方周额度用量接口（GET /v1/billing?format=credits）。
 *
 * 周额度快照由宿主路由按需拉取并缓存：胶囊每次轮询路由都会触发一次
 * fetch，接口只在快照过期（STALE_AFTER_MS）时真正打上游，其余时候返回缓存。
 * /v1/responses 的 x-ratelimit-* 响应头是速率限制，不是额度，不再作为额度来源。
 */

/** 官方周额度用量接口。 */
export const GROK_WEEKLY_QUOTA_URL = 'https://cli-chat-proxy.grok.com/v1/billing?format=credits'

/** 过期判定：快照比这个旧就视为陈旧（胶囊显示待刷新提示）。 */
export const STALE_AFTER_MS = 15 * 60_000

/** 周额度用量周期。 */
export type GrokQuotaPeriod = {
  /** 周期类型，周额度恒为 USAGE_PERIOD_TYPE_WEEKLY。 */
  type: string
  /** 周期开始（ISO 8601）。 */
  start: string
  /** 周期结束（ISO 8601）。 */
  end: string
}

/** 官方周额度快照。 */
export type GrokQuotaSnapshot = {
  /**
   * 周额度已用百分比（0-100，官方口径）。
   * 上游在本周 0 用量时不返回该字段（实测：新周期内 config 只有周期与余额字段，
   * 产生用量后它随 productUsage 一起出现）；`parseWeeklyQuota` 缺省按 0 处理。
   */
  creditUsagePercent: number
  /** 当前用量周期。 */
  period: GrokQuotaPeriod
  /** 按产品分组的用量（如 GrokBuild）。 */
  productUsage?: readonly { product?: string; usagePercent?: number }[]
  /** 是否统一计费用户。 */
  isUnifiedBillingUser?: boolean
  /** 按需已用金额（val 为最小货币单位）。 */
  onDemandUsed?: { val: number; currency?: string }
  /** 预付余额（val 为最小货币单位）。 */
  prepaidBalance?: { val: number; currency?: string }
}

/** 给宿主路由的回复形状。 */
export type QuotaReply = { ok: boolean; snapshot?: GrokQuotaSnapshot; stale: boolean; error?: string }

type BillingResponse = {
  config?: {
    creditUsagePercent?: unknown
    currentPeriod?: {
      type?: unknown
      start?: unknown
      end?: unknown
    }
    productUsage?: unknown
    isUnifiedBillingUser?: unknown
    onDemandUsed?: unknown
    prepaidBalance?: unknown
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

/**
 * 解析 format=credits 响应体为周额度快照。
 * 缺关键字段（currentPeriod.type / start / end）抛错——宁缺毋滥，
 * 避免胶囊把残缺数据当官方数字显示。
 *
 * `creditUsagePercent` 缺失不算缺字段：上游在本周 0 用量时不返回它（新周期里
 * config 只有周期与余额字段，产生用量后它随 productUsage 一起回来）。周期字段
 * 齐全时按 0% 已用处理（剩余 100%）；字段存在但不是 0-100 的有限数字仍抛错。
 */
export function parseWeeklyQuota(raw: unknown): GrokQuotaSnapshot {
  if (typeof raw !== 'object' || raw === null) throw new Error('周额度响应不是 JSON 对象')
  const config = (raw as BillingResponse).config
  if (typeof config !== 'object' || config === null) throw new Error('周额度响应缺少 config')
  const period = config.currentPeriod
  if (typeof period !== 'object' || period === null) throw new Error('周额度响应缺少 config.currentPeriod')
  if (!isNonEmptyString(period.type)) throw new Error('周额度响应缺少 config.currentPeriod.type')
  if (period.type !== 'USAGE_PERIOD_TYPE_WEEKLY') throw new Error(`周额度响应周期类型非周（${period.type}），拒绝展示`)
  if (!isNonEmptyString(period.start)) throw new Error('周额度响应缺少 config.currentPeriod.start')
  if (!isNonEmptyString(period.end)) throw new Error('周额度响应缺少 config.currentPeriod.end')
  const percentRaw = config.creditUsagePercent
  // 字段整个缺席 = 本周 0 用量（上游省略）；存在但不是数字 = 形状认不出，照旧抛错。
  const percent = percentRaw === undefined ? 0 : percentRaw
  if (!isFiniteNumber(percent)) throw new Error(`周额度响应 config.creditUsagePercent 不是数字（实际 ${typeof percentRaw}）`)
  if (percent < 0 || percent > 100) throw new Error(`周额度响应 config.creditUsagePercent 越界（应为 0-100，实际 ${percent}）`)
  const snapshot: GrokQuotaSnapshot = {
    creditUsagePercent: percent,
    period: { type: period.type, start: period.start, end: period.end },
  }
  if (Array.isArray(config.productUsage)) {
    snapshot.productUsage = config.productUsage.filter((item): item is { product?: string; usagePercent?: number } =>
      typeof item === 'object' && item !== null)
  }
  if (typeof config.isUnifiedBillingUser === 'boolean') snapshot.isUnifiedBillingUser = config.isUnifiedBillingUser
  const money = (value: unknown): { val: number; currency?: string } | undefined => {
    if (typeof value !== 'object' || value === null) return undefined
    const val = (value as { val?: unknown }).val
    if (!isFiniteNumber(val)) return undefined
    const currency = (value as { currency?: unknown }).currency
    return isNonEmptyString(currency) ? { val, currency } : { val }
  }
  const onDemandUsed = money(config.onDemandUsed)
  if (onDemandUsed !== undefined) snapshot.onDemandUsed = onDemandUsed
  const prepaidBalance = money(config.prepaidBalance)
  if (prepaidBalance !== undefined) snapshot.prepaidBalance = prepaidBalance
  return snapshot
}

/** 把周期起止格式化成本地时区字符串（title 用）。 */
export function formatPeriod(period: GrokQuotaPeriod): string {
  const start = new Date(period.start)
  const end = new Date(period.end)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '周期时间未知'
  const fmt = (d: Date): string => d.toLocaleString()
  return `${fmt(start)} ~ ${fmt(end)}`
}

type QuotaDeps = {
  loadCredential: () => Promise<{ accessToken: string; expiresAt?: number } | undefined>
  refreshCredential: (credential: { accessToken: string; expiresAt?: number }) => Promise<{ accessToken: string }>
  fetchImpl: typeof fetch
}

/** 缓存快照。 */
let snapshot: GrokQuotaSnapshot | undefined
/** 最近一次成功拉取时间。 */
let updatedAt = -Infinity
/** 最近一次尝试（无论成败）时间，用于退避避免失败时狂打上游。 */
let lastAttempt = -Infinity
/** 最近一次尝试的错误信息，退避期间回给调用方。 */
let lastError: string | undefined
const ATTEMPT_BACKOFF_MS = 60_000

/** 当前快照的拉取时间。 */
export function getQuotaUpdatedAt(): number { return updatedAt }

/** 最近一次尝试的错误（若有）。 */
export function getQuotaError(): string | undefined { return lastError }

/** 快照是否陈旧。 */
export function isStale(now: number = Date.now()): boolean { return now - updatedAt > STALE_AFTER_MS }

/** 当前周额度快照（模型行在目录里按 provider 取）。 */
export function getQuota(): GrokQuotaSnapshot | undefined { return snapshot }

/**
 * 拉官方周额度用量并刷新缓存快照。带缓存与退避：胶囊 30s 轮询时只有快照过期
 * 才真正打上游；上一次尝试太近时直接回缓存/错误，不打上游。由宿主路由调用。
 */
export async function fetchWeeklyQuota(deps: QuotaDeps = {
  loadCredential: loadDefaultCredential,
  refreshCredential: refreshDefaultCredential,
  fetchImpl: fetch,
}): Promise<QuotaReply> {
  const now = Date.now()
  if (snapshot !== undefined && now - updatedAt <= STALE_AFTER_MS) {
    return { ok: true, snapshot, stale: isStale(now) }
  }
  // 退避：上一次尝试（含失败）太近时不打上游，避免失败时狂打上游。
  // 有旧快照 → 保留展示但标 stale；没有 → 回明确 error（不返回伪造 0%）。
  if (now - lastAttempt < ATTEMPT_BACKOFF_MS) {
    if (snapshot !== undefined) return { ok: true, snapshot, stale: true, ...(lastError === undefined ? {} : { error: `周额度刷新失败：${lastError}` }) }
    return { ok: false, stale: false, ...(lastError === undefined ? {} : { error: `周额度读取失败：${lastError}` }) }
  }
  lastAttempt = Date.now()
  try {
    const credential = await deps.loadCredential()
    if (credential === undefined) {
      lastError = '未登录或登录已过期，请先在 Grok 设置中登录'
      return { ok: false, stale: false, error: lastError }
    }
    let token = credential.accessToken
    if (credential.expiresAt !== undefined && Date.now() >= credential.expiresAt - 60_000) {
      // 临期：刷新失败不回退旧 token 打上游（大概率 401），直接报“登录已过期”
      try {
        token = (await deps.refreshCredential(credential)).accessToken
      } catch {
        lastError = 'Grok 登录已过期，请重新登录'
        return { ok: false, stale: false, error: lastError }
      }
    }
    const res = await deps.fetchImpl(GROK_WEEKLY_QUOTA_URL, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json',
        'x-grok-client-version': '1.0.100',
        'x-grok-client-mode': 'agent',
      },
    })
    if (!res.ok) throw new Error(`周额度接口返回 ${res.status}`)
    const parsed: unknown = await res.json()
    snapshot = parseWeeklyQuota(parsed)
    updatedAt = Date.now()
    lastError = undefined
    return { ok: true, snapshot, stale: false }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    lastError = message
    if (snapshot === undefined) return { ok: false, stale: false, error: `周额度读取失败：${message}` }
    // 刷新失败不把旧快照伪装成新数据：保留展示但标 stale。
    return { ok: true, snapshot, stale: true, error: `周额度刷新失败：${message}` }
  }
}

/** 测试用：清空缓存快照。 */
export function __resetQuotaCache(): void {
  snapshot = undefined
  updatedAt = -Infinity
  lastAttempt = -Infinity
  lastError = undefined
}

async function loadDefaultCredential(): Promise<{ accessToken: string; expiresAt?: number } | undefined> {
  const { loadCredential } = await import('./auth.ts')
  return loadCredential()
}

async function refreshDefaultCredential(credential: { accessToken: string; expiresAt?: number }): Promise<{ accessToken: string }> {
  const { refreshCredential } = await import('./auth.ts')
  return refreshCredential(credential as never)
}
