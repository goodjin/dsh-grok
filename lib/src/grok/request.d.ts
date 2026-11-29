/**
 * 把 DSH ModelTurnRequest 转成 Grok /responses 请求体。
 *
 * 映射规则：
 * - system prompt → instructions
 * - messages → input（OpenAI Responses 格式）
 * - tools → tools（function calling）
 * - reasoning effort → reasoning: { effort }
 */
export declare function buildResponsesBody(input: {
    model: string;
    messages: readonly {
        role: string;
        content: unknown;
        toolCallId?: string;
        tool_call_id?: string;
    }[];
    system?: string;
    tools?: readonly {
        name: string;
        description?: string;
        parameters?: Record<string, unknown>;
    }[];
    reasoningEffort?: string;
    maxTokens?: number;
}): Record<string, unknown>;
//# sourceMappingURL=request.d.ts.map