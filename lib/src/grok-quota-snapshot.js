/**
 * Grok 额度快照：写入共享包、按四态表达状态，并做 5 分钟保温。
 *
 * 这里是「接入侧」的唯一职责：把 Grok 官方周额度应答（或取数异常）换算成
 * 共享额度快照的契约字段，再交给 `@goodjin2/dsh-model-quota` 的写盘与保温器。
 *
 * 换算方向（与最终版额度换算表一致）：周窗「已用」方向——
 * `remainingFraction = 1 - creditUsagePercent/100`；`resetAt` 取
 * `currentPeriod.end`（ISO 8601）`Date.parse()` 转 epoch 毫秒。
 * 只写周窗、**不写 balance**（它的 onDemand/prepaid 是货币最小单位，不符合
 * 契约的 credit 口径）。
 *
 * 四态（与共享包口径一致）：没凭据 / 登录过期写 `no-credentials`，形状认不出
 * 写 `no-data`，网络 / 超时 / 上游错误写 `error`，只有真正算出余量为零才写
 * `ok`。绝不把「读不到」写成「余量为零」。
 */
import { DEFAULT_QUOTA_INITIAL_DELAY_MS, DEFAULT_QUOTA_REFRESH_MS, startQuotaSnapshotRefresher, writeQuotaSnapshot, } from '@goodjin2/dsh-model-quota';
import { fetchWeeklyQuota } from "./grok/quota.js";
/** 这份快照在 `~/.dsh/model-quota/` 下的文件名（slug）。 */
export const QUOTA_SLUG = 'grok';
/** 共享包读方认的 provider 标记。 */
export const QUOTA_PROVIDER = 'acp:grok-global';
/** 写进快照的插件名，排障用。 */
export const QUOTA_SOURCE = 'dsh-grok';
/**
 * 周额度「已用 %」→ 契约的周窗（剩余比例）。
 * `period.end`（ISO 8601）→ `Date.parse()` 得 epoch 毫秒；解析不出则不带 resetAt。
 */
function weeklyWindow(snapshot) {
    const out = {
        kind: 'weekly',
        remainingFraction: 1 - snapshot.creditUsagePercent / 100,
    };
    const end = Date.parse(snapshot.period.end);
    if (Number.isFinite(end))
        out.resetAt = end;
    return out;
}
export function toQuotaSnapshot(raw) {
    if (raw === null || raw === undefined) {
        return { provider: QUOTA_PROVIDER, source: QUOTA_SOURCE, state: 'no-data' };
    }
    if (raw.ok === true && raw.snapshot !== undefined) {
        return {
            provider: QUOTA_PROVIDER,
            source: QUOTA_SOURCE,
            state: 'ok',
            windows: [weeklyWindow(raw.snapshot)],
        };
    }
    const error = raw.error;
    if (error === undefined) {
        return { provider: QUOTA_PROVIDER, source: QUOTA_SOURCE, state: 'no-data' };
    }
    if (error.includes('未登录') || error.includes('登录已过期') || error.includes('重新登录')) {
        return { provider: QUOTA_PROVIDER, source: QUOTA_SOURCE, state: 'no-credentials' };
    }
    return { provider: QUOTA_PROVIDER, source: QUOTA_SOURCE, state: 'error' };
}
/**
 * 把一份快照写进共享包。`home` 缺省走 `DSH_HOME`（本机 profile）。
 *
 * 永不 reject：调用点都是 fire-and-forget，写失败只返回结果对象。
 */
export async function writeGrokQuotaSnapshot(fields, options = {}) {
    const result = await writeQuotaSnapshot({
        slug: QUOTA_SLUG,
        provider: fields.provider ?? QUOTA_PROVIDER,
        source: fields.source ?? QUOTA_SOURCE,
        state: fields.state,
        ...(fields.stateDetail === undefined ? {} : { stateDetail: fields.stateDetail }),
        ...(fields.fetchedAt === undefined ? {} : { fetchedAt: fields.fetchedAt }),
        ...(fields.windows === undefined ? {} : { windows: fields.windows }),
        ...(options.home === undefined ? {} : { home: options.home }),
        ...(options.now === undefined ? {} : { now: options.now }),
    });
    return result.ok ? { ok: true, path: result.path } : { ok: false, error: result.error };
}
/**
 * 起 Grok 额度快照的 5 分钟保温器：装载时 5 秒后首跑，之后每 5 分钟一次。
 *
 * 取数复用本仓既有的 `fetchWeeklyQuota`（自带 15 分钟过期 + 60 秒退避）。
 * 生命周期：返回的句柄必须挂在宿主的 `ctx.effect` 上，`dispose()` 时停拍。
 */
export function startGrokQuotaRefresher(options = {}) {
    const fetchImpl = options.fetch ?? defaultGrokQuotaFetch;
    return startQuotaSnapshotRefresher({
        slug: QUOTA_SLUG,
        provider: QUOTA_PROVIDER,
        source: QUOTA_SOURCE,
        everyMs: options.everyMs ?? DEFAULT_QUOTA_REFRESH_MS,
        initialDelayMs: options.initialDelayMs ?? DEFAULT_QUOTA_INITIAL_DELAY_MS,
        ...(options.home === undefined ? {} : { home: options.home }),
        ...(options.warn === undefined ? {} : { warn: options.warn }),
        fetch: async () => {
            try {
                return await fetchImpl();
            }
            catch (error) {
                // 归一成 error 形状，让共享包写盘并告警；绝不把异常抛回宿主。
                return { ok: false, stale: false, error: error instanceof Error ? error.message : String(error) };
            }
        },
        toSnapshot: (raw) => toQuotaSnapshot(raw),
    });
}
/** 生产取数器：复用本仓的取数实现，自带缓存、退避与凭据解析。 */
const defaultGrokQuotaFetch = () => fetchWeeklyQuota();
//# sourceMappingURL=grok-quota-snapshot.js.map