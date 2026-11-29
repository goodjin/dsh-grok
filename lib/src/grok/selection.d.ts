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
 * 用户没勾过（`undefined`）→ 原样返回（默认那一份全都在）；
 * 勾过 → 只留勾中的那几个。
 *
 * 勾了一个都不剩 → 当作没勾过，清单照旧。一条模型行挂零个模型是最坏的状态：
 * 当前型号从目录里消失，输入框里的强度轴跟着消失，宿主把那次选择退回去并报错。
 * 想停用这一行，把行从 profile 里摘掉，而不是把模型全勾没了。
 *
 * @param models - 整份模型清单。
 * @param selection - 勾选；`undefined` 表示没勾过。
 * @returns 过滤后的清单。
 */
export declare function applySelection<T extends {
    readonly id: string;
}>(models: readonly T[], selection?: readonly string[] | undefined): readonly T[];
//# sourceMappingURL=selection.d.ts.map