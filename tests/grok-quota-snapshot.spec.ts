/**
 * Grok 额度快照换算与四态表达：接入侧的换算口径与状态归属。
 *
 * 覆盖验收要求：
 * - 周窗「已用 → 剩余」换算（remainingFraction = 1 - creditUsagePercent/100）；
 * - resetAt 取 currentPeriod.end（ISO 8601）Date.parse() 转 epoch 毫秒；
 * - 只写周窗、不写 balance；
 * - 四态：ok / no-data（形状认不出）/ error（取数异常）/ no-credentials（没登录）；
 * - 写盘失败不影响主流程（fire-and-forget，不抛、不 reject）。
 */

import { existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readQuotaSnapshots } from '@goodjin2/dsh-model-quota'

import { QUOTA_PROVIDER, QUOTA_SLUG, toQuotaSnapshot, writeGrokQuotaSnapshot } from '../src/grok-quota-snapshot.ts'
import type { QuotaReply } from '../src/grok/quota.ts'
import type { GrokQuotaSnapshot } from '../src/grok/quota.ts'

const tmpHomes: string[] = []

function freshHome(): string {
  const home = join(tmpdir(), `grok-quota-snapshot-${process.pid}-${tmpHomes.length}`)
  rmSync(home, { recursive: true, force: true })
  tmpHomes.push(home)
  return home
}

afterEach(() => {
  for (const home of tmpHomes.splice(0)) rmSync(home, { recursive: true, force: true })
})

function okReply(snapshot: GrokQuotaSnapshot): QuotaReply {
  return { ok: true, stale: false, snapshot }
}

describe('toQuotaSnapshot：已用 → 剩余换算', () => {
  it('周窗：remainingFraction = 1 - creditUsagePercent/100', () => {
    const snapshot = toQuotaSnapshot(okReply({
      creditUsagePercent: 40,
      period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-12-01T00:00:00Z', end: '2026-12-08T00:00:00Z' },
    }))
    expect(snapshot.state).toBe('ok')
    expect(snapshot.windows).toHaveLength(1)
    expect(snapshot.windows![0]!.kind).toBe('weekly')
    expect(snapshot.windows![0]!.remainingFraction).toBeCloseTo(0.6)
  })

  it('本周 0 用量（creditUsagePercent 0）→ 剩余 100%，不是 no-data', () => {
    const snapshot = toQuotaSnapshot(okReply({
      creditUsagePercent: 0,
      period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-12-24T01:25:52.116718+00:00', end: '2026-12-31T01:25:52.116718+00:00' },
    }))
    expect(snapshot.state).toBe('ok')
    expect(snapshot.windows).toHaveLength(1)
    expect(snapshot.windows![0]!.remainingFraction).toBe(1)
    expect(snapshot.windows![0]!.resetAt).toBe(Date.parse('2026-12-31T01:25:52.116718+00:00'))
  })

  it('resetAt 取 period.end ISO → Date.parse 毫秒', () => {
    const end = '2026-12-08T00:00:00Z'
    const snapshot = toQuotaSnapshot(okReply({
      creditUsagePercent: 10,
      period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-12-01T00:00:00Z', end },
    }))
    expect(snapshot.windows![0]!.resetAt).toBe(Date.parse(end))
  })

  it('只写周窗、不写 balance', () => {
    const snapshot = toQuotaSnapshot(okReply({
      creditUsagePercent: 50,
      period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' },
      prepaidBalance: { val: 1000, currency: 'USD' },
    }))
    expect(snapshot.windows).toHaveLength(1)
    expect(snapshot.balance).toBeUndefined()
  })
})

describe('toQuotaSnapshot：四态归属', () => {
  it('ok:true 且有 snapshot → ok', () => {
    expect(toQuotaSnapshot(okReply({
      creditUsagePercent: 1, period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' },
    })).state).toBe('ok')
  })

  it('未登录错误 → no-credentials', () => {
    expect(toQuotaSnapshot({ ok: false, stale: false, error: '未登录或登录已过期，请先在 Grok 设置中登录' }).state).toBe('no-credentials')
  })

  it('取数异常 → error', () => {
    expect(toQuotaSnapshot({ ok: false, stale: false, error: '周额度读取失败：fetch failed' }).state).toBe('error')
  })

  it('周额度响应缺少（形状认不出）→ no-data（非取数异常）', () => {
    expect(toQuotaSnapshot({ ok: false, stale: false, error: '周额度读取失败：周额度响应缺少 config.currentPeriod.end' }).state).toBe('no-data')
  })

  it('ok:false 无明确错误 → no-data', () => {
    expect(toQuotaSnapshot({ ok: false, stale: false }).state).toBe('no-data')
  })

  it('null → no-data', () => {
    expect(toQuotaSnapshot(null).state).toBe('no-data')
  })

  it('provider / source / slug 固定', () => {
    expect(QUOTA_PROVIDER).toBe('acp:grok-global')
    expect(QUOTA_SLUG).toBe('grok')
    const snapshot = toQuotaSnapshot(okReply({
      creditUsagePercent: 1, period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' },
    }))
    expect(snapshot.provider).toBe(QUOTA_PROVIDER)
    expect(snapshot.source).toBe('dsh-grok')
  })
})

