/**
 * 模型行的目录适配器。
 *
 * 一条模型行向宿主目录宣告：它是谁（providerInfo）、它有哪些模型（listModels）、
 * 某个 id 的元数据是什么（resolveModel）、以及一次请求怎么跑（stream/prepareCall）。
 * 这一支只做「模型」——请求由它自己应答，工具调用也一并交回原生循环。外部 ACP
 * 行的调度/网关/审批不在这里，那是各插件自己的事。
 */
import type { CatalogModel, ModelStreamChunk, ModelTurnRequest } from './types.ts';
import { type DeclaredEffort } from './efforts.ts';
import type { ReportedModel } from './runtime-models.ts';
/** 适配器拿到的一条模型：声明清单或运行时清单里的形状。 */
export type ModelRowSource = {
    readonly id: string;
    readonly name: string;
    readonly description?: string;
    readonly contextWindow?: number;
    readonly efforts?: readonly string[];
};
/** 造一个模型行适配器需要的输入。 */
export type ModelRowAdapterOptions = {
    /** 这一行的 id。 */
    readonly presetId: string;
    /** 选择器里这一组显示的名字。 */
    readonly displayName: string;
    /** 挂载行里声明的那份模型清单。 */
    readonly declaredModels: readonly {
        readonly id: string;
        readonly name: string;
        readonly description?: string;
        readonly contextWindow?: number;
    }[];
    /** 运行时（各家自报）的清单，到了就优先于声明那份。 */
    readonly runtimeModelsOf?: ((presetId: string) => readonly ReportedModel[] | undefined) | undefined;
    /** 回答目录之前先把这一行的清单备好（自己登录、自己问上游）。 */
    readonly ensureModels?: ((presetId: string) => Promise<void>) | undefined;
    /** 一次模型请求怎么跑：返回流就在这里应答（工具包含），返回 undefined 就交回宿主。 */
    readonly modelStream?: ((presetId: string, request: ModelTurnRequest) => AsyncIterable<ModelStreamChunk> | undefined) | undefined;
    /** 是否把 `base[effort]` 折成一条（WorkBuddy 的行 id 不带强度后缀，关掉）。 */
    readonly collapseEfforts?: boolean | undefined;
    /** 行声明的强度，在折叠不到强度时兜底；可带自定义显示名。 */
    readonly efforts?: readonly DeclaredEffort[] | undefined;
    /**
     * 按用户勾选过滤清单，只作用于 `listModels`（选择器看到的那份）；`resolveModel` 不过它，
     * 老会话里没勾的模型照常解析。收到的是这一行最终的清单来源（运行时清单，或没有运行时
     * 清单时退回的声明清单），返回要发布的那几条。它抛错时按「没勾过」处理，发布全量。
     */
    readonly selectModels?: ((presetId: string, models: readonly ModelRowSource[]) => readonly ModelRowSource[]) | undefined;
    /**
     * 请求门禁：这一行被用户收起（显式空名单）时返回拒绝文案，放行返回 `undefined`。
     * 文案用宿主原生措辞（`no adapter registered for provider "…"`），不做中文化。
     * 判在 `prepareCall` 与 `stream` 开始处各一次：`prepareCall` 捕获不到「先预备、
     * 后撤路由」的窗口，已发出的流不再回头检查（那会把半条回答掐断）。
     */
    readonly rowGate?: (() => string | undefined) | undefined;
};
/** 宿主运行时消费的适配器面。 */
export type ModelRowAdapterLike = {
    providerInfo(provider: string): {
        id: string;
        name: string;
    };
    listModels(provider: string): Promise<readonly CatalogModel[]>;
    resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<CatalogModel>;
    prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<{
        model: CatalogModel;
        stream(options: ModelTurnRequest): AsyncIterable<ModelStreamChunk>;
    }>;
    stream(options: ModelTurnRequest): AsyncIterable<ModelStreamChunk>;
    providerRetryPolicy(provider: string): undefined;
    /** 宿主统计 token 时无条件要的图像计价；undefined 即「不声明，用宿主默认估算」。 */
    imageRequestPricing(provider: string, model: string): undefined;
    /** 宿主在请求带图时无条件要的图像投影；沿用宿主默认，尺寸与字节上限原样交出。 */
    imageRequestTarget(provider: string, model: string, image: {
        readonly width?: number;
        readonly height?: number;
        readonly bytes?: number;
    }): {
        width: number | undefined;
        height: number | undefined;
        maxBytes: number | undefined;
    };
};
/**
 * 造一个模型行适配器。
 * @param options - 见 {@link ModelRowAdapterOptions}。
 * @returns 宿主运行时消费的适配器。
 */
export declare function modelRowAdapter(options: ModelRowAdapterOptions): ModelRowAdapterLike;
//# sourceMappingURL=model-row-adapter.d.ts.map