import { describe, expect, it, vi } from 'vitest'
import { isValidElement } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { fallbackT } from '../../src/client/locales.ts'
import { checklistView, nextModelSelection } from '../../src/client/index.tsx'

// 设置页入口连带导入额度胶囊，胶囊依赖宿主原语包；该包在插件侧缺 clsx（宿主才带），
// 与本次视图改造无关，这里把它替换成空实现，只测模型清单段。
vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  IconGaugeOutlineRegular: () => null,
}))

type ElementProps = Record<string, unknown> & { readonly children?: ReactNode }

// 与共享包 @goodjin2/dsh-model-settings-ui 的 tests/helpers.ts 同款：视图由函数组件
// （ModelListCardView / TitleRow / ModelCardRow …）组合，测试 helper 就地展开函数组件再断言。
function isComponent(type: unknown): type is (props: ElementProps) => ReactNode {
  return typeof type === 'function'
}

function render(type: (props: ElementProps) => ReactNode, props: ElementProps): ReactNode {
  return type(props)
}

function elements(node: ReactNode): ReactElement<ElementProps>[] {
  if (Array.isArray(node)) return node.flatMap(elements)
  if (!isValidElement<ElementProps>(node)) return []
  const element = node as ReactElement<ElementProps>
  if (isComponent(element.type)) {
    return elements(render(element.type as (props: ElementProps) => ReactNode, element.props))
  }
  return [element, ...elements(element.props.children)]
}

function text(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  if (!isValidElement<ElementProps>(node)) return ''
  const element = node as ReactElement<ElementProps>
  if (isComponent(element.type)) {
    return text(render(element.type as (props: ElementProps) => ReactNode, element.props))
  }
  return text(element.props.children)
}

function byData(node: ReactNode, key: string, value: unknown = true): ReactElement<ElementProps> | undefined {
  return elements(node).find(element => element.props[key] === value)
}

function click(element: ReactElement<ElementProps> | undefined): void {
  const onClick = element?.props['onClick']
  if (typeof onClick === 'function') onClick()
}

type Checklist = {
  readonly models: readonly {
    readonly id: string
    readonly name: string
    readonly description?: string
    readonly contextWindow?: number
  }[]
  readonly selected: readonly string[]
  readonly hidden: readonly string[]
  readonly custom: boolean
  readonly default?: readonly string[]
}

function list(overrides: Partial<Checklist> = {}): Checklist {
  return {
    models: [
      { id: 'grok-4', name: 'Grok 4', description: 'Coding model', contextWindow: 256_000 },
      { id: 'grok-3', name: 'Grok 3' },
    ],
    selected: ['grok-4'],
    hidden: [],
    custom: false,
    default: ['grok-4', 'grok-3'],
    ...overrides,
  }
}

function view(
  state: Checklist = list(),
  overrides: {
    query?: string
    busy?: boolean
    /** 批量动作（全选 / 反选）；不传 = 调用方没接，两个按钮都不该出现。 */
    batch?: { readonly onSelectAll: () => void; readonly onInvert: () => void }
  } = {},
) {  const handlers = {
    onQueryChange: vi.fn(),
    onToggle: vi.fn(),
    onRestoreDefault: vi.fn(),
    onRefresh: vi.fn(),
    onToggleEnabled: vi.fn(),
  }
  const node = checklistView(
    state,
    overrides.query ?? '',
    handlers.onQueryChange,
    handlers.onToggle,
    handlers.onRestoreDefault,
    handlers.onRefresh,
    handlers.onToggleEnabled,
    overrides.busy === true,
    fallbackT,
    overrides.batch,
  )
  return { node, handlers }
}

