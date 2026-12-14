import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setCurrentSelection } from '../src/grok/selection.ts'

/**
 * 勾选过滤语义：「在模型选择器里显示 Grok」总开关的底座。
 *
 * 隐藏是独立通道：关开关 = 当前勾选进 `hidden`，`ids` 原样保留 → 可见清单为空
 * （整组从选择器隐藏）；开开关 = 清空 `hidden` → 原勾选恢复显示。
 * 从未设置 = undefined → 原样返回（防零模型事故兜底不破）；逐条取消到最后一条 =
 * 显式空 `ids` → 空清单。
 */
describe('grok model selection visibility', () => {
  const homes: string[] = []

  beforeEach(() => {
    // 同一文件里共享模块内存快照，逐条复位。
    setCurrentSelection(undefined, [])
  })

  afterEach(() => {
    for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
  })

  function home(): string {
    const dir = mkdtempSync(join(tmpdir(), 'grok-selection-'))
    homes.push(dir)
    return dir
  }

  async function withHome<T>(dir: string, fn: () => Promise<T>): Promise<T> {
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = dir
    try {
      return await fn()
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
  }

  it('勾选全进隐藏集合 → 模型组从目录消失（空清单），但 ids 还在', async () => {
    const { applySelection, saveSelection, currentSelection } = await import('../src/grok/selection.ts')
    const models = [{ id: 'grok-1' }, { id: 'grok-2' }]
    await saveSelection(['grok-1', 'grok-2'], ['grok-1', 'grok-2'])
    expect(applySelection(models)).toEqual([])
    expect(applySelection(models, [])).toEqual([])
    expect(currentSelection()).toEqual(['grok-1', 'grok-2'])
  })

  it('从未设置（undefined）→ 仍全显（防零模型事故兜底不破）', async () => {
    const { applySelection } = await import('../src/grok/selection.ts')
    const models = [{ id: 'grok-1' }, { id: 'grok-2' }]
    expect(applySelection(models, undefined)).toEqual(models)
  })

  it('清空隐藏集合 → 恢复显示原勾选', async () => {
    const { applySelection, saveSelection } = await import('../src/grok/selection.ts')
    const models = [{ id: 'grok-1' }, { id: 'grok-2' }]
    await saveSelection(['grok-1', 'grok-2'], ['grok-1', 'grok-2'])
    await saveSelection(['grok-1', 'grok-2'], [])
    expect(applySelection(models)).toEqual(models)
  })

  it('部分勾选 → 只留勾中的那几个', async () => {
    const { applySelection } = await import('../src/grok/selection.ts')
    expect(applySelection([{ id: 'a' }, { id: 'b' }, { id: 'c' }], ['a', 'c']))
      .toEqual([{ id: 'a' }, { id: 'c' }])
  })

  it('关开关落盘 {ids, hidden}，重启读回来后勾选不丢、整组仍隐藏', async () => {
    const dir = home()
    await withHome(dir, async () => {
      const { saveSelection, loadSelection, applySelection, currentSelection } = await import('../src/grok/selection.ts')
      const models = [{ id: 'grok-1' }, { id: 'grok-2' }]
      // 关开关：勾选原样保留，只加隐藏标记。
      await saveSelection(['grok-1'], ['grok-1'])
      // 模拟重启：从磁盘读回。
      const stored = await loadSelection()
      expect(stored).toEqual(['grok-1'])
      expect(currentSelection()).toEqual(['grok-1'])
      // 读回的勾选仍被隐藏 → 空清单（整组隐藏）。
      expect(applySelection(models)).toEqual([])
      // 打开开关：清隐藏集合，原勾选恢复显示。
      await saveSelection(stored, [])
      expect(applySelection(models)).toEqual([{ id: 'grok-1' }])
    })
  })

  it('老式文件（只有 ids、没有 hidden）→ 按全部显示处理', async () => {
    const dir = home()
    mkdirSync(join(dir, 'grok'), { recursive: true })
    writeFileSync(join(dir, 'grok', 'selection.json'), JSON.stringify({ ids: ['grok-1'] }))
    await withHome(dir, async () => {
      const { loadSelection, currentHidden, applySelection } = await import('../src/grok/selection.ts')
      const stored = await loadSelection()
      expect(stored).toEqual(['grok-1'])
      expect(currentHidden()).toEqual([])
      expect(applySelection([{ id: 'grok-1' }, { id: 'grok-2' }])).toEqual([{ id: 'grok-1' }])
    })
  })

  it('无落盘文件（从未设置）→ 读回 undefined → 全显', async () => {
    const dir = home()
    await withHome(dir, async () => {
      const { loadSelection } = await import('../src/grok/selection.ts')
      const stored = await loadSelection()
      expect(stored).toBeUndefined()
    })
  })

  it('普通勾选（不带 hidden）保留当前隐藏集合里仍被勾着的 id', async () => {
    const dir = home()
    await withHome(dir, async () => {
      const { saveSelection, currentHidden, loadSelection } = await import('../src/grok/selection.ts')
      await saveSelection(['a', 'b'], ['a', 'b'])
      // 取消 b：普通勾选，隐藏集合只留仍在 ids 里的 a。
      await saveSelection(['a'])
      expect(currentHidden()).toEqual(['a'])
      await loadSelection()
      expect(currentHidden()).toEqual(['a'])
      const raw = JSON.parse(readFileSync(join(dir, 'grok', 'selection.json'), 'utf8')) as { ids: string[]; hidden?: string[] }
      expect(raw).toEqual({ ids: ['a'], hidden: ['a'] })
    })
  })
})
