import { afterEach, describe, it, expect, vi } from 'vitest'
import { fetchWeeklyQuota, parseWeeklyQuota, formatPeriod, STALE_AFTER_MS, __resetQuotaCache, GROK_WEEKLY_QUOTA_URL } from '../src/grok/quota.ts'

/**
 * 周额度（官方 /v1/billing?format=credits）解析与拉取语义。
 *
 * 关键约束：x-ratelimit-* 是速率限制不是额度，胶囊数据里不得出现它；
 * 未登录 / HTTP 失败 / 缺字段都要有明确 error，绝不伪造 0%。
 */

type Deps = Parameters<typeof fetchWeeklyQuota>[0]

function makeDeps(overrides: Partial<Deps> = {}): { deps: Deps; calls: { url: string; init?: RequestInit }[] } {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    return overrides.fetchImpl ? overrides.fetchImpl(url, init) : new Response('{}', { status: 500 })
  })
  const deps: Deps = {
    loadCredential: overrides.loadCredential ?? (async () => undefined),
    refreshCredential: overrides.refreshCredential ?? (async () => ({ accessToken: 'new' })),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  }
  return { deps, calls }
}

const FULL_BODY = {
  config: {
    creditUsagePercent: 72,
    currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-11-30T00:00:00Z', end: '2026-12-07T00:00:00Z' },
    productUsage: [{ product: 'GrokBuild', usagePercent: 72 }],
    isUnifiedBillingUser: true,
    onDemandUsed: { val: 1500, currency: 'USD' },
    prepaidBalance: { val: 4200, currency: 'USD' },
  },
}

const CREDENTIAL = { accessToken: 'tok', expiresAt: Date.now() + 3_600_000 }

afterEach(() => {
  __resetQuotaCache()
  vi.useRealTimers()
})

