import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply as applyEntry } from '../src/entry.ts'
import { apply as applyRoutes } from '../src/grok-routes.ts'
import { setCurrentSelection } from '../src/grok/selection.ts'
import type { ModelTurnRequest } from '../src/modelkit/types.ts'

/**
 * 「勾空＝主动撤销 provider 路由」的宿主侧行为：
 *
 * - 显式空名单 → 这一行的 provider 从运行时路由里消失（不是发空清单）；
 * - 重新勾任意一条 → 同一个 provider 挂回来；
 * - 启动读完勾选之前不注册，首次即空就一个路由都不注册；
 * - 刷新清单不改用户选择；
 * - 撤销后 adapter 的 prepareCall / stream 都拒绝（流在开始处再查一次门禁）；
 * - 落盘失败不谎报成功、不回写全选自救，允许重试同步。
 */

type Adapter = {
  prepareCall(provider: string, model: string): Promise<unknown>
  stream(options: ModelTurnRequest): AsyncIterable<unknown>
}

/** 假的宿主 LLM 目录：只实现 registerAdapter 与 listProviders。 */
class FakeLlm {
  readonly routes = new Map<string, Adapter>()
  registers = 0

  registerAdapter(providers: string[], adapter: Adapter): { replace(providers: string[]): void } {
    this.registers += 1
    const commit = (next: string[]): void => {
      this.routes.clear()
      for (const provider of next) this.routes.set(provider, adapter)
    }
    commit(providers)
    return { replace: commit }
  }

  listProviders(): string[] {
    return [...this.routes.keys()]
  }

  adapterOf(provider: string): Adapter | undefined {
    return this.routes.get(provider)
  }
}

type Handler = (req: FakeReq, res: FakeRes) => unknown | Promise<unknown>

class FakeReq {
  constructor(readonly method: string, private readonly body?: string) {}
  async *[Symbol.asyncIterator](): AsyncIterableIterator<Uint8Array> {
    if (this.body !== undefined) yield Buffer.from(this.body)
  }
}

class FakeRes {
  statusCode = 200
  headers: Record<string, string> = {}
  body: string | undefined
  headersSent = false
  writeHead(status: number, headers?: Record<string, string>): void {
    this.statusCode = status
    if (headers !== undefined) this.headers = { ...this.headers, ...headers }
    this.headersSent = true
  }
  end(chunk?: string): void {
    if (chunk !== undefined) this.body = chunk
  }
  json(): Record<string, unknown> {
    return JSON.parse(this.body ?? '{}') as Record<string, unknown>
  }
}

const CONFIG = {
  presetId: 'grok-global',
  agent: 'grok-global',
  models: [
    { id: 'grok-4.7', name: 'Grok 4.7', contextWindow: 256000 },
    { id: 'grok-4.6', name: 'Grok 4.6', contextWindow: 256000 },
  ],
}

function selectionFile(home: string): string {
  return join(home, 'grok', 'selection.json')
}

function writeSelectionFile(home: string, ids: string[]): void {
  mkdirSync(join(home, 'grok'), { recursive: true })
  writeFileSync(selectionFile(home), JSON.stringify({ ids }))
}

function readSelectionFile(home: string): string[] {
  return (JSON.parse(readFileSync(selectionFile(home), 'utf8')) as { ids: string[] }).ids
}

