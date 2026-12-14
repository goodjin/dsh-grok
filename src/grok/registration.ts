/**
 * Grok 这一行在运行时模型路由里的注册生命周期。
 *
 * 用户把这一组模型全部取消、或把整组从选择器隐藏（勾选进 hidden）时，这一行主动把
 * 自己这个 provider 从运行时路由里撤掉——用注册句柄 `replace([])` 原子清空，而不是
 * 发布一个零模型的 provider 让宿主去表现。重新勾任意一条或打开显示，再
 * `replace([route])` 挂回来。
 *
 * 首次注册必须等启动读完勾选之后：首次即空 → 一个路由都不注册（宿主也不允许
 * 首次 `registerAdapter([])`）。
 *
 * 这个模块的状态由两个宿主入口共用：`entry`（建适配器、首次注册）与
 * `grok-routes`（设置页保存勾选后同步路由）。所以它必须作为**共享产物**外置
 * （见 tsdown.host.config.ts 的 sharedEntries）——各自内联一份的话，设置页改完
 * 勾选，注册那一半看不到，运行时路由永远不同步。
 */

import { visibleSelection } from './selection.ts'

/** 宿主注册句柄：`replace` 原子换掉这个适配器占用的路由集合。 */
export type GrokRouteHandle = {
  replace(providers: string[]): void
}

/** entry 交给注册控制的能力。 */
export type GrokRegistrationHost = {
  /** 首次注册一条路由（宿主不接受首次空集合）。 */
  register(providers: string[]): GrokRouteHandle
  /** 路由集合或模型清单变了：通知宿主目录重读（`llm/models-updated`）。 */
  changed(): void
}

let host: GrokRegistrationHost | undefined
let route: string | undefined
let handle: GrokRouteHandle | undefined
/** 这个句柄当前是否真的占着路由（`replace([])` 之后为 false）。 */
let mounted = false
/** 启动读勾选完成、允许首次注册。 */
let ready = false

/**
 * 挂上注册控制（entry 在适配器建好后调用）。
 * @param next - 宿主能力（注册 + 目录变更通知）。
 * @param nextRoute - 这一行的 provider 路由。
 * @returns 摘下控制的清理函数。
 */
export function attachGrokRegistration(next: GrokRegistrationHost, nextRoute: string): () => void {
  host = next
  route = nextRoute
  handle = undefined
  mounted = false
  ready = false
  return () => {
    host = undefined
    route = undefined
    handle = undefined
    mounted = false
    ready = false
  }
}

/** 启动读完勾选后调用：从这里开始才允许首次注册，并按勾选决定挂不挂。 */
export function startGrokRegistration(): void {
  ready = true
  reconcileGrokRegistration()
}

/**
 * 按当前勾选同步运行时路由。
 *
 * - `undefined`（从未设置）/ 有可见模型 → 挂上（首次走 register，之后只在需要时 replace）；
 * - 可见名单为空（显式 `[]`，或勾选全被隐藏）→ 撤掉（`replace([])`）；从未注册过则什么都不做。
 */
export function reconcileGrokRegistration(): void {
  if (!ready || host === undefined || route === undefined) return
  const selection = visibleSelection()
  const visible = selection === undefined || selection.length > 0
  if (visible) {
    if (handle === undefined) {
      handle = host.register([route])
      mounted = true
      host.changed()
      return
    }
    if (!mounted) {
      handle.replace([route])
      mounted = true
      host.changed()
    }
    return
  }
  if (handle !== undefined && mounted) {
    handle.replace([])
    mounted = false
  }
}

/** 清单变了（非空时）：通知宿主目录重读这个 provider 的模型。 */
export function notifyGrokModelsUpdated(): void {
  if (!ready || host === undefined) return
  const selection = visibleSelection()
  if (selection !== undefined && selection.length === 0) return
  host.changed()
}
