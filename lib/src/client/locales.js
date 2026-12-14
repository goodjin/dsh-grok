/**
 * Grok 浏览器侧的 locale 词典。
 *
 * 命名空间 `acpGrokClient`，只装 Grok 账号段与模型勾选用到的词条。
 */
export const NAMESPACE = 'acpGrokClient';
export const zh = {
    'grok.section.label': 'Grok 账号',
    'grok.account.signedIn': '已登录 Grok',
    'grok.account.signedOut': '未登录 Grok',
    'modelChecklist.title': '模型',
    'modelChecklist.search': '搜模型名或 id',
    'modelChecklist.summary': '共 {total} 个模型，勾上的 {selected} 个会出现在模型选择器里。',
    'modelChecklist.restore': '恢复默认',
    'modelChecklist.selectAll': '全选',
    'modelChecklist.invert': '反选',
    'modelChecklist.empty': '没有匹配上的模型。',
    'modelChecklist.withdrawn': '已全部不选（收起）：这一组不会出现在模型选择器里，也不会接受新请求。重新勾选任意一条即可恢复。',
    'modelChecklist.hidden': '已从模型选择器隐藏：原来的勾选都保留着，打开上面的开关就恢复。',
};
export const en = {
    'grok.section.label': 'Grok account',
    'grok.account.signedIn': 'Signed in to Grok',
    'grok.account.signedOut': 'Not signed in to Grok',
    'modelChecklist.title': 'Models',
    'modelChecklist.search': 'Search by name or id',
    'modelChecklist.summary': '{total} models available; {selected} selected show up in the model picker.',
    'modelChecklist.restore': 'Restore defaults',
    'modelChecklist.selectAll': 'Select all',
    'modelChecklist.invert': 'Invert selection',
    'modelChecklist.empty': 'No model matches.',
    'modelChecklist.withdrawn': 'All models unchecked (collapsed): this row will not appear in the model picker and will not accept new requests. Check any model to restore it.',
    'modelChecklist.hidden': 'Hidden from the model picker: your previous selection is kept. Turn the switch above back on to restore it.',
};
function interpolate(template, params) {
    if (params === undefined)
        return template;
    return template.replace(/\{(\w+)\}/g, (_, key) => String(params[key] ?? `{${key}}`));
}
export const fallbackT = (key, params) => {
    const k = key;
    return interpolate(zh[k] ?? key, params);
};
//# sourceMappingURL=locales.js.map