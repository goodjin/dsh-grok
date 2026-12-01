/**
 * 用户勾选了哪些 Grok 模型。
 *
 * 勾选结果落在 ${DSH_HOME}/grok/selection.json。
 * 内存里留一份快照：模型行发布清单是同步路径，设置里改完勾选要立刻生效。
 */

import { readSelection, writeSelection, clearSelection } from '../modelkit/selection.ts'

/** 勾选结果的作用域。 */
export const GROK_SELECTION_SCOPE = 'grok'

/** 当前生效的勾选。 */
let current: readonly string[] | undefined

/** 当前勾选（内存快照）。 */
export function currentSelection(): readonly string[] | undefined {
  return current
}

/** 设置当前勾选。 */
export function setCurrentSelection(ids: readonly string[] | undefined): void {
  current = ids === undefined ? undefined : [...ids]
}

/** 从磁盘加载勾选到内存快照。 */
export async function loadSelection(): Promise<readonly string[] | undefined> {
  const stored = await readSelection(GROK_SELECTION_SCOPE).catch(() => undefined)
  setCurrentSelection(stored)
  return stored
}

/** 保存勾选到磁盘。 */
export async function saveSelection(ids: readonly string[] | undefined): Promise<void> {
  setCurrentSelection(ids)
  await writeSelection(GROK_SELECTION_SCOPE, ids ?? []).catch(() => {})
}

/** 清除勾选。 */
export async function clearCurrentSelection(): Promise<void> {
  setCurrentSelection(undefined)
  await clearSelection(GROK_SELECTION_SCOPE).catch(() => {})
}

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
export function applySelection<T extends { readonly id: string }>(
  models: readonly T[],
  selection: readonly string[] | undefined = current,
): readonly T[] {
  if (selection === undefined) return models
  if (selection.length === 0) return []
  const wanted = new Set(selection)
  return models.filter(model => wanted.has(model.id))
}
