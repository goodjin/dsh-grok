/**
 * Grok 模型插件——把 Grok /responses 端点的流式响应转成 DSH 模型流。
 *
 * DSH 的循环负责工具/审批/编排；这一行只回答「向模型要下一句话」。
 * 复用本地 Grok CLI 的 OAuth 凭据（~/.grok/auth.json），不需要 ACP 子进程。
 */
import type { ModelTurnRequest, ModelStreamChunk } from '../modelkit/index.ts';
import type { PresetConfig } from '../registry.ts';
import type { ReportedModel } from '../modelkit/index.ts';
/** 运行时清单写进目录账本时用的形状。 */
export type GrokReportedModel = {
    readonly id: string;
    readonly name: string;
    readonly description?: string | undefined;
    readonly contextWindow?: number | undefined;
    readonly efforts?: readonly string[] | undefined;
};
/** 登记一个清单发布口（entry 调它把运行时账本接进来）。返回取消登记的回调。 */
export declare function registerGrokModelsPublisher(publish: (models: readonly ReportedModel[]) => void): () => void;
/**
 * 重新加载模型清单并按勾选过滤、发布到运行时账本。
 *
 * 发布的是用户勾过、且没被隐藏的那几个：设置里勾了什么、关了「在模型选择器里显示
 * Grok」（勾选进 hidden）整组就从选择器消失。没有登记发布口时只刷新内存，不发布。
 */
export declare function refreshGrokModels(): Promise<void>;
/**
 * 造一个模型流函数。
 * @param presets - 预设配置
 * @param options - 运行时清单回调
 * @returns 模型流函数
 */
export declare function grokModelStream(presets: PresetConfig, options?: {
    onRuntimeModels?: (presetId: string, models: readonly ReportedModel[]) => void;
}): (presetId: string, request: ModelTurnRequest) => AsyncIterable<ModelStreamChunk> | undefined;
//# sourceMappingURL=grok-model.d.ts.map