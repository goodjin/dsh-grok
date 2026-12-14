import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState, useEffect, useCallback } from 'react';
import { ModelListCardView, namespacedAttrs } from '@goodjin2/dsh-model-settings-ui';
import { NAMESPACE, fallbackT, zh, en } from "./locales.js";
import { GrokQuotaPills, registerQuotaDock } from "./quota-pill.js";
export const name = '@goodjin2/dsh-grok';
export const inject = ['slots', 'remote', 'sessions', 'locale', 'uiConversation', 'uiWorkspace', 'modelDirectories'];
function boundMethod(obj, name) {
    const value = obj === null || obj === undefined ? undefined : obj[name];
    return typeof value === 'function' ? value : undefined;
}
function safeRegister(label, fn, log) {
    try {
        fn();
    }
    catch (error) {
        log(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
}
/** 设置里的行 id。 */
const GROK_ACCOUNT_SECTION_ID = 'grok-account';
/** 行在设置侧栏里的顺序。 */
const GROK_ACCOUNT_SECTION_ORDER = 132;
/** 宿主路由路径。 */
const SESSION_URL = '/acp-grok-global/session';
const MODELS_URL = '/acp-grok-global/models';
const LOGIN_URL = '/acp-grok-global/login';
// --- 数据读取 ---
/**
 * 统一安全读取宿主路由的 JSON 响应：非 2xx 或空体/无效 JSON 时抛友好中文错误，
 * 不让原始的 "Unexpected end of JSON input" 冒到设置页。
 */
async function readJson(url, init) {
    const res = await fetch(url, init);
    // 非 2xx：尽量把响应文本读出来附在错误里（截断），便于下次定位；UI 仍只显示友好中文
    if (!res.ok) {
        let detail = '';
        try {
            const text = await res.text();
            detail = text.trim() !== '' ? `：${text.slice(0, 200)}` : '';
        }
        catch { /* 读不到响应体就算了 */ }
        throw new Error(`${urlLabel(url)} 返回 ${res.status}${detail}`);
    }
    const text = await res.text();
    if (text.trim() === '')
        throw new Error(`${urlLabel(url)} 返回了空响应`);
    try {
        return JSON.parse(text);
    }
    catch {
        throw new Error(`${urlLabel(url)} 返回了无法解析的内容`);
    }
}
/** 给错误消息用，剥掉 /acp-grok-global/ 前缀只留尾段。 */
function urlLabel(url) {
    const tail = url.split('/').filter(Boolean).pop();
    return tail ? `Grok ${tail}` : 'Grok 接口';
}
async function readSession() {
    const res = await readJson(SESSION_URL);
    // 保留服务端 reason（如“未登录”/“登录已过期”），展示更准确
    return { signedIn: res.signedIn === true, ...(typeof res.reason === 'string' ? { reason: res.reason } : {}) };
}
async function readModels() {
    const res = await readJson(MODELS_URL);
    const models = Array.isArray(res.models)
        ? res.models.map((m) => ({
            id: String(m['id'] ?? ''),
            name: String(m['name'] ?? m['id'] ?? ''),
            ...(typeof m['description'] === 'string' ? { description: m['description'] } : {}),
            ...(typeof m['contextWindow'] === 'number' ? { contextWindow: m['contextWindow'] } : {}),
            ...(Array.isArray(m['efforts']) ? { efforts: m['efforts'] } : {}),
        })).filter((m) => m.id !== '')
        : [];
    const all = models.map((m) => m.id);
    const selected = Array.isArray(res.selected)
        ? res.selected.filter((id) => typeof id === 'string')
        : all;
    return {
        models,
        selected,
        hidden: Array.isArray(res.hidden)
            ? res.hidden.filter((id) => typeof id === 'string')
            : [],
        custom: res.custom === true,
        default: Array.isArray(res.default)
            ? res.default.filter((id) => typeof id === 'string')
            : all,
    };
}
/**
 * 保存勾选。`visible` 三态：`false` = 只把这些 id 加进隐藏集合（勾选原样保留）；
 * `true` = 清掉隐藏集合、恢复显示；缺省 = 普通勾选，不动显示开关。
 */
async function saveSelection(ids, visible) {
    const res = await fetch(MODELS_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: [...ids], ...(visible === undefined ? {} : { visible }) }),
    });
    if (!res.ok)
        throw new Error(`保存勾选失败（${res.status}）`);
}
/** 回到默认那一份（勾选与隐藏状态一并清掉）。 */
async function resetSelection() {
    const res = await fetch(MODELS_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
    });
    if (!res.ok)
        throw new Error(`恢复默认失败（${res.status}）`);
}
/** 让宿主重读模型目录并重新发布——清单变了当场刷到选择器里。 */
async function requestRefresh() {
    const res = await fetch(MODELS_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'refresh' }),
    });
    if (!res.ok)
        throw new Error(`刷新模型列表失败（${res.status}）`);
}
// --- 视图 ---
function accountView(state, loginBusy, checkBusy, onLogin, onCheck) {
    return (_jsxs("div", { "data-grok-account": "root", style: { display: 'flex', flexDirection: 'column', gap: '8px' }, children: [_jsx("div", { "data-grok-account": "status", children: state.signedIn
                    ? '已登录 Grok'
                    : state.reason ?? '未登录 Grok' }), _jsxs("div", { "data-grok-account": "actions", style: { display: 'flex', gap: '8px' }, children: [!state.signedIn && (_jsx("button", { type: "button", "data-grok-login": "btn", disabled: loginBusy, onClick: onLogin, children: loginBusy ? '等待授权…' : '登录 Grok' })), _jsx("button", { type: "button", "data-grok-check-auth": "btn", disabled: checkBusy, onClick: onCheck, children: checkBusy ? '检查中…' : '检查授权' })] })] }));
}
/** 这一组此刻是否「开着」（关 = 勾选进了隐藏集合 = 整组从选择器消失）。 */
function presetEnabled(list) {
    return list.hidden.length === 0;
}
/**
 * 逐条勾选后的下一个名单。
 *
 * 取消最后一条 = 显式空名单（没有可见模型，这一组从运行时路由撤掉），不再静默恢复成全选：
 * 用户不选就是不想用这一组。
 * @param current - 当前勾选。
 * @param id - 这一条模型。
 * @param checked - 勾上还是取消。
 * @returns 下一个名单（可以是 `[]`）。
 */
