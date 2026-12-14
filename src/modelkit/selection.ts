/**
 * 用户勾了哪些模型（按上游分开放）。
 *
 * 勾选结果存在本机：`~/.dsh/<范围>/selection.json`。有文件就以它为准，没有就用
 * 挂载行里声明的那份——「装上就有默认的一套，用户可以在设置里改」这条规矩成立。
 */

import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * 勾选结果文件的位置。
 * @param scope - 上游的名字（`workbuddy`、`codex`…）。
 * @param env - 环境变量。
 * @returns 路径。
 */
export function selectionFilePath(scope: string, env: NodeJS.ProcessEnv = process.env): string {
  const home = env['DSH_HOME'] !== undefined && env['DSH_HOME'] !== ''
    ? env['DSH_HOME']
    : join(homedir(), '.dsh')
  return join(home, scope, 'selection.json')
}

/** 勾选结果文件里除 ids 之外的附加状态。 */
export type SelectionExtra = {
  /**
   * 被取消显示（隐藏）的模型 id 集合。
   *
   * 与 `ids` 分开存：关掉「在模型选择器里显示」只把当前勾选加进这里，`ids`
   * 原样保留；重新打开时把它们从这里移除，原来的勾选就恢复了。
   * 老式文件（没有这个键）按「全部显示」处理（空集合）。
   */
  readonly hidden?: readonly string[]
}

/** 勾选结果文件的完整形状（勾选 id + 附加状态）。 */
export type SelectionFile = SelectionExtra & {
  /** 勾了的模型 id（按序）。 */
  readonly ids: readonly string[]
}

/** 读出来的完整勾选记录：勾选 id 与隐藏集合（缺省为空）。 */
export type SelectionRecord = {
  /** 勾了的模型 id（按序）。 */
  readonly ids: readonly string[]
  /** 被隐藏的模型 id（按序；老文件是空集合）。 */
  readonly hidden: readonly string[]
}

function readIds(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.filter((id): id is string => typeof id === 'string' && id !== '')
}

/**
 * 读出完整的勾选记录（勾选 id + 隐藏集合）。
 * @param scope - 上游的名字。
 * @param file - 文件；缺省用默认位置。
 * @returns 勾选记录；没勾过（没有这个文件）是 `undefined`。
 */
export async function readSelectionRecord(scope: string, file?: string): Promise<SelectionRecord | undefined> {
  const path = file ?? selectionFilePath(scope)
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch {
    return undefined
  }
  try {
    const parsed = JSON.parse(text) as unknown
    if (!isRecord(parsed)) return undefined
    if (!Array.isArray(parsed['ids'])) return undefined
    return {
      ids: readIds(parsed['ids']),
      // 老文件没有 hidden 字段：视为全部显示。
      hidden: readIds(parsed['hidden']),
    }
  } catch {
    return undefined
  }
}

/**
 * 读出勾选结果。
 * @param scope - 上游的名字。
 * @param file - 文件；缺省用默认位置。
 * @returns 勾了的模型 id；没勾过（没有这个文件）是 `undefined`。
 */
export async function readSelection(scope: string, file?: string): Promise<readonly string[] | undefined> {
  const record = await readSelectionRecord(scope, file)
  return record?.ids
}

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
export async function writeSelection(
  scope: string,
  ids: readonly string[],
  file?: string,
  extra?: SelectionExtra,
): Promise<void> {
  const path = file ?? selectionFilePath(scope)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await chmod(dirname(path), 0o700).catch(() => {})
  const hidden = readIds(extra?.hidden)
  const payload: { ids: string[]; hidden?: string[] } = { ids: [...ids] }
  if (hidden.length > 0) payload.hidden = [...hidden]
  await writeFile(path, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 })
  await chmod(path, 0o600).catch(() => {})
}

/**
 * 清掉勾选结果（回到挂载行里声明的那份）。
 * @param scope - 上游的名字。
 * @param file - 文件；缺省用默认位置。
 */
export async function clearSelection(scope: string, file?: string): Promise<void> {
  const path = file ?? selectionFilePath(scope)
  await rm(path, { force: true }).catch(() => {})
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
