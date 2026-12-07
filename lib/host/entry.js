import Schema from "@deepseek-ai/schemastery";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

//#region src/modelkit/provider-route.ts
/**
* provider 路由命名。
*
* 一条模型行对应宿主目录里的一个 provider，路由 id 是 `acp:<行 id>`——由预设 id
* 派生而非存下来，所以跨调用稳定、且能把预设 id 自己带回来。
*/
const ROUTE_PREFIX = "acp:";
/**
* 一个预设对应的 provider 路由。
* @param presetId - 行 id。
* @returns `acp:<行 id>` 形态的路由。
*/
function providerRoute(presetId) {
	return `${ROUTE_PREFIX}${presetId}`;
}
/**
* 一条路由所代表的预设，非 acp 路由返回 `undefined`。
* @param route - provider 路由。
* @returns 行 id 或 undefined。
*/
function presetOfRoute(route) {
	return route.startsWith(ROUTE_PREFIX) ? route.slice(4) : void 0;
}

//#endregion
//#region src/modelkit/runtime-models.ts
/** 一份内存账本，供运行时上报与目录适配器共用。 */
function runtimeModels() {
	const byPreset = /* @__PURE__ */ new Map();
	return {
		record: (presetId, models) => {
			byPreset.set(presetId, models.filter((model) => typeof model?.id === "string"));
		},
		modelsOf: (presetId) => byPreset.get(presetId)
	};
}

//#endregion
//#region src/modelkit/efforts.ts
/**
* 强度的显示名：只写强度本身，不重复模型名。
* @param effort - `[suffix]` 里的原始写法。
* @returns 只含强度本身的标签。
*/
function effortLabelOf(effort) {
	const known = {
		none: "None",
		off: "Off",
		minimal: "Minimal",
		low: "Low",
		medium: "Medium",
		high: "High",
		xhigh: "xHigh",
		max: "Max",
		ultra: "Ultra"
	};
	const normalized = effort.trim().toLowerCase();
	const label = known[normalized];
	if (label !== void 0) return label;
	return normalized === "" ? effort : `${normalized.slice(0, 1).toUpperCase()}${normalized.slice(1)}`;
}
/**
* 把模型 id 拆成 base 与强度后缀。
*
* 有些 agent 按强度一个模型发一条 `base[effort]`；另一些只发裸 id。带后缀的拆出
* base 与 effort，裸 id 返回 undefined，调用方据此并条而不必假设固定的强度词表。
*/
function splitEffort(id) {
	const open = id.lastIndexOf("[");
	if (open === -1 || !id.endsWith("]")) return void 0;
	const base = id.slice(0, open);
	const effort = id.slice(open + 1, -1);
	if (base === "" || effort === "" || effort.includes("]") || effort.includes("[")) return void 0;
	return {
		base,
		effort
	};
}
/** 从带 ` (effort)` 后缀的显示名里剥出 base 模型的标签。 */
function baseName(name$1, effort) {
	const suffix = `(${effort})`;
	return name$1.endsWith(suffix) ? name$1.slice(0, -suffix.length).trim() : name$1;
}
/**
* 把同 base 的模型并成一条，收进各自的强度。
* @param models - 一行 agent 提供的模型，可能带 `[effort]` 后缀。
* @returns 每个 base 一条，首次出现的顺序；裸 id 按显示名并条。
*/
function collapseEffortModels(models) {
	const order = [];
	const byBase = /* @__PURE__ */ new Map();
	for (const model of models) {
		const split = splitEffort(model.id);
		if (split === void 0) {
			const existing$1 = byBase.get(model.name);
			if (existing$1 === void 0) {
				order.push(model.name);
				byBase.set(model.name, {
					wireId: model.id,
					displayName: model.name,
					count: 1,
					...model.description === void 0 ? {} : { description: model.description },
					...model.contextWindow === void 0 ? {} : { contextWindow: model.contextWindow },
					efforts: [...model.efforts ?? []]
				});
			} else {
				existing$1.count += 1;
				if (existing$1.description === void 0 && model.description !== void 0) existing$1.description = model.description;
				if (existing$1.contextWindow === void 0 && model.contextWindow !== void 0) existing$1.contextWindow = model.contextWindow;
			}
			continue;
		}
		const existing = byBase.get(split.base);
		if (existing === void 0) {
			order.push(split.base);
			byBase.set(split.base, {
				displayName: baseName(model.name, split.effort),
				...model.description === void 0 ? {} : { description: model.description },
				...model.contextWindow === void 0 ? {} : { contextWindow: model.contextWindow },
				count: 1,
				efforts: [split.effort]
			});
			continue;
		}
		existing.count += 1;
		if (existing.description === void 0 && model.description !== void 0) existing.description = model.description;
		if (existing.contextWindow === void 0 && model.contextWindow !== void 0) existing.contextWindow = model.contextWindow;
		if (!existing.efforts.includes(split.effort)) existing.efforts.push(split.effort);
	}
	return order.map((base) => {
		const entry = byBase.get(base);
		return {
			baseId: entry.wireId ?? base,
			displayName: entry.displayName,
			...entry.description === void 0 ? {} : { description: entry.description },
			...entry.contextWindow === void 0 ? {} : { contextWindow: entry.contextWindow },
			efforts: entry.efforts.length === 0 ? void 0 : entry.efforts
		};
	});
}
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
function collapsedToCatalog(provider, model, declaredEfforts) {
	const source = model.efforts !== void 0 ? model.efforts.map((id) => ({
		id,
		name: effortLabelOf(id)
	})) : declaredEfforts?.map((effort) => ({
		id: effort.id,
		name: effort.name ?? effortLabelOf(effort.id)
	}));
	const efforts = source === void 0 || source.length === 0 ? void 0 : source;
	return {
		provider,
		id: model.baseId,
		name: model.displayName,
		...model.description === void 0 ? {} : { description: model.description },
		...efforts === void 0 ? {} : { reasoning: { efforts } },
		...model.contextWindow === void 0 ? {} : { context: { contextWindow: model.contextWindow } }
	};
}

