type QuotaSnapshot = {
    creditUsagePercent: number;
    period: {
        type: string;
        start: string;
        end: string;
    };
    productUsage?: readonly {
        product?: string;
        usagePercent?: number;
    }[];
    isUnifiedBillingUser?: boolean;
};
type QuotaReply = {
    ok: boolean;
    stale?: boolean;
    error?: string;
    snapshot?: QuotaSnapshot;
};
type QuotaLabel = {
    label: string;
    title: string;
    percent?: number;
    shortWindow?: boolean;
};
/** 把周额度快照转成胶囊要显示的标签。 */
export declare function quotaLabels(reply: QuotaReply | undefined): QuotaLabel[];
/** Grok 额度胶囊组件。 */
export declare function GrokQuotaPills({ active }: {
    active?: boolean;
}): import("react").JSX.Element | null;
/** 注册额度胶囊到会话 composer dock（grok 会话才显示）。 */
type Directory = {
    current?: {
        provider?: string;
    };
};
type Hook = (<T>(selector: (snapshot: Directory) => T) => T);
export declare function GrokQuotaDock({ useGrokQuotaDirectory }: {
    useGrokQuotaDirectory?: Hook;
}): import("react").JSX.Element;
export declare function registerQuotaDock(ctx: {
    slots: {
        inject(name: string, fn: () => unknown): unknown;
        register(options: unknown, component: unknown): unknown;
    };
    modelDirectories?: {
        directoryFor(id: string): {
            store: unknown;
        };
    };
}): void;
export {};
//# sourceMappingURL=quota-pill.d.ts.map