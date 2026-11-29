/**
 * Grok 模型清单。
 *
 * 从 grok-models-cache.json 加载，如果缺失则使用静态兜底列表。
 * 模型：grok-4.7（默认）、grok-4.7-fast、grok-4.6、grok-4.5。
 */
/** Grok 模型条目。 */
export type GrokModel = {
    id: string;
    name: string;
    description?: string;
    contextWindow: number;
    efforts: readonly string[];
};
/**
 * 加载 Grok 模型清单。
 * 从 ~/.grok/grok-models-cache.json 读取，失败时返回 BUILTIN_MODELS。
 */
export declare function loadCatalog(options?: {
    home?: string;
}): Promise<readonly GrokModel[]>;
/**
 * 静态兜底模型列表（2026-11-25 实测）。
 * 用于 grok-models-cache.json 不可用时。
 */
export declare const BUILTIN_MODELS: readonly GrokModel[];
//# sourceMappingURL=catalog.d.ts.map