//#endregion
//#region src/modelkit/selection.ts
/**
* 勾选结果文件的位置。
* @param scope - 上游的名字（`workbuddy`、`codex`…）。
* @param env - 环境变量。
* @returns 路径。
*/
function selectionFilePath(scope, env = process.env) {
	return join(env["DSH_HOME"] !== void 0 && env["DSH_HOME"] !== "" ? env["DSH_HOME"] : join(homedir(), ".dsh"), scope, "selection.json");
}
/**
* 读出勾选结果。
* @param scope - 上游的名字。
* @param file - 文件；缺省用默认位置。
* @returns 勾了的模型 id；没勾过（没有这个文件）是 `undefined`。
*/
async function readSelection(scope, file) {
	const path = file ?? selectionFilePath(scope);
	let text;
	try {
		text = await readFile(path, "utf8");
	} catch {
		return;
	}
	try {
		const parsed = JSON.parse(text);
		if (!isRecord(parsed)) return void 0;
		const ids = parsed["ids"];
		if (!Array.isArray(ids)) return void 0;
		return ids.filter((id) => typeof id === "string" && id !== "");
	} catch {
		return;
	}
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

//#endregion
//#region src/modelkit/model-row-adapter.ts
/**
* 造一个模型行适配器。
* @param options - 见 {@link ModelRowAdapterOptions}。
* @returns 宿主运行时消费的适配器。
*/
function modelRowAdapter(options) {
	const deps = options;
	const modelsFor = (presetId) => deps.runtimeModelsOf?.(presetId) ?? deps.declaredModels;
	const adapter = {
		providerInfo: (provider) => ({
			id: provider,
			name: deps.displayName
		}),
		listModels: async (provider) => {
			const presetId = presetOfRoute(provider);
			if (presetId === void 0) return [];
			await deps.ensureModels?.(presetId);
			const models = modelsFor(presetId);
			const declaredEfforts = deps.efforts;
			if (deps.collapseEfforts === false) return models.map((model) => collapsedToCatalog(provider, {
				baseId: model.id,
				displayName: model.name,
				...model.description === void 0 ? {} : { description: model.description },
				efforts: void 0,
				...model.contextWindow === void 0 ? {} : { contextWindow: model.contextWindow }
			}, declaredEfforts));
			return collapseEffortModels(models).map((model) => collapsedToCatalog(provider, model, declaredEfforts));
		},
		resolveModel: async (provider, model) => {
			if (presetOfRoute(provider) === void 0) return {
				provider,
				id: model,
				name: model
			};
			return (await adapter.listModels(provider)).find((candidate) => candidate.id === model) ?? {
				provider,
				id: model,
				name: model
			};
		},
		prepareCall: async (provider, model) => ({
			model: await adapter.resolveModel(provider, model),
			stream: (options$1) => adapter.stream(options$1)
		}),
		stream: function stream(options$1) {
			return (async function* modelRequest() {
				const presetId = presetOfRoute(options$1.provider);
				if (presetId === void 0) throw new Error(`model-kit: ${options$1.provider}/${options$1.model} 不是模型行路由，无法自行流式`);
				if (deps.modelStream === void 0) throw new Error(`model-kit: ${options$1.provider}/${options$1.model} 没有配 modelStream，模型行无法应答`);
				const direct = deps.modelStream(presetId, options$1);
				if (direct === void 0) throw new Error(`model-kit: ${options$1.provider}/${options$1.model} 的 modelStream 未应答这次请求`);
				yield* direct;
			})();
		},
		providerRetryPolicy: () => void 0,
		imageRequestPricing: () => void 0,
		imageRequestTarget: (_provider, _model, image) => ({
			width: image.width,
			height: image.height,
			maxBytes: image.bytes
		})
	};
	return adapter;
}

//#endregion
//#region src/grok/auth.ts
/**
* 从 access token JWT 的 exp 推导过期时间（不验签、不打印 token）。
* 不是合法 JWT 时返回 undefined。
*/
function expiryFromJwt(token) {
	const parts = token.split(".");
	if (parts.length < 2) return void 0;
	try {
		const payload = parts[1];
		const b64 = payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "=");
		const json = Buffer.from(b64, "base64").toString("utf8");
		const obj = JSON.parse(json);
		return typeof obj.exp === "number" ? obj.exp * 1e3 : void 0;
	} catch {
		return;
	}
}
/** 解析某个 bucket 的过期时间：优先 expires_at，缺失时回退 JWT exp。 */
function bucketExpiry(data) {
	if (data.expires_at) {
		const t = new Date(data.expires_at).getTime();
		if (Number.isFinite(t)) return t;
	}
	if (data.key) return expiryFromJwt(data.key);
}
/**
* 凭据所在目录：显式参数 > GROK_HOME 环境变量 > 用户主目录。
*
* GROK_HOME 是给测试和工具用的隔离开关——没有它，跑一次测试就可能把假 token
* 写进用户真实的 ~/.grok/auth.json，把正在用的登录态顶掉。
*/
function resolveHome(explicit) {
	return explicit ?? process.env.GROK_HOME ?? homedir();
}
/**
* 从 ~/.grok/auth.json 读取 Grok凭据。
* 多 bucket 时选 expires_at 最晚的有效 bucket（无 expires_at 的排最后）。
* expires_at 缺失时尝试从 access token JWT 的 exp 推导。
* @param options - 可选配置，如自定义 home 目录
* @returns 凭据对象，如果文件缺失或格式错误返回 undefined
*/
async function loadCredential(options) {
	const authPath = join(resolveHome(options?.home), ".grok", "auth.json");
	let raw;
	try {
		raw = await readFile(authPath, "utf8");
	} catch {
		return;
	}
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return;
	}
	let bestKey;
	let best;
	let bestExpiry = -Infinity;
	for (const [bucketKey, data] of Object.entries(parsed)) {
		if (!data?.key) continue;
		const expiry = bucketExpiry(data);
		if (expiry === void 0) {
			if (best === void 0 || bestExpiry === -Infinity) {
				if (best === void 0) {
					bestKey = bucketKey;
					best = {
						key: data.key,
						refreshToken: data.refresh_token,
						expiresAt: void 0,
						oidcIssuer: data.oidc_issuer,
						oidcClientId: data.oidc_client_id
					};
					bestExpiry = -Infinity;
				}
			}
			continue;
		}
		if (expiry > bestExpiry) {
			bestExpiry = expiry;
			bestKey = bucketKey;
			best = {
				key: data.key,
				refreshToken: data.refresh_token,
				expiresAt: expiry,
				oidcIssuer: data.oidc_issuer,
				oidcClientId: data.oidc_client_id
			};
		}
	}
	if (!best || bestKey === void 0) return void 0;
	return {
		accessToken: best.key,
		refreshToken: best.refreshToken,
		expiresAt: best.expiresAt,
		oidcIssuer: best.oidcIssuer,
		oidcClientId: best.oidcClientId,
		authKey: bestKey
	};
}
/**
* 通过 OIDC refresh_token 刷新 Grok token。
* @param credential - 当前凭据
* @param options - 可选配置
* @returns 新的凭据对象
*/
async function refreshCredential(credential, options) {
	if (!credential.refreshToken || !credential.oidcIssuer || !credential.oidcClientId) throw new Error("Grok 登录已过期，请重新登录");
	const res = await (options?.fetchImpl ?? fetch)(`${credential.oidcIssuer}/oauth2/token`, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			client_id: credential.oidcClientId,
			grant_type: "refresh_token",
			refresh_token: credential.refreshToken
		}).toString()
	});
	if (!res.ok) throw new Error(`Grok token 刷新失败 (${res.status})`);
	const data = await res.json();
	const newCred = {
		accessToken: data.access_token,
		refreshToken: data.refresh_token ?? credential.refreshToken,
		expiresAt: data.expires_in ? Date.now() + data.expires_in * 1e3 : void 0,
		oidcIssuer: credential.oidcIssuer,
		oidcClientId: credential.oidcClientId,
		authKey: credential.authKey
	};
	const home = resolveHome(options?.home);
	const authPath = join(home, ".grok", "auth.json");
	let raw;
	try {
		raw = await readFile(authPath, "utf8");
	} catch {
		raw = "{}";
	}
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		parsed = {};
	}
	const targetKey = credential.authKey ?? Object.keys(parsed)[0] ?? "default";
	parsed[targetKey] = {
		...parsed[targetKey],
		key: newCred.accessToken,
		refresh_token: newCred.refreshToken,
		expires_at: newCred.expiresAt ? new Date(newCred.expiresAt).toISOString() : void 0,
		oidc_issuer: newCred.oidcIssuer,
		oidc_client_id: newCred.oidcClientId
	};
	await mkdir(join(home, ".grok"), {
		recursive: true,
		mode: 448
	});
	await writeFile(authPath, JSON.stringify(parsed, null, 2), { mode: 384 });
	await chmod(authPath, 384);
	return newCred;
}

