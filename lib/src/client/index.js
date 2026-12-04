import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState, useEffect, useCallback } from 'react';
import { NAMESPACE, fallbackT, zh, en } from "./locales.js";
import { registerQuotaDock } from "./quota-pill.js";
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
        custom: res.custom === true,
        default: Array.isArray(res.default)
            ? res.default.filter((id) => typeof id === 'string')
            : all,
    };
}
async function saveSelection(ids) {
    const res = await fetch(MODELS_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: [...ids] }),
    });
    if (!res.ok)
        throw new Error(`保存勾选失败（${res.status}）`);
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
/** 这一组此刻是否「开着」（关 = 显式空名单 = 整组从选择器消失）。 */
function presetEnabled(list) {
    return !(list.custom && list.selected.length === 0);
}
function checklistView(list, query, onQueryChange, onToggle, onRestoreDefault, onRefresh, onToggleEnabled, busy) {
    const selected = new Set(list.selected);
    const enabled = presetEnabled(list);
    const needle = query.trim().toLowerCase();
    const visible = needle === ''
        ? list.models
        : list.models.filter(m => m.name.toLowerCase().includes(needle) ||
            m.id.toLowerCase().includes(needle) ||
            (m.description ?? '').toLowerCase().includes(needle));
    return (_jsxs("div", { "data-grok-models": "root", style: { display: 'flex', flexDirection: 'column', gap: '10px' }, children: [_jsxs("div", { style: { display: 'flex', gap: '8px', alignItems: 'baseline' }, children: [_jsx("h4", { "data-grok-models-title": true, children: "\u6A21\u578B" }), _jsx("button", { type: "button", "data-grok-models-refresh": true, disabled: busy, onClick: onRefresh, children: "\u5237\u65B0\u6A21\u578B\u5217\u8868" })] }), _jsxs("label", { "data-grok-models-enable-label": "true", style: { display: 'flex', gap: '8px', alignItems: 'baseline' }, children: [_jsx("input", { type: "checkbox", "data-grok-models-enable": true, checked: enabled, disabled: busy || list.models.length === 0, onChange: (e) => { onToggleEnabled(e.target.checked); } }), _jsx("span", { children: "\u5728\u6A21\u578B\u9009\u62E9\u5668\u91CC\u663E\u793A Grok" })] }), _jsx("input", { type: "search", "data-grok-models-search": true, value: query, placeholder: "\u641C\u6A21\u578B\u540D\u6216 id", disabled: busy, onChange: (e) => { onQueryChange(e.target.value); } }), _jsxs("p", { "data-grok-models-summary": true, children: ["\u5171 ", list.models.length, " \u4E2A\u6A21\u578B\uFF0C\u5DF2\u9009 ", list.selected.length, " \u4E2A"] }), list.custom
                ? _jsx("span", { "data-grok-models-custom": true, children: "\u5F53\u524D\u7528\u7684\u662F\u4F60\u81EA\u5DF1\u52FE\u7684\u3002" })
                : _jsx("span", { "data-grok-models-default": true, children: "\u5F53\u524D\u7528\u7684\u662F\u9ED8\u8BA4\u90A3\u4E00\u4EFD\u3002" }), _jsx("div", { "data-grok-models-list": true, style: { display: 'flex', flexDirection: 'column', gap: '6px' }, children: visible.length === 0
                    ? _jsx("p", { "data-grok-models-empty": true, children: "\u6CA1\u6709\u5339\u914D\u4E0A\u7684\u6A21\u578B\u3002" })
                    : visible.map(model => (_jsxs("label", { "data-grok-model-row": model.id, style: { display: 'flex', gap: '8px', alignItems: 'baseline' }, children: [_jsx("input", { type: "checkbox", "data-grok-model-check": model.id, checked: selected.has(model.id), disabled: busy, onChange: (e) => { onToggle(model.id, e.target.checked); } }), _jsx("span", { "data-grok-model-name": "true", children: model.name }), _jsx("code", { "data-grok-model-id": "true", children: model.id }), model.contextWindow !== undefined && (_jsxs("span", { "data-grok-model-context": true, style: { opacity: 0.6, fontSize: '11px' }, children: [(model.contextWindow / 1000).toFixed(0), "k"] }))] }, model.id))) }), _jsx("div", { style: { display: 'flex', gap: '8px' }, children: _jsx("button", { type: "button", "data-grok-models-restore": true, disabled: busy, onClick: onRestoreDefault, children: "\u6062\u590D\u9ED8\u8BA4" }) })] }));
}
/** 主组件。 */
function GrokSettingsSection() {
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
    const toggle = useCallback((id, checked) => {
        setModels(prev => {
            if (prev === undefined)
                return prev;
            const current = prev.selected;
            const next = checked
                ? [...current.filter(x => x !== id), id]
                : current.filter(x => x !== id);
            // 最后一个不让取消：模型行挂零个模型会把当前型号踢出目录
            if (next.length === 0)
                return prev;
            void saveSelection(next).catch(() => undefined);
            return { ...prev, selected: next, custom: true };
        });
    }, []);
    const restoreDefault = useCallback(() => {
        setModels(prev => {
            if (prev === undefined)
                return prev;
            const defaults = prev.default ?? [];
            void saveSelection(defaults).catch(() => undefined);
            return { ...prev, selected: defaults, custom: false };
        });
    }, []);
    /** 总闸：开 = 这一组在选择器里展示（落全量名单）；关 = 整组不展示（落显式空名单）。 */
    const toggleEnabled = useCallback((on) => {
        setModels(prev => {
            if (prev === undefined)
                return prev;
            const all = prev.models.map(m => m.id);
            const next = on ? all : [];
            void saveSelection(next).catch(() => undefined);
            void refreshModels().catch(() => undefined);
            return { ...prev, selected: next, custom: true };
        });
    }, [refreshModels]);
    return (_jsxs("div", { "data-grok-settings": "root", style: { display: 'flex', flexDirection: 'column', gap: '16px' }, children: [accountView(account, loginBusy, checkBusy, () => { void login(); }, () => { void checkAuth(); }), models !== undefined && checklistView(models, query, (v) => { setQuery(v); }, (id, checked) => { toggle(id, checked); }, () => { restoreDefault(); }, () => { void refreshModels(); }, (on) => { toggleEnabled(on); }, modelsBusy)] }));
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