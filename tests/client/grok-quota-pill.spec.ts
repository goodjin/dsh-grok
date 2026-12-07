import { describe, expect, it, vi } from 'vitest'

// 胶囊依赖宿主原语包；插件侧没有它，替换成空实现，只测标签口径。
vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  IconGaugeOutlineRegular: () => null,
}))

const { quotaLabels } = await import('../../src/client/quota-pill.tsx')

/**
 * 胶囊标签口径：失败时只显示错误，绝不伪造 0%。
 * 设置页直接复用同一个 GrokQuotaPills，所以这里钉住的就是设置页的行为。
 */
describe('Grok 额度胶囊标签', () => {
  it('无数据 → 读取中，不显示任何百分比', () => {
    const labels = quotaLabels(undefined)
    expect(labels).toHaveLength(1)
    expect(labels[0]?.label).toContain('读取中')
    expect(labels[0]?.percent).toBeUndefined()
  })

  it('失败且无旧快照 → 只给错误，不伪造 0%', () => {
    const labels = quotaLabels({ ok: false, error: '周额度连接失败' })
    expect(labels).toHaveLength(1)
    expect(labels[0]?.label).toBe('周额度读取失败')
    expect(labels[0]?.percent).toBeUndefined()
    expect(labels[0]?.title).toContain('周额度连接失败')
  })

  it('有快照 → 显示官方周额度百分比与周期', () => {
    const labels = quotaLabels({
      ok: true,
      snapshot: {
        creditUsagePercent: 72,
        period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-11-30T00:00:00Z', end: '2026-12-07T00:00:00Z' },
      },
    })
    expect(labels).toHaveLength(1)
    expect(labels[0]?.label).toBe('周额度 72%')
    expect(labels[0]?.percent).toBe(72)
    expect(labels[0]?.title).toContain('已用 72%')
  })

  it('快照陈旧 → 标题标注待刷新，但数字仍是上次真实值', () => {
    const labels = quotaLabels({
      ok: true,
      stale: true,
      snapshot: {
        creditUsagePercent: 41,
        period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-11-30T00:00:00Z', end: '2026-12-07T00:00:00Z' },
      },
    })
    expect(labels[0]?.percent).toBe(41)
    expect(labels[0]?.title).toContain('待刷新')
  })

  it('快照 + 错误（刷新失败）→ 保留旧数字并在标题带出错误', () => {
    const labels = quotaLabels({
      ok: false,
      stale: true,
      error: '周额度连接失败',
      snapshot: {
        creditUsagePercent: 55,
        period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-11-30T00:00:00Z', end: '2026-12-07T00:00:00Z' },
      },
    })
    expect(labels[0]?.percent).toBe(55)
    expect(labels[0]?.title).toContain('周额度连接失败')
  })
})
