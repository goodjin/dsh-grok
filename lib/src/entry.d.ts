/**
 * dsh-grok: Grok 模型行——DSH 真正加载的那一行。
 *
 * Grok 是**模型**，不是外部 agent——DSH 自己的循环已经会读文件、跑命令、请求
 * 批准、取消、写会话了，这一行只回答「向模型要下一句话」：解出 Grok 凭据、
 * 把这一轮的历史与工具发出去、把回来的文本/推理/工具调用交回循环。
 *
 * 登录、清单、请求、流解析都在 `grok/*` 里。
 */
import Schema from '@deepseek-ai/schemastery';
export declare const name = "@goodjin2/dsh-grok";
export declare const inject: string[];
export declare const Config: Schema<Config>;
export type Config = {
    presetId: string;
    agent: string;
    models?: {
        id: string;
        name: string;
        description?: string;
        contextWindow?: number;
    }[];
    collapseEfforts?: boolean;
    hideFromRoster?: boolean;
    efforts?: {
        id: string;
        name?: string;
    }[];
};
/**
 * 把 Grok 这一行接进宿主的模型目录。
 */
export declare function apply(ctx: unknown, config: Config): void;
//# sourceMappingURL=entry.d.ts.map