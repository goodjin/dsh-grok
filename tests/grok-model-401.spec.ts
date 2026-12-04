import { afterEach, describe, it, expect, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { grokModelStream } from '../src/grok/grok-model.ts'

/**
 * grok-model 401 自动续期重试：模型请求返回 401 时 refresh 一次并重试一次。
 * 用临时 auth.json（expires_at 设到很晚，避免临期预刷新）+ stub fetch 两次响应。
 */

/** 测试全局隔离给出的凭据根（tests/setup-credential-isolation.ts 装的）。 */
const ISOLATED_HOME = process.env.GROK_HOME

const homes: string[] = []
function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'grok-model-401-'))
  homes.push(dir)
  return dir
}

afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true })
  vi.restoreAllMocks()
  // 还原全局隔离值，不让本文件的临时目录泄漏出去
  if (ISOLATED_HOME === undefined) delete process.env.GROK_HOME
  else process.env.GROK_HOME = ISOLATED_HOME
})

function writeAuth(home: string): void {
  mkdirSync(join(home, '.grok'), { recursive: true })
  // expires_at 设到很晚，避免预刷新分支触发
  writeFileSync(join(home, '.grok', 'auth.json'), JSON.stringify({
    b1: {
      key: 'expired-access-token',
      refresh_token: 'rt-123',
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      oidc_issuer: 'https://auth.x.ai',
      oidc_client_id: 'client-abc',
    },
  }), 'utf8')
}

// 一段最小的 SSE 流：response.completed 让 parser 收到结束帧（sawFinish）
function sseFinishBody(): string {
  return 'data: {"type":"response.completed","response":{"status":"completed"}}\n\n'
}

describe('grok-model 401 自动续期重试', () => {
  it('401 时 refresh 一次并重试一次，重试 200 正常返回', async () => {
    // 没有隔离目录就会写进用户真实的 ~/.grok/auth.json，必须先挡住
    if (ISOLATED_HOME === undefined || ISOLATED_HOME === '') {
      throw new Error('GROK_HOME 未设置：测试会写真实凭据，拒绝运行')
    }
    const homeDir = home()
    writeAuth(homeDir)
    process.env.GROK_HOME = homeDir

    const calls: { token?: string }[] = []
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined
      calls.push({ token: headers?.['Authorization'] })
      if (calls.length === 1) {
        return new Response('unauthorized', { status: 401 })
      }
      // 第二次（重试）200 + SSE 流
      return new Response(sseFinishBody(), { status: 200, headers: { 'content-type': 'text/event-stream' } })
    })
    // refresh 成功返回新 token
    const refreshImpl = vi.fn(async () => new Response(JSON.stringify({ access_token: 'fresh-token', expires_in: 3600 }), { status: 200 }))

    const realFetch = globalThis.fetch
    globalThis.fetch = fetchImpl as unknown as typeof fetch
    // grok-model 内部 import 的 refreshCredential 用全局 fetch；把 refresh 也走 stub：
    // 通过 monkeypatch 全局 fetch 同时承担「刷新 token」与「重发模型请求」两种调用。
    // 上面 fetchImpl 只在第 1 次模型请求返 401；刷新调用也会被计入 calls —— 用 url 区分。
    // 简化：用单一 fetch 序列：401(模型) → 200(refresh) → 200(重试模型)
    const seq = [
      new Response('unauthorized', { status: 401 }),                                  // 第一次模型请求
      new Response(JSON.stringify({ access_token: 'fresh-token', expires_in: 3600 }), { status: 200 }), // refresh
      new Response(sseFinishBody(), { status: 200, headers: { 'content-type': 'text/event-stream' } }), // 重试模型请求
    ]
    let i = 0
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined
      calls.push({ token: headers?.['Authorization'] })
      return seq[i++]!
    }) as unknown as typeof fetch

    try {
      const stream = grokModelStream({} as never, {})
      const gen = stream('grok-global', { model: 'grok-4.7', messages: [] } as never)
      const events: unknown[] = []
      for await (const ev of gen as AsyncIterable<unknown>) events.push(ev)
      // 应当至少拿到 finish
      expect(events.some((e) => (e as { type?: string }).type === 'finish')).toBe(true)
      // 至少 3 次调用：模型(401) + refresh + 重试模型(200)
      expect(i).toBeGreaterThanOrEqual(3)
    } finally {
      globalThis.fetch = realFetch
      void refreshImpl
    }
  })
})