export function nextModelSelection(current, id, checked) {
    return checked ? [...current.filter(x => x !== id), id] : current.filter(x => x !== id);
}
/** Grok 自己的标识映射：在命名空间默认值的两处上改回旧标识。 */
const GROK_MODEL_ATTRS = {
    ...namespacedAttrs('grok'),
    /** 过滤后无命中：沿用旧的空清单标识，不引入新名字。 */
    noMatch: 'data-grok-models-empty',
    /** 行尾上下文窗口：沿用旧的行内标识。 */
    meta: 'data-grok-model-context',
};
/** 清单里的一行映射成共享 `ModelRow`：上下文窗口走 `meta`（行尾补充信息，纯文本）。 */
function toModelRow(model) {
    return {
        id: model.id,
        name: model.name,
        ...(model.contextWindow === undefined
            ? {}
            : { meta: `${(model.contextWindow / 1000).toFixed(0)}k` }),
    };
}
/** 模型清单段（导出给测试直接断言元素树）。 */
export function checklistView(list, query, onQueryChange, onToggle, onRestoreDefault, onRefresh, onToggleEnabled, busy, say, 
/** 批量动作（全选 / 反选）：给了才画，缺省时元素树与改造前逐字相同。 */
batch) {
    const enabled = presetEnabled(list);
    const needle = query.trim().toLowerCase();
    const visible = needle === ''
        ? list.models
        : list.models.filter(m => m.name.toLowerCase().includes(needle) ||
            m.id.toLowerCase().includes(needle) ||
            (m.description ?? '').toLowerCase().includes(needle));
    return (_jsx(ModelListCardView, { title: say('modelChecklist.title'), titleLevel: 4, onRefresh: onRefresh, query: query, onQueryChange: onQueryChange, searchLabel: say('modelChecklist.search'), models: visible.map(model => toModelRow(model)), selected: list.selected, busy: busy, onToggle: onToggle, summaryText: say('modelChecklist.summary', { total: list.models.length, selected: list.selected.length }), customText: list.custom ? '当前用的是你自己勾的。' : undefined, defaultText: list.custom ? undefined : '当前用的是默认那一份。', emptyText: say('modelChecklist.empty'), 
        /* 批量动作：全选 / 反选画在清单上方的工具栏里，排在「恢复默认」之前。
           走 extraToolbarActions 而不是 onSelectAll：这样每颗按钮都带自己的 data-* 名字
           （设置页脚本与测试按名字找），禁用条件也由本仓按「勾空会被宿主退回」来定。 */
        extraToolbarActions: batch === undefined
            ? []
            : [
                {
                    key: 'select-all',
                    label: say('modelChecklist.selectAll'),
                    onClick: batch.onSelectAll,
                    disabled: list.models.length === 0,
                    attr: 'data-grok-models-select-all',
                },
                {
                    key: 'invert',
                    label: say('modelChecklist.invert'),
                    onClick: batch.onInvert,
                    // 勾空是合法状态（空名单 = 这一组不在模型选择器里展示），所以不做「已全勾就禁用」的拦截。
                    disabled: list.models.length === 0,
                    attr: 'data-grok-models-invert',
                },
            ], onRestoreDefault: onRestoreDefault, restoreDefaultLabel: say('modelChecklist.restore'), beforeList: (_jsxs("div", { style: { display: 'flex', flexDirection: 'column', gap: '4px' }, children: [_jsxs("label", { "data-grok-models-enable-label": true, style: { display: 'flex', gap: '8px', alignItems: 'baseline' }, children: [_jsx("input", { type: "checkbox", "data-grok-models-enable": true, checked: enabled, disabled: busy || list.models.length === 0, onChange: (e) => { onToggleEnabled(e.target.checked); } }), _jsx("span", { children: "\u5728\u6A21\u578B\u9009\u62E9\u5668\u91CC\u663E\u793A Grok" })] }), !enabled && (_jsx("div", { "data-grok-models-hidden": true, style: { color: 'var(--dsh-text-secondary, #666)', fontSize: '0.9em' }, children: say('modelChecklist.hidden') })), enabled && list.custom && list.selected.length === 0 && (_jsx("div", { "data-grok-models-withdrawn": true, style: { color: 'var(--dsh-text-secondary, #666)', fontSize: '0.9em' }, children: say('modelChecklist.withdrawn') }))] })), attrs: GROK_MODEL_ATTRS }));
}
function GrokSettingsSection({ t }) {
    const say = (key, params) => (t ?? fallbackT)(key, params);
    const [account, setAccount] = useState({ signedIn: false });
    const [models, setModels] = useState(undefined);
    const [query, setQuery] = useState('');
    const [loginBusy, setLoginBusy] = useState(false);
    const [checkBusy, setCheckBusy] = useState(false);
    const [modelsBusy, setModelsBusy] = useState(false);
    const checkAuth = useCallback(async () => {
        setCheckBusy(true);
        try {
            setAccount(await readSession());
        }
        catch (e) {
            setAccount({ signedIn: false, reason: e instanceof Error ? e.message : String(e) });
        }
        finally {
            setCheckBusy(false);
        }
    }, []);
    const reloadModels = useCallback(async () => {
        try {
            setModels(await readModels());
        }
        catch {
            setModels(undefined);
        }
    }, []);
    const refreshModels = useCallback(async () => {
        setModelsBusy(true);
        try {
            await requestRefresh();
            setModels(await readModels());
        }
        catch {
            // 刷不动就还是原来那份
        }
        finally {
            setModelsBusy(false);
        }
    }, []);
    useEffect(() => { void checkAuth(); void reloadModels(); }, [checkAuth, reloadModels]);
    const login = useCallback(async () => {
        setLoginBusy(true);
        try {
            // 带 JSON content-type + 空对象体：宿主/代理对无 content-type 的空 body POST 可能拒成 400 空响应
            const res = await readJson(LOGIN_URL, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{}',
            });
            if (res.ok && res.url) {
                // 展示设备码：打开验证 URL，用户输码后后台轮询拿到 token
                const msg = `请在浏览器打开 ${res.url}${res.userCode ? `，并输入码：${res.userCode}` : ''}`;
                setAccount({ signedIn: false, reason: msg });
                window.open(res.url, '_blank', 'noopener');
                const intervalMs = typeof res.intervalMs === 'number' ? res.intervalMs : 5000;
                const poll = setInterval(async () => {
                    try {
                        const s = await readSession();
                        if (s.signedIn) {
                            clearInterval(poll);
                            setLoginBusy(false);
                            setAccount(s);
                            void reloadModels();
                        }
                    }
                    catch { /* ignore */ }
                }, intervalMs);
                // 5 分钟超时后清除轮询，并自动重新检查一次授权状态
                setTimeout(() => {
                    clearInterval(poll);
                    setLoginBusy(false);
                    void checkAuth();
                }, 300_000);
            }
            else {
                setAccount({ signedIn: false, reason: res.error ?? '登录启动失败' });
                setLoginBusy(false);
            }
        }
        catch (e) {
            setAccount({ signedIn: false, reason: e instanceof Error ? e.message : String(e) });
            setLoginBusy(false);
        }
    }, [reloadModels, checkAuth]);
    /**
     * 保存一次勾选：成功才把界面改成新状态；写失败不谎报成功，重新从宿主读回
     * （宿主按用户意图保持门禁拒绝，返回的仍是生效状态）。
     */
    const persistSelection = useCallback((next, custom, visible) => {
        void saveSelection(next, visible).then(() => {
            setModels(prev => {
                if (prev === undefined)
                    return prev;
                // 隐藏集合跟着这次保存走：关 = 这份勾选全进 hidden；开 = 清空；没带 visible = 保留仍在勾选里的。
                const hidden = visible === undefined
                    ? prev.hidden.filter(id => next.includes(id))
                    : visible ? [] : [...next];
                return { ...prev, selected: next, hidden, custom };
            });
        }, () => { void reloadModels(); });
    }, [reloadModels]);
    const toggle = useCallback((id, checked) => {
        const prev = models;
        if (prev === undefined)
            return;
        // 取消最后一条是合法状态（没有可见模型 = 这一组从运行时路由撤掉），不再拦。
        // 整组被隐藏时逐条勾选保持隐藏，免得新勾的模型绕过开关露出来。
        persistSelection(nextModelSelection(prev.selected, id, checked), true, prev.hidden.length > 0 ? false : undefined);
    }, [models, persistSelection]);
    const restoreDefault = useCallback(() => {
        void resetSelection().then(() => { void reloadModels(); }, () => { void reloadModels(); });
    }, [reloadModels]);
    // 全选：清单里全部勾上（落自定义勾选，与逐条勾等价）；整组隐藏时保持隐藏。
    const selectAll = useCallback(() => {
        const prev = models;
        if (prev === undefined || prev.models.length === 0)
            return;
        persistSelection(prev.models.map(m => m.id), true, prev.hidden.length > 0 ? false : undefined);
    }, [models, persistSelection]);
    // 反选：没勾的勾上、勾上的去掉。结果为空也照样落地——没有可见模型就是「这一组不展示」。
    const invertSelection = useCallback(() => {
        const prev = models;
        if (prev === undefined)
            return;
        const current = new Set(prev.selected);
        const next = prev.models.map(m => m.id).filter(id => !current.has(id));
        persistSelection(next, true, prev.hidden.length > 0 ? false : undefined);
    }, [models, persistSelection]);
    /**
     * 总闸：开 = 隐藏集合清空、原勾选恢复显示；关 = 当前勾选进隐藏集合、`ids` 原样保留
     * （重新打开时原来勾的那些还在）。
     */
    const toggleEnabled = useCallback((on) => {
        const prev = models;
        if (prev === undefined)
            return;
        persistSelection(prev.selected, prev.custom, on);
        void refreshModels().catch(() => undefined);
    }, [models, persistSelection, refreshModels]);
    return (_jsxs("div", { "data-grok-settings": "root", style: { display: 'flex', flexDirection: 'column', gap: '16px' }, children: [accountView(account, loginBusy, checkBusy, () => { void login(); }, () => { void checkAuth(); }), _jsx(GrokQuotaPills, {}), models !== undefined && checklistView(models, query, (v) => { setQuery(v); }, (id, checked) => { toggle(id, checked); }, () => { restoreDefault(); }, () => { void refreshModels(); }, (on) => { toggleEnabled(on); }, modelsBusy, say, { onSelectAll: selectAll, onInvert: invertSelection })] }));
}
/** 注册 Grok 账号设置段。 */
function registerGrokAccountSection(slots, label, t) {
    slots.inject('settings.section', () => slots.register({
        name: 'settings.section',
        id: GROK_ACCOUNT_SECTION_ID,
        order: GROK_ACCOUNT_SECTION_ORDER,
        label,
        locale: NAMESPACE,
        inject: () => ({ t }),
    }, GrokSettingsSection));
}
/**
 * Grok 浏览器侧 apply 入口。
 */
