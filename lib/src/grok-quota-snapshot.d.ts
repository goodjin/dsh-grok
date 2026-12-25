/**
 * Grok 额度快照：写入共享包、按四态表达状态，并做 5 分钟保温。
 *
 * 这里是「接入侧」的唯一职责：把 Grok 官方周额度应答（或取数异常）换算成
 * 共享额度快照的契约字段，再交给 `@goodjin2/dsh-model-quota` 的写盘与保温器。
 *
 * 换算方向（与最终版额度换算表一致）：周窗「已用」方向——
 * `remainingFraction = 1 - creditUsagePercent/100`；`resetAt` 取
 * `currentPeriod.end`（ISO 8601）`Date.parse()` 转 epoch 毫秒。
 * 上游在本周 0 用量时省略 `creditUsagePercent`，`parseWeeklyQuota` 已按 0 处理，
 * 所以这里拿到的 0 是「本周已用 0%」→ 剩余 100%，不是「读不到」。
 * 只写周窗、**不写 balance**（它的 onDemand/prepaid 是货币最小单位，不符合
 * 契约的 credit 口径）。
 *
 * 四态（与共享包口径一致）：没凭据 / 登录过期写 `no-credentials`，形状认不出
 * 写 `no-data`，网络 / 超时 / 上游错误写 `error`，只有真正算出余量为零才写
 * `ok`。绝不把「读不到」写成「余量为零」。
 */
import type { QuotaReply } from './grok/quota.ts';
/** 这份快照在 `~/.dsh/model-quota/` 下的文件名（slug）。 */
export declare const QUOTA_SLUG = "grok";
/** 共享包读方认的 provider 标记。 */
export declare const QUOTA_PROVIDER = "acp:grok-global";
/** 写进快照的插件名，排障用。 */
export declare const QUOTA_SOURCE = "dsh-grok";
/** 取数失败时的告警出口：默认走共享包自带的 `console.warn`。 */
export type QuotaRefresherWarn = (message: string) => void;
/**
 * 把一次取数结果归一成契约快照；`state` 在这里就如实表达四态。
 *
 * 入参是 `fetchWeeklyQuota` 的 `QuotaReply`（自带 ok / snapshot / stale / error）：
 * - `ok:true` 且拿到 snapshot → `ok`，把「已用」换算成「剩余」；
 * - 没凭据 / 登录过期 → `no-credentials`（读不到 ≠ 余量为零）；
 * - 形状认不出（周额度响应缺少…）→ `no-data`；
 * - `ok:false` 的其它失败（网络 / 超时 / 上游错误）→ `error`；
 * - `ok:false` 且无明确错误 → `no-data`。
 */
export type GrokQuotaFetchResult = QuotaReply;
/** 换算结果：与共享包 `WriteQuotaSnapshotInput` 同形（slug 由写盘函数补）。 */
export type GrokQuotaSnapshotFields = Omit<import('@goodjin2/dsh-model-quota').WriteQuotaSnapshotInput, 'slug'>;
export declare function toQuotaSnapshot(raw: GrokQuotaFetchResult | null | undefined): GrokQuotaSnapshotFields;
/**
 * 把一份快照写进共享包。`home` 缺省走 `DSH_HOME`（本机 profile）。
 *
 * 永不 reject：调用点都是 fire-and-forget，写失败只返回结果对象。
 *
 * 直写路径（本函数）按共享包「瞬时态不覆盖上一次的好快照」规则保护：
 * 本次是 no-data / error 时，磁盘上已有的快照原样保留；磁盘本来没有快照
 * 时仍如实写一份（读不到 ≠ 零）。ok / no-credentials 稳定态照写。
 */
export declare function writeGrokQuotaSnapshot(fields: GrokQuotaSnapshotFields, options?: {
    home?: string;
    now?: number;
}): Promise<{
    ok: boolean;
    path?: string;
    error?: string;
}>;
/**
 * 起 Grok 额度快照的 5 分钟保温器：装载时 5 秒后首跑，之后每 5 分钟一次。
 *
 * 取数复用本仓既有的 `fetchWeeklyQuota`（自带 15 分钟过期 + 60 秒退避）。
 * 生命周期：返回的句柄必须挂在宿主的 `ctx.effect` 上，`dispose()` 时停拍。
 */
export declare function startGrokQuotaRefresher(options?: {
    fetch?: () => Promise<QuotaReply>;
    everyMs?: number;
    initialDelayMs?: number;
    home?: string;
    warn?: QuotaRefresherWarn;
}): {
    dispose(): void;
    runOnce(): Promise<void>;
};
//# sourceMappingURL=grok-quota-snapshot.d.ts.map