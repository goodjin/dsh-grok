/**
 * Grok OAuth 凭据管理。
 *
 * 从 ~/.grok/auth.json 读取凭据，支持 OIDC refresh。
 * auth.json 结构：顶层是 client_id dict，里面有 key（access_token）、refresh_token、
 * expires_at、oidc_issuer、oidc_client_id。
 */

import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'

/** Grok OAuth 凭据。 */
export type GrokCredential = {
  accessToken: string
  refreshToken?: string
  expiresAt?: number
  oidcIssuer?: string
  oidcClientId?: string
  /** 选中的 auth.json bucket key；refresh 写回同一 bucket（不写第一个）。 */
  authKey?: string
}

type AuthJson = Record<string, {
  key?: string
  refresh_token?: string
  expires_at?: string
  oidc_issuer?: string
  oidc_client_id?: string
}>

/**
 * 从 access token JWT 的 exp 推导过期时间（不验签、不打印 token）。
 * 不是合法 JWT 时返回 undefined。
 */
function expiryFromJwt(token: string): number | undefined {
  const parts = token.split('.')
  if (parts.length < 2) return undefined
  try {
    const payload = parts[1]!
    // base64url → base64：补位 + 把 -_ 换成 +/
    const b64 = payload.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(payload.length / 4) * 4, '=')
    const json = Buffer.from(b64, 'base64').toString('utf8')
    const obj = JSON.parse(json) as { exp?: unknown }
    return typeof obj.exp === 'number' ? obj.exp * 1000 : undefined
  } catch {
    return undefined
  }
}

/** 解析某个 bucket 的过期时间：优先 expires_at，缺失时回退 JWT exp。 */
function bucketExpiry(data: { key?: string; expires_at?: string }): number | undefined {
  if (data.expires_at) {
    const t = new Date(data.expires_at).getTime()
    if (Number.isFinite(t)) return t
  }
  if (data.key) return expiryFromJwt(data.key)
  return undefined
}

/**
 * 凭据所在目录：显式参数 > GROK_HOME 环境变量 > 用户主目录。
 *
 * GROK_HOME 是给测试和工具用的隔离开关——没有它，跑一次测试就可能把假 token
 * 写进用户真实的 ~/.grok/auth.json，把正在用的登录态顶掉。
 */
function resolveHome(explicit?: string): string {
  return explicit ?? process.env.GROK_HOME ?? homedir()
}

/**
 * 从 ~/.grok/auth.json 读取 Grok凭据。
 * 多 bucket 时选 expires_at 最晚的有效 bucket（无 expires_at 的排最后）。
 * expires_at 缺失时尝试从 access token JWT 的 exp 推导。
 * @param options - 可选配置，如自定义 home 目录
 * @returns 凭据对象，如果文件缺失或格式错误返回 undefined
 */
export async function loadCredential(options?: { home?: string }): Promise<GrokCredential | undefined> {
  const home = resolveHome(options?.home)
  const authPath = join(home, '.grok', 'auth.json')
  let raw: string
  try {
    raw = await readFile(authPath, 'utf8')
  } catch {
    return undefined
  }
  let parsed: AuthJson
  try {
    parsed = JSON.parse(raw) as AuthJson
  } catch {
    return undefined
  }
  // 选 expires_at 最晚的有效 bucket；无有效 bucket（都没 key）返回 undefined
  let bestKey: string | undefined
  let best: { key: string; refreshToken?: string; expiresAt?: number; oidcIssuer?: string; oidcClientId?: string } | undefined
  let bestExpiry = -Infinity
  for (const [bucketKey, data] of Object.entries(parsed)) {
    if (!data?.key) continue
    const expiry = bucketExpiry(data)
    // 无 expiry 的排最后（用 -Infinity 表示），有 expiry 的按时间比大小
    if (expiry === undefined) {
      if (best === undefined || bestExpiry === -Infinity) {
        // 在「无 expiry」的内部，仍取第一个遇到的
        if (best === undefined) {
          bestKey = bucketKey
          best = { key: data.key, refreshToken: data.refresh_token, expiresAt: undefined, oidcIssuer: data.oidc_issuer, oidcClientId: data.oidc_client_id }
          bestExpiry = -Infinity
        }
      }
      continue
    }
    if (expiry > bestExpiry) {
      bestExpiry = expiry
      bestKey = bucketKey
      best = { key: data.key, refreshToken: data.refresh_token, expiresAt: expiry, oidcIssuer: data.oidc_issuer, oidcClientId: data.oidc_client_id }
    }
  }
  if (!best || bestKey === undefined) return undefined
  return { accessToken: best.key, refreshToken: best.refreshToken, expiresAt: best.expiresAt, oidcIssuer: best.oidcIssuer, oidcClientId: best.oidcClientId, authKey: bestKey }
}

/**
 * 通过 OIDC refresh_token 刷新 Grok token。
 * @param credential - 当前凭据
 * @param options - 可选配置
 * @returns 新的凭据对象
 */
export async function refreshCredential(
  credential: GrokCredential,
  options?: { home?: string; fetchImpl?: typeof fetch },
): Promise<GrokCredential> {
  if (!credential.refreshToken || !credential.oidcIssuer || !credential.oidcClientId) {
    throw new Error('Grok 登录已过期，请重新登录')
  }
  const fetchImpl = options?.fetchImpl ?? fetch
  const res = await fetchImpl(`${credential.oidcIssuer}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: credential.oidcClientId,
      grant_type: 'refresh_token',
      refresh_token: credential.refreshToken,
    }).toString(),
  })
  if (!res.ok) {
    throw new Error(`Grok token 刷新失败 (${res.status})`)
  }
  const data = (await res.json()) as {
    access_token: string
    refresh_token?: string
    expires_in?: number
  }
  const newCred: GrokCredential = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? credential.refreshToken,
    expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
    oidcIssuer: credential.oidcIssuer,
    oidcClientId: credential.oidcClientId,
    authKey: credential.authKey,
  }
  // 写回 auth.json：写回同一个 bucket（authKey），没有才回退第一个
  const home = resolveHome(options?.home)
  const authPath = join(home, '.grok', 'auth.json')
  let raw: string
  try {
    raw = await readFile(authPath, 'utf8')
  } catch {
    raw = '{}'
  }
  let parsed: AuthJson
  try {
    parsed = JSON.parse(raw) as AuthJson
  } catch {
    parsed = {}
  }
  const targetKey = credential.authKey ?? Object.keys(parsed)[0] ?? 'default'
  parsed[targetKey] = {
    ...parsed[targetKey],
    key: newCred.accessToken,
    refresh_token: newCred.refreshToken,
    expires_at: newCred.expiresAt ? new Date(newCred.expiresAt).toISOString() : undefined,
    oidc_issuer: newCred.oidcIssuer,
    oidc_client_id: newCred.oidcClientId,
  }
  await mkdir(join(home, '.grok'), { recursive: true, mode: 0o700 })
  await writeFile(authPath, JSON.stringify(parsed, null, 2), { mode: 0o600 })
  await chmod(authPath, 0o600)
  return newCred
}
