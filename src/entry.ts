/**
 * dsh-grok: Grok 模型行——DSH 真正加载的那一行。
 *
 * Grok 是**模型**，不是外部 agent——DSH 自己的循环已经会读文件、跑命令、请求
 * 批准、取消、写会话了，这一行只回答「向模型要下一句话」：解出 Grok 凭据、
 * 把这一轮的历史与工具发出去、把回来的文本/推理/工具调用交回循环。
 *
 * 登录、清单、请求、流解析都在 `grok/*` 里。
 */

import Schema from '@deepseek-ai/schemastery'
import { modelRowAdapter, providerRoute, runtimeModels } from './modelkit/index.ts'
import type { ReportedModel } from './modelkit/index.ts'
import { grokModelStream, refreshGrokModels, registerGrokModelsPublisher } from './grok/grok-model.ts'
import { attachGrokRegistration, startGrokRegistration } from './grok/registration.ts'
import { applySelection, loadSelection, visibleSelection } from './grok/selection.ts'
import type { PresetConfig } from './registry.ts'

export const name = '@goodjin2/dsh-grok'
export const inject = ['llm']

/** 一个模型在目录/选择器里怎么显示。 */
const Model = Schema.object({
  id: Schema.string().required(),
  name: Schema.string().required(),
  description: Schema.string(),
  contextWindow: Schema.number(),
})

/** 一档推理强度。 */
const Effort = Schema.object({
  id: Schema.string().required(),
  name: Schema.string(),
})

export const Config: Schema<Config> = Schema.object({
  presetId: Schema.string().required(),
  agent: Schema.string().required(),
  models: Schema.array(Model),
  collapseEfforts: Schema.boolean(),
  hideFromRoster: Schema.boolean(),
  efforts: Schema.array(Effort),
})

export type Config = {
  presetId: string
  agent: string
  models?: { id: string; name: string; description?: string; contextWindow?: number }[]
  collapseEfforts?: boolean
  hideFromRoster?: boolean
  efforts?: { id: string; name?: string }[]
}

/**
 * 把 Grok 这一行接进宿主的模型目录。
 */
export function apply(ctx: unknown, config: Config): void {
  const presets: PresetConfig = {
    presets: {
      [config.presetId]: {
        agent: config.agent,
        ...(config.models === undefined ? {} : { models: config.models }),
      },
    },
  }

  const ledger = runtimeModels()
  const onRuntimeModels = (presetId: string, models: readonly ReportedModel[]): void => {
    ledger.record(presetId, models)
  }
  // 运行时账本接成清单发布口：设置里改完勾选/关了总开关后，路由调 refreshGrokModels()
  // 会按新勾选重新发布——改动当场刷到选择器里（关了总开关 = 勾选进隐藏集合 = 整组不发布）。
  registerGrokModelsPublisher((models) => { ledger.record(config.presetId, models) })

  const route = providerRoute(config.presetId)
  /** 这一行被用户收起时的请求门禁：用宿主自己的 NO_ADAPTER 措辞，不做中文化。 */
  const withdrawnMessage = (): string | undefined => {
    // 勾选去掉隐藏之后没有可见模型 = 这一行被收起（显式不选 / 关掉了显示开关）。
    const selection = visibleSelection()
    return selection !== undefined && selection.length === 0
      ? `no adapter registered for provider "${route}"`
      : undefined
  }

  const adapter = modelRowAdapter({
    presetId: config.presetId,
    displayName: 'Grok (Direct)',
    declaredModels: config.models ?? [],
    runtimeModelsOf: (presetId: string): readonly ReportedModel[] | undefined => ledger.modelsOf(presetId),
    modelStream: grokModelStream(presets, { onRuntimeModels }),
    // 选择器看到的清单按勾选过滤。运行时清单写进记录时已经滤过一次，这里再滤一次是
    // 为了兜住记录为空、退回声明清单的那条路；没勾的模型仍能被会话解析。
    selectModels: (_presetId: string, models) => applySelection(models),
    collapseEfforts: config.collapseEfforts,
    efforts: config.efforts,
    rowGate: withdrawnMessage,
  })

  const registry = registryOf(ctx)
  if (registry === undefined) {
    process.stderr.write(`[grok] no host model directory; the ${config.presetId} row is registered but invisible to the picker\n`)
    return
  }

  // 运行时路由的生命周期交给注册控制：没有可见模型 → replace([]) 撤掉，重新勾选/打开显示 → 挂回来。
  // 首次注册必须等读完勾选之后（首次即空就一个路由都不注册）。
  attachGrokRegistration({
    register: providers => registry.registerAdapter(providers, adapter) as GrokRouteHandle,
    changed: () => { emitModelsUpdated(ctx, route) },
  }, route)

  void loadSelection()
    // 顺序：先读勾选（含迁移）→ 再按勾选发布清单 → 最后决定首次注册；
    // 注册后宿主拿到的目录就是过滤后的那一份。
    .then(() => refreshGrokModels())
    // 清单这一轮刷新失败不挡注册：勾选已经读到了，路由该挂就挂。
    .catch(() => undefined)
    .then(() => { startGrokRegistration() })
    .catch((error: unknown) => {
      // 重复注册（宿主不允许同一条路由两个适配器）之类只记一笔，不做成全行致命错误。
      process.stderr.write(`[grok] cannot register ${route}: ${error instanceof Error ? error.message : String(error)}\n`)
    })
}

/** 通知宿主目录重读这个 provider 的模型（非空清单变化时）。 */
function emitModelsUpdated(ctx: unknown, provider: string): void {
  if (typeof ctx !== 'object' || ctx === null) return
  const emit = (ctx as { emit?: unknown }).emit
  if (typeof emit !== 'function') return
  try {
    (emit as (event: string, ...args: unknown[]) => unknown).call(ctx, 'llm/models-updated', provider)
  } catch {
    // 目录通知失败不影响已经生效的选择与路由。
  }
}

type RegistryLike = {
  registerAdapter(providers: string[], adapter: unknown): unknown
}

/** 宿主注册句柄的形状（`registerAdapter` 的返回值）。 */
type GrokRouteHandle = {
  replace(providers: string[]): void
}

function registryOf(ctx: unknown): RegistryLike | undefined {
  if (typeof ctx !== 'object' || ctx === null) return undefined
  const getter = ctx as { get?: unknown }
  let llm: unknown
  if (typeof getter.get === 'function') {
    try {
      llm = (getter.get as (key: string) => unknown).call(ctx, 'llm')
    } catch {
      return undefined
    }
  } else {
    try {
      llm = (ctx as { llm?: unknown }).llm
    } catch {
      return undefined
    }
  }
  if (typeof llm !== 'object' || llm === null) return undefined
  const register = (llm as { registerAdapter?: unknown }).registerAdapter
  return typeof register === 'function' ? (llm as RegistryLike) : undefined
}
