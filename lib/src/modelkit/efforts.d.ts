/**
 * 档位折叠：把同一 base 的多个强度档并成一条，并把强度收进独立的轴。
 *
 * 「强度是自己的选择」和「不出现重复模型」要同时成立：一个以 `base[low]`…
 * `base[ultra]` 发布的模型并成一条 `base`，把每个强度收进来，于是选择器只显示
 * 这个模型一次、强度作为单独的轴（宿主的选择器只在模型给出 `reasoning.efforts`
 * 时才渲染强度的子控件）。裸 id 的模型原样返回——不臆造强度，也不并出重复行。
 */
import type { CatalogModel } from './types.ts';
/** 折叠后的一条 base 模型：base id、显示名、声明的描述、以及它提供的强度（没有就是 undefined）。 */
export type CollapsedModel = {
    /** 剥掉 `[effort]` 后缀的 base wire id。 */
    readonly baseId: string;
    /** 这一条 base 的显示名。 */
    readonly displayName: string;
    /** agent 报上来的声明描述，没有就是 undefined。 */
    readonly description?: string;
    /** 这个模型提供的强度（wire 值），agent 只发裸 id 时是 undefined。 */
    readonly efforts: readonly string[] | undefined;
    /** 声明的上下文窗口，随折叠一路带进目录条目。 */
    readonly contextWindow?: number;
};
/**
 * 强度的显示名：只写强度本身，不重复模型名。
 * @param effort - `[suffix]` 里的原始写法。
 * @returns 只含强度本身的标签。
 */
export declare function effortLabelOf(effort: string): string;
/**
 * 把同 base 的模型并成一条，收进各自的强度。
 * @param models - 一行 agent 提供的模型，可能带 `[effort]` 后缀。
 * @returns 每个 base 一条，首次出现的顺序；裸 id 按显示名并条。
 */
export declare function collapseEffortModels(models: readonly {
    id: string;
    name: string;
    description?: string;
    contextWindow?: number;
    efforts?: readonly string[];
}[]): CollapsedModel[];
/**
 * 一个强度档（reasoning effort）在目录里怎么显示。
 */
export type DeclaredEffort = {
    readonly id: string;
    readonly name?: string;
};
/**
 * 把一条折叠后的 base 模型转成目录里发布的模型。
 *
 * 强度来源有两条：模型 id 里归并出来的（`base[effort]`），或者行声明的。前者
 * 优先——它带着 wire id。任一来源都没有就不给强度轴。
 *
 * 行声明的强度可以带自定义显示名（`name`）；带了就用它，没带才回退到
 * {@link effortLabelOf}。模型 id 归并出来的强度只带 wire 值，标签一律现算。
 * @param provider - 目标 provider 路由。
 * @param model - 折叠后的一条 base。
 * @param declaredEfforts - 行声明的强度，仅在模型本身没带强度时兜底。
 * @returns 目录里发布的模型。
 */
export declare function collapsedToCatalog(provider: string, model: CollapsedModel, declaredEfforts?: readonly DeclaredEffort[]): CatalogModel;
//# sourceMappingURL=efforts.d.ts.map