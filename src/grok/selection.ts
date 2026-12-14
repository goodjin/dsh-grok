/**
 * 用户勾选了哪些 Grok 模型、哪些被从选择器里隐藏。
 *
 * 勾选结果落在 ${DSH_HOME}/grok/selection.json：`ids` 是勾了的模型，`hidden`
 * 是被取消显示（隐藏）的模型 id 集合。两者分开存——关掉「在模型选择器里显示
 * Grok」只往 hidden 里加 id，不动 ids；重新打开时把 id 从 hidden 里移除，原来的
 * 勾选就恢复了。老式 `{ids:[...]}` 文件没有 hidden 键，按「全部显示」处理。
 *
 * 内存里留一份快照：模型行发布清单是同步路径，设置里改完勾选要立刻生效。
 */

import { readSelectionRecord, writeSelection, clearSelection } from '../modelkit/selection.ts'

/** 勾选结果的作用域。 */
export const GROK_SELECTION_SCOPE = 'grok'

/** 当前生效的勾选。 */
let current: readonly string[] | undefined

/** 当前被隐藏（取消显示）的模型 id。 */
let hidden: readonly string[] = []

/** 当前勾选（内存快照）。 */
export function currentSelection(): readonly string[] | undefined {
  return current
}

/** 当前被隐藏（取消显示）的模型 id（内存快照）。 */
export function currentHidden(): readonly string[] {
  return hidden
}

/** 设置当前勾选与隐藏集合。 */
export function setCurrentSelection(ids: readonly string[] | undefined, nextHidden: readonly string[] = []): void {
  current = ids === undefined ? undefined : [...ids]
  hidden = [...nextHidden]
}

/**
 * 读写选择的版本号：写一次加一。
 *
 * 启动读盘与设置页的保存会并发（插件刚挂上、用户已经在设置里点了）。没有这个
 * 计数，慢启动的读盘回来时会把刚刚保存的选择覆盖掉——包括刚保存的显式空名单。
 */
let revision = 0

/**
 * 从磁盘加载勾选到内存快照。
 *
 * 读盘期间如果有人保存过选择（版本号变了），内存以保存的为准，不再用读到的旧值。
 * @returns 加载完之后生效的勾选。
 */
export async function loadSelection(): Promise<readonly string[] | undefined> {
  const atStart = revision
  const stored = await readSelectionRecord(GROK_SELECTION_SCOPE).catch(() => undefined)
  if (revision === atStart) setCurrentSelection(stored?.ids, stored?.hidden)
  return currentSelection()
}

/**
 * 保存勾选：先落盘，再换内存快照。
 *
 * `nextHidden` 缺省（普通勾选）时保留当前隐藏集合里仍被勾着的那些 id——逐条勾选
 * 不改显示开关；显式传值（关 / 开整组显示）时按传入的集合落盘。
 *
 * 写盘失败不吞、也不回写全选自救：用户的选择先按意图进内存（门禁立刻按它拒绝、
 * 运行时路由按它撤掉），错误抛给调用方去报告失败；磁盘还是旧的，重试一次即可
 * 把两边同步回来。吞掉错误会让设置页显示「已收起」而重启后又复活。
 */
export async function saveSelection(
  ids: readonly string[] | undefined,
  nextHidden?: readonly string[],
): Promise<void> {
  const next = ids === undefined ? undefined : [...ids]
  const hide = nextHidden === undefined
    ? [...hidden].filter(id => next?.includes(id) === true)
    : [...nextHidden]
  revision += 1
  try {
    await writeSelection(GROK_SELECTION_SCOPE, next ?? [], undefined, { hidden: hide })
  } catch (error) {
    setCurrentSelection(next, hide)
    throw error
  }
  setCurrentSelection(next, hide)
}

/** 清除勾选（回到挂载行声明的那一份）：同样先落盘、再换内存。 */
export async function clearCurrentSelection(): Promise<void> {
  revision += 1
  try {
    await clearSelection(GROK_SELECTION_SCOPE)
  } catch (error) {
    setCurrentSelection(undefined, [])
    throw error
  }
  setCurrentSelection(undefined, [])
}

/**
 * 实际该发布/展示的勾选：勾选去掉隐藏的那些。
 *
 * - `undefined` = 从未设置过名单 → 原样返回（默认那一份全都在）。
 * - `[]` = 用户显式一条都不选，或整组都被隐藏 → 返回空清单。
 * @returns 可见的勾选 id；从未设置过是 `undefined`。
 */
export function visibleSelection(): readonly string[] | undefined {
  if (current === undefined) return undefined
  const hide = new Set(hidden)
  return current.filter(id => !hide.has(id))
}

/**
 * 按勾选过滤模型清单。
 *
 * 三种状态（与 dsh-zcode 的 modelkit/selection.ts 语义一致）：
 * - `undefined` = 从未设置过名单 → 原样返回（默认那一份全都在）。这是「防零模型事故」
 *   的兜底：运行时没读到清单、清单读空，都退回声明那一份，不让一组模型意外挂零。
 * - `[]` = 没有可见的模型（用户逐条取消到最后一条，或关掉了「在模型选择器里显示
 *   Grok」）→ 返回空清单；这一行还会把 provider 从运行时路由里撤掉（见 registration.ts）。
 *   关掉显示时勾选仍留在 `ids` 里、只是进了 `hidden`，重新打开开关即可恢复。
 * - 有值 → 只留勾中且没被隐藏的那几个。
 *
 * 注意：逐个取消最后一条也会落显式 `[]`（见 client 的 toggle）——用户不选就是不
 * 想用这一组，不再静默恢复成全选。
 *
 * @param models - 整份模型清单。
 * @param selection - 勾选；缺省按 `visibleSelection()`（勾选去掉隐藏）。
 * @returns 过滤后的清单。
 */
export function applySelection<T extends { readonly id: string }>(
  models: readonly T[],
  selection: readonly string[] | undefined = visibleSelection(),
): readonly T[] {
  if (selection === undefined) return models
  if (selection.length === 0) return []
  const wanted = new Set(selection)
  return models.filter(model => wanted.has(model.id))
}