//#endregion
//#region src/grok/endpoints.ts
/**
* Grok 端点定义与请求头构造。
*
* 端点：POST https://cli-chat-proxy.grok.com/v1/responses
* 协议：OpenAI Responses API（SSE 流式）
* 鉴权：Bearer token from ~/.grok/auth.json
*/
/** Grok API 端点 URL。 */
const GROK_RESPONSES_URL = "https://cli-chat-proxy.grok.com/v1/responses";
/** Grok CLI 版本号，需在请求头中携带。 */
const GROK_CLIENT_VERSION = "1.0.92";
/**
* 构造 Grok API 请求头。
* @param token - Bearer token from auth.json
* @returns 完整的请求头对象
*/
function buildHeaders(token) {
	return {
		"Authorization": `Bearer ${token}`,
		"Content-Type": "application/json",
		"Accept": "text/event-stream",
		"x-grok-client-version": GROK_CLIENT_VERSION,
		"x-grok-client-mode": "agent"
	};
}

//#endregion
//#region src/grok/request.ts
/**
* 把 DSH ModelTurnRequest 转成 Grok /responses 请求体。
*
* 映射规则：
* - system prompt → instructions
* - messages → input（OpenAI Responses 格式）
* - tools → tools（function calling）
* - reasoning effort → reasoning: { effort }
*/
function buildResponsesBody(input) {
	const body = {
		model: input.model,
		stream: true,
		store: false,
		input: input.messages.filter((m) => m.role !== "system").map((m) => {
			if (m.role === "tool") {
				const raw = m;
				const toolCallId = raw["toolCallId"] ?? raw["tool_call_id"];
				const output = typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((p) => {
					if (typeof p === "string") return p;
					if (typeof p === "object" && p !== null) {
						const pp = p;
						if (typeof pp["text"] === "string") return pp["text"];
					}
					return "";
				}).join("") : String(m.content ?? "");
				return [{
					type: "function_call_output",
					call_id: typeof toolCallId === "string" ? toolCallId : "",
					output
				}];
			}
			if (m.role === "assistant" && Array.isArray(m.content) && m.content.some((p) => p?.type === "tool-call")) return m.content.flatMap((part) => {
				if (part?.type === "tool-call") return [{
					type: "function_call",
					call_id: part.id,
					name: part.name,
					arguments: part.arguments
				}];
				if (part?.type === "text") return [{
					type: "message",
					role: "assistant",
					content: [{
						type: "output_text",
						text: part.text
					}]
				}];
				return [];
			});
			let text;
			if (typeof m.content === "string") text = m.content;
			else if (Array.isArray(m.content)) text = m.content.map((part) => {
				if (typeof part === "string") return part;
				if (typeof part === "object" && part !== null) {
					const p = part;
					const textVal = p["text"];
					if (typeof textVal === "string") return textVal;
					if (Array.isArray(textVal)) return textVal.map((t) => typeof t === "string" ? t : "").join("");
					if (Array.isArray(p["content"])) return p["content"].map((c) => {
						if (typeof c === "string") return c;
						if (typeof c === "object" && c !== null) return String(c["text"] ?? "");
						return "";
					}).join("");
				}
				return "";
			}).join("");
			else text = String(m.content ?? "");
			return [{
				type: "message",
				role: m.role,
				content: [{
					type: m.role === "assistant" ? "output_text" : "input_text",
					text
				}]
			}];
		}).flat()
	};
	if (input.system !== void 0) body.instructions = input.system;
	if (input.reasoningEffort !== void 0) body.reasoning = { effort: input.reasoningEffort };
	if (input.tools !== void 0 && input.tools.length > 0) body.tools = input.tools.filter((t) => t != null).map((t) => {
		const params = normalizeSchema(t.parameters, t.name);
		return {
			type: "function",
			name: t.name,
			description: t.description,
			parameters: params,
			strict: false
		};
	});
	if (input.maxTokens !== void 0) body.max_output_tokens = input.maxTokens;
	return body;
}
/**
* 规范化 JSON Schema 以满足 OpenAI Responses API 要求。
*/
function normalizeSchema(schema, toolName) {
	if (schema === void 0 || schema === null) return {
		type: "object",
		properties: {}
	};
	const keyword = [
		"oneOf",
		"anyOf",
		"allOf",
		"enum",
		"const",
		"not"
	].find((key) => Object.hasOwn(schema, key));
	if (keyword !== void 0 || schema.type !== void 0 && schema.type !== "object") throw Object.assign(/* @__PURE__ */ new Error(`Grok tool "${toolName}" requires an object parameter schema without top-level ${keyword ?? `type ${JSON.stringify(schema.type)}`}`), { code: "unsupported-tool-schema" });
	const properties = { ...schema.properties };
	if (Array.isArray(schema.required)) {
		for (const key of schema.required) if (typeof key === "string" && !Object.hasOwn(properties, key)) Object.defineProperty(properties, key, {
			value: {},
			enumerable: true,
			configurable: true,
			writable: true
		});
	}
	return {
		...schema,
		type: "object",
		properties
	};
}