describe('Grok model checklist view', () => {
  it('keeps the model list attributes of the previous implementation', () => {
    const { node } = view()
    expect(byData(node, 'data-grok-models', 'root')).toBeDefined()
    expect(byData(node, 'data-grok-models-title', true)).toBeDefined()
    expect(byData(node, 'data-grok-models-refresh', true)).toBeDefined()
    expect(byData(node, 'data-grok-models-search', true)).toBeDefined()
    expect(byData(node, 'data-grok-models-summary', true)).toBeDefined()
    expect(byData(node, 'data-grok-models-list', true)).toBeDefined()
    expect(byData(node, 'data-grok-model-row', 'grok-4')).toBeDefined()
    expect(byData(node, 'data-grok-model-check', 'grok-4')).toBeDefined()
    expect(byData(node, 'data-grok-model-name', true)).toBeDefined()
    expect(byData(node, 'data-grok-model-id', true)).toBeDefined()
    expect(byData(node, 'data-grok-model-context', true)).toBeDefined()
    expect(byData(node, 'data-grok-models-enable', true)).toBeDefined()
  })

  it('renders the model rows with their selection state', () => {
    const { node } = view()
    expect(byData(node, 'data-grok-model-check', 'grok-4')?.props['checked']).toBe(true)
    expect(byData(node, 'data-grok-model-check', 'grok-3')?.props['checked']).toBe(false)
    expect(text(node)).toContain('Grok 4')
    expect(text(node)).toContain('256k')
    expect(text(node)).toContain(fallbackT('modelChecklist.title'))
    expect(text(node)).toContain(fallbackT('modelChecklist.summary', { total: 2, selected: 1 }))
  })

  it('keeps the context window on the old row attribute as plain text', () => {
    const { node } = view()
    const context = byData(node, 'data-grok-model-context', true)
    expect(context).toBeDefined()
    expect(text(context)).toBe('256k')
    // 上下文不再套一层内层元素：标记所在节点就是承载文字的那一层
    expect(context?.props['children']).toBe('256k')
    expect(elements(context)).toHaveLength(1)
  })

  it('marks a custom selection apart from the default one', () => {
    const custom = view(list({ custom: true }))
    expect(byData(custom.node, 'data-grok-models-custom', true)).toBeDefined()
    expect(byData(custom.node, 'data-grok-models-default', true)).toBeUndefined()
    const fallback = view(list())
    expect(byData(fallback.node, 'data-grok-models-default', true)).toBeDefined()
    expect(byData(fallback.node, 'data-grok-models-custom', true)).toBeUndefined()
  })

  it('keeps the refresh control in the title row and the search field in the toolbar', () => {
    const { node, handlers } = view()
    const titleRow = byData(node, 'data-grok-models-title-row', true)
    expect(titleRow).toBeDefined()
    const refresh = elements(titleRow).filter(element => element.type === 'button')
    expect(refresh).toHaveLength(1)
    click(refresh[0])
    expect(handlers.onRefresh).toHaveBeenCalledOnce()

    const search = elements(node).find(element => element.props['type'] === 'search')
    expect(search?.props['value']).toBe('')
    expect(search?.props['aria-label']).toBe(fallbackT('modelChecklist.search'))
  })

  it('filters the rows by name, id and description', () => {
    const { node } = view(list(), { query: 'coding' })
    expect(byData(node, 'data-grok-model-row', 'grok-4')).toBeDefined()
    expect(byData(node, 'data-grok-model-row', 'grok-3')).toBeUndefined()
    const none = view(list(), { query: 'nothing' })
    expect(byData(none.node, 'data-grok-models-empty', true)).toBeDefined()
    expect(text(none.node)).toContain(fallbackT('modelChecklist.empty'))
  })

  it('shows the empty state when the model list itself is empty', () => {
    const { node } = view(list({ models: [] }))
    expect(byData(node, 'data-grok-models-empty', true)).toBeDefined()
    expect(text(node)).toContain(fallbackT('modelChecklist.empty'))
  })

  it('reports toggles, restore and the master switch', () => {
    const { node, handlers } = view()
    const checkbox = byData(node, 'data-grok-model-check', 'grok-3')
    const onChange = checkbox?.props['onChange'] as ((event: { target: { checked: boolean } }) => void) | undefined
    onChange?.({ target: { checked: true } })
    expect(handlers.onToggle).toHaveBeenCalledWith('grok-3', true)

    const restore = elements(node).find(element => element.type === 'button' && element.props['data-grok-models-restore'] === true)
    expect(restore).toBeDefined()
    click(restore)
    expect(handlers.onRestoreDefault).toHaveBeenCalledOnce()

    const enable = byData(node, 'data-grok-models-enable', true)
    const toggle = enable?.props['onChange'] as ((event: { target: { checked: boolean } }) => void) | undefined
    toggle?.({ target: { checked: false } })
    expect(handlers.onToggleEnabled).toHaveBeenCalledWith(false)
  })

  it('取消最后一条得到显式空名单（不再静默恢复成全选）', () => {
    expect(nextModelSelection(['grok-4'], 'grok-4', false)).toEqual([])
    expect(nextModelSelection(['grok-4', 'grok-3'], 'grok-4', false)).toEqual(['grok-3'])
    expect(nextModelSelection([], 'grok-3', true)).toEqual(['grok-3'])
  })

  it('已全部不选（收起）时在设置页给出恢复提示', () => {
    const withdrawn = view(list({ selected: [], hidden: [], custom: true }))
    const hint = byData(withdrawn.node, 'data-grok-models-withdrawn', true)
    expect(hint).toBeDefined()
    expect(text(hint)).toContain('已全部不选（收起）')
    expect(text(hint)).toContain('重新勾选任意一条即可恢复')

    // 正常状态与「从未自定义」都不显示收起提示。
    expect(byData(view(list()).node, 'data-grok-models-withdrawn', true)).toBeUndefined()
    expect(byData(view(list({ selected: ['grok-4'], custom: true })).node, 'data-grok-models-withdrawn', true)).toBeUndefined()
  })

  it('总开关从隐藏集合派生：关了显示时勾选还在、开关是关的、提示「已隐藏」', () => {
    // 关掉显示：勾选原样保留（selected 非空），但都在 hidden 里 → 开关是关的。
    const hidden = view(list({ selected: ['grok-4'], hidden: ['grok-4'], custom: true }))
    expect(byData(hidden.node, 'data-grok-models-enable', true)?.props['checked']).toBe(false)
    const hiddenHint = byData(hidden.node, 'data-grok-models-hidden', true)
    expect(hiddenHint).toBeDefined()
    expect(text(hiddenHint)).toContain('已从模型选择器隐藏')
    expect(text(hiddenHint)).toContain('原来的勾选都保留着')
    // 这不是「全部不选」，不该出现收起提示。
    expect(byData(hidden.node, 'data-grok-models-withdrawn', true)).toBeUndefined()

    // 反过来：勾选空了但没隐藏 → 开关仍是开的（开关不再从 selected.length 派生）。
    const empty = view(list({ selected: [], hidden: [], custom: true }))
    expect(byData(empty.node, 'data-grok-models-enable', true)?.props['checked']).toBe(true)
    expect(byData(empty.node, 'data-grok-models-hidden', true)).toBeUndefined()
  })

  it('disables every control while busy', () => {
    const { node } = view(list(), { busy: true })
    expect(elements(node).filter(element => element.type === 'button').every(button => button.props['disabled'] === true)).toBe(true)
    expect(elements(node).filter(element => element.props['type'] === 'checkbox')
      .every(checkbox => checkbox.props['disabled'] === true)).toBe(true)
  })

  // --- 能力级别下拉已从设置页移除（只在 Router 面板里设） ---

  it('不再画级别下拉（能力级别只在 Router 面板里设）', () => {
    const { node } = view()
    expect(elements(node).filter(element => element.type === 'select')).toHaveLength(0)
    expect(elements(node)
      .filter(element => typeof element.props['aria-label'] === 'string'
        && (element.props['aria-label'] as string).startsWith('能力级别'))).toHaveLength(0)
  })

  it('行 id 与模型声明 id 逐字一致（cordis.patch.yml 挂载行与 src/grok/catalog.ts 兜底清单同款）', () => {
    const { node } = view()
    const ids = elements(node)
      .filter(element => typeof element.props['data-grok-model-row'] === 'string')
      .map(element => element.props['data-grok-model-row'])
    expect(ids).toEqual(['grok-4', 'grok-3'])
  })
})

