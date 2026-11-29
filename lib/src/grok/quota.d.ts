/**
 * Grok 额度：从 /responses 响应头读 rate-limit 额度，缓存成快照供胶囊显示。
 *
 * grok 的 /responses 响应头带 x-ratelimit-limit-tokens / remaining-tokens /
 * limit-requests / remaining-requests（与 dsh-codex 同款）。模型行每次请求后
 * 把头交给 updateQuota，这里缓存最新一份；胶囊定期拉快照。
 */
/** Grok 官方额度。 */
export type GrokQuota = {
    /** token 窗口上限。 */
    tokenLimit?: number;
    /** 剩余 token。 */
    tokenRemaining?: number;
    /** 请求数窗口上限。 */
    requestLimit?: number;
    /** 剩余请求数。 */
    requestRemaining?: number;
};
/** 额度快照。 */
export type QuotaSnapshot = {
    quota: GrokQuota;
    updatedAt: number;
    source: 'response-headers';
};
/** 给宿主路由的回复形状。 */
export type QuotaReply = {
    ok: boolean;
    snapshot?: QuotaSnapshot;
    stale: boolean;
    error?: string;
};
/** 解析 grok /responses 响应头里的 rate-limit 额度。 */
export declare function parseQuotaHeaders(headers: Record<string, string>): GrokQuota | undefined;
/** 用一次模型请求的响应头刷新额度快照（由 grok-model 调用）。 */
export declare function updateQuota(headers: Record<string, string>): void;
/** 当前额度快照（模型行在目录里按 provider 取）。 */
export declare function getQuota(): GrokQuota | undefined;
/** 给胶囊路由的回复。 */
export declare function readQuota(): Promise<QuotaReply>;
//# sourceMappingURL=quota.d.ts.map