//#endregion
//#region src/grok/stream.ts
/**
* 解析 Grok /responses SSE 流。
*
* 读取 `data:` 行，解析 JSON，yield ResponsesEvent 对象。
* 缓冲 function_call_arguments，在 response.output_item.done 时 emit tool_call 事件。
*/
/** 流解析错误。 */
var GrokStreamError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "GrokStreamError";
	}
};
/**
* 解析 Grok /responses SSE 流。
* @param source - 异步可迭代源（字符串或 Uint8Array）
* @yields ResponsesEvent 对象
* @throws GrokStreamError 如果流在没有完成帧的情况下结束
*/
async function* parseResponsesStream(source) {
	let buffer = "";
	let sawFinish = false;
	const toolArgs = /* @__PURE__ */ new Map();
	const decoder = new TextDecoder();
	for await (const chunk of source) {
		const text = typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
		buffer += text;
		const lines = buffer.split("\n");
		buffer = lines.pop() ?? "";
		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed.startsWith("data:")) continue;
			const payload = trimmed.slice(5).trim();
			if (!payload) continue;
			let parsed;
			try {
				parsed = JSON.parse(payload);
			} catch {
				continue;
			}
			const type = parsed.type;
			if (type === "response.output_text.delta") yield {
				type: "text",
				text: parsed.delta
			};
			else if (type === "response.reasoning_summary_text.delta") yield {
				type: "reasoning",
				text: parsed.delta
			};
			else if (type === "response.reasoning_text.delta") yield {
				type: "reasoning",
				text: parsed.delta
			};
			else if (type === "response.function_call_arguments.delta") {
				const itemId = parsed.item_id;
				const entry = toolArgs.get(itemId) ?? {
					id: itemId,
					name: "",
					args: ""
				};
				entry.args += parsed.delta;
				toolArgs.set(itemId, entry);
			} else if (type === "response.output_item.done") {
				const item = parsed.item;
				if (item?.type === "function_call") {
					const itemId = item.item_id ?? item.id ?? "";
					const name$1 = item.name ?? "";
					const buffered = toolArgs.get(itemId);
					const args = item.arguments ?? buffered?.args ?? "";
					yield {
						type: "tool_call",
						id: item.call_id ?? itemId,
						name: name$1,
						arguments: args
					};
					toolArgs.delete(itemId);
				}
			} else if (type === "response.completed") {
				sawFinish = true;
				const status = parsed.response?.status ?? "completed";
				yield {
					type: "finish",
					reason: status === "completed" ? "stop" : status
				};
				return;
			} else if (type === "error") {
				const error = parsed.error;
				yield {
					type: "error",
					code: error?.code ?? parsed.code ?? "unknown",
					message: error?.message ?? parsed.message ?? "未知错误"
				};
				sawFinish = true;
				return;
			} else if (type === "response.failed") {
				const error = parsed.error;
				yield {
					type: "error",
					code: error?.code ?? "response_failed",
					message: error?.message ?? "响应失败"
				};
				sawFinish = true;
				return;
			}
		}
	}
	if (!sawFinish) throw new GrokStreamError("Grok 流式响应中断：没有收到结束帧");
}

