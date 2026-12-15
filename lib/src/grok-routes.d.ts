/**
 * Grok 宿主路由：会话状态、模型清单、登录（设备码）。
 *
 * GET  /acp-grok-global/session — 登录状态
 * GET  /acp-grok-global/models  — 模型清单 + 用户勾了哪些
 * POST /acp-grok-global/models  — 保存勾选 / 刷新清单 / 恢复默认
 * POST /acp-grok-global/login   — 启动设备码登录
 *
 * 与 dsh-codex 的 codex-routes 同构；鉴权走 connection.admit。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
export declare const name = "acp-grok-global-routes";
export declare const inject: string[];
type RouteContext = {
    effect: (fn: () => unknown) => unknown;
    webServer: {
        register: (route: {
            kind: 'exact';
            path: string;
            handler: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => void | Promise<void>;
        }) => (() => void) | void;
    };
    connection: {
        admit: (req: IncomingMessage) => {
            rejection: number;
        } | {
            peer: unknown;
        };
    };
};
/**
 * 注册 Grok 宿主路由。
 */
export declare function apply(ctx: RouteContext): void;
export {};
//# sourceMappingURL=grok-routes.d.ts.map