/** 等启动读盘 + 清单刷新这几拍完成。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await new Promise(resolve => setTimeout(resolve, 5))
}

function entryContext(llm: FakeLlm, emit = vi.fn()): unknown {
  return {
    get(key: string) { return key === 'llm' ? llm : undefined },
    emit,
  }
}

function routesContext(): { handlers: Map<string, Handler>; effect: ReturnType<typeof vi.fn> } {
  const handlers = new Map<string, Handler>()
  const effect = vi.fn((fn: () => unknown) => { fn(); return () => undefined })
  const webServer = {
    register(route: { path: string; handler: Handler }) {
      handlers.set(route.path, route.handler)
      return () => { handlers.delete(route.path) }
    },
  }
  const ctx = { effect, webServer, connection: { admit: () => ({ peer: {} }) } }
  applyRoutes(ctx as never)
  return { handlers, effect }
}

async function callModels(handlers: Map<string, Handler>, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = new FakeRes()
  await handlers.get('/acp-grok-global/models')?.(
    new FakeReq(method, body === undefined ? undefined : JSON.stringify(body)),
    res as never,
  )
  return res.json()
}

async function collect(stream: AsyncIterable<unknown>): Promise<unknown[]> {
  const chunks: unknown[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

describe('Grok 勾空撤销运行时路由', () => {
  let home: string
  let previousHome: string | undefined

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'grok-withdraw-'))
    previousHome = process.env.DSH_HOME
    process.env.DSH_HOME = home
    setCurrentSelection(undefined)
  })

  afterEach(() => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(home, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('启动即空：不注册；勾一条挂回来；再勾空撤掉', async () => {
    writeSelectionFile(home, [])
    const llm = new FakeLlm()
    const emit = vi.fn()
    applyEntry(entryContext(llm, emit), CONFIG)
    await settle()

    // 首次即空：一个路由都不注册，宿主目录里根本没有这一组。
    expect(llm.registers).toBe(0)
    expect(llm.listProviders()).toEqual([])

    const { handlers } = routesContext()
    const restored = await callModels(handlers, 'POST', { ids: ['grok-4.7'] })
    expect(restored['ok']).toBe(true)
    expect(llm.listProviders()).toEqual(['acp:grok-global'])
    expect(readSelectionFile(home)).toEqual(['grok-4.7'])
    expect(emit).toHaveBeenCalledWith('llm/models-updated', 'acp:grok-global')

    // 再全部取消：显式空名单，这一行主动从运行时路由撤掉。
    const withdrawn = await callModels(handlers, 'POST', { ids: [] })
    expect(withdrawn['ok']).toBe(true)
    expect(llm.listProviders()).toEqual([])
    expect(readSelectionFile(home)).toEqual([])

    // GET 仍展示候选清单与「自定义 + 已收起」状态（设置页还能重新勾）。
    const state = await callModels(handlers, 'GET')
    expect(state['selected']).toEqual([])
    expect(state['custom']).toBe(true)
    expect((state['models'] as unknown[]).length).toBeGreaterThan(0)
  })

  it('读完勾选之前不注册：启动有名单时注册发生在读盘之后', async () => {
    writeSelectionFile(home, ['grok-4.6'])
    const llm = new FakeLlm()
    applyEntry(entryContext(llm), CONFIG)

    // apply 刚返回：读盘还没回来，绝不能先注册一个「全量」的 provider。
    expect(llm.registers).toBe(0)
    expect(llm.listProviders()).toEqual([])

    await settle()
    expect(llm.registers).toBe(1)
    expect(llm.listProviders()).toEqual(['acp:grok-global'])
  })

  it('刷新清单不改用户选择、也不复活已收起的行', async () => {
    writeSelectionFile(home, [])
    const llm = new FakeLlm()
    applyEntry(entryContext(llm), CONFIG)
    await settle()
    const { handlers } = routesContext()

    const refreshed = await callModels(handlers, 'POST', { action: 'refresh' })
    expect(refreshed['ok']).toBe(true)
    expect(readSelectionFile(home)).toEqual([])
    expect(refreshed['selected']).toEqual([])
    expect(llm.listProviders()).toEqual([])

    const partial = await callModels(handlers, 'POST', { ids: ['grok-4.6'] })
    expect(partial['ok']).toBe(true)
    const again = await callModels(handlers, 'POST', { action: 'refresh' })
    expect(again['ok']).toBe(true)
    expect(readSelectionFile(home)).toEqual(['grok-4.6'])
    expect(again['selected']).toEqual(['grok-4.6'])
    expect(llm.listProviders()).toEqual(['acp:grok-global'])
  })

  it('撤销后 prepareCall 与 stream 开始处都拒绝（宿主原生措辞，不碰凭据）', async () => {
    writeSelectionFile(home, ['grok-4.6'])
    const llm = new FakeLlm()
    applyEntry(entryContext(llm), CONFIG)
    await settle()
    const adapter = llm.adapterOf('acp:grok-global')
    expect(adapter).toBeDefined()

    const { handlers } = routesContext()
    await callModels(handlers, 'POST', { ids: [] })
    expect(llm.listProviders()).toEqual([])

    const message = 'no adapter registered for provider "acp:grok-global"'
    await expect(adapter?.prepareCall('acp:grok-global', 'grok-4.6')).rejects.toThrow(message)
    await expect(collect(adapter!.stream({ provider: 'acp:grok-global', model: 'grok-4.6' })))
      .rejects.toThrow(message)
  })

  it('落盘失败：不谎报成功、不回写全选，按意图保持门禁拒绝；重试可同步', async () => {
    const llm = new FakeLlm()
    applyEntry(entryContext(llm), CONFIG)
    await settle()
    expect(llm.listProviders()).toEqual(['acp:grok-global'])

    const { handlers } = routesContext()
    // 让 DSH_HOME 指向一个「文件底下」的路径：mkdir 必然失败。
    const blocker = join(home, 'blocker')
    writeFileSync(blocker, 'not a directory')
    process.env.DSH_HOME = join(blocker, 'home')

    const failed = await callModels(handlers, 'POST', { ids: [] })
    expect(failed['ok']).toBe(false)
    expect(String(failed['error'])).toContain('保存勾选失败')
    // 不回写全选自救：按用户意图撤掉了路由，门禁也拒绝。
    expect(llm.listProviders()).toEqual([])
    const gate = await callModels(handlers, 'GET')
    expect(gate['selected']).toEqual([])
    expect(gate['custom']).toBe(true)

    // 修好路径后重试同一请求：磁盘补上显式空名单。
    process.env.DSH_HOME = home
    const retried = await callModels(handlers, 'POST', { ids: [] })
    expect(retried['ok']).toBe(true)
    expect(readSelectionFile(home)).toEqual([])
    expect(llm.listProviders()).toEqual([])
  })
})