//#endregion
//#region src/grok/catalog.ts
/**
* 加载 Grok 模型清单。
* 从 ~/.grok/grok-models-cache.json 读取，失败时返回 BUILTIN_MODELS。
*/
async function loadCatalog(options) {
	const cachePath = join(options?.home ?? homedir(), ".grok", "grok-models-cache.json");
	let raw;
	try {
		raw = await readFile(cachePath, "utf8");
	} catch {
		return BUILTIN_MODELS;
	}
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return BUILTIN_MODELS;
	}
	if (!Array.isArray(parsed.models) || parsed.models.length === 0) return BUILTIN_MODELS;
	return parsed.models;
}
/**
* 静态兜底模型列表（2026-11-25 实测）。
* 用于 grok-models-cache.json 不可用时。
*/
const BUILTIN_MODELS = [
	{
		id: "grok-4.7",
		name: "Grok 4.7",
		description: "最新旗舰 · 256k 上下文",
		contextWindow: 256e3,
		efforts: [
			"xhigh",
			"high",
			"medium",
			"low"
		]
	},
	{
		id: "grok-4.7-build-fast",
		name: "Grok 4.7 Fast",
		description: "快速变体 · 2x 价格",
		contextWindow: 256e3,
		efforts: [
			"xhigh",
			"high",
			"medium",
			"low"
		]
	},
	{
		id: "grok-4.6",
		name: "Grok 4.6",
		contextWindow: 256e3,
		efforts: [
			"xhigh",
			"high",
			"medium",
			"low"
		]
	},
	{
		id: "grok-4.5",
		name: "Grok 4.5",
		contextWindow: 256e3,
		efforts: [
			"high",
			"medium",
			"low"
		]
	}
];

