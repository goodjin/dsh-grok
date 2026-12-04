/**
 * Grok 模型插件——把 Grok /responses 端点的流式响应转成 DSH 模型流。
 *
 * DSH 的循环负责工具/审批/编排；这一行只回答「向模型要下一句话」。
 * 复用本地 Grok CLI 的 OAuth 凭据（~/.grok/auth.json），不需要 ACP 子进程。
 */
import { loadCredential, refreshCredential } from "./auth.js";
import { GROK_RESPONSES_URL, buildHeaders } from "./endpoints.js";
import { buildResponsesBody } from "./request.js";
import { parseResponsesStream, GrokStreamError } from "./stream.js";
import { loadCatalog } from "./catalog.js";
import { currentSelection, applySelection } from "./selection.js";
/** 把整份目录按勾选过滤后交给发布口（运行时账本）。 */
function publishFiltered(reported) {
    return applySelection(reported);
}
/**
 * 清单发布口（写进运行时账本的回调）。设置里改完勾选/关了总开关后，由路由触发
 * `refreshGrokModels()` 重读目录并按新勾选重新发布——改动当场刷到选择器里。
 */
const publishers = new Set();
/** 登记一个清单发布口（entry 调它把运行时账本接进来）。返回取消登记的回调。 */
export function registerGrokModelsPublisher(publish) {
    publishers.add(publish);
    return () => { publishers.delete(publish); };
}
/**
 * 重新加载模型清单并按勾选过滤、发布到运行时账本。
 *
 * 发布的是用户勾过的那几个：设置里勾了什么、关了「在模型选择器里显示 Grok」
 * （落显式空名单）整组就从选择器消失。没有登记发布口时只刷新内存，不发布。
 */
export async function refreshGrokModels() {
    const catalog = await loadCatalog();
    const reported = catalog.map(m => ({
        id: m.id,
        name: m.name,
        ...(m.description === undefined ? {} : { description: m.description }),
        ...(m.contextWindow === undefined ? {} : { contextWindow: m.contextWindow }),
        ...(m.efforts === undefined ? {} : { efforts: m.efforts }),
    }));
    const filtered = publishFiltered(reported);
    for (const publish of publishers)
        publish(filtered);
}
/**
 * 造一个模型流函数。
 * @param presets - 预设配置
 * @param options - 运行时清单回调
 * @returns 模型流函数
 */
