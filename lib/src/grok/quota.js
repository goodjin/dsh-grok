/**
 * Grok 额度：从 /responses 响应头读 rate-limit 额度，缓存成快照供胶囊显示。
 *
 * grok 的 /responses 响应头带 x-ratelimit-limit-tokens / remaining-tokens /
 * limit-requests / remaining-requests（与 dsh-codex 同款）。模型行每次请求后
 * 把头交给 updateQuota，这里缓存最新一份；胶囊定期拉快照。
 */
/** 解析 grok /responses 响应头里的 rate-limit 额度。 */
export function parseQuotaHeaders(headers) {
    const get = (name) => {
        const raw = headers[name] ?? headers[name.toLowerCase()];
        if (raw === undefined)
            return undefined;
        const n = Number(raw);
        return Number.isFinite(n) && n >= 0 ? n : undefined;
    };
    const quota = {
        tokenLimit: get('x-ratelimit-limit-tokens'),
        tokenRemaining: get('x-ratelimit-remaining-tokens'),
        requestLimit: get('x-ratelimit-limit-requests'),
        requestRemaining: get('x-ratelimit-remaining-requests'),
    };
    // 至少认得一个额度字段才算有数据。
    const hasAny = quota.tokenLimit !== undefined || quota.tokenRemaining !== undefined
        || quota.requestLimit !== undefined || quota.requestRemaining !== undefined;
    return hasAny ? quota : undefined;
}
let snapshot;
let lastAttempt = -Infinity;
const REFRESH_MS = 60_000;
/** 用一次模型请求的响应头刷新额度快照（由 grok-model 调用）。 */
export function updateQuota(headers) {
    const quota = parseQuotaHeaders(headers);
    if (quota !== undefined)
        snapshot = { quota, updatedAt: Date.now(), source: 'response-headers' };
}
/** 当前额度快照（模型行在目录里按 provider 取）。 */
export function getQuota() { return snapshot?.quota; }
/** 给胶囊路由的回复。 */
export async function readQuota() {
    if (snapshot === undefined) {
        return { ok: false, stale: false, error: '还没有额度数据：用 grok 模型发一条消息后会出现' };
    }
    const now = Date.now();
    const stale = now - snapshot.updatedAt > 5 * REFRESH_MS;
    return { ok: true, snapshot, stale };
}
//# sourceMappingURL=quota.js.map