/**
 * Grok 额度：从 /responses 响应头读 rate-limit 额度，缓存成快照供胶囊显示。
 *
 * grok 的 /responses 响应头带 x-ratelimit-limit-tokens / remaining-tokens /
 * limit-requests / remaining-requests（与 dsh-codex 同款）。模型行每次请求后
 * 把头交给 updateQuota，这里缓存最新一份；胶囊定期拉快照。
 */

/** Grok 官方额度。 */
export type GrokQuota = {
  /** token 窗口上限。 */
  tokenLimit?: number
  /** 剩余 token。 */
  tokenRemaining?: number
  /** 请求数窗口上限。 */
  requestLimit?: number
  /** 剩余请求数。 */
  requestRemaining?: number
}

/** 额度快照。 */
export type QuotaSnapshot = {
  quota: GrokQuota
  updatedAt: number
  source: 'response-headers'
}

/** 给宿主路由的回复形状。 */
export type QuotaReply = { ok: boolean; snapshot?: QuotaSnapshot; stale: boolean; error?: string }

/** 解析 grok /responses 响应头里的 rate-limit 额度。 */
export function parseQuotaHeaders(headers: Record<string, string>): GrokQuota | undefined {
  const get = (name: string): number | undefined => {
    const raw = headers[name] ?? headers[name.toLowerCase()]
    if (raw === undefined) return undefined
    const n = Number(raw)
    return Number.isFinite(n) && n >= 0 ? n : undefined
  }
  const quota: GrokQuota = {
    tokenLimit: get('x-ratelimit-limit-tokens'),
    tokenRemaining: get('x-ratelimit-remaining-tokens'),
    requestLimit: get('x-ratelimit-limit-requests'),
    requestRemaining: get('x-ratelimit-remaining-requests'),
  }
  // 至少认得一个额度字段才算有数据。
  const hasAny = quota.tokenLimit !== undefined || quota.tokenRemaining !== undefined
    || quota.requestLimit !== undefined || quota.requestRemaining !== undefined
  return hasAny ? quota : undefined
}

let snapshot: QuotaSnapshot | undefined
let lastAttempt = -Infinity
const REFRESH_MS = 60_000

/** 用一次模型请求的响应头刷新额度快照（由 grok-model 调用）。 */
export function updateQuota(headers: Record<string, string>): void {
  const quota = parseQuotaHeaders(headers)
  if (quota !== undefined) snapshot = { quota, updatedAt: Date.now(), source: 'response-headers' }
}

/** 当前额度快照（模型行在目录里按 provider 取）。 */
export function getQuota(): GrokQuota | undefined { return snapshot?.quota }

/** 给胶囊路由的回复。 */
export async function readQuota(): Promise<QuotaReply> {
  if (snapshot === undefined) {
    return { ok: false, stale: false, error: '还没有额度数据：用 grok 模型发一条消息后会出现' }
  }
  const now = Date.now()
  const stale = now - snapshot.updatedAt > 5 * REFRESH_MS
  return { ok: true, snapshot, stale }
}
