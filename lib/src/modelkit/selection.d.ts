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
/**
 * 读出勾选结果。
 * @param scope - 上游的名字。
 * @param file - 文件；缺省用默认位置。
 * @returns 勾了的模型 id；没勾过（没有这个文件）是 `undefined`。
 */
export declare function readSelection(scope: string, file?: string): Promise<readonly string[] | undefined>;
/**
 * 把勾选结果写下来。
 * @param scope - 上游的名字。
 * @param ids - 勾了的模型 id。
 * @param file - 文件；缺省用默认位置。
 */
export declare function writeSelection(scope: string, ids: readonly string[], file?: string): Promise<void>;
/**
 * 清掉勾选结果（回到挂载行里声明的那份）。
 * @param scope - 上游的名字。
 * @param file - 文件；缺省用默认位置。
 */
export declare function clearSelection(scope: string, file?: string): Promise<void>;
//# sourceMappingURL=selection.d.ts.map