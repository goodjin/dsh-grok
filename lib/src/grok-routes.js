/**
 * Grok 宿主路由：会话状态、模型清单、登录（设备码）。
 *
 * GET  /acp-grok-global/session — 登录状态
 * GET  /acp-grok-global/models  — 模型清单 + 用户勾了哪些
 * POST /acp-grok-global/models  — 保存勾选 / 刷新清单 / 恢复默认
 * POST /acp-grok-global/login   — 启动设备码登录
 *
 * 与 dsh-codex 的 codex-routes 同构；鉴权走 connection.admit。
 */
import { loadCredential, refreshCredential } from "./grok/auth.js";
import { loadCatalog } from "./grok/catalog.js";
import { startDeviceLogin } from "./grok/login.js";
import { currentHidden, currentSelection, clearCurrentSelection as resetSelection, saveSelection } from "./grok/selection.js";
import { notifyGrokModelsUpdated, reconcileGrokRegistration } from "./grok/registration.js";
import { refreshGrokModels } from "./grok/grok-model.js";
import { fetchWeeklyQuota } from "./grok/quota.js";
import { startGrokQuotaRefresher, toQuotaSnapshot, writeGrokQuotaSnapshot } from "./grok-quota-snapshot.js";
export const name = 'acp-grok-global-routes';
export const inject = ['webServer', 'connection'];
function send(res, data, status = 200) {
    // 头部已发送（如 handler 先 res.writeHead(405) 再走错误分支）时不再改状态/头，避免 ERR_HTTP_HEADERS_SENT
    if (res.headersSent) {
        res.end(JSON.stringify(data));
        return;
    }
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
}
/** 把清单读成设置段要的形状。 */
async function listedModels() {
    const catalog = await loadCatalog();
    return catalog.map(m => ({
        id: m.id,
        name: m.name,
        ...(m.description === undefined ? {} : { description: m.description }),
        contextWindow: m.contextWindow,
        efforts: m.efforts,
    }));
}
/**
 * 提交一次勾选：先落盘，再换内存快照，再同步运行时路由，最后刷新清单。
 *
 * 落盘失败不吞、也不回写全选自救：选择按用户意图进内存（门禁立刻拒绝、路由按它
 * 撤掉），错误返回给设置页；磁盘还是旧的，重试一次这个请求就能同步回来。
 * @param ids - 勾选的模型 id；`undefined` = 回到默认那一份。
 * @param hidden - 隐藏集合；`undefined` = 普通勾选，保留当前隐藏状态。
 * @returns 失败时的错误文案；成功是 `undefined`。
 */
async function commitSelection(ids, hidden) {
    let failure;
    try {
        if (ids === undefined)
            await resetSelection();
        else
            await saveSelection(ids, hidden);
    }
    catch (error) {
        failure = error instanceof Error ? error.message : String(error);
    }
    try {
        reconcileGrokRegistration();
    }
    catch (error) {
        failure ??= error instanceof Error ? error.message : String(error);
    }
    try {
        await refreshGrokModels();
        notifyGrokModelsUpdated();
    }
    catch {
        // 清单这一轮刷新失败不影响选择与路由已经生效；下次刷新会再试。
    }
    return failure;
}
/**
 * 注册 Grok 宿主路由。
 */