export function apply(ctx, _config, log) {
    const t = (key, params) => fallbackT(key, params);
    const say = typeof log === 'function'
        ? log
        : (message) => { console.warn(`[grok-client] ${message}`); };
    try {
        // 注册本插件的词典
        const registerLocale = ctx !== null && ctx !== undefined
            ? ctx['locale']
            : undefined;
        if (registerLocale !== undefined && typeof registerLocale === 'object') {
            const register = boundMethod(registerLocale, 'register');
            if (typeof register === 'function') {
                try {
                    const dispose = register.call(registerLocale, NAMESPACE, { zh: { ...zh }, en: { ...en } });
                    const effect = boundMethod(ctx, 'effect');
                    if (typeof dispose === 'function' && effect !== undefined) {
                        effect.call(ctx, () => dispose, 'grok: locale dictionaries');
                    }
                }
                catch (error) {
                    say(`locale dictionaries: ${error instanceof Error ? error.message : String(error)}`);
                }
            }
        }
        // Grok 账号设置段
        safeRegister('grok account section', () => {
            const slots = ctx.slots;
            registerGrokAccountSection(slots, () => t('grok.section.label'), t);
        }, say);
        // Grok 周额度胶囊（会话 composer dock）
        safeRegister('grok quota dock', () => {
            registerQuotaDock(ctx);
        }, say);
    }
    catch (error) {
        try {
            say(`client activation degraded: ${String(error)}`);
        }
        catch { }
    }
    return () => { };
}
//# sourceMappingURL=index.js.map