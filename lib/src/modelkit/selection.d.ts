/**
 * 用户勾了哪些模型（按上游分开放）。
 *
 * 勾选结果存在本机：`~/.dsh/<范围>/selection.json`。有文件就以它为准，没有就用
 * 挂载行里声明的那份——「装上就有默认的一套，用户可以在设置里改」这条规矩成立。
 */
/**
 * 勾选结果文件的位置。
 * @param scope - 上游的名字（`workbuddy`、`codex`…）。
 * @param env - 环境变量。
 * @returns 路径。
 */
export declare function selectionFilePath(scope: string, env?: NodeJS.ProcessEnv): string;
/** 勾选结果文件里除 ids 之外的附加状态。 */
export type SelectionExtra = {
    /**
     * 被取消显示（隐藏）的模型 id 集合。
     *
     * 与 `ids` 分开存：关掉「在模型选择器里显示」只把当前勾选加进这里，`ids`
     * 原样保留；重新打开时把它们从这里移除，原来的勾选就恢复了。
     * 老式文件（没有这个键）按「全部显示」处理（空集合）。
     */
    readonly hidden?: readonly string[];
};
/** 勾选结果文件的完整形状（勾选 id + 附加状态）。 */
export type SelectionFile = SelectionExtra & {
    /** 勾了的模型 id（按序）。 */
    readonly ids: readonly string[];
};
/** 读出来的完整勾选记录：勾选 id 与隐藏集合（缺省为空）。 */
export type SelectionRecord = {
    /** 勾了的模型 id（按序）。 */
    readonly ids: readonly string[];
    /** 被隐藏的模型 id（按序；老文件是空集合）。 */
    readonly hidden: readonly string[];
};
/**
 * 读出完整的勾选记录（勾选 id + 隐藏集合）。
 * @param scope - 上游的名字。
 * @param file - 文件；缺省用默认位置。
 * @returns 勾选记录；没勾过（没有这个文件）是 `undefined`。
 */
export declare function readSelectionRecord(scope: string, file?: string): Promise<SelectionRecord | undefined>;
/**
 * 读出勾选结果。
 * @param scope - 上游的名字。
 * @param file - 文件；缺省用默认位置。
 * @returns 勾了的模型 id；没勾过（没有这个文件）是 `undefined`。
 */
export declare function readSelection(scope: string, file?: string): Promise<readonly string[] | undefined>;
/**
 * 把勾选结果写下来（保留勾选 id，可附带隐藏集合）。
 *
 * 隐藏集合缺省为空（不写 `hidden` 键，与老式文件格式一致）；关掉显示时写
 * `hidden:[...]` 并保留 `ids`——这样关掉显示再打开能恢复原勾选。
 * @param scope - 上游的名字。
 * @param ids - 勾了的模型 id。
 * @param file - 文件；缺省用默认位置。
 * @param extra - 附加状态；缺省按「全部显示」。
 */
export declare function writeSelection(scope: string, ids: readonly string[], file?: string, extra?: SelectionExtra): Promise<void>;
/**
 * 清掉勾选结果（回到挂载行里声明的那份）。
 * @param scope - 上游的名字。
 * @param file - 文件；缺省用默认位置。
 */
export declare function clearSelection(scope: string, file?: string): Promise<void>;
//# sourceMappingURL=selection.d.ts.map