import { afterEach, describe, it, expect } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * 勾选过滤语义：「在模型选择器里显示 Grok」总开关的底座。
 *
 * 总开关关 = 落显式空名单 []，applySelection 返回空清单 → 宿主把整组从选择器隐藏；
 * 从未设置 = undefined → 原样返回（防零模型事故兜底不破）；
 * 开关开 = 落回全量名单 → 整组恢复显示。
 */
describe('grok model selection visibility', () => {
  const homes: string[] = []

  afterEach(() => {
    for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true })
  })

  function home(): string {
    const dir = mkdtempSync(join(tmpdir(), 'grok-selection-'))
    homes.push(dir)
    return dir
  }

  it('开关关（显式空名单）→ 模型组从目录消失（空清单）', async () => {
    const { applySelection } = await import('../src/grok/selection.ts')
    const models = [{ id: 'grok-1' }, { id: 'grok-2' }]
    expect(applySelection(models, [])).toEqual([])
  })

  it('从未设置（undefined）→ 仍全显（防零模型事故兜底不破）', async () => {
    const { applySelection } = await import('../src/grok/selection.ts')
    const models = [{ id: 'grok-1' }, { id: 'grok-2' }]
    expect(applySelection(models, undefined)).toEqual(models)
  })

  it('开关开（落回全量名单）→ 恢复显示全部模型', async () => {
    const { applySelection } = await import('../src/grok/selection.ts')
    const models = [{ id: 'grok-1' }, { id: 'grok-2' }]
    expect(applySelection(models, ['grok-1', 'grok-2'])).toEqual(models)
  })

  it('部分勾选 → 只留勾中的那几个', async () => {
    const { applySelection } = await import('../src/grok/selection.ts')
    expect(applySelection([{ id: 'a' }, { id: 'b' }, { id: 'c' }], ['a', 'c']))
      .toEqual([{ id: 'a' }, { id: 'c' }])
  })

  it('落盘显式空名单后读回来仍是 []（重启后开关关着依然隐藏）', async () => {
    const dir = home()
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = dir
    try {
      const { saveSelection, loadSelection, applySelection } = await import('../src/grok/selection.ts')
      const models = [{ id: 'grok-1' }, { id: 'grok-2' }]
      // 关开关：落显式空名单
      await saveSelection([])
      // 模拟重启：从磁盘读回
      const stored = await loadSelection()
      expect(stored).toEqual([])
      // 读回的 [] 仍过滤成空清单（整组隐藏）
      expect(applySelection(models, stored)).toEqual([])
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
  })

  it('无落盘文件（从未设置）→ 读回 undefined → 全显', async () => {
    const dir = home()
    const previous = process.env.DSH_HOME
    process.env.DSH_HOME = dir
    try {
      const { loadSelection } = await import('../src/grok/selection.ts')
      const stored = await loadSelection()
      expect(stored).toBeUndefined()
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
    }
  })
})
