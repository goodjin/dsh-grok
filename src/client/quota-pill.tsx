import { useEffect, useState } from 'react'
import { IconGaugeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { formatPeriod } from '../grok/quota.ts'

type QuotaSnapshot = {
  creditUsagePercent: number
  period: { type: string; start: string; end: string }
  productUsage?: readonly { product?: string; usagePercent?: number }[]
  isUnifiedBillingUser?: boolean
}
type QuotaReply = {
  ok: boolean
  stale?: boolean
  error?: string
  snapshot?: QuotaSnapshot
}

type QuotaLabel = { label: string; title: string; percent?: number; shortWindow?: boolean }

/** 把周额度快照转成胶囊要显示的标签。 */
export function quotaLabels(reply: QuotaReply | undefined): QuotaLabel[] {
  // 失败：只显示错误，绝不显示伪造的 0%。
  if (reply?.error !== undefined && reply.snapshot === undefined) {
    return [{ label: '周额度读取失败', title: `${reply.error}；未登录或接口不可用时不会显示伪造的 0%` }]
  }
  if (!reply?.snapshot) return [{ label: '周额度读取中…', title: 'Grok 官方周额度；读取失败时只提示错误，不按 0 显示' }]
  const s = reply.snapshot
  const staleNote = reply.stale ? '；待刷新' : ''
  const detail = `已用 ${s.creditUsagePercent}%（官方周额度）；周期：${formatPeriod(s.period)}（本地时区）${staleNote}${reply.error ? `；${reply.error}` : ''}`
  return [{
    label: `周额度 ${s.creditUsagePercent}%`,
    title: detail,
    percent: s.creditUsagePercent,
    shortWindow: false,
  }]
}

/** Grok 额度胶囊组件。 */
export function GrokQuotaPills({ active = true }: { active?: boolean }) {
  const [reply, setReply] = useState<QuotaReply>()
  useEffect(() => {
    if (!active) return
    let disposed = false
    let busy = false
    const controller = new AbortController()
    async function refresh() {
      if (busy || document.visibilityState === 'hidden') return
      busy = true
      try {
        const response = await fetch('/acp-grok-global/quota', { signal: controller.signal, cache: 'no-store' })
        if (!response.ok) throw new Error('quota unavailable')
        const next = await response.json() as QuotaReply
        if (!disposed) setReply(next)
      } catch {
        if (!disposed) setReply(previous => ({ ...previous, ok: previous?.snapshot !== undefined, stale: true, error: '周额度连接失败' }))
      } finally { busy = false }
    }
    const tick = () => { refresh().catch(() => {}) }
    tick()
    const interval = setInterval(tick, 30_000)
    document.addEventListener('visibilitychange', tick)
    return () => { disposed = true; controller.abort(); clearInterval(interval); document.removeEventListener('visibilitychange', tick) }
  }, [active])
  if (!active) return null
  return (
    <div data-grok-quota="official" aria-label="Grok 周额度" style={{
      display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap',
      fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
      color: 'var(--dsw-alias-label-tertiary)',
    }}>
      {quotaLabels(reply).map((item, index) => {
        const tone = item.percent === undefined ? undefined : item.percent >= 80 ? 'danger' : item.percent >= 50 ? 'warn' : undefined
        const color = tone === 'danger' ? 'var(--dsw-static-red-500)' : tone === 'warn' ? 'var(--dsw-alias-state-warn-label)' : undefined
        const Icon = IconGaugeOutlineRegular
        return <span key={index} title={item.title} data-tone={tone} style={{
          display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '1px 8px',
          borderRadius: '999px', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
          color, opacity: reply?.stale ? 0.65 : undefined,
        }}><Icon /><span>{item.label}</span></span>
      })}
    </div>
  )
}

/** 注册额度胶囊到会话 composer dock（grok 会话才显示）。 */
type Directory = { current?: { provider?: string } }
type Hook = (<T>(selector: (snapshot: Directory) => T) => T)
export function GrokQuotaDock({ useGrokQuotaDirectory }: { useGrokQuotaDirectory?: Hook }) {
  const provider = useGrokQuotaDirectory?.(value => value.current?.provider)
  return <GrokQuotaPills active={provider === 'acp:grok-global'} />
}

export function registerQuotaDock(ctx: { slots: { inject(name: string, fn: () => unknown): unknown; register(options: unknown, component: unknown): unknown }; modelDirectories?: { directoryFor(id: string): { store: unknown } } }): void {
  ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
    name: 'conversation.composer.dock', id: 'grok-direct-official-quota', order: 17,
    inject: (sessionId: string) => {
      try {
        const store = ctx.modelDirectories?.directoryFor(sessionId).store
        return { hooks: store ? { grokQuotaDirectory: store } : {} }
      } catch { return { hooks: {} } }
    },
  }, GrokQuotaDock))
}
