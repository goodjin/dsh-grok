/**
 * Grok 端点定义与请求头构造。
 *
 * 端点：POST https://cli-chat-proxy.grok.com/v1/responses
 * 协议：OpenAI Responses API（SSE 流式）
 * 鉴权：Bearer token from ~/.grok/auth.json
 */
/** Grok API 端点 URL。 */
export declare const GROK_RESPONSES_URL = "https://cli-chat-proxy.grok.com/v1/responses";
/**
 * 构造 Grok API 请求头。
 * @param token - Bearer token from auth.json
 * @returns 完整的请求头对象
 */
export declare function buildHeaders(token: string): Record<string, string>;
//# sourceMappingURL=endpoints.d.ts.map