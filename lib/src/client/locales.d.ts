/**
 * Grok 浏览器侧的 locale 词典。
 *
 * 命名空间 `acpGrokClient`，只装 Grok 账号段与模型勾选用到的词条。
 */
export type ClientLocaleKey = 'grok.section.label' | 'grok.account.signedIn' | 'grok.account.signedOut' | 'modelChecklist.title' | 'modelChecklist.search' | 'modelChecklist.summary' | 'modelChecklist.restore' | 'modelChecklist.selectAll' | 'modelChecklist.invert' | 'modelChecklist.empty' | 'modelChecklist.withdrawn' | 'modelChecklist.hidden';
export declare const NAMESPACE = "acpGrokClient";
export declare const zh: Record<ClientLocaleKey, string>;
export declare const en: Record<ClientLocaleKey, string>;
type Params = Readonly<Record<string, string | number>>;
export type RuntimeT = (key: string, params?: Params) => string;
export declare const fallbackT: RuntimeT;
export {};
//# sourceMappingURL=locales.d.ts.map