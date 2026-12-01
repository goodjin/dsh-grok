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
import { modelRowAdapter, providerRoute, runtimeModels } from "./modelkit/index.js";
import { grokModelStream, refreshGrokModels, registerGrokModelsPublisher } from "./grok/grok-model.js";
import { loadSelection } from "./grok/selection.js";
export const name = '@goodjin2/dsh-grok';
export const inject = ['llm'];
/** 一个模型在目录/选择器里怎么显示。 */
const Model = Schema.object({
    id: Schema.string().required(),
    name: Schema.string().required(),
    description: Schema.string(),
    contextWindow: Schema.number(),
});
/** 一档推理强度。 */
const Effort = Schema.object({
    id: Schema.string().required(),
    name: Schema.string(),
});
export const Config = Schema.object({
    presetId: Schema.string().required(),
    agent: Schema.string().required(),
    models: Schema.array(Model),
    collapseEfforts: Schema.boolean(),
    hideFromRoster: Schema.boolean(),
    efforts: Schema.array(Effort),
});
/**
 * 把 Grok 这一行接进宿主的模型目录。
 */
export function apply(ctx, config) {
    const presets = {
        presets: {
            [config.presetId]: {
                agent: config.agent,
                ...(config.models === undefined ? {} : { models: config.models }),
            },
        },
    };
    const ledger = runtimeModels();
    const onRuntimeModels = (presetId, models) => {
        ledger.record(presetId, models);
    };
    // 运行时账本接成清单发布口：设置里改完勾选/关了总开关后，路由调 refreshGrokModels()
    // 会按新勾选重新发布——改动当场刷到选择器里（关了总开关 = 显式空名单 = 整组不发布）。
    registerGrokModelsPublisher((models) => { ledger.record(config.presetId, models); });
    void loadSelection()
        .then(() => refreshGrokModels())
        .catch(() => { });
    const adapter = modelRowAdapter({
        presetId: config.presetId,
        displayName: 'Grok (Direct)',
        declaredModels: config.models ?? [],
        runtimeModelsOf: (presetId) => ledger.modelsOf(presetId),
        modelStream: grokModelStream(presets, { onRuntimeModels }),
        collapseEfforts: config.collapseEfforts,
        efforts: config.efforts,
    });
    const registry = registryOf(ctx);
    if (registry === undefined) {
        process.stderr.write(`[grok] no host model directory; the ${config.presetId} row is registered but invisible to the picker\n`);
        return;
    }
    registry.registerAdapter([providerRoute(config.presetId)], adapter);
}
function registryOf(ctx) {
    if (typeof ctx !== 'object' || ctx === null)
        return undefined;
    const getter = ctx;
    let llm;
    if (typeof getter.get === 'function') {
        try {
            llm = getter.get.call(ctx, 'llm');
        }
        catch {
            return undefined;
        }
    }
    else {
        try {
            llm = ctx.llm;
        }
        catch {
            return undefined;
        }
    }
    if (typeof llm !== 'object' || llm === null)
        return undefined;
    const register = llm.registerAdapter;
    return typeof register === 'function' ? llm : undefined;
}
//# sourceMappingURL=entry.js.map