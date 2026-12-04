import { afterEach, describe, it, expect, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadCredential, refreshCredential } from '../src/grok/auth.ts'

/**
 * refreshCredential：OIDC token 端点对空/错 Content-Type 会回 415，
 * 所以刷新请求必须是 application/x-www-form-urlencoded，body 用 URLSearchParams。
 */

const homes: string[] = []
function home(): string {
  const dir = mkdtempSync(join(tmpdir(), 'grok-auth-'))
  homes.push(dir)
  return dir
}

afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true })
  vi.restoreAllMocks()
  delete process.env.GROK_HOME
})

function writeAuth(home: string, buckets: Record<string, unknown>): void {
  mkdirSync(join(home, '.grok'), { recursive: true })
  writeFileSync(join(home, '.grok', 'auth.json'), JSON.stringify(buckets), 'utf8')
}

describe('refreshCredential 表单编码', () => {
  it('刷新请求必须是 application/x-www-form-urlencoded，body 含 grant_type/refresh_token/client_id', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return new Response(JSON.stringify({ access_token: 'new-token', expires_in: 3600 }), { status: 200 })
    })
    const homeDir = home()
    writeAuth(homeDir, {
      b1: {
        key: 'old-token',
        refresh_token: 'rt-123',
        oidc_issuer: 'https://auth.x.ai',
        oidc_client_id: 'client-abc',
      },
    })
    const cred = {
      accessToken: 'old-token',
      refreshToken: 'rt-123',
      oidcIssuer: 'https://auth.x.ai',
      oidcClientId: 'client-abc',
      authKey: 'b1',
    }
    await refreshCredential(cred, { home: homeDir, fetchImpl: fetchImpl as unknown as typeof fetch })

    expect(calls).toHaveLength(1)
    const { init } = calls[0]!
    const headers = init?.headers as Record<string, string>
    expect(headers['Content-Type']).toBe('application/x-www-form-urlencoded')
    const params = new URLSearchParams(String(init?.body))
    expect(params.get('grant_type')).toBe('refresh_token')
    expect(params.get('refresh_token')).toBe('rt-123')
    expect(params.get('client_id')).toBe('client-abc')
  })

  it('刷新成功写回 auth.json（新 token 落盘）', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ access_token: 'new-token', expires_in: 3600 }), { status: 200 }))
    const homeDir = home()
    writeAuth(homeDir, {
      b1: {
        key: 'old-token',
        refresh_token: 'rt-123',
        oidc_issuer: 'https://auth.x.ai',
        oidc_client_id: 'client-abc',
      },
    })
    await refreshCredential(
      { accessToken: 'old-token', refreshToken: 'rt-123', oidcIssuer: 'https://auth.x.ai', oidcClientId: 'client-abc' },
      { home: homeDir, fetchImpl: fetchImpl as unknown as typeof fetch },
    )
    const written = JSON.parse(readFileSync(join(homeDir, '.grok', 'auth.json'), 'utf8'))
    // 写回时保持该 bucket 的 key 拿到新 token
    expect(written.b1.key).toBe('new-token')
    expect(written.b1.refresh_token).toBe('rt-123')
  })
})

describe('loadCredential 多 bucket 选择', () => {
  it('选 expires_at 最晚的 bucket，并记 authKey', async () => {
    const homeDir = home()
    writeAuth(homeDir, {
      older: { key: 'tok-old', refresh_token: 'rt-old', oidc_issuer: 'https://auth.x.ai', oidc_client_id: 'c', expires_at: '2026-11-01T00:00:00.000Z' },
      newer: { key: 'tok-new', refresh_token: 'rt-new', oidc_issuer: 'https://auth.x.ai', oidc_client_id: 'c', expires_at: '2026-12-01T00:00:00.000Z' },
    })
    const cred = await loadCredential({ home: homeDir })
    expect(cred?.accessToken).toBe('tok-new')
    expect(cred?.authKey).toBe('newer')
    expect(cred?.expiresAt).toBe(new Date('2026-12-01T00:00:00.000Z').getTime())
  })

  it('refresh 写回同一个 bucket（不写第一个）', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ access_token: 'refreshed', expires_in: 3600 }), { status: 200 }))
    const homeDir = home()
    writeAuth(homeDir, {
      older: { key: 'tok-old', refresh_token: 'rt-old', oidc_issuer: 'https://auth.x.ai', oidc_client_id: 'c', expires_at: '2026-11-01T00:00:00.000Z' },
      newer: { key: 'tok-new', refresh_token: 'rt-new', oidc_issuer: 'https://auth.x.ai', oidc_client_id: 'c', expires_at: '2026-12-01T00:00:00.000Z' },
    })
    const cred = (await loadCredential({ home: homeDir }))!
    await refreshCredential(cred, { home: homeDir, fetchImpl: fetchImpl as unknown as typeof fetch })
    const written = JSON.parse(readFileSync(join(homeDir, '.grok', 'auth.json'), 'utf8'))
    expect(written.newer.key).toBe('refreshed')
    // 没被选中的 bucket 保持原样
    expect(written.older.key).toBe('tok-old')
  })

  it('expires_at 缺失时从 access token JWT 的 exp 推导过期时间', async () => {
    // 构造假 JWT：header.payload.signature，payload 只放 exp（不验签）
    const header = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url')
    const futureExp = Math.floor(Date.now() / 1000) + 7200 // 2 小时后
    const payload = Buffer.from(JSON.stringify({ exp: futureExp })).toString('base64url')
    const fakeJwt = `${header}.${payload}.sig`
    const homeDir = home()
    writeAuth(homeDir, {
      b1: { key: fakeJwt, refresh_token: 'rt', oidc_issuer: 'https://auth.x.ai', oidc_client_id: 'c' },
    })
    const cred = await loadCredential({ home: homeDir })
    expect(cred?.expiresAt).toBe(futureExp * 1000)
    expect(cred?.authKey).toBe('b1')
  })
})

describe('凭据目录隔离（GROK_HOME）', () => {
  it('不传 home 时读 GROK_HOME 目录，并且不会碰用户真实凭据', async () => {
    const homeDir = home()
    writeAuth(homeDir, {
      b1: { key: 'tok-isolated', refresh_token: 'rt-isolated', oidc_issuer: 'https://auth.x.ai', oidc_client_id: 'c', expires_at: '2026-12-01T00:00:00.000Z' },
    })
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ access_token: 'tok-refreshed', expires_in: 3600 }), { status: 200 }))
    process.env.GROK_HOME = homeDir
    try {
      const cred = (await loadCredential())!
      expect(cred.accessToken).toBe('tok-isolated')
      await refreshCredential(cred, { fetchImpl: fetchImpl as unknown as typeof fetch })
      const written = JSON.parse(readFileSync(join(homeDir, '.grok', 'auth.json'), 'utf8'))
      expect(written.b1.key).toBe('tok-refreshed')
    } finally {
      delete process.env.GROK_HOME
    }
  })
})
