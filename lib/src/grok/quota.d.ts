/**
 * Grok 额度：官方周额度用量接口（GET /v1/billing?format=credits）。
 *
 * 周额度快照由宿主路由按需拉取并缓存：胶囊每次轮询路由都会触发一次
 * fetch，接口只在快照过期（STALE_AFTER_MS）时真正打上游，其余时候返回缓存。
 * /v1/responses 的 x-ratelimit-* 响应头是速率限制，不是额度，不再作为额度来源。
 */
/** 官方周额度用量接口。 */
export declare const GROK_WEEKLY_QUOTA_URL = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
/** 过期判定：快照比这个旧就视为陈旧（胶囊显示待刷新提示）。 */
export declare const STALE_AFTER_MS: number;
/** 周额度用量周期。 */
export type GrokQuotaPeriod = {
    /** 周期类型，周额度恒为 USAGE_PERIOD_TYPE_WEEKLY。 */
    type: string;
    /** 周期开始（ISO 8601）。 */
    start: string;
    /** 周期结束（ISO 8601）。 */
    end: string;
};
/** 官方周额度快照。 */
export type GrokQuotaSnapshot = {
    /**
     * 周额度已用百分比（0-100，官方口径）。
     * 上游在本周 0 用量时不返回该字段（实测：新周期内 config 只有周期与余额字段，
     * 产生用量后它随 productUsage 一起出现）；`parseWeeklyQuota` 缺省按 0 处理。
     */
    creditUsagePercent: number;
    /** 当前用量周期。 */
    period: GrokQuotaPeriod;
    /** 按产品分组的用量（如 GrokBuild）。 */
    productUsage?: readonly {
        product?: string;
        usagePercent?: number;
    }[];
    /** 是否统一计费用户。 */
    isUnifiedBillingUser?: boolean;
    /** 按需已用金额（val 为最小货币单位）。 */
    onDemandUsed?: {
        val: number;
        currency?: string;
    };
    /** 预付余额（val 为最小货币单位）。 */
    prepaidBalance?: {
        val: number;
        currency?: string;
    };
};
/** 给宿主路由的回复形状。 */
export type QuotaReply = {
    ok: boolean;
    snapshot?: GrokQuotaSnapshot;
    stale: boolean;
    error?: string;
};
/**
 * 解析 format=credits 响应体为周额度快照。
 * 缺关键字段（currentPeriod.type / start / end）抛错——宁缺毋滥，
 * 避免胶囊把残缺数据当官方数字显示。
 *
 * `creditUsagePercent` 缺失不算缺字段：上游在本周 0 用量时不返回它（新周期里
 * config 只有周期与余额字段，产生用量后它随 productUsage 一起回来）。周期字段
 * 齐全时按 0% 已用处理（剩余 100%）；字段存在但不是 0-100 的有限数字仍抛错。
 */
export declare function parseWeeklyQuota(raw: unknown): GrokQuotaSnapshot;
/** 把周期起止格式化成本地时区字符串（title 用）。 */
export declare function formatPeriod(period: GrokQuotaPeriod): string;
type QuotaDeps = {
    loadCredential: () => Promise<{
        accessToken: string;
        expiresAt?: number;
    } | undefined>;
    refreshCredential: (credential: {
        accessToken: string;
        expiresAt?: number;
    }) => Promise<{
        accessToken: string;
    }>;
    fetchImpl: typeof fetch;
};
/** 当前快照的拉取时间。 */
export declare function getQuotaUpdatedAt(): number;
/** 最近一次尝试的错误（若有）。 */
export declare function getQuotaError(): string | undefined;
/** 快照是否陈旧。 */
export declare function isStale(now?: number): boolean;
/** 当前周额度快照（模型行在目录里按 provider 取）。 */
export declare function getQuota(): GrokQuotaSnapshot | undefined;
/**
 * 拉官方周额度用量并刷新缓存快照。带缓存与退避：胶囊 30s 轮询时只有快照过期
 * 才真正打上游；上一次尝试太近时直接回缓存/错误，不打上游。由宿主路由调用。
 */
export declare function fetchWeeklyQuota(deps?: QuotaDeps): Promise<QuotaReply>;
/** 测试用：清空缓存快照。 */
export declare function __resetQuotaCache(): void;
export {};
//# sourceMappingURL=quota.d.ts.map