describe('writeGrokQuotaSnapshot：落盘形状与失败不抛', () => {
  it('ok 快照落盘后形状符合契约，可被 readQuotaSnapshots 读回', async () => {
    const home = freshHome()
    const result = await writeGrokQuotaSnapshot(toQuotaSnapshot(okReply({
      creditUsagePercent: 76,
      period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: '2026-12-01T00:00:00Z', end: '2026-12-08T00:00:00Z' },
    })), { home })
    expect(result.ok).toBe(true)
    const { snapshots } = await readQuotaSnapshots({ home })
    const snapshot = snapshots.get(QUOTA_PROVIDER)
    expect(snapshot?.state).toBe('ok')
    expect(snapshot?.windows[0]?.remainingFraction).toBeCloseTo(0.24)
  })

  it('no-data 快照如实落盘', async () => {
    const home = freshHome()
    await writeGrokQuotaSnapshot(toQuotaSnapshot(null), { home })
    const { snapshots } = await readQuotaSnapshots({ home })
    expect(snapshots.get(QUOTA_PROVIDER)?.state).toBe('no-data')
  })

  it('瞬时态（error）不覆盖磁盘已有的 ok 快照', async () => {
    const home = freshHome()
    await writeGrokQuotaSnapshot(toQuotaSnapshot(okReply({
      creditUsagePercent: 30,
      period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' },
    })), { home })
    await writeGrokQuotaSnapshot({ provider: QUOTA_PROVIDER, source: 'dsh-grok', state: 'error' }, { home })
    const { snapshots } = await readQuotaSnapshots({ home })
    expect(snapshots.get(QUOTA_PROVIDER)?.state).toBe('ok')
    expect(snapshots.get(QUOTA_PROVIDER)?.windows[0]?.remainingFraction).toBeCloseTo(0.7)
  })

  it('瞬时态（no-data）不覆盖磁盘已有的 ok 快照', async () => {
    const home = freshHome()
    await writeGrokQuotaSnapshot(toQuotaSnapshot(okReply({
      creditUsagePercent: 50,
      period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' },
    })), { home })
    await writeGrokQuotaSnapshot(toQuotaSnapshot(null), { home })
    const { snapshots } = await readQuotaSnapshots({ home })
    expect(snapshots.get(QUOTA_PROVIDER)?.state).toBe('ok')
  })

  it('磁盘无快照时瞬时态仍如实写一份（读不到 ≠ 零）', async () => {
    const home = freshHome()
    await writeGrokQuotaSnapshot({ provider: QUOTA_PROVIDER, source: 'dsh-grok', state: 'error' }, { home })
    const { snapshots } = await readQuotaSnapshots({ home })
    expect(snapshots.get(QUOTA_PROVIDER)?.state).toBe('error')
  })

  it('稳定态（no-credentials）照常覆盖', async () => {
    const home = freshHome()
    await writeGrokQuotaSnapshot(toQuotaSnapshot(okReply({
      creditUsagePercent: 30,
      period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' },
    })), { home })
    await writeGrokQuotaSnapshot({ provider: QUOTA_PROVIDER, source: 'dsh-grok', state: 'no-credentials' }, { home })
    const { snapshots } = await readQuotaSnapshots({ home })
    expect(snapshots.get(QUOTA_PROVIDER)?.state).toBe('no-credentials')
  })

  it('目录不可写时返回 {ok:false}，绝不抛出', async () => {
    const home = freshHome()
    const blocker = join(home, 'model-quota')
    const { mkdirSync, writeFileSync } = await import('node:fs')
    mkdirSync(home, { recursive: true })
    writeFileSync(blocker, 'not a directory')
    const result = await writeGrokQuotaSnapshot(toQuotaSnapshot(okReply({
      creditUsagePercent: 1, period: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: 'a', end: 'b' },
    })), { home })
    expect(result.ok).toBe(false)
    expect(typeof result.error).toBe('string')
  })
})
