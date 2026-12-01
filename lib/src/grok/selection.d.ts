/**
 * 用户勾选了哪些 Grok 模型。
 *
 * 勾选结果落在 ${DSH_HOME}/grok/selection.json。
 * 内存里留一份快照：模型行发布清单是同步路径，设置里改完勾选要立刻生效。
 */
/** 勾选结果的作用域。 */
export declare const GROK_SELECTION_SCOPE = "grok";
/** 当前勾选（内存快照）。 */
export declare function currentSelection(): readonly string[] | undefined;
/** 设置当前勾选。 */
export declare function setCurrentSelection(ids: readonly string[] | undefined): void;
/** 从磁盘加载勾选到内存快照。 */
export declare function loadSelection(): Promise<readonly string[] | undefined>;
/** 保存勾选到磁盘。 */
export declare function saveSelection(ids: readonly string[] | undefined): Promise<void>;
/** 清除勾选。 */
export declare function clearCurrentSelection(): Promise<void>;
/**
 * 按勾选过滤模型清单。
 *
 * 三种状态（与 dsh-zcode 的 modelkit/selection.ts 语义一致）：
 * - `undefined` = 从未设置过名单 → 原样返回（默认那一份全都在）。这是「防零模型事故」
 *   的兜底：运行时没读到清单、清单读空，都退回声明那一份，不让一组模型意外挂零。
 * - `[]` = 用户在设置里显式关了「在模型选择器里显示 Grok」→ 返回空清单：这一组整个
 *   从选择器消失（宿主对空 group 的处理是「隐藏」）。要恢复得进设置重新勾选/打开开关。
 * - 有值 → 只留勾中的那几个。
 *
 * 注意：逐个勾选清单时，取消最后一个模型客户端不会落 `[]`（见 client 的 toggle），
 * 所以 `[]` 只可能是「显式关闭总开关」这一条路径产生的，不会和「手动全取消」混淆。
 *
 * @param models - 整份模型清单。
 * @param selection - 勾选；`undefined` 表示从未设置过名单。
 * @returns 过滤后的清单。
 */
export declare function applySelection<T extends {
    readonly id: string;
}>(models: readonly T[], selection?: readonly string[] | undefined): readonly T[];
//# sourceMappingURL=selection.d.ts.map