export function grokModelStream(presets, options) {
    return (presetId, request) => {
        // 运行时清单上报
        if (options?.onRuntimeModels !== undefined) {
            void loadCatalog().then(models => {
                const reported = models.map(m => ({
                    id: m.id,
                    name: m.name,
                    ...(m.description === undefined ? {} : { description: m.description }),
                    ...(m.contextWindow === undefined ? {} : { contextWindow: m.contextWindow }),
                    ...(m.efforts === undefined ? {} : { efforts: m.efforts }),
                }));
                // 发布前按勾选过滤：关了「在模型选择器里显示 Grok」（显式空名单）就整组不发布。
                options.onRuntimeModels(presetId, applySelection(reported));
            }).catch(() => { });
        }
        return (async function* () {
            // 1. 加载凭据
            let credential = await loadCredential();
            if (credential === undefined) {
                throw new Error('Grok 未登录，请先在 Grok CLI 中登录');
            }
            // 2. 检查过期，必要时刷新（临期阈值放宽到 5 分钟）。
            //    刷新失败不回退旧 token 打上游（大概率 401），直接报“请重新登录”。
            if (credential.expiresAt !== undefined && Date.now() >= credential.expiresAt - 5 * 60_000) {
                try {
                    credential = await refreshCredential(credential);
                }
                catch (err) {
                    console.warn('[dsh-grok] token 刷新失败:', err instanceof Error ? err.message : String(err));
                    throw new Error('Grok 登录已过期，请重新登录');
                }
            }
            // 3. 构造请求体
            const body = buildResponsesBody({
                model: request.model,
                messages: (request.messages ?? []),
                system: typeof request.system === 'string' ? request.system : undefined,
                tools: request.tools,
                reasoningEffort: typeof request.reasoningEffort === 'string' ? request.reasoningEffort : undefined,
                maxTokens: typeof request.maxTokens === 'number' ? request.maxTokens : undefined,
            });
            // 4. 发送请求；401 时自动 refresh 一次并重试一次（边界时刻续期）。不消费 res.body。
            console.log('[dsh-grok] 发送请求到', GROK_RESPONSES_URL, 'model:', request.model);
            let res;
            try {
                res = await fetch(GROK_RESPONSES_URL, {
                    method: 'POST',
                    headers: buildHeaders(credential.accessToken),
                    body: JSON.stringify(body),
                    signal: request.signal,
                });
            }
            catch (err) {
                console.error('[dsh-grok] fetch 失败:', err instanceof Error ? err.message : String(err));
                throw err;
            }
            if (res.status === 401) {
                // 边界时刻 token 刚过期：refresh 一次后重试一次；仍 401 再报错
                try {
                    credential = await refreshCredential(credential);
                }
                catch (err) {
                    console.warn('[dsh-grok] 401 后 token 刷新失败:', err instanceof Error ? err.message : String(err));
                    throw new Error('Grok 登录已过期，请重新登录');
                }
                res = await fetch(GROK_RESPONSES_URL, {
                    method: 'POST',
                    headers: buildHeaders(credential.accessToken),
                    body: JSON.stringify(body),
                    signal: request.signal,
                });
            }
            console.log('[dsh-grok] 响应状态:', res.status);
            // x-ratelimit-* 是速率限制不是额度，模型行不处理；周额度由宿主路由按需拉取。
            if (!res.ok) {
                const text = await res.text().catch(() => '');
                throw new Error(`Grok API 错误 (${res.status}): ${text || res.statusText}`);
            }
            // 5. 解析流
            const source = res.body;
            let blockIndex = -1;
            let currentBlockType;
            try {
                for await (const event of parseResponsesStream(source)) {
                    if (event.type === 'text') {
                        if (currentBlockType !== 'text') {
                            blockIndex++;
                            currentBlockType = 'text';
                            yield { type: 'block-start', index: blockIndex, blockType: 'text' };
                        }
                        yield { type: 'text-delta', index: blockIndex, text: event.text };
                    }
                    else if (event.type === 'reasoning') {
                        if (currentBlockType !== 'reasoning') {
                            blockIndex++;
                            currentBlockType = 'reasoning';
                            yield { type: 'block-start', index: blockIndex, blockType: 'reasoning' };
                        }
                        yield { type: 'reasoning-delta', index: blockIndex, text: event.text };
                    }
                    else if (event.type === 'tool_call') {
                        // 工具调用：先 block-start，再 tool-call-delta，再 block-end
                        blockIndex++;
                        currentBlockType = 'tool-call';
                        yield { type: 'block-start', index: blockIndex, blockType: 'tool-call' };
                        yield { type: 'tool-call-delta', index: blockIndex, id: event.id, name: event.name, argumentsDelta: event.arguments };
                        yield { type: 'block-end', index: blockIndex, block: { type: 'tool-call', id: event.id, name: event.name, arguments: event.arguments } };
                        currentBlockType = undefined;
                    }
                    else if (event.type === 'finish') {
                        yield { type: 'finish', reason: { kind: event.reason } };
                        return;
                    }
                    else if (event.type === 'error') {
                        throw new Error(`Grok 流错误: ${event.message}`);
                    }
                }
            }
            catch (err) {
                if (err instanceof GrokStreamError) {
                    throw err;
                }
                throw new Error(`Grok 流解析失败: ${err instanceof Error ? err.message : String(err)}`);
            }
        })();
    };
}
//# sourceMappingURL=grok-model.js.map