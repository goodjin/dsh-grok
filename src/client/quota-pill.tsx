import { useEffect, useState } from 'react'
import { IconDatabaseOutlineRegular, IconGaugeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'

type QuotaSnapshot = { quota: { tokenLimit?: number; tokenRemaining?: number; requestLimit?: number; requestRemaining?: number }; updatedAt: number }
type QuotaReply = {
  ok: boolean
  stale?: boolean
  error?: string
  snapshot?: QuotaSnapshot
}

type QuotaLabel = { label: string; title: string; percent?: number; shortWindow?: boolean }

/** 把额度快照转成胶囊要显示的标签。 */
export function quotaLabels(reply: QuotaReply | undefined): QuotaLabel[] {
  if (!reply?.snapshot) return [{ label: reply?.error ?? '额度读取中…', title: 'Grok 速率限制；用 grok 模型发一条消息后会出现' }]
  const q = reply.snapshot.quota
  const detail = `来源：响应头；更新：${new Date(reply.snapshot.updatedAt).toLocaleString()}${reply.stale ? '；待刷新' : ''}`
  const entries: QuotaLabel[] = []

  // token 窗口
  if (q.tokenLimit !== undefined && q.tokenRemaining !== undefined) {
    const pct = q.tokenLimit > 0 ? Math.round((1 - q.tokenRemaining / q.tokenLimit) * 100) : 0
    entries.push({
      label: `Token ${fmt(q.tokenRemaining)}/${fmt(q.tokenLimit)}`,
      title: `已用约 ${pct}%；${detail}`,
      percent: pct,
      shortWindow: false,
    })
  }
  // 请求窗口
  if (q.requestLimit !== undefined && q.requestRemaining !== undefined) {
    const pct = q.requestLimit > 0 ? Math.round((1 - q.requestRemaining / q.requestLimit) * 100) : 0
    entries.push({
      label: `请求 ${q.requestRemaining}/${q.requestLimit}`,
      title: `已用约 ${pct}%；${detail}`,
      percent: pct,
      shortWindow: true,
    })
  }
  if (!entries.length) entries.push({ label: '官方未提供额度数字', title: detail })
  return entries
}

/** 把大数字缩写成 k/M。 */
function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(0)}k`
  return String(n)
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
        if (!disposed) setReply(previous => ({ ...previous, ok: previous?.snapshot !== undefined, stale: true, error: '额度连接失败' }))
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
    <div data-grok-quota="official" aria-label="Grok 额度" style={{
      display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap',
      fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
      color: 'var(--dsw-alias-label-tertiary)',
    }}>
      {quotaLabels(reply).map((item, index) => {
        const tone = item.percent === undefined ? undefined : item.percent >= 80 ? 'danger' : item.percent >= 50 ? 'warn' : undefined
        const color = tone === 'danger' ? 'var(--dsw-static-red-500)' : tone === 'warn' ? 'var(--dsw-alias-state-warn-label)' : undefined
        const Icon = item.shortWindow ? IconGaugeOutlineRegular : IconDatabaseOutlineRegular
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
type Hook = <T>(selector: (snapshot: Directory) => T) => T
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