describe('parseWeeklyQuota', () => {
  it('解析完整响应为周额度快照', () => {
    const snapshot = parseWeeklyQuota(FULL_BODY)
    expect(snapshot.creditUsagePercent).toBe(72)
    expect(snapshot.period).toEqual({ type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-11-30T00:00:00Z', end: '2026-12-07T00:00:00Z' })
    expect(snapshot.productUsage).toEqual([{ product: 'GrokBuild', usagePercent: 72 }])
    expect(snapshot.isUnifiedBillingUser).toBe(true)
    expect(snapshot.onDemandUsed).toEqual({ val: 1500, currency: 'USD' })
    expect(snapshot.prepaidBalance).toEqual({ val: 4200, currency: 'USD' })
  })

  it('只要求 creditUsagePercent 与 currentPeriod 三件套，其余字段可缺', () => {
    const snapshot = parseWeeklyQuota({
      config: { creditUsagePercent: 3, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' } },
    })
    expect(snapshot.creditUsagePercent).toBe(3)
    expect(snapshot.productUsage).toBeUndefined()
    expect(snapshot.onDemandUsed).toBeUndefined()
  })

  it('本周 0 用量时上游省略 creditUsagePercent → 按已用 0% 处理，不报缺字段', () => {
    // 实测响应形状（2026-12-25 新周期 0 用量）：config 里只有周期与余额字段，没有 creditUsagePercent。
    const snapshot = parseWeeklyQuota({
      config: {
        currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-12-24T01:25:52.116718+00:00', end: '2026-12-31T01:25:52.116718+00:00' },
        onDemandCap: { val: 0 },
        onDemandUsed: { val: 0 },
        isUnifiedBillingUser: true,
        prepaidBalance: { val: 0 },
      },
    })
    expect(snapshot.creditUsagePercent).toBe(0)
    expect(snapshot.period).toEqual({
      type: 'USAGE_PERIOD_TYPE_WEEKLY',
      start: '2026-12-24T01:25:52.116718+00:00',
      end: '2026-12-31T01:25:52.116718+00:00',
    })
  })

  it('creditUsagePercent 存在但不是数字 → 仍抛错（坏形状不按 0 处理）', () => {
    expect(() => parseWeeklyQuota({ config: { creditUsagePercent: '1', currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' } } }))
      .toThrowError(/creditUsagePercent/)
    expect(() => parseWeeklyQuota({ config: { creditUsagePercent: null, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' } } }))
      .toThrowError(/creditUsagePercent/)
  })

  it('缺关键字段时抛清晰错误', () => {
    expect(() => parseWeeklyQuota({ config: { currentPeriod: { start: 'a', end: 'b' } } }))
      .toThrowError(/currentPeriod.type/)
    expect(() => parseWeeklyQuota({ config: { creditUsagePercent: 1, currentPeriod: { start: 'a', end: 'b' } } }))
      .toThrowError(/currentPeriod.type/)
    expect(() => parseWeeklyQuota({ config: { creditUsagePercent: 1, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', end: 'b' } } }))
      .toThrowError(/currentPeriod.start/)
    expect(() => parseWeeklyQuota({ config: { creditUsagePercent: 1, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a' } } }))
      .toThrowError(/currentPeriod.end/)
    expect(() => parseWeeklyQuota({})).toThrowError(/config/)
    expect(() => parseWeeklyQuota(null)).toThrowError(/JSON 对象/)
  })

  it('creditUsagePercent 越界（<0 / >100）时抛清晰错误', () => {
    expect(() => parseWeeklyQuota({ config: { creditUsagePercent: -1, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' } } }))
      .toThrowError(/越界/)
    expect(() => parseWeeklyQuota({ config: { creditUsagePercent: 101, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' } } }))
      .toThrowError(/越界/)
  })

  it('周期类型非周（非 USAGE_PERIOD_TYPE_WEEKLY）时抛清晰错误', () => {
    expect(() => parseWeeklyQuota({ config: { creditUsagePercent: 50, currentPeriod: { type: 'USAGE_PERIOD_TYPE_MONTHLY', start: 'a', end: 'b' } } }))
      .toThrowError(/非周/)
    expect(() => parseWeeklyQuota({ config: { creditUsagePercent: 50, currentPeriod: { type: '', start: 'a', end: 'b' } } }))
      .toThrowError(/currentPeriod.type/)
  })
})

describe('formatPeriod', () => {
  it('周期起止按本地时区展示', () => {
    const text = formatPeriod({ type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-11-30T00:00:00Z', end: '2026-12-07T00:00:00Z' })
    // toLocaleString 结果随环境变化，这里只断言两端时间都出现
    expect(text).toContain('2026')
    expect(text).toContain('~')
  })

  it('无法解析的时间显示“周期时间未知”', () => {
    expect(formatPeriod({ type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'x', end: 'y' })).toBe('周期时间未知')
  })
})

describe('fetchWeeklyQuota', () => {
  it('未登录（无凭据）→ ok:false 且 error 明确，不返回伪造 0%', async () => {
    const { deps } = makeDeps({ loadCredential: async () => undefined })
    const reply = await fetchWeeklyQuota(deps)
    expect(reply.ok).toBe(false)
    expect(reply.snapshot).toBeUndefined()
    expect(reply.error).toMatch(/未登录/)
    expect(reply.error).toBeTruthy()
  })

  it('HTTP 失败（非 2xx）→ ok:false 且 error 带状态码', async () => {
    const { deps } = makeDeps({
      loadCredential: async () => CREDENTIAL,
      fetchImpl: async () => new Response('nope', { status: 401 }),
    })
    const reply = await fetchWeeklyQuota(deps)
    expect(reply.ok).toBe(false)
    expect(reply.error).toMatch(/401/)
    expect(reply.snapshot).toBeUndefined()
  })

  it('JSON 解析失败 → ok:false', async () => {
    const { deps } = makeDeps({
      loadCredential: async () => CREDENTIAL,
      fetchImpl: async () => new Response('<html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    })
    const reply = await fetchWeeklyQuota(deps)
    expect(reply.ok).toBe(false)
    expect(reply.error).toBeTruthy()
  })

  it('本周 0 用量（上游省略 creditUsagePercent）→ ok:true、已用 0%', async () => {
    const { deps } = makeDeps({
      loadCredential: async () => CREDENTIAL,
      fetchImpl: async () => Response.json({ config: { currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' } } }),
    })
    const reply = await fetchWeeklyQuota(deps)
    expect(reply.ok).toBe(true)
    expect(reply.stale).toBe(false)
    expect(reply.snapshot?.creditUsagePercent).toBe(0)
  })

  it('缺周期字段（currentPeriod.end 缺失）→ ok:false', async () => {
    const { deps } = makeDeps({
      loadCredential: async () => CREDENTIAL,
      fetchImpl: async () => Response.json({ config: { creditUsagePercent: 1, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a' } } }),
    })
    const reply = await fetchWeeklyQuota(deps)
    expect(reply.ok).toBe(false)
    expect(reply.error).toMatch(/currentPeriod\.end/)
  })

  it('成功 → 快照 + stale:false，请求带 Bearer 与 credits URL', async () => {
    const { deps, calls } = makeDeps({
      loadCredential: async () => CREDENTIAL,
      fetchImpl: async () => Response.json(FULL_BODY),
    })
    const reply = await fetchWeeklyQuota(deps)
    expect(reply.ok).toBe(true)
    expect(reply.stale).toBe(false)
    expect(reply.snapshot?.creditUsagePercent).toBe(72)
    expect(calls[0]?.url).toBe(GROK_WEEKLY_QUOTA_URL)
    expect(calls[0]?.url).toMatch(/format=credits/)
    const headers = calls[0]?.init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer tok')
    expect(headers['x-grok-client-mode']).toBe('agent')
  })

  it('临期凭据先 refreshCredential 再请求', async () => {
    let refreshed = false
    const { deps, calls } = makeDeps({
      loadCredential: async () => ({ accessToken: 'old', expiresAt: Date.now() + 30_000 }),
      refreshCredential: async () => { refreshed = true; return { accessToken: 'new' } },
      fetchImpl: async () => Response.json(FULL_BODY),
    })
    await fetchWeeklyQuota(deps)
    expect(refreshed).toBe(true)
    const headers = calls[0]?.init?.headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer new')
  })

  it('refreshCredential 抛错时直接返回“登录已过期”，不用旧 token 打上游', async () => {
    const fetchImpl = vi.fn(async () => Response.json(FULL_BODY))
    const deps: Deps = {
      loadCredential: async () => ({ accessToken: 'old', expiresAt: Date.now() + 30_000 }),
      refreshCredential: async () => { throw new Error('refresh token expired') },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }
    const reply = await fetchWeeklyQuota(deps)
    expect(reply.ok).toBe(false)
    expect(reply.error).toMatch(/登录已过期|重新登录/)
    expect(reply.snapshot).toBeUndefined()
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('refresh 失败后 60s 退避期间原样返回“登录已过期”，不打上游', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
    const fetchImpl = vi.fn(async () => Response.json(FULL_BODY))
    const deps: Deps = {
      loadCredential: async () => ({ accessToken: 'old', expiresAt: Date.now() + 30_000 }),
      refreshCredential: async () => { throw new Error('refresh token expired') },
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }
    const first = await fetchWeeklyQuota(deps)
    expect(first.ok).toBe(false)
    expect(first.error).toMatch(/登录已过期/)
    expect(fetchImpl).not.toHaveBeenCalled()
    // 退避窗内：不打上游，error 原样保留用户可见文案
    vi.setSystemTime(new Date('2026-12-03T10:00:30Z'))
    const second = await fetchWeeklyQuota(deps)
    expect(second.ok).toBe(false)
    expect(second.error).toMatch(/登录已过期/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('快照在新鲜期内第二次调用直接回缓存，不打上游', async () => {
    const fetchImpl = vi.fn(async () => Response.json(FULL_BODY))
    const deps: Deps = {
      loadCredential: async () => CREDENTIAL,
      refreshCredential: async () => ({ accessToken: 't' }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }
    const first = await fetchWeeklyQuota(deps)
    expect(first.stale).toBe(false)
    const second = await fetchWeeklyQuota(deps)
    expect(second).toEqual(first)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('刷新失败时保留旧快照并标 stale（不把旧数据伪装成新数据）', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
    let fail = false
    const fetchImpl = vi.fn(async () => fail
      ? new Response('boom', { status: 500 })
      : Response.json(FULL_BODY))
    const deps: Deps = {
      loadCredential: async () => CREDENTIAL,
      refreshCredential: async () => ({ accessToken: 't' }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }
    // 10:00 首次成功
    const first = await fetchWeeklyQuota(deps)
    expect(first.stale).toBe(false)
    // 10:20（越过 15 分钟陈旧线）且上游失败：旧快照保留 + stale + error
    vi.setSystemTime(new Date('2026-12-03T10:20:00Z'))
    fail = true
    const second = await fetchWeeklyQuota(deps)
    expect(second.ok).toBe(true)
    expect(second.stale).toBe(true)
    expect(second.snapshot?.creditUsagePercent).toBe(72)
    expect(second.error).toMatch(/刷新失败/)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    // 10:20:30（在 60s 退避窗内）：直接回缓存 + stale，不打上游
    vi.setSystemTime(new Date('2026-12-03T10:20:30Z'))
    const third = await fetchWeeklyQuota(deps)
    expect(third.stale).toBe(true)
    expect(third.snapshot?.creditUsagePercent).toBe(72)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('未登录失败后 60s 退避期间原样返回“未登录”文案，不打上游', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
    const fetchImpl = vi.fn(async () => Response.json(FULL_BODY))
    const deps: Deps = {
      loadCredential: async () => undefined,
      refreshCredential: async () => ({ accessToken: 't' }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }
    const first = await fetchWeeklyQuota(deps)
    expect(first.ok).toBe(false)
    expect(first.error).toMatch(/未登录/)
    expect(fetchImpl).not.toHaveBeenCalled()
    // 退避窗内：不打上游，error 原样保留，前端不会显示“读取中”
    vi.setSystemTime(new Date('2026-12-03T10:00:30Z'))
    const second = await fetchWeeklyQuota(deps)
    expect(second.ok).toBe(false)
    expect(second.error).toMatch(/未登录/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('无旧快照时失败退避仍生效：60s 内再次调用不打上游，回明确 error', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'))
    const fetchImpl = vi.fn(async () => new Response('boom', { status: 500 }))
    const deps: Deps = {
      loadCredential: async () => CREDENTIAL,
      refreshCredential: async () => ({ accessToken: 't' }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }
    // 10:00 首次失败（无快照）→ ok:false + error
    const first = await fetchWeeklyQuota(deps)
    expect(first.ok).toBe(false)
    expect(first.snapshot).toBeUndefined()
    expect(first.error).toBeTruthy()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    // 10:00:30（在 60s 退避窗内、无快照）：不打上游，回 error，不返回伪造 0%
    vi.setSystemTime(new Date('2026-12-03T10:00:30Z'))
    const second = await fetchWeeklyQuota(deps)
    expect(second.ok).toBe(false)
    expect(second.snapshot).toBeUndefined()
    expect(second.error).toBeTruthy()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('x-ratelimit-* 响应头不进入快照数据', async () => {
    const { deps } = makeDeps({
      loadCredential: async () => CREDENTIAL,
      fetchImpl: async () => new Response(JSON.stringify(FULL_BODY), {
        status: 200,
        headers: {
          'x-ratelimit-limit-tokens': '2000000',
          'x-ratelimit-remaining-tokens': '1999999',
          'x-ratelimit-limit-requests': '500',
          'x-ratelimit-remaining-requests': '499',
        },
      }),
    })
    const reply = await fetchWeeklyQuota(deps)
    expect(reply.ok).toBe(true)
    // 快照只有官方字段，速率限制头一个字节都不进胶囊数据
    expect(reply.snapshot).toEqual({
      creditUsagePercent: 72,
      period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-11-30T00:00:00Z', end: '2026-12-07T00:00:00Z' },
      productUsage: [{ product: 'GrokBuild', usagePercent: 72 }],
      isUnifiedBillingUser: true,
      onDemandUsed: { val: 1500, currency: 'USD' },
      prepaidBalance: { val: 4200, currency: 'USD' },
    })
    expect(JSON.stringify(reply.snapshot)).not.toMatch(/ratelimit/i)
  })
})