export function apply(ctx) {
    ctx.effect(() => {
        // 作用域一旦被回收（配置热更、插件重载），再从 ctx 取服务会抛
        // "cannot get required service \"connection\" in inactive context"。
        // 所以在注册时就把服务引用抓住，handler 后面只用这个引用。
        const connection = ctx.connection;
        const webServer = ctx.webServer;
        // 路由注册的清理函数要还给宿主：作用域结束时把路由摘掉，
        // 否则重载后旧 handler 还挂在 web server 上，新注册又撞 duplicate。
        const disposers = [];
        const register = (route) => {
            const dispose = webServer.register(route);
            if (typeof dispose === 'function')
                disposers.push(dispose);
        };
        // GET /acp-grok-global/session — 登录状态
        register({
            kind: 'exact',
            path: '/acp-grok-global/session',
            async handler(req, res, peer) {
                const admission = peer !== undefined ? { peer } : connection.admit(req);
                if ('rejection' in admission) {
                    res.writeHead(admission.rejection);
                    send(res, { ok: false, error: '未授权' });
                    return;
                }
                if (req.method !== 'GET') {
                    res.writeHead(405, { Allow: 'GET' });
                    send(res, { ok: false, error: '方法不支持，仅支持 GET' });
                    return;
                }
                try {
                    const cred = await loadCredential();
                    if (cred === undefined) {
                        send(res, { ok: true, signedIn: false, reason: '未登录' });
                        return;
                    }
                    // token 已过期视为未登录，让设置页反映真实状态
                    if (cred.expiresAt !== undefined && Date.now() >= cred.expiresAt) {
                        send(res, { ok: true, signedIn: false, reason: '登录已过期，请重新登录' });
                        return;
                    }
                    send(res, { ok: true, signedIn: true });
                }
                catch {
                    send(res, { ok: false, error: '读取凭据失败' });
                }
            },
        });
        // GET/POST /acp-grok-global/models — 模型清单与用户勾选
        register({
            kind: 'exact',
            path: '/acp-grok-global/models',
            async handler(req, res, peer) {
                const admission = peer !== undefined ? { peer } : connection.admit(req);
                if ('rejection' in admission) {
                    res.writeHead(admission.rejection);
                    send(res, { ok: false, error: '未授权' });
                    return;
                }
                if (req.method !== 'GET' && req.method !== 'POST') {
                    res.writeHead(405, { Allow: 'GET, POST' });
                    send(res, { ok: false, error: '方法不支持，仅支持 GET/POST' });
                    return;
                }
                try {
                    const models = await listedModels();
                    const all = models.map(m => m.id);
                    if (req.method === 'POST') {
                        const body = await readBody(req);
                        // action=refresh：重读目录并重新发布
                        if (body.action === 'refresh') {
                            // 先尝试刷新凭据（已过期或临期时；refreshCredential 失败不阻塞清单重读）
                            try {
                                const cred = await loadCredential();
                                if (cred !== undefined && cred.expiresAt !== undefined && Date.now() >= cred.expiresAt - 60000) {
                                    await refreshCredential(cred);
                                }
                            }
                            catch (err) {
                                console.warn('[dsh-grok] 刷新模型列表时凭据刷新失败:', err instanceof Error ? err.message : String(err));
                            }
                            // 刷新只换清单，不改用户选择（也不反向清掉显式空名单）。
                            await refreshGrokModels();
                            reconcileGrokRegistration();
                            notifyGrokModelsUpdated();
                            const fresh = await listedModels();
                            send(res, { ok: true, models: fresh, selected: currentSelection() ?? fresh.map(m => m.id), custom: currentSelection() !== undefined, hidden: currentHidden(), default: fresh.map(m => m.id) });
                            return;
                        }
                        // visible 三态：false = 只把这份勾选加进 hidden（ids 原样保留）；
                        // true = 清掉 hidden、恢复显示；没有 visible = 普通勾选，保留当前隐藏状态。
                        // 没有 ids 字段 = 回到默认那一份（隐藏状态一并清掉）。
                        const ids = body.ids;
                        const hidden = ids === undefined || body.visible === undefined
                            ? undefined
                            : body.visible ? [] : ids;
                        const failure = await commitSelection(ids, hidden);
                        if (failure !== undefined) {
                            send(res, { ok: false, error: `保存勾选失败：${failure}` });
                            return;
                        }
                        send(res, { ok: true, selected: ids ?? all, custom: ids !== undefined, hidden: currentHidden() });
                        return;
                    }
                    // GET：整份清单 + 用户勾了哪些 + 默认那一份
                    const stored = currentSelection();
                    send(res, {
                        ok: true,
                        models,
                        selected: stored ?? all,
                        custom: stored !== undefined,
                        hidden: currentHidden(),
                        default: all,
                    });
                }
                catch {
                    send(res, { ok: false, error: '读取模型清单失败' });
                }
            },
        });
        // POST /acp-grok-global/login — 启动设备码登录
        register({
            kind: 'exact',
            path: '/acp-grok-global/login',
            async handler(req, res, peer) {
                // 最外层兜底：admit / method 判断 / send 任一环节抛异常都必须返回可解析 JSON，
                // 绝不让宿主 webServer 兜底成 400 空体（否则客户端 r.json() 炸）。
                try {
                    const admission = peer !== undefined ? { peer } : connection.admit(req);
                    if ('rejection' in admission) {
                        res.writeHead(admission.rejection);
                        send(res, { ok: false, error: '未授权' });
                        return;
                    }
                    if (req.method !== 'POST') {
                        res.writeHead(405, { Allow: 'POST' });
                        send(res, { ok: false, error: '方法不支持，仅支持 POST' });
                        return;
                    }
                    const { verificationUri, userCode, intervalMs, expiresMs, waitUntilDone } = await startDeviceLogin();
                    // 后台等登录完成，不阻塞响应
                    void waitUntilDone.catch(() => { });
                    send(res, { ok: true, url: verificationUri, userCode, intervalMs, expiresMs });
                }
                catch (err) {
                    // headers 已发则直接 end 兜底，不再 writeHead（避免 ERR_HTTP_HEADERS_SENT）
                    if (res.headersSent) {
                        res.end();
                        return;
                    }
                    send(res, { ok: false, error: err instanceof Error ? err.message : String(err) });
                }
            },
        });
        // GET /acp-grok-global/quota — 官方周额度用量快照
        register({
            kind: 'exact',
            path: '/acp-grok-global/quota',
            async handler(req, res, peer) {
                const admission = peer !== undefined ? { peer } : connection.admit(req);
                if ('rejection' in admission) {
                    res.writeHead(admission.rejection);
                    send(res, { ok: false, error: '未授权' });
                    return;
                }
                if (req.method !== 'GET') {
                    res.writeHead(405, { Allow: 'GET' });
                    send(res, { ok: false, error: '方法不支持，仅支持 GET' });
                    return;
                }
                // 按需拉官方周额度接口（内部带缓存与退避）；未登录/失败不返回伪造数字。
                // 兜底：任何异常都返回 JSON error，绝不留空响应体（否则客户端 r.json() 抛 Unexpected end of JSON input）。
                try {
                    const reply = await fetchWeeklyQuota();
                    // 每次取数都写一份共享额度快照（fire-and-forget；写盘失败只落告警，不影响应答）。
                    // 四态在 toQuotaSnapshot 里如实表达：读不到绝不写成「余量为零」。
                    void writeGrokQuotaSnapshot(toQuotaSnapshot(reply));
                    send(res, reply);
                }
                catch (err) {
                    send(res, { ok: false, stale: false, error: `周额度读取失败：${err instanceof Error ? err.message : String(err)}` });
                }
            },
        });
        // 5 分钟保温：卸载/停拍时由宿主调用 disposer，不会吊住进程。
        const refresher = startGrokQuotaRefresher();
        disposers.push(() => refresher.dispose());
        // 作用域被回收时摘掉这些路由
        return () => {
            for (const dispose of disposers.reverse()) {
                try {
                    dispose();
                }
                catch { /* 摘不掉就算了 */ }
            }
        };
    });
}
/**
 * 读请求体。
 * 三种意思：`ids` 数组 = 勾成这些（可带 `visible` 三态）；`action: 'refresh'` = 重读目录；
 * 都没有 = 回默认。
 */
async function readBody(req) {
    const chunks = [];
    for await (const chunk of req)
        chunks.push(Buffer.from(chunk));
    const text = Buffer.concat(chunks).toString('utf8');
    if (text.trim() === '')
        return {};
    try {
        const parsed = JSON.parse(text);
        if (typeof parsed !== 'object' || parsed === null)
            return {};
        const record = parsed;
        const action = typeof record.action === 'string' ? record.action : undefined;
        const visible = typeof record.visible === 'boolean' ? record.visible : undefined;
        const ids = Array.isArray(record.ids)
            ? record.ids.filter((id) => typeof id === 'string' && id !== '')
            : undefined;
        return {
            ...(ids === undefined ? {} : { ids }),
            ...(visible === undefined ? {} : { visible }),
            ...(action === undefined ? {} : { action }),
        };
    }
    catch {
        return {};
    }
}
//# sourceMappingURL=grok-routes.js.map