describe('Grok 模型清单的批量按钮', () => {
  const batch = { onSelectAll: vi.fn(), onInvert: vi.fn() }

  it('全选与反选画在工具栏里、文案与 data-* 名字对得上', () => {
    const { node } = view(list(), { batch })
    const all = byData(node, 'data-grok-models-select-all', true)
    const invert = byData(node, 'data-grok-models-invert', true)
    expect(all).toBeDefined()
    expect(invert).toBeDefined()
    expect(text(all)).toBe(fallbackT('modelChecklist.selectAll'))
    expect(text(invert)).toBe(fallbackT('modelChecklist.invert'))
  })

  it('反选排在恢复默认之前（同一根工具栏，批量动作在前）', () => {
    const { node } = view(list(), { batch })
    const nodes = elements(node)
    const invertAt = nodes.findIndex(element => element.props['data-grok-models-invert'] === true)
    const restoreAt = nodes.findIndex(element => element.props['data-grok-models-restore'] === true)
    expect(invertAt).toBeGreaterThan(-1)
    expect(restoreAt).toBeGreaterThan(invertAt)
  })

  it('点击分别转给 onSelectAll / onInvert', () => {
    const onSelectAll = vi.fn()
    const onInvert = vi.fn()
    const { node } = view(list(), { batch: { onSelectAll, onInvert } })
    click(byData(node, 'data-grok-models-select-all', true) as ReactElement<ElementProps>)
    click(byData(node, 'data-grok-models-invert', true) as ReactElement<ElementProps>)
    expect(onSelectAll).toHaveBeenCalledOnce()
    expect(onInvert).toHaveBeenCalledOnce()
  })

  it('全部已勾时反选照样可点（勾空 = 这一组不展示，是合法状态）', () => {
    const all = view(list({ selected: ['grok-4', 'grok-3'] }), { batch })
    expect(byData(all.node, 'data-grok-models-invert', true)?.props['disabled']).toBe(false)
    const partial = view(list({ selected: ['grok-4'] }), { batch })
    expect(byData(partial.node, 'data-grok-models-invert', true)?.props['disabled']).toBe(false)
  })

  it('没接批量动作时两颗按钮都不出现', () => {
    const { node } = view()
    expect(byData(node, 'data-grok-models-select-all', true)).toBeUndefined()
    expect(byData(node, 'data-grok-models-invert', true)).toBeUndefined()
  })
})
