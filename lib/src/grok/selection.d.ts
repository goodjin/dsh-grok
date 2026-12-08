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
/**
 * 从磁盘加载勾选到内存快照。
 *
 * 读盘期间如果有人保存过选择（版本号变了），内存以保存的为准，不再用读到的旧值。
 * @returns 加载完之后生效的勾选。
 */
export declare function loadSelection(): Promise<readonly string[] | undefined>;
/**
 * 保存勾选：先落盘，再换内存快照。
 *
 * 写盘失败不吞、也不回写全选自救：用户的选择先按意图进内存（门禁立刻按它拒绝、
 * 运行时路由按它撤掉），错误抛给调用方去报告失败；磁盘还是旧的，重试一次即可
 * 把两边同步回来。吞掉错误会让设置页显示「已收起」而重启后又复活。
 */
export declare function saveSelection(ids: readonly string[] | undefined): Promise<void>;
/** 清除勾选（回到挂载行声明的那一份）：同样先落盘、再换内存。 */
export declare function clearCurrentSelection(): Promise<void>;
/**
 * 按勾选过滤模型清单。
 *
 * 三种状态（与 dsh-zcode 的 modelkit/selection.ts 语义一致）：
 * - `undefined` = 从未设置过名单 → 原样返回（默认那一份全都在）。这是「防零模型事故」
 *   的兜底：运行时没读到清单、清单读空，都退回声明那一份，不让一组模型意外挂零。
 * - `[]` = 用户显式一条都不选（逐条取消到最后一条，或关了「在模型选择器里显示
 *   Grok」）→ 返回空清单；这一行还会把 provider 从运行时路由里撤掉（见 registration.ts）。
 *   要恢复得进设置重新勾选任意一条/打开开关。
 * - 有值 → 只留勾中的那几个。
 *
 * 注意：逐个取消最后一条也会落显式 `[]`（见 client 的 toggle）——用户不选就是不
 * 想用这一组，不再静默恢复成全选。
 *
 * @param models - 整份模型清单。
 * @param selection - 勾选；`undefined` 表示从未设置过名单。
 * @returns 过滤后的清单。
 */
export declare function applySelection<T extends {
    readonly id: string;
}>(models: readonly T[], selection?: readonly string[] | undefined): readonly T[];
//# sourceMappingURL=selection.d.ts.map