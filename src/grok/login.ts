/**
 * Grok 设备码登录流程（OAuth 2.0 Device Authorization Grant）。
 *
 * grok CLI 支持 `--device-auth`；这里复刻同样的流程，让插件设置段里的「登录」
 * 按钮能在没有本地回调端口的情况下完成授权。
 *
 * 端点（实测 discovery，issuer=https://auth.x.ai）：
 * - device/code: POST https://auth.x.ai/oauth2/device/code
 * - token:      POST https://auth.x.ai/oauth2/token
 *
 * 成功后 token 写入 ~/.grok/auth.json（复用 auth.ts 的结构）。
 */

import { createHash, randomBytes } from 'node:crypto'

/** OAuth client_id（与 Grok CLI 相同，来自 auth.json 的 oidc_client_id）。 */
const DEFAULT_CLIENT_ID = 'b1a00492-073a-47ea-816f-4c329264a828'

/** OIDC issuer。 */
const DEFAULT_ISSUER = 'https://auth.x.ai'

/** 设备码轮询间隔（毫秒）。默认按 device/code 响应的 interval，缺省 5s。 */
const DEFAULT_INTERVAL_MS = 5_000

/** 设备码过期时间（毫秒），缺省按 device/code 响应的 expires_in，缺省 900s。 */
const DEFAULT_EXPIRES_MS = 900_000

/** 启动后返回的等待登录信息。 */
export type GrokLoginWait = {
  /** 用户在浏览器里要完成授权的 URL。 */
  readonly verificationUri: string
  /** 用户要输入的码（有些端点还会给 verification_uri_complete，可直接深链）。 */
  readonly userCode: string
  /** 轮询间隔（毫秒）。 */
  readonly intervalMs: number
  /** 过期时间（毫秒）。 */
  readonly expiresMs: number
  /** 等到登录完成的 Promise；resolve 成新凭据，reject 成错误。 */
  readonly waitUntilDone: Promise<GrokLoginResult>
}

/** 登录结果。 */
export type GrokLoginResult = {
  readonly accessToken: string
  readonly refreshToken?: string
  readonly expiresAt?: number
  readonly oidcIssuer: string
  readonly oidcClientId: string
}

/** 进行中的设备码会话（一次只允许一个）。 */
type DeviceSession = {
  clientId: string
  issuer: string
  deviceCode: string
  intervalMs: number
  expiresMs: number
  pollTimer?: ReturnType<typeof setTimeout> | undefined
  resolve: (result: GrokLoginResult) => void
  reject: (err: Error) => void
}

/** 当前活跃的设备码会话。 */
let activeSession: DeviceSession | undefined

/** 取消当前登录流程（如果有）。 */
export function cancelLogin(): void {
  if (activeSession !== undefined) {
    if (activeSession.pollTimer !== undefined) clearTimeout(activeSession.pollTimer)
    activeSession.reject(new Error('登录已取消'))
    activeSession = undefined
  }
}

/**
 * 启动设备码登录。
 *
 * 向 device/code 申请一个设备码，返回给用户的验证 URL 和码；同时开始在后台
 * 轮询 token 端点，拿到 token 后写入 ~/.grok/auth.json 并 resolve。
 *
 * @param options - 可覆盖 client_id / issuer / openUrl（测试用）。
 * @returns 等待登录信息。
 */
