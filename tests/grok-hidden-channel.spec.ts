import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply as applyRoutes } from '../src/grok-routes.ts'
import {
  applySelection,
  currentHidden,
  currentSelection,
  loadSelection,
  setCurrentSelection,
} from '../src/grok/selection.ts'

/**
 * 独立隐藏通道：取消 provider 显示 = 把当前勾选加进 `hidden`，`ids` 原样保留；
 * 重新打开 = 清掉 `hidden`，原来的勾选恢复。宿主 POST 路由按 `visible` 三态处理。
 */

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

function routesContext(): Map<string, Handler> {
  const handlers = new Map<string, Handler>()
  const webServer = {
    register(route: { path: string; handler: Handler }) {
      handlers.set(route.path, route.handler)
      return () => { handlers.delete(route.path) }
    },
  }
  const ctx = {
    effect: (fn: () => unknown) => { fn(); return () => undefined },
    webServer,
    connection: { admit: () => ({ peer: {} }) },
  }
  applyRoutes(ctx as never)
  return handlers
}

async function callModels(handlers: Map<string, Handler>, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = new FakeRes()
  await handlers.get('/acp-grok-global/models')?.(
    new FakeReq(method, body === undefined ? undefined : JSON.stringify(body)),
    res as never,
  )
  return res.json()
}

function selectionFile(home: string): string {
  return join(home, 'grok', 'selection.json')
}

function readSelectionFile(home: string): { ids: string[]; hidden?: string[] } {
  return JSON.parse(readFileSync(selectionFile(home), 'utf8')) as { ids: string[]; hidden?: string[] }
}

const MODELS = [{ id: 'grok-4.7' }, { id: 'grok-4.6' }]

describe('Grok 勾选的独立隐藏通道', () => {
  let home: string
  let previousHome: string | undefined

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'grok-hidden-'))
    mkdirSync(join(home, 'grok'), { recursive: true })
    previousHome = process.env.DSH_HOME
    process.env.DSH_HOME = home
    setCurrentSelection(['grok-4.7', 'grok-4.6'], ['grok-4.7', 'grok-4.6'])
    vi.restoreAllMocks()
  })

  afterEach(() => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    rmSync(home, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('visible:false 只加 hidden 标记，ids 原样保留，发布清单为空', async () => {
    const handlers = routesContext()
    const res = await callModels(handlers, 'POST', { ids: ['grok-4.7', 'grok-4.6'], visible: false })
    expect(res['ok']).toBe(true)
    expect(res['selected']).toEqual(['grok-4.7', 'grok-4.6'])
    expect(res['hidden']).toEqual(['grok-4.7', 'grok-4.6'])
    expect(readSelectionFile(home)).toEqual({ ids: ['grok-4.7', 'grok-4.6'], hidden: ['grok-4.7', 'grok-4.6'] })
    expect(applySelection(MODELS)).toEqual([])
  })

  it('取消 provider → 重新打开勾选不变（回归）', async () => {
    const handlers = routesContext()
    await callModels(handlers, 'POST', { ids: ['grok-4.7', 'grok-4.6'], visible: false })

    // 模拟重开：从磁盘读回，勾选一个没少，只是仍被隐藏。
    expect(await loadSelection()).toEqual(['grok-4.7', 'grok-4.6'])
    expect(currentSelection()).toEqual(['grok-4.7', 'grok-4.6'])
    expect(currentHidden()).toEqual(['grok-4.7', 'grok-4.6'])
    expect(applySelection(MODELS)).toEqual([])

    // 重新打开：清掉隐藏集合，原勾选恢复显示；盘上不留 hidden 键。
    const reopened = await callModels(handlers, 'POST', { ids: ['grok-4.7', 'grok-4.6'], visible: true })
    expect(reopened['ok']).toBe(true)
    expect(reopened['hidden']).toEqual([])
    expect(readSelectionFile(home)).toEqual({ ids: ['grok-4.7', 'grok-4.6'] })
    expect(applySelection(MODELS)).toEqual(MODELS)
  })

  it('普通勾选（不带 visible）保留隐藏状态，只丢掉已取消的 id', async () => {
    const handlers = routesContext()
    await callModels(handlers, 'POST', { ids: ['grok-4.7', 'grok-4.6'], visible: false })
    const res = await callModels(handlers, 'POST', { ids: ['grok-4.7'] })
    expect(res['ok']).toBe(true)
    expect(res['hidden']).toEqual(['grok-4.7'])
    expect(readSelectionFile(home)).toEqual({ ids: ['grok-4.7'], hidden: ['grok-4.7'] })
    expect(applySelection(MODELS)).toEqual([])
  })

  it('GET / 刷新都回传隐藏集合，设置页能据它把开关画成关的', async () => {
    const handlers = routesContext()
    await callModels(handlers, 'POST', { ids: ['grok-4.7'], visible: false })
    const state = await callModels(handlers, 'GET')
    expect(state['selected']).toEqual(['grok-4.7'])
    expect(state['hidden']).toEqual(['grok-4.7'])
    const refreshed = await callModels(handlers, 'POST', { action: 'refresh' })
    expect(refreshed['hidden']).toEqual(['grok-4.7'])
    expect(refreshed['selected']).toEqual(['grok-4.7'])
  })

  it('老式文件（只有 ids）读回来按全显示处理', async () => {
    const { writeFileSync } = await import('node:fs')
    writeFileSync(selectionFile(home), JSON.stringify({ ids: ['grok-4.7'] }))
    // 模拟重启：清掉内存快照后重新读盘。
    setCurrentSelection(undefined, [])
    expect(await loadSelection()).toEqual(['grok-4.7'])
    expect(currentHidden()).toEqual([])
    expect(applySelection(MODELS)).toEqual([{ id: 'grok-4.7' }])
  })
})
