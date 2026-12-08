import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

//#region src/modelkit/selection.ts
/**
* 勾选结果文件的位置。
* @param scope - 上游的名字（`workbuddy`、`codex`…）。
* @param env - 环境变量。
* @returns 路径。
*/
function selectionFilePath(scope, env = process.env) {
	return join(env["DSH_HOME"] !== void 0 && env["DSH_HOME"] !== "" ? env["DSH_HOME"] : join(homedir(), ".dsh"), scope, "selection.json");
}
/**
* 读出勾选结果。
* @param scope - 上游的名字。
* @param file - 文件；缺省用默认位置。
* @returns 勾了的模型 id；没勾过（没有这个文件）是 `undefined`。
*/
async function readSelection(scope, file) {
	const path = file ?? selectionFilePath(scope);
	let text;
	try {
		text = await readFile(path, "utf8");
	} catch {
		return;
	}
	try {
		const parsed = JSON.parse(text);
		if (!isRecord(parsed)) return void 0;
		const ids = parsed["ids"];
		if (!Array.isArray(ids)) return void 0;
		return ids.filter((id) => typeof id === "string" && id !== "");
	} catch {
		return;
	}
}
/**
* 把勾选结果写下来。
* @param scope - 上游的名字。
* @param ids - 勾了的模型 id。
* @param file - 文件；缺省用默认位置。
*/
async function writeSelection(scope, ids, file) {
	const path = file ?? selectionFilePath(scope);
	await mkdir(dirname(path), {
		recursive: true,
		mode: 448
	});
	await chmod(dirname(path), 448).catch(() => {});
	await writeFile(path, JSON.stringify({ ids: [...ids] }), {
		encoding: "utf8",
		mode: 384
	});
	await chmod(path, 384).catch(() => {});
}
/**
* 清掉勾选结果（回到挂载行里声明的那份）。
* @param scope - 上游的名字。
* @param file - 文件；缺省用默认位置。
*/
async function clearSelection(scope, file) {
	await rm(file ?? selectionFilePath(scope), { force: true }).catch(() => {});
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

//#endregion
//#region src/grok/selection.ts
/** 勾选结果的作用域。 */
const GROK_SELECTION_SCOPE = "grok";
/** 当前生效的勾选。 */
let current;
/** 当前勾选（内存快照）。 */
function currentSelection() {
	return current;
}
/** 设置当前勾选。 */
function setCurrentSelection(ids) {
	current = ids === void 0 ? void 0 : [...ids];
}
/**
* 读写选择的版本号：写一次加一。
*
* 启动读盘与设置页的保存会并发（插件刚挂上、用户已经在设置里点了）。没有这个
* 计数，慢启动的读盘回来时会把刚刚保存的选择覆盖掉——包括刚保存的显式空名单。
*/
let revision = 0;
/**
* 从磁盘加载勾选到内存快照。
*
* 读盘期间如果有人保存过选择（版本号变了），内存以保存的为准，不再用读到的旧值。
* @returns 加载完之后生效的勾选。
*/
async function loadSelection() {
	const atStart = revision;
	const stored = await readSelection(GROK_SELECTION_SCOPE).catch(() => void 0);
	if (revision === atStart) setCurrentSelection(stored);
	return currentSelection();
}
/**
* 保存勾选：先落盘，再换内存快照。
*
* 写盘失败不吞、也不回写全选自救：用户的选择先按意图进内存（门禁立刻按它拒绝、
* 运行时路由按它撤掉），错误抛给调用方去报告失败；磁盘还是旧的，重试一次即可
* 把两边同步回来。吞掉错误会让设置页显示「已收起」而重启后又复活。
*/
async function saveSelection(ids) {
	const next = ids === void 0 ? void 0 : [...ids];
	revision += 1;
	try {
		await writeSelection(GROK_SELECTION_SCOPE, next ?? []);
	} catch (error) {
		setCurrentSelection(next);
		throw error;
	}
	setCurrentSelection(next);
}
/** 清除勾选（回到挂载行声明的那一份）：同样先落盘、再换内存。 */
async function clearCurrentSelection() {
	revision += 1;
	try {
		await clearSelection(GROK_SELECTION_SCOPE);
	} catch (error) {
		setCurrentSelection(void 0);
		throw error;
	}
	setCurrentSelection(void 0);
}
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
function applySelection(models, selection = current) {
	if (selection === void 0) return models;
	if (selection.length === 0) return [];
	const wanted = new Set(selection);
	return models.filter((model) => wanted.has(model.id));
}

//#endregion
export { GROK_SELECTION_SCOPE, applySelection, clearCurrentSelection, currentSelection, loadSelection, saveSelection, setCurrentSelection };
//# sourceMappingURL=selection.js.map