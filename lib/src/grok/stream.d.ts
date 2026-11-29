/**
 * 解析 Grok /responses SSE 流。
 *
 * 读取 `data:` 行，解析 JSON，yield ResponsesEvent 对象。
 * 缓冲 function_call_arguments，在 response.output_item.done 时 emit tool_call 事件。
 */
/** 流解析错误。 */
export declare class GrokStreamError extends Error {
    constructor(message: string);
}
/** 从 Grok /responses SSE 流解析出的事件。 */
export type ResponsesEvent = {
    type: 'text';
    text: string;
} | {
    type: 'reasoning';
    text: string;
} | {
    type: 'tool_call';
    id: string;
    name: string;
    arguments: string;
} | {
    type: 'finish';
    reason: string;
} | {
    type: 'error';
    code: string;
    message: string;
};
/**
 * 解析 Grok /responses SSE 流。
 * @param source - 异步可迭代源（字符串或 Uint8Array）
 * @yields ResponsesEvent 对象
 * @throws GrokStreamError 如果流在没有完成帧的情况下结束
 */
export declare function parseResponsesStream(source: AsyncIterable<string | Uint8Array>): AsyncGenerator<ResponsesEvent>;
//# sourceMappingURL=stream.d.ts.map