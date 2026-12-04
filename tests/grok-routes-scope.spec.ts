import { describe, it, expect } from 'vitest'
import { apply } from '../src/grok-routes.ts'
import type { IncomingMessage } from 'node:http'

/**
 * 路由作用域生命周期：插件作用域被回收（配置热更/插件重载）后，
 * handler 不能再通过 ctx 取服务——那会抛
 * "cannot get required service \"connection\" in inactive context"。
 *
 * 这里模拟两种情况：
 * - 注册完成后把 ctx 标记为失效，再调用 handler：仍要返回可解析 JSON；
 * - 作用域 dispose 时路由要从 web server 上摘掉（否则重载会撞 duplicate route）。
 */

type Handler = (req: { method?: string; [k: string]: unknown }, res: FakeRes) => unknown | Promise<unknown>

class FakeRes {
  statusCode = 200
  body: string | undefined
  ended = false
  headersSent = false
  writeHead(status: number): void {
    this.statusCode = status
    this.headersSent = true
  }
  end(chunk?: string): void {
    this.ended = true
    if (chunk !== undefined) this.body = chunk
  }
}

describe('路由作用域生命周期', () => {
  it('作用域失效后 handler 仍返回 JSON，不再抛 inactive context', async () => {
    const handlers = new Map<string, Handler>()
    let inactive = false
    const connection = { admit: (_req: IncomingMessage) => ({ peer: {} }) }
    const ctx = {
      effect: (fn: () => unknown) => { fn(); return undefined },
      webServer: {
        register: (route: { path: string; handler: Handler }) => {
          handlers.set(route.path, route.handler)
          return () => { handlers.delete(route.path) }
        },
      },
      get connection() {
        if (inactive) throw new Error('cannot get required service "connection" in inactive context')
        return connection
      },
    }
    apply(ctx as never)

    // 注册完成后作用域失效（模拟配置热更/插件重载）
    inactive = true

    const res = new FakeRes()
    await handlers.get('/acp-grok-global/session')?.({ method: 'GET' }, res as never)
    expect(res.body).toBeTruthy()
    const parsed = JSON.parse(res.body as string) as { ok?: boolean; error?: string }
    // 不能是宿主级 inactive context 报错
    expect(String(parsed.error ?? '')).not.toContain('inactive context')
    expect(parsed.ok).toBe(true)
  })

  it('作用域 dispose 时把路由从 web server 上摘掉', () => {
    const handlers = new Map<string, Handler>()
    let disposeScope: (() => void) | undefined
    const ctx = {
      effect: (fn: () => unknown) => {
        const result = fn()
        disposeScope = typeof result === 'function' ? (result as () => void) : undefined
        return undefined
      },
      webServer: {
        register: (route: { path: string; handler: Handler }) => {
          handlers.set(route.path, route.handler)
          return () => { handlers.delete(route.path) }
        },
      },
      connection: { admit: (_req: IncomingMessage) => ({ peer: {} }) },
    }
    apply(ctx as never)
    expect(handlers.size).toBeGreaterThan(0)
    disposeScope?.()
    expect(handlers.size).toBe(0)
  })
})