//#endregion
//#region src/grok/selection.ts
/** 勾选结果的作用域。 */
const GROK_SELECTION_SCOPE = "grok";
/** 当前生效的勾选。 */
let current;
/** 设置当前勾选。 */
function setCurrentSelection(ids) {
	current = ids === void 0 ? void 0 : [...ids];
}
/** 从磁盘加载勾选到内存快照。 */
async function loadSelection() {
	const stored = await readSelection(GROK_SELECTION_SCOPE).catch(() => void 0);
	setCurrentSelection(stored);
	return stored;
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
function applySelection(models, selection = current) {
	if (selection === void 0) return models;
	if (selection.length === 0) return [];
	const wanted = new Set(selection);
	return models.filter((model) => wanted.has(model.id));
}

//#endregion
//#region src/grok/grok-model.ts
/** 把整份目录按勾选过滤后交给发布口（运行时账本）。 */
function publishFiltered(reported) {
	return applySelection(reported);
}
/**
* 清单发布口（写进运行时账本的回调）。设置里改完勾选/关了总开关后，由路由触发
* `refreshGrokModels()` 重读目录并按新勾选重新发布——改动当场刷到选择器里。
*/
const publishers = /* @__PURE__ */ new Set();
/** 登记一个清单发布口（entry 调它把运行时账本接进来）。返回取消登记的回调。 */
function registerGrokModelsPublisher(publish) {
	publishers.add(publish);
	return () => {
		publishers.delete(publish);
	};
}
/**
* 重新加载模型清单并按勾选过滤、发布到运行时账本。
*
* 发布的是用户勾过的那几个：设置里勾了什么、关了「在模型选择器里显示 Grok」
* （落显式空名单）整组就从选择器消失。没有登记发布口时只刷新内存，不发布。
*/
async function refreshGrokModels() {
	const filtered = publishFiltered((await loadCatalog()).map((m) => ({
		id: m.id,
		name: m.name,
		...m.description === void 0 ? {} : { description: m.description },
		...m.contextWindow === void 0 ? {} : { contextWindow: m.contextWindow },
		...m.efforts === void 0 ? {} : { efforts: m.efforts }
	})));
	for (const publish of publishers) publish(filtered);
}
/**
* 造一个模型流函数。
* @param presets - 预设配置
* @param options - 运行时清单回调
* @returns 模型流函数
*/
function grokModelStream(presets, options) {
	return (presetId, request) => {
		if (options?.onRuntimeModels !== void 0) loadCatalog().then((models) => {
			const reported = models.map((m) => ({
				id: m.id,
				name: m.name,
				...m.description === void 0 ? {} : { description: m.description },
				...m.contextWindow === void 0 ? {} : { contextWindow: m.contextWindow },
				...m.efforts === void 0 ? {} : { efforts: m.efforts }
			}));
			options.onRuntimeModels(presetId, applySelection(reported));
		}).catch(() => {});
		return (async function* () {
			let credential = await loadCredential();
			if (credential === void 0) throw new Error("Grok 未登录，请先在 Grok CLI 中登录");
			if (credential.expiresAt !== void 0 && Date.now() >= credential.expiresAt - 5 * 6e4) try {
				credential = await refreshCredential(credential);
			} catch (err) {
				console.warn("[dsh-grok] token 刷新失败:", err instanceof Error ? err.message : String(err));
				throw new Error("Grok 登录已过期，请重新登录");
			}
			const body = buildResponsesBody({
				model: request.model,
				messages: request.messages ?? [],
				system: typeof request.system === "string" ? request.system : void 0,
				tools: request.tools,
				reasoningEffort: typeof request.reasoningEffort === "string" ? request.reasoningEffort : void 0,
				maxTokens: typeof request.maxTokens === "number" ? request.maxTokens : void 0
			});
			console.log("[dsh-grok] 发送请求到", GROK_RESPONSES_URL, "model:", request.model);
			let res;
			try {
				res = await fetch(GROK_RESPONSES_URL, {
					method: "POST",
					headers: buildHeaders(credential.accessToken),
					body: JSON.stringify(body),
					signal: request.signal
				});
			} catch (err) {
				console.error("[dsh-grok] fetch 失败:", err instanceof Error ? err.message : String(err));
				throw err;
			}
			if (res.status === 401) {
				try {
					credential = await refreshCredential(credential);
				} catch (err) {
					console.warn("[dsh-grok] 401 后 token 刷新失败:", err instanceof Error ? err.message : String(err));
					throw new Error("Grok 登录已过期，请重新登录");
				}
				res = await fetch(GROK_RESPONSES_URL, {
					method: "POST",
					headers: buildHeaders(credential.accessToken),
					body: JSON.stringify(body),
					signal: request.signal
				});
			}
			console.log("[dsh-grok] 响应状态:", res.status);
			if (!res.ok) {
				const text = await res.text().catch(() => "");
				throw new Error(`Grok API 错误 (${res.status}): ${text || res.statusText}`);
			}
			const source = res.body;
			let blockIndex = -1;
			let currentBlockType;
			try {
				for await (const event of parseResponsesStream(source)) if (event.type === "text") {
					if (currentBlockType !== "text") {
						blockIndex++;
						currentBlockType = "text";
						yield {
							type: "block-start",
							index: blockIndex,
							blockType: "text"
						};
					}
					yield {
						type: "text-delta",
						index: blockIndex,
						text: event.text
					};
				} else if (event.type === "reasoning") {
					if (currentBlockType !== "reasoning") {
						blockIndex++;
						currentBlockType = "reasoning";
						yield {
							type: "block-start",
							index: blockIndex,
							blockType: "reasoning"
						};
					}
					yield {
						type: "reasoning-delta",
						index: blockIndex,
						text: event.text
					};
				} else if (event.type === "tool_call") {
					blockIndex++;
					currentBlockType = "tool-call";
					yield {
						type: "block-start",
						index: blockIndex,
						blockType: "tool-call"
					};
					yield {
						type: "tool-call-delta",
						index: blockIndex,
						id: event.id,
						name: event.name,
						argumentsDelta: event.arguments
					};
					yield {
						type: "block-end",
						index: blockIndex,
						block: {
							type: "tool-call",
							id: event.id,
							name: event.name,
							arguments: event.arguments
						}
					};
					currentBlockType = void 0;
				} else if (event.type === "finish") {
					yield {
						type: "finish",
						reason: { kind: event.reason }
					};
					return;
				} else if (event.type === "error") throw new Error(`Grok 流错误: ${event.message}`);
			} catch (err) {
				if (err instanceof GrokStreamError) throw err;
				throw new Error(`Grok 流解析失败: ${err instanceof Error ? err.message : String(err)}`);
			}
		})();
	};
}

//#endregion
//#region src/entry.ts
const name = "@goodjin2/dsh-grok";
const inject = ["llm"];
/** 一个模型在目录/选择器里怎么显示。 */
const Model = Schema.object({
	id: Schema.string().required(),
	name: Schema.string().required(),
	description: Schema.string(),
	contextWindow: Schema.number()
});
/** 一档推理强度。 */
const Effort = Schema.object({
	id: Schema.string().required(),
	name: Schema.string()
});
const Config = Schema.object({
	presetId: Schema.string().required(),
	agent: Schema.string().required(),
	models: Schema.array(Model),
	collapseEfforts: Schema.boolean(),
	hideFromRoster: Schema.boolean(),
	efforts: Schema.array(Effort)
});
/**
* 把 Grok 这一行接进宿主的模型目录。
*/
function apply(ctx, config) {
	const presets = { presets: { [config.presetId]: {
		agent: config.agent,
		...config.models === void 0 ? {} : { models: config.models }
	} } };
	const ledger = runtimeModels();
	const onRuntimeModels = (presetId, models) => {
		ledger.record(presetId, models);
	};
	registerGrokModelsPublisher((models) => {
		ledger.record(config.presetId, models);
	});
	loadSelection().then(() => refreshGrokModels()).catch(() => {});
	const adapter = modelRowAdapter({
		presetId: config.presetId,
		displayName: "Grok (Direct)",
		declaredModels: config.models ?? [],
		runtimeModelsOf: (presetId) => ledger.modelsOf(presetId),
		modelStream: grokModelStream(presets, { onRuntimeModels }),
		collapseEfforts: config.collapseEfforts,
		efforts: config.efforts
	});
	const registry = registryOf(ctx);
	if (registry === void 0) {
		process.stderr.write(`[grok] no host model directory; the ${config.presetId} row is registered but invisible to the picker\n`);
		return;
	}
	registry.registerAdapter([providerRoute(config.presetId)], adapter);
}
function registryOf(ctx) {
	if (typeof ctx !== "object" || ctx === null) return void 0;
	const getter = ctx;
	let llm;
	if (typeof getter.get === "function") try {
		llm = getter.get.call(ctx, "llm");
	} catch {
		return;
	}
	else try {
		llm = ctx.llm;
	} catch {
		return;
	}
	if (typeof llm !== "object" || llm === null) return void 0;
	return typeof llm.registerAdapter === "function" ? llm : void 0;
}

//#endregion
export { Config, apply, inject, name };
//# sourceMappingURL=entry.js.map