export async function startDeviceLogin(options?: {
  clientId?: string
  issuer?: string
  openUrl?: (url: string) => void
}): Promise<GrokLoginWait> {
  if (activeSession !== undefined) {
    throw new Error('已有登录流程进行中，请先在浏览器中完成授权')
  }

  const clientId = options?.clientId ?? DEFAULT_CLIENT_ID
  const issuer = (options?.issuer ?? DEFAULT_ISSUER).replace(/\/+$/, '')
  const deviceCodeUrl = `${issuer}/oauth2/device/code`

  // 申请设备码
  const startRes = await fetch(deviceCodeUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      scope: 'openid profile email offline_access grok-cli:access api:access',
    }).toString(),
  })
  if (!startRes.ok) {
    const text = await startRes.text().catch(() => '')
    throw new Error(`申请设备码失败 (${startRes.status}): ${text || startRes.statusText}`)
  }
  const startData = (await startRes.json()) as {
    device_code?: string
    user_code?: string
    verification_uri?: string
    verification_uri_complete?: string
    interval?: number
    expires_in?: number
  }
  if (!startData.device_code || !startData.user_code || !startData.verification_uri) {
    throw new Error('设备码响应缺少必要字段')
  }

  const verificationUri = startData.verification_uri_complete ?? startData.verification_uri
  const intervalMs = (startData.interval ?? 5) * 1000 || DEFAULT_INTERVAL_MS
  const expiresMs = (startData.expires_in ?? 900) * 1000 || DEFAULT_EXPIRES_MS

  // 这些会在拿到 token 后填充
  let onDone!: (result: GrokLoginResult) => void
  let onError!: (err: Error) => void
  const waitUntilDone = new Promise<GrokLoginResult>((resolve, reject) => {
    onDone = resolve
    onError = reject
  })

  activeSession = {
    clientId,
    issuer,
    deviceCode: startData.device_code,
    intervalMs,
    expiresMs,
    resolve: (result) => {
      writeAuthJson(result).catch(() => {})
      onDone(result)
      activeSession = undefined
    },
    reject: (err) => {
      onError(err)
      activeSession = undefined
    },
  }

  // 打开浏览器
  const openFn = options?.openUrl ?? ((url: string) => {
    console.log(`[dsh-grok] 请在浏览器打开: ${url}`)
  })
  try {
    openFn(verificationUri)
  } catch {
    console.log(`[dsh-grok] 请在浏览器打开: ${verificationUri}`)
  }

  // 后台轮询
  schedulePoll()

  return { verificationUri, userCode: startData.user_code, intervalMs, expiresMs, waitUntilDone }
}

/** 安排下一轮轮询。 */
function schedulePoll(): void {
  if (activeSession === undefined) return
  activeSession.pollTimer = setTimeout(() => { void poll() }, activeSession.intervalMs)
}

/** 轮询 token 端点。 */
async function poll(): Promise<void> {
  if (activeSession === undefined) return
  const session = activeSession
  try {
    const res = await fetch(`${session.issuer}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: session.clientId,
        device_code: session.deviceCode,
      }).toString(),
    })
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string
      refresh_token?: string
      expires_in?: number
      error?: string
      error_description?: string
      interval?: number
    }

    if (res.ok && data.access_token) {
      session.resolve({
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresAt: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined,
        oidcIssuer: session.issuer,
        oidcClientId: session.clientId,
      })
      return
    }

    // 慢下来：端点要求放慢轮询
    if (data.error === 'slow_down') {
      session.intervalMs = (data.interval ?? session.intervalMs / 1000 + 5) * 1000
      schedulePoll()
      return
    }
    // 用户还没授权完：继续轮询
    if (data.error === 'authorization_pending') {
      schedulePoll()
      return
    }
    // 明确失败：过期 / 拒绝 / 其他
    session.reject(new Error(data.error_description ?? data.error ?? '登录失败'))
  } catch (err) {
    // 网络抖动：继续轮询到过期
    if (activeSession === session) schedulePoll()
    void err
  }
}

/**
 * 写入凭据到 ~/.grok/auth.json。
 * 保留已有的 client_id 等字段，只更新 token 相关字段。
 */
async function writeAuthJson(
  result: GrokLoginResult,
  home?: string,
): Promise<void> {
  const { readFile, writeFile, mkdir, chmod } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { homedir } = await import('node:os')

  const base = home ?? homedir()
  const authPath = join(base, '.grok', 'auth.json')
  await mkdir(join(base, '.grok'), { recursive: true, mode: 0o700 })

  // 读已有文件，保留第一个 client_id 及其元数据
  let existing: Record<string, unknown> = {}
  let clientId = ''
  try {
    const raw = await readFile(authPath, 'utf8')
    existing = JSON.parse(raw)
    const firstKey = Object.keys(existing)[0]
    if (firstKey !== undefined && typeof existing[firstKey] === 'object' && existing[firstKey] !== null) {
      clientId = firstKey
    }
  } catch {
    // 文件不存在或非法：新建
  }

  // 没有已知 client_id：用默认
  if (clientId === '') clientId = 'https://auth.x.ai::' + result.oidcClientId

  const prev = (existing[clientId] as Record<string, unknown> | undefined) ?? {}
  prev.key = result.accessToken
  if (result.refreshToken !== undefined) prev.refresh_token = result.refreshToken
  if (result.expiresAt !== undefined) prev.expires_at = new Date(result.expiresAt).toISOString()
  prev.auth_mode = 'oidc'
  prev.oidc_issuer = result.oidcIssuer
  prev.oidc_client_id = result.oidcClientId
  existing[clientId] = prev

  await writeFile(authPath, JSON.stringify(existing, null, 2), { mode: 0o600 })
  await chmod(authPath, 0o600)
}

// 保留 createHash 导入以备将来 PKCE 扩展（当前设备码流程不需要）。
void createHash
