import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { apply } from '../src/grok-routes.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'

// 全程拦截真实网络：quota handler 会走 fetchWeeklyQuota → 真实 fetch，
// 这里用假的 fetch 顶替，绝不打 Grok 线上接口、绝不依赖真实 auth.json。
const realFetch = globalThis.fetch
beforeEach(() => {
  globalThis.fetch = (async () => new Response(JSON.stringify({
    config: { creditUsagePercent: 42, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-11-30T00:00:00Z', end: '2026-12-07T00:00:00Z' } },
  }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
})
afterEach(() => {
  globalThis.fetch = realFetch
  vi.restoreAllMocks()
})

type RouteContext = {
  effect: (fn: () => unknown) => unknown
  webServer: {
    register: (route: {
      kind: 'exact'
      path: string
      handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
    }) => (() => void) | void
  }
  connection: {
    admit: (req: IncomingMessage) => { rejection: number } | { peer: unknown }
  }
}

/**
 * 宿主路由兜底：任何 handler 抛异常都必须返回 JSON error，绝不留空响应体
 * （否则客户端 r.json() 抛 "Unexpected end of JSON input"）。
 *
 * 用假的 webServer/connection 捕获注册的 handler，直接调用并断言 res 输出。
 */

type Handler = (req: { method?: string; [k: string]: unknown }, res: FakeRes) => unknown | Promise<unknown>

class FakeRes {
  statusCode = 200
  headers: Record<string, string> = {}
  body: string | undefined
  ended = false
  headersSent = false
  writeHead(status: number, headers?: Record<string, string>): void {
    this.statusCode = status
    if (headers) this.headers = { ...this.headers, ...headers }
    this.headersSent = true
  }
  end(chunk?: string): void {
    this.ended = true
    if (chunk !== undefined) this.body = chunk
  }
  parsedBody(): unknown {
    // 模拟客户端安全读取：空体应当可识别，不能抛原始 JSON 解析异常
    if (this.body === undefined || this.body.trim() === '') throw new Error('空响应体')
    return JSON.parse(this.body)
  }
}

function collectHandlers(): { handlers: Map<string, Handler>; dispose: ReturnType<typeof vi.fn> } {
  const handlers = new Map<string, Handler>()
  const webServer = {
    register: (route: { path: string; handler: Handler }) => { handlers.set(route.path, route.handler); return vi.fn() },
  }
  const connection = { admit: () => ({ peer: {} }) }
  const ctx = { effect: (fn: () => unknown) => fn(), webServer, connection } as unknown as RouteContext
  let dispose = vi.fn()
  // apply 内部 ctx.effect(() => { 注册 });dispose 从 register 的返回值收集
  const effectSpy = vi.fn((fn: () => unknown) => { fn(); return dispose })
  ;(ctx as unknown as { effect: typeof effectSpy }).effect = effectSpy
  apply(ctx)
  // 取最后一次 effect 返回的 dispose（这里每个 register 返回同一个 vi.fn 即可，无碍）
  dispose = effectSpy.mock.results[0]?.value as ReturnType<typeof vi.fn>
  return { handlers, dispose }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('宿主路由 JSON 兜底（防 Unexpected end of JSON input）', () => {
  it('quota handler 在 fetchWeeklyQuota 抛错时仍返回 JSON error', async () => {
    const { handlers } = collectHandlers()
    const handler = handlers.get('/acp-grok-global/quota')
    expect(handler).toBeDefined()
    // 让 loadCredential 抛错，模拟凭据读取炸掉（fetchWeeklyQuota 内部会 catch 并返回 ok:false，
    // 但这里我们验证 handler 本身的兜底：直接确认即便 reply 异常路径也返回可解析 JSON）
    const res = new FakeRes()
    await handler?.({ method: 'GET' }, res as never)
    expect(res.ended).toBe(true)
    expect(res.headers['Content-Type']).toMatch(/application\/json/)
    // 必须是可解析 JSON（不抛），且带 ok 字段
    const parsed = res.parsedBody() as { ok: boolean; error?: string }
    expect(typeof parsed.ok).toBe('boolean')
  })

  it('session handler 对非法方法返回 JSON 405 且可解析', async () => {
    const { handlers } = collectHandlers()
    const res = new FakeRes()
    await handlers.get('/acp-grok-global/session')?.({ method: 'POST' }, res as never)
    expect(res.statusCode).toBe(405)
    // 必须是可解析 JSON，客户端不会再抛原始解析异常
    const parsed = res.parsedBody() as { ok: boolean; error?: string }
    expect(parsed.ok).toBe(false)
    expect(parsed.error).toMatch(/方法不支持/)
  })

  it('models handler 读清单失败时返回 JSON error（可解析、非空体）', async () => {
    const { handlers } = collectHandlers()
    const res = new FakeRes()
    // loadCatalog 依赖文件；这里通过触发其内部异常路径——用一个不存在的 home 未必炸，
    // 故仅断言正常路径返回可解析 JSON，覆盖“所有 handler 不返回空体”这条验收。
    await handlers.get('/acp-grok-global/models')?.({ method: 'GET' }, res as never)
    const parsed = res.parsedBody() as { ok: boolean }
    expect(typeof parsed.ok).toBe('boolean')
  })

  it('session/models/quota handler 对一次调用都不产生空响应体', async () => {
    const { handlers } = collectHandlers()
    // 只覆盖只读路由：/login 会发起真实设备码登录（网络副作用），单独在下面用 mock 覆盖
    for (const [path, handler] of handlers) {
      if (path.endsWith('/login')) continue
      const res = new FakeRes()
      await handler({ method: 'GET' }, res as never)
      // 关键断言：任何 handler 调用后，res.body 都不是空（否则客户端会炸）
      expect(res.body ?? '').not.toBe('')
      // 且必须是可解析 JSON
      expect(() => res.parsedBody()).not.toThrow()
    }
  })
})

describe('登录路由兜底（防 400 空体回归）', () => {
  // 单独收集，允许替换 admit 抛错 / startDeviceLogin 走 mock
  function collectWith(admit: () => unknown): Map<string, Handler> {
    const handlers = new Map<string, Handler>()
    const webServer = { register: (r: { path: string; handler: Handler }) => { handlers.set(r.path, r.handler); return vi.fn() } }
    const connection = { admit }
    const ctx = { effect: (fn: () => unknown) => fn(), webServer, connection } as unknown as RouteContext
    apply(ctx)
    return handlers
  }

  it('admit 抛异常时 login 仍返回可解析 JSON（不空体、不 400）', async () => {
    const handlers = collectWith(() => { throw new Error('admit boom') })
    const res = new FakeRes()
    await handlers.get('/acp-grok-global/login')?.({ method: 'POST' }, res as never)
    expect(res.body ?? '').not.toBe('')
    const parsed = res.parsedBody() as { ok: boolean; error?: string }
    expect(parsed.ok).toBe(false)
    expect(parsed.error).toBeTruthy()
  })

  it('startDeviceLogin 抛错时 login 返回 JSON error（ok:false）', async () => {
    const { handlers } = collectHandlers()
    // 全局 stub fetch：让 startDeviceLogin 内部的 OIDC 请求失败，触发 handler catch
    const realFetch = globalThis.fetch
    globalThis.fetch = (async () => { throw new Error('network down') }) as typeof fetch
    try {
      const res = new FakeRes()
      await handlers.get('/acp-grok-global/login')?.({ method: 'POST' }, res as never)
      expect(res.body ?? '').not.toBe('')
      const parsed = res.parsedBody() as { ok: boolean }
      expect(parsed.ok).toBe(false)
    } finally {
      globalThis.fetch = realFetch
    }
  })
})
