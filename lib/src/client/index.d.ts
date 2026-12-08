/**
 * Grok 浏览器侧入口。
 *
 * 注册 locale 词典与账号设置段。模型行、宿主路由在宿主侧；这里只把浏览器表面接进 DSH。
 *
 * 设置段里有三件事：查授权状态、登录（设备码）、勾选要出现在选择器里的模型。
 * 勾选结果由宿主落盘（`${DSH_HOME}/grok/selection.json`），宿主发布清单时按它过滤。
 */
import type { ModelRowLevel, ModelLevelPickerProps } from '@goodjin2/dsh-model-settings-ui';
export declare const name = "@goodjin2/dsh-grok";
export declare const inject: string[];
type Log = (message: string) => void;
type RuntimeT = (key: string, params?: Record<string, string | number>) => string;
type ListedModel = {
    readonly id: string;
    readonly name: string;
    readonly description?: string;
    readonly contextWindow?: number;
    readonly efforts?: readonly string[];
};
type ModelChecklistState = {
    readonly models: readonly ListedModel[];
    readonly selected: readonly string[];
    readonly custom: boolean;
    readonly default?: readonly string[];
};
/**
 * 逐条勾选后的下一个名单。
 *
 * 取消最后一条 = 显式空名单（这一组从运行时路由撤掉），不再静默恢复成全选：
 * 用户不选就是不想用这一组。
 * @param current - 当前勾选。
 * @param id - 这一条模型。
 * @param checked - 勾上还是取消。
 * @returns 下一个名单（可以是 `[]`）。
 */
export declare function nextModelSelection(current: readonly string[], id: string, checked: boolean): readonly string[];
/** 模型清单段（导出给测试直接断言元素树）。 */
export declare function checklistView(list: ModelChecklistState, query: string, onQueryChange: (v: string) => void, onToggle: (id: string, checked: boolean) => void, onRestoreDefault: () => void, onRefresh: () => void, onToggleEnabled: (on: boolean) => void, busy: boolean, say: RuntimeT, levelPicker?: ModelLevelPickerProps, rowLevel?: (modelId: string) => ModelRowLevel, 
/** 批量动作（全选 / 反选）：给了才画，缺省时元素树与改造前逐字相同。 */
batch?: {
    readonly onSelectAll: () => void;
    readonly onInvert: () => void;
}): import("react").JSX.Element;
/**
 * Grok 浏览器侧 apply 入口。
 */
export declare function apply(ctx: unknown, _config: unknown, log?: Log): () => void;
export {};
//# sourceMappingURL=index.d.ts.map