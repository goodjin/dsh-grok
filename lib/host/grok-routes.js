import "node:module";
import { chmod, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";

//#region rolldown:runtime
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function() {
	return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (all) => {
	let target = {};
	for (var name$1 in all) __defProp(target, name$1, {
		get: all[name$1],
		enumerable: true
	});
	return target;
};

//#endregion
//#region src/grok/auth.ts
var auth_exports = /* @__PURE__ */ __export({
	loadCredential: () => loadCredential,
	refreshCredential: () => refreshCredential
});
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
var init_auth = __esm({ "src/grok/auth.ts": (() => {}) });

//#endregion
//#region src/grok/catalog.ts
init_auth();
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
//#region src/grok/login.ts
/** OAuth client_id（与 Grok CLI 相同，来自 auth.json 的 oidc_client_id）。 */
const DEFAULT_CLIENT_ID = "b1a00492-073a-47ea-816f-4c329264a828";
/** OIDC issuer。 */
const DEFAULT_ISSUER = "https://auth.x.ai";
/** 设备码轮询间隔（毫秒）。默认按 device/code 响应的 interval，缺省 5s。 */
const DEFAULT_INTERVAL_MS = 5e3;
/** 设备码过期时间（毫秒），缺省按 device/code 响应的 expires_in，缺省 900s。 */
const DEFAULT_EXPIRES_MS = 9e5;
/** 当前活跃的设备码会话。 */
let activeSession;
/**
* 启动设备码登录。
*
* 向 device/code 申请一个设备码，返回给用户的验证 URL 和码；同时开始在后台
* 轮询 token 端点，拿到 token 后写入 ~/.grok/auth.json 并 resolve。
*
* @param options - 可覆盖 client_id / issuer / openUrl（测试用）。
* @returns 等待登录信息。
*/
async function startDeviceLogin(options) {
	if (activeSession !== void 0) throw new Error("已有登录流程进行中，请先在浏览器中完成授权");
	const clientId = options?.clientId ?? DEFAULT_CLIENT_ID;
	const issuer = (options?.issuer ?? DEFAULT_ISSUER).replace(/\/+$/, "");
	const deviceCodeUrl = `${issuer}/oauth2/device/code`;
	const startRes = await fetch(deviceCodeUrl, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			client_id: clientId,
			scope: "openid profile email offline_access grok-cli:access api:access"
		}).toString()
	});
	if (!startRes.ok) {
		const text = await startRes.text().catch(() => "");
		throw new Error(`申请设备码失败 (${startRes.status}): ${text || startRes.statusText}`);
	}
	const startData = await startRes.json();
	if (!startData.device_code || !startData.user_code || !startData.verification_uri) throw new Error("设备码响应缺少必要字段");
	const verificationUri = startData.verification_uri_complete ?? startData.verification_uri;
	const intervalMs = (startData.interval ?? 5) * 1e3 || DEFAULT_INTERVAL_MS;
	const expiresMs = (startData.expires_in ?? 900) * 1e3 || DEFAULT_EXPIRES_MS;
	let onDone;
	let onError;
	const waitUntilDone = new Promise((resolve, reject) => {
		onDone = resolve;
		onError = reject;
	});
	activeSession = {
		clientId,
		issuer,
		deviceCode: startData.device_code,
		intervalMs,
		expiresMs,
		resolve: (result) => {
			writeAuthJson(result).catch(() => {});
			onDone(result);
			activeSession = void 0;
		},
		reject: (err) => {
			onError(err);
			activeSession = void 0;
		}
	};
	const openFn = options?.openUrl ?? ((url) => {
		console.log(`[dsh-grok] 请在浏览器打开: ${url}`);
	});
	try {
		openFn(verificationUri);
	} catch {
		console.log(`[dsh-grok] 请在浏览器打开: ${verificationUri}`);
	}
	schedulePoll();
	return {
		verificationUri,
		userCode: startData.user_code,
		intervalMs,
		expiresMs,
		waitUntilDone
	};
}
/** 安排下一轮轮询。 */
function schedulePoll() {
	if (activeSession === void 0) return;
	activeSession.pollTimer = setTimeout(() => {
		poll();
	}, activeSession.intervalMs);
}
/** 轮询 token 端点。 */
async function poll() {
	if (activeSession === void 0) return;
	const session = activeSession;
	try {
		const res = await fetch(`${session.issuer}/oauth2/token`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "urn:ietf:params:oauth:grant-type:device_code",
				client_id: session.clientId,
				device_code: session.deviceCode
			}).toString()
		});
		const data = await res.json().catch(() => ({}));
		if (res.ok && data.access_token) {
			session.resolve({
				accessToken: data.access_token,
				refreshToken: data.refresh_token,
				expiresAt: data.expires_in ? Date.now() + data.expires_in * 1e3 : void 0,
				oidcIssuer: session.issuer,
				oidcClientId: session.clientId
			});
			return;
		}
		if (data.error === "slow_down") {
			session.intervalMs = (data.interval ?? session.intervalMs / 1e3 + 5) * 1e3;
			schedulePoll();
			return;
		}
		if (data.error === "authorization_pending") {
			schedulePoll();
			return;
		}
		session.reject(new Error(data.error_description ?? data.error ?? "登录失败"));
	} catch (err) {
		if (activeSession === session) schedulePoll();
	}
}
/**
* 写入凭据到 ~/.grok/auth.json。
* 保留已有的 client_id 等字段，只更新 token 相关字段。
*/
async function writeAuthJson(result, home) {
	const { readFile: readFile$1, writeFile: writeFile$1, mkdir: mkdir$1, chmod: chmod$1 } = await import("node:fs/promises");
	const { join: join$1 } = await import("node:path");
	const { homedir: homedir$1 } = await import("node:os");
	const base = home ?? homedir$1();
	const authPath = join$1(base, ".grok", "auth.json");
	await mkdir$1(join$1(base, ".grok"), {
		recursive: true,
		mode: 448
	});
	let existing = {};
	let clientId = "";
	try {
		const raw = await readFile$1(authPath, "utf8");
		existing = JSON.parse(raw);
		const firstKey = Object.keys(existing)[0];
		if (firstKey !== void 0 && typeof existing[firstKey] === "object" && existing[firstKey] !== null) clientId = firstKey;
	} catch {}
	if (clientId === "") clientId = "https://auth.x.ai::" + result.oidcClientId;
	const prev = existing[clientId] ?? {};
	prev.key = result.accessToken;
	if (result.refreshToken !== void 0) prev.refresh_token = result.refreshToken;
	if (result.expiresAt !== void 0) prev.expires_at = new Date(result.expiresAt).toISOString();
	prev.auth_mode = "oidc";
	prev.oidc_issuer = result.oidcIssuer;
	prev.oidc_client_id = result.oidcClientId;
	existing[clientId] = prev;
	await writeFile$1(authPath, JSON.stringify(existing, null, 2), { mode: 384 });
	await chmod$1(authPath, 384);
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
* 把勾选结果写下来。
* @param scope - 上游的名字。
* @param ids - 勾了的模型 id。
* @param file - 文件；缺省用默认位置。
*/
async function writeSelection(scope, ids, file) {
	const path = file ?? selectionFilePath(scope);
	await mkdir(dirname(path), {
		recursive: true,
		mode: 448
	});
	await chmod(dirname(path), 448).catch(() => {});
	await writeFile(path, JSON.stringify({ ids: [...ids] }), {
		encoding: "utf8",
		mode: 384
	});
	await chmod(path, 384).catch(() => {});
}
/**
* 清掉勾选结果（回到挂载行里声明的那份）。
* @param scope - 上游的名字。
* @param file - 文件；缺省用默认位置。
*/
async function clearSelection(scope, file) {
	await rm(file ?? selectionFilePath(scope), { force: true }).catch(() => {});
}

//#endregion
//#region src/grok/selection.ts
/** 勾选结果的作用域。 */
const GROK_SELECTION_SCOPE = "grok";
/** 当前生效的勾选。 */
let current;
/** 当前勾选（内存快照）。 */
function currentSelection() {
	return current;
}
/** 设置当前勾选。 */
function setCurrentSelection(ids) {
	current = ids === void 0 ? void 0 : [...ids];
}
/** 保存勾选到磁盘。 */
async function saveSelection(ids) {
	setCurrentSelection(ids);
	await writeSelection(GROK_SELECTION_SCOPE, ids ?? []).catch(() => {});
}
/** 清除勾选。 */
async function clearCurrentSelection() {
	setCurrentSelection(void 0);
	await clearSelection(GROK_SELECTION_SCOPE).catch(() => {});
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

//#endregion
//#region src/grok/quota.ts
/**
* Grok 额度：官方周额度用量接口（GET /v1/billing?format=credits）。
*
* 周额度快照由宿主路由按需拉取并缓存：胶囊每次轮询路由都会触发一次
* fetch，接口只在快照过期（STALE_AFTER_MS）时真正打上游，其余时候返回缓存。
* /v1/responses 的 x-ratelimit-* 响应头是速率限制，不是额度，不再作为额度来源。
*/
/** 官方周额度用量接口。 */
const GROK_WEEKLY_QUOTA_URL = "https://cli-chat-proxy.grok.com/v1/billing?format=credits";
/** 过期判定：快照比这个旧就视为陈旧（胶囊显示待刷新提示）。 */
const STALE_AFTER_MS = 15 * 6e4;
function isFiniteNumber$1(value) {
	return typeof value === "number" && Number.isFinite(value);
}
function isNonEmptyString(value) {
	return typeof value === "string" && value !== "";
}
/**
* 解析 format=credits 响应体为周额度快照。
* 缺关键字段（creditUsagePercent / currentPeriod.type / start / end）抛错——宁缺毋滥，
* 避免胶囊把残缺数据当官方数字显示。
*/
function parseWeeklyQuota(raw) {
	if (typeof raw !== "object" || raw === null) throw new Error("周额度响应不是 JSON 对象");
	const config = raw.config;
	if (typeof config !== "object" || config === null) throw new Error("周额度响应缺少 config");
	const period = config.currentPeriod;
	if (typeof period !== "object" || period === null) throw new Error("周额度响应缺少 config.currentPeriod");
	const percent = config.creditUsagePercent;
	if (!isFiniteNumber$1(percent)) throw new Error("周额度响应缺少 config.creditUsagePercent");
	if (percent < 0 || percent > 100) throw new Error(`周额度响应 config.creditUsagePercent 越界（应为 0-100，实际 ${percent}）`);
	if (!isNonEmptyString(period.type)) throw new Error("周额度响应缺少 config.currentPeriod.type");
	if (period.type !== "USAGE_PERIOD_TYPE_WEEKLY") throw new Error(`周额度响应周期类型非周（${period.type}），拒绝展示`);
	if (!isNonEmptyString(period.start)) throw new Error("周额度响应缺少 config.currentPeriod.start");
	if (!isNonEmptyString(period.end)) throw new Error("周额度响应缺少 config.currentPeriod.end");
	const snapshot$1 = {
		creditUsagePercent: percent,
		period: {
			type: period.type,
			start: period.start,
			end: period.end
		}
	};
	if (Array.isArray(config.productUsage)) snapshot$1.productUsage = config.productUsage.filter((item) => typeof item === "object" && item !== null);
	if (typeof config.isUnifiedBillingUser === "boolean") snapshot$1.isUnifiedBillingUser = config.isUnifiedBillingUser;
	const money = (value) => {
		if (typeof value !== "object" || value === null) return void 0;
		const val = value.val;
		if (!isFiniteNumber$1(val)) return void 0;
		const currency = value.currency;
		return isNonEmptyString(currency) ? {
			val,
			currency
		} : { val };
	};
	const onDemandUsed = money(config.onDemandUsed);
	if (onDemandUsed !== void 0) snapshot$1.onDemandUsed = onDemandUsed;
	const prepaidBalance = money(config.prepaidBalance);
	if (prepaidBalance !== void 0) snapshot$1.prepaidBalance = prepaidBalance;
	return snapshot$1;
}
/** 缓存快照。 */
let snapshot;
/** 最近一次成功拉取时间。 */
let updatedAt = -Infinity;
/** 最近一次尝试（无论成败）时间，用于退避避免失败时狂打上游。 */
let lastAttempt = -Infinity;
/** 最近一次尝试的错误信息，退避期间回给调用方。 */
let lastError;
const ATTEMPT_BACKOFF_MS = 6e4;
/** 快照是否陈旧。 */
function isStale(now = Date.now()) {
	return now - updatedAt > STALE_AFTER_MS;
}
/**
* 拉官方周额度用量并刷新缓存快照。带缓存与退避：胶囊 30s 轮询时只有快照过期
* 才真正打上游；上一次尝试太近时直接回缓存/错误，不打上游。由宿主路由调用。
*/
async function fetchWeeklyQuota(deps = {
	loadCredential: loadDefaultCredential,
	refreshCredential: refreshDefaultCredential,
	fetchImpl: fetch
}) {
	const now = Date.now();
	if (snapshot !== void 0 && now - updatedAt <= STALE_AFTER_MS) return {
		ok: true,
		snapshot,
		stale: isStale(now)
	};
	if (now - lastAttempt < ATTEMPT_BACKOFF_MS) {
		if (snapshot !== void 0) return {
			ok: true,
			snapshot,
			stale: true,
			...lastError === void 0 ? {} : { error: `周额度刷新失败：${lastError}` }
		};
		return {
			ok: false,
			stale: false,
			...lastError === void 0 ? {} : { error: `周额度读取失败：${lastError}` }
		};
	}
	lastAttempt = Date.now();
	try {
		const credential = await deps.loadCredential();
		if (credential === void 0) {
			lastError = "未登录或登录已过期，请先在 Grok 设置中登录";
			return {
				ok: false,
				stale: false,
				error: lastError
			};
		}
		let token = credential.accessToken;
		if (credential.expiresAt !== void 0 && Date.now() >= credential.expiresAt - 6e4) try {
			token = (await deps.refreshCredential(credential)).accessToken;
		} catch {
			lastError = "Grok 登录已过期，请重新登录";
			return {
				ok: false,
				stale: false,
				error: lastError
			};
		}
		const res = await deps.fetchImpl(GROK_WEEKLY_QUOTA_URL, {
			method: "GET",
			headers: {
				"Authorization": `Bearer ${token}`,
				"Accept": "application/json",
				"x-grok-client-version": "1.0.100",
				"x-grok-client-mode": "agent"
			}
		});
		if (!res.ok) throw new Error(`周额度接口返回 ${res.status}`);
		snapshot = parseWeeklyQuota(await res.json());
		updatedAt = Date.now();
		lastError = void 0;
		return {
			ok: true,
			snapshot,
			stale: false
		};
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		lastError = message;
		if (snapshot === void 0) return {
			ok: false,
			stale: false,
			error: `周额度读取失败：${message}`
		};
		return {
			ok: true,
			snapshot,
			stale: true,
			error: `周额度刷新失败：${message}`
		};
	}
}
async function loadDefaultCredential() {
	const { loadCredential: loadCredential$1 } = await Promise.resolve().then(() => (init_auth(), auth_exports));
	return loadCredential$1();
}
async function refreshDefaultCredential(credential) {
	const { refreshCredential: refreshCredential$1 } = await Promise.resolve().then(() => (init_auth(), auth_exports));
	return refreshCredential$1(credential);
}

//#endregion
//#region ../../../dsh-model-quota/lib/constants.js
/**
* 额度快照契约的常量。
*
* 这些值是**契约的一部分**：写方（各模型行插件）与读方（dsh-router）必须用同一份，
* 所以它们住在共享包里，而不是各仓各写一遍。
*/
/** 快照 schema 版本。读方遇到 != 1 的版本整份忽略（向后兼容靠它）。 */
const QUOTA_SCHEMA_VERSION = 1;
/** 额度快照目录名（在 DSH_HOME 之下）。删掉这个目录 = 整体回滚开关。 */
const QUOTA_DIR_NAME = "model-quota";
/** 快照状态四态。 */
const QUOTA_STATES = [
	"ok",
	"no-credentials",
	"no-data",
	"error"
];
/** 窗口类型枚举。`unknown` = 上游没给窗口语义。 */
const QUOTA_WINDOW_KINDS = [
	"five-hour",
	"weekly",
	"monthly",
	"rolling",
	"unknown"
];
/** 保温节奏：默认每 5 分钟刷一次额度快照。 */
const DEFAULT_QUOTA_REFRESH_MS = 5 * 6e4;
/** 首跑延迟：装载后 5 秒才第一次打上游，避免装载瞬间打爆上游。 */
const DEFAULT_QUOTA_INITIAL_DELAY_MS = 5e3;
/**
* 单拍取数的超时上限：默认 15 秒。
*
* 上游卡住时，这一拍不再傻等；超时 = 本拍不写盘、只告警、不影响后续拍。
*/
const DEFAULT_QUOTA_FETCH_TIMEOUT_MS = 15e3;
/** 文件名用的 slug 白名单：只允许小写字母、数字与连字符（防路径穿越）。 */
const QUOTA_SLUG_PATTERN = /^[a-z0-9-]{1,40}$/;

//#endregion
//#region ../../../dsh-model-quota/lib/paths.js
/** 判断 slug 是否合法（文件名白名单，防路径穿越）。 */
function isValidQuotaSlug(slug) {
	return typeof slug === "string" && QUOTA_SLUG_PATTERN.test(slug);
}
/**
* 解析 DSH_HOME：`DSH_HOME` 环境变量优先，否则 `~/.dsh`。
*
* @param env 环境变量来源，默认 `process.env`。
*/
function resolveDshHome(env = process.env) {
	const configured = env["DSH_HOME"];
	if (typeof configured === "string" && configured.trim() !== "") return configured;
	return join(homedir(), ".dsh");
}
/** 额度快照目录：`<home>/model-quota`。 */
function quotaDirectory(options = {}) {
	return join(options.home && options.home.trim() !== "" ? options.home : resolveDshHome(), QUOTA_DIR_NAME);
}
/**
* 额度快照文件：`<home>/model-quota/<slug>.json`。
*
* slug 必须匹配 `/^[a-z0-9-]{1,40}$/`，否则抛错（防路径穿越）。
*/
function quotaFilePath(options) {
	const { slug } = options;
	if (!isValidQuotaSlug(slug)) throw new TypeError(`非法的额度快照 slug：${JSON.stringify(slug)}（只允许 /^[a-z0-9-]{1,40}$/）`);
	return join(quotaDirectory(options), `${slug}.json`);
}

//#endregion
//#region ../../../dsh-model-quota/lib/scrub.js
/**
* 脱敏工具：契约不允许出现绝对路径。
*
* 契约的隐私边界（见 README）：快照与问题描述里只允许出现数额、时间戳、枚举与插件名；
* **禁止**绝对路径、token、账号、上游原始应答。
*
* 为什么要放在包里而不是让各家自己小心：`node:fs` 的错误 message **一定带绝对路径**
* （`ENOENT: no such file or directory, open '/Users/good/.dsh/model-quota/x.json'`），
* 只要有人把 `error.message` 直接拼进返回值，泄漏就发生了。
* 共享包是十家共用的契约，所以边界由包自己兜住。
*/
/**
* POSIX 绝对路径：一个 `/` 出现在「边界位置」（串首、空白、引号、括号、逗号、冒号之后），
* 且后面紧跟 ASCII 路径字符。
*
* 为什么要这么挑：
* - `open '/Users/good/x.json'` → `/` 在引号后 → 命中；
* - `acp:/Users/good/x` → `/` 在冒号后 → 命中；
* - `已用/总量` → `/` 前面是中文，**不在边界集合里** → 不命中（中文里用斜杠是正常表达）；
* - `vendor/model-x` → 相对路径，前面是字母 → 不命中；
* - `https://example.com/a` → `//` 后面不是 ASCII 路径字符 → 不命中（URL 不是本机路径）。
*/
const POSIX_ABSOLUTE_PATH = /(?:^|[\s'"`([{,;:])(\/[A-Za-z0-9._~-])/;
/** Windows 盘符路径：`C:\` / `c:/`。 */
const WINDOWS_DRIVE_PATH = /(?:^|[\s'"`([{,;:])([A-Za-z]:[\\/])/;
/** Windows UNC 路径：`\\server\share`。 */
const UNC_PATH = /(?:^|[\s'"`([{,;])(\\\\)/;
/**
* 文本里是否含有绝对路径。
*
* 判据（保守，避免误伤正常文本）：
* - POSIX 绝对路径：以 `/` 开头的路径段；
* - Windows 盘符路径：`C:\` / `C:/` 开头；
* - Windows UNC：`\\` 开头。
*/
function containsAbsolutePath(text) {
	if (typeof text !== "string" || text === "") return false;
	return POSIX_ABSOLUTE_PATH.test(text) || WINDOWS_DRIVE_PATH.test(text) || UNC_PATH.test(text);
}
/**
* 把一个错误压成**不含绝对路径**的短描述。
*
* 优先用错误码（`EACCES` / `ENOENT` …）：机器可读、稳定、不带路径。
* 没有错误码时用 message，但若 message 含绝对路径就退化成「未知错误」。
*/
function describeError(error) {
	const code = error?.code;
	if (typeof code === "string" && /^[A-Z][A-Z0-9_]*$/.test(code)) return code;
	const message = error instanceof Error ? error.message : String(error ?? "");
	if (containsAbsolutePath(message)) return "未知错误";
	return message.slice(0, 200);
}

//#endregion
//#region ../../../dsh-model-quota/lib/normalize.js
const STATES = new Set(QUOTA_STATES);
const WINDOW_KINDS = new Set(QUOTA_WINDOW_KINDS);
/** stateDetail 的长度上限（契约要求 ≤200 字符）。 */
const STATE_DETAIL_MAX = 200;
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isFiniteNumber(value) {
	return typeof value === "number" && Number.isFinite(value);
}
/** 归一化一个窗口；不合法返回 undefined。 */
function normalizeWindow(raw) {
	if (!isRecord(raw)) return void 0;
	const kind = raw["kind"];
	if (typeof kind !== "string" || !WINDOW_KINDS.has(kind)) return void 0;
	const quotaWindow = { kind };
	const fraction = raw["remainingFraction"];
	if (fraction !== void 0 && fraction !== null) {
		if (!isFiniteNumber(fraction) || fraction < 0 || fraction > 1) return void 0;
		quotaWindow.remainingFraction = fraction;
	}
	const resetAt = raw["resetAt"];
	if (resetAt !== void 0 && resetAt !== null) {
		if (!isFiniteNumber(resetAt)) return void 0;
		quotaWindow.resetAt = resetAt;
	}
	const unlimited = raw["unlimited"];
	if (unlimited !== void 0 && unlimited !== null) {
		if (typeof unlimited !== "boolean") return void 0;
		quotaWindow.unlimited = unlimited;
	}
	return quotaWindow;
}
/** 归一化一个分组；不合法返回 undefined。 */
function normalizeGroup(raw) {
	if (!isRecord(raw)) return void 0;
	const id = raw["id"];
	if (typeof id !== "string" || id === "") return void 0;
	if (containsAbsolutePath(id)) return void 0;
	const models = raw["models"];
	if (!Array.isArray(models) || models.some((item) => typeof item !== "string")) return void 0;
	if (models.some((item) => containsAbsolutePath(item))) return void 0;
	const windowsRaw = raw["windows"];
	if (!Array.isArray(windowsRaw)) return void 0;
	const windows = [];
	for (const item of windowsRaw) {
		const quotaWindow = normalizeWindow(item);
		if (!quotaWindow) return void 0;
		windows.push(quotaWindow);
	}
	return {
		id,
		models,
		windows
	};
}
/** 归一化 balance；未知单位 → 不参与判定（丢弃）。 */
function normalizeBalance(raw) {
	if (!isRecord(raw)) return void 0;
	const remaining = raw["remaining"];
	if (!isFiniteNumber(remaining)) return void 0;
	const unit = raw["unit"];
	if (unit !== void 0 && unit !== null && unit !== "credit") return void 0;
	return {
		remaining,
		unit: "credit"
	};
}
/** 有没有「可判量」：至少一个带 remainingFraction 的窗口，或 balance，或 usesRemaining。 */
function hasMeasurableAmount(snapshot$1) {
	if (snapshot$1.windows.some((quotaWindow) => quotaWindow.remainingFraction !== void 0)) return true;
	if (snapshot$1.balance !== void 0) return true;
	if (snapshot$1.usesRemaining !== void 0) return true;
	return false;
}
/**
* 把任意来源的数据归一化成 `QuotaSnapshot`；不合法返回 `undefined`。
*
* 规则：
* - `schemaVersion` 必须等于 1；
* - `provider` 必须是非空字符串；
* - `state` 必须是四态之一；
* - `remainingFraction` 必须有限且落在 [0,1]；
* - `state === 'ok'` 但没有任何可判量 → 归一成 `no-data`（“上游给了形状但没法算”
*   属于“读不到”，不是“零”）。
*/
function normalizeSnapshot(raw) {
	if (!isRecord(raw)) return void 0;
	if (raw["schemaVersion"] !== QUOTA_SCHEMA_VERSION) return void 0;
	const provider = raw["provider"];
	if (typeof provider !== "string" || provider === "") return void 0;
	if (containsAbsolutePath(provider)) return void 0;
	const state = raw["state"];
	if (typeof state !== "string" || !STATES.has(state)) return void 0;
	const snapshot$1 = {
		schemaVersion: QUOTA_SCHEMA_VERSION,
		provider,
		state,
		windows: [],
		groups: []
	};
	const source = raw["source"];
	if (typeof source === "string" && source !== "") {
		if (containsAbsolutePath(source)) return void 0;
		snapshot$1.source = source;
	}
	const stateDetail = raw["stateDetail"];
	if (typeof stateDetail === "string" && stateDetail !== "") {
		if (!containsAbsolutePath(stateDetail)) snapshot$1.stateDetail = stateDetail.slice(0, STATE_DETAIL_MAX);
	}
	const fetchedAt = raw["fetchedAt"];
	if (fetchedAt !== void 0 && fetchedAt !== null) {
		if (!isFiniteNumber(fetchedAt)) return void 0;
		snapshot$1.fetchedAt = fetchedAt;
	}
	const writtenAt = raw["writtenAt"];
	if (writtenAt !== void 0 && writtenAt !== null) {
		if (!isFiniteNumber(writtenAt)) return void 0;
		snapshot$1.writtenAt = writtenAt;
	}
	const windowsRaw = raw["windows"];
	if (windowsRaw !== void 0 && windowsRaw !== null) {
		if (!Array.isArray(windowsRaw)) return void 0;
		for (const item of windowsRaw) {
			const quotaWindow = normalizeWindow(item);
			if (!quotaWindow) return void 0;
			snapshot$1.windows.push(quotaWindow);
		}
	}
	const balanceRaw = raw["balance"];
	if (balanceRaw !== void 0 && balanceRaw !== null) {
		const balance = normalizeBalance(balanceRaw);
		if (balance) snapshot$1.balance = balance;
	}
	const usesRemaining = raw["usesRemaining"];
	if (usesRemaining !== void 0 && usesRemaining !== null) {
		if (!isFiniteNumber(usesRemaining) || usesRemaining < 0) return void 0;
		snapshot$1.usesRemaining = usesRemaining;
	}
	const groupsRaw = raw["groups"];
	if (groupsRaw !== void 0 && groupsRaw !== null) {
		if (!Array.isArray(groupsRaw)) return void 0;
		for (const item of groupsRaw) {
			const group = normalizeGroup(item);
			if (!group) return void 0;
			snapshot$1.groups.push(group);
		}
	}
	if (snapshot$1.state === "ok" && !hasMeasurableAmount(snapshot$1)) {
		snapshot$1.state = "no-data";
		snapshot$1.stateDetail = snapshot$1.stateDetail ?? "无可判量";
	}
	return snapshot$1;
}

//#endregion
//#region ../../../dsh-model-quota/lib/state.js
/**
* 快照状态的语义判定。
*
* 四态里，`no-credentials` 与 `ok` 是**稳定状态**，`no-data` 与 `error` 是**瞬时状态**：
* 后者多半是上游这一次没给出可用余量（打嗝、形状认不出、网络抽风），
* 拿它去覆盖磁盘上上一次的好快照，会把一份「还准」的数据换成一份「这次没测到」的数据。
*/
/** 是否是瞬时状态（这一拍没测到可用余量，不该覆盖上一次的好快照）。 */
function isTransientQuotaState(state) {
	return state === "no-data" || state === "error";
}

//#endregion
//#region ../../../dsh-model-quota/lib/write.js
/**
* 写一份额度快照。
*
* 流程：归一化 → 目录 `mkdir -p`（0700）→ 同目录临时文件（0600，`wx`）→ `rename`。
* 同目录 rename 在 POSIX 上是原子的：读方只会看到「旧的完整文件」或「新的完整文件」。
* 任何一步失败都清理临时文件并返回 `{ok:false}`，**不抛**。
*/
async function writeQuotaSnapshot(input) {
	const now = typeof input.now === "number" && Number.isFinite(input.now) ? input.now : Date.now();
	if (!isValidQuotaSlug(input.slug)) return {
		ok: false,
		error: "非法的额度快照 slug（只允许 /^[a-z0-9-]{1,40}$/）"
	};
	const normalized = normalizeSnapshot({
		schemaVersion: QUOTA_SCHEMA_VERSION,
		provider: input.provider,
		source: input.source,
		state: input.state,
		stateDetail: input.stateDetail,
		fetchedAt: input.fetchedAt ?? now,
		writtenAt: now,
		windows: input.windows,
		balance: input.balance,
		usesRemaining: input.usesRemaining,
		groups: input.groups
	});
	if (!normalized) return {
		ok: false,
		error: "额度快照未通过契约校验（未落盘）"
	};
	let directory;
	let target;
	try {
		directory = quotaDirectory({ home: input.home });
		target = quotaFilePath({
			slug: input.slug,
			home: input.home
		});
	} catch (error) {
		return {
			ok: false,
			error: "额度快照路径非法"
		};
	}
	const temporary = join(directory, `.${input.slug}.json.${process.pid}.${randomUUID()}.tmp`);
	let payload;
	try {
		payload = `${JSON.stringify(normalized, null, 2)}\n`;
	} catch (error) {
		return {
			ok: false,
			error: `额度快照序列化失败（${describeError(error)}）`
		};
	}
	try {
		await mkdir(directory, {
			recursive: true,
			mode: 448
		});
		await writeFile(temporary, payload, {
			encoding: "utf8",
			mode: 384,
			flag: "wx"
		});
		await rename(temporary, target);
	} catch (error) {
		await rm(temporary, { force: true }).catch(() => {});
		return {
			ok: false,
			error: `额度快照写入失败（${describeError(error)}）`
		};
	}
	return {
		ok: true,
		path: target,
		snapshot: normalized
	};
}

//#endregion
//#region ../../../dsh-model-quota/lib/read.js
/**
* 读 `model-quota/` 目录下全部 `*.json` 快照。
*
* 文件名只决定「谁写的」，provider 认文件里的 `provider` 字段——
* 读方不维护「文件名 ↔ provider」映射，各家起名漂移不会变成读方的 bug。
*/
async function readQuotaSnapshots(options = {}) {
	const snapshots = /* @__PURE__ */ new Map();
	const problems = [];
	const directory = quotaDirectory({ home: options.home });
	let entries;
	try {
		entries = await readdir(directory);
	} catch {
		return {
			snapshots,
			problems
		};
	}
	for (const entry of entries.sort()) {
		if (!entry.endsWith(".json")) continue;
		if (entry.startsWith(".")) continue;
		if (!isValidQuotaSlug(basename(entry, ".json"))) continue;
		let text;
		try {
			text = await readFile(join(directory, entry), "utf8");
		} catch (error) {
			problems.push({
				file: entry,
				reason: "unreadable",
				detail: `读取失败（${describeError(error)}）`
			});
			continue;
		}
		let parsed;
		try {
			parsed = JSON.parse(text);
		} catch {
			problems.push({
				file: entry,
				reason: "invalid-json",
				detail: "JSON 解析失败"
			});
			continue;
		}
		const snapshot$1 = normalizeSnapshot(parsed);
		if (!snapshot$1) {
			problems.push({
				file: entry,
				reason: "invalid-schema",
				detail: "未通过契约校验"
			});
			continue;
		}
		snapshots.set(snapshot$1.provider, snapshot$1);
	}
	return {
		snapshots,
		problems
	};
}

//#endregion
//#region ../../../dsh-model-quota/lib/refresher.js
/** 取数超时的标记错误（内部用；与「上游自己抛的错」区分开）。 */
var QuotaFetchTimeoutError = class extends Error {
	constructor(timeoutMs) {
		super(`取数超时（${timeoutMs}ms）`);
		this.name = "QuotaFetchTimeoutError";
	}
};
/** 给一个 promise 加超时。超时后抛 `QuotaFetchTimeoutError`；原 promise 不受影响。 */
async function withTimeout(promise, timeoutMs) {
	let timer;
	try {
		return await Promise.race([promise, new Promise((_resolve, reject) => {
			timer = setTimeout(() => reject(new QuotaFetchTimeoutError(timeoutMs)), timeoutMs);
			timer.unref?.();
		})]);
	} finally {
		if (timer) {
			clearTimeout(timer);
			timer = void 0;
		}
	}
}
/**
* 起一个额度快照保温器。
*
* 返回的句柄必须 `dispose()`（通常挂在宿主的 `ctx.effect` 上）。
*/
function startQuotaSnapshotRefresher(options) {
	const everyMs = options.everyMs ?? DEFAULT_QUOTA_REFRESH_MS;
	const initialDelayMs = options.initialDelayMs ?? DEFAULT_QUOTA_INITIAL_DELAY_MS;
	const timeoutMs = options.fetchTimeoutMs ?? DEFAULT_QUOTA_FETCH_TIMEOUT_MS;
	const keepPreviousOnTransient = options.keepPreviousOnTransient ?? true;
	const warn = options.warn ?? ((message) => console.warn(message));
	const now = options.now ?? (() => Date.now());
	let disposed = false;
	let timer;
	/** 是否有取数请求还在路上（用于保证同一时刻最多一个在途取数）。 */
	let inFlight = false;
	const schedule = (delay) => {
		if (disposed) return;
		timer = setTimeout(() => {
			runOnce().finally(() => schedule(everyMs));
		}, delay);
		timer.unref?.();
	};
	const runOnce = async () => {
		if (disposed) return;
		if (inFlight) {
			warn(`[dsh-model-quota] 上一拍取数尚未结束，跳过本拍（${options.slug}）`);
			return;
		}
		inFlight = true;
		let raw;
		try {
			const pending = (async () => options.fetch())();
			pending.then(() => {
				inFlight = false;
			}, () => {
				inFlight = false;
			});
			raw = await withTimeout(pending, timeoutMs);
		} catch (error) {
			if (error instanceof QuotaFetchTimeoutError) warn(`[dsh-model-quota] 取数超时（${options.slug}，${timeoutMs}ms）：本拍不写盘`);
			else warn(`[dsh-model-quota] 取数失败（${options.slug}）：${describeError(error)}`);
			return;
		}
		if (disposed) return;
		let fields;
		try {
			fields = options.toSnapshot(raw);
		} catch (error) {
			warn(`[dsh-model-quota] 换算失败（${options.slug}）：${describeError(error)}`);
			return;
		}
		if (!fields) return;
		if (keepPreviousOnTransient && isTransientQuotaState(fields.state)) {
			warn(`[dsh-model-quota] 本拍状态为 ${fields.state}（${options.slug}）：保留磁盘上已有的快照，不覆盖`);
			return;
		}
		const result = await writeQuotaSnapshot({
			...fields,
			provider: fields.provider ?? options.provider,
			source: fields.source ?? options.source,
			slug: options.slug,
			home: options.home,
			now: now()
		});
		if (!result.ok) warn(`[dsh-model-quota] 写盘失败（${options.slug}）：${result.error}`);
	};
	schedule(initialDelayMs);
	return {
		dispose() {
			disposed = true;
			if (timer) {
				clearTimeout(timer);
				timer = void 0;
			}
		},
		runOnce
	};
}

//#endregion
//#region src/grok-quota-snapshot.ts
/** 这份快照在 `~/.dsh/model-quota/` 下的文件名（slug）。 */
const QUOTA_SLUG = "grok";
/** 共享包读方认的 provider 标记。 */
const QUOTA_PROVIDER = "acp:grok-global";
/** 写进快照的插件名，排障用。 */
const QUOTA_SOURCE = "dsh-grok";
/**
* 周额度「已用 %」→ 契约的周窗（剩余比例）。
* `period.end`（ISO 8601）→ `Date.parse()` 得 epoch 毫秒；解析不出则不带 resetAt。
*/
function weeklyWindow(snapshot$1) {
	const out = {
		kind: "weekly",
		remainingFraction: 1 - snapshot$1.creditUsagePercent / 100
	};
	const end = Date.parse(snapshot$1.period.end);
	if (Number.isFinite(end)) out.resetAt = end;
	return out;
}
function toQuotaSnapshot(raw) {
	if (raw === null || raw === void 0) return {
		provider: QUOTA_PROVIDER,
		source: QUOTA_SOURCE,
		state: "no-data"
	};
	if (raw.ok === true && raw.snapshot !== void 0) return {
		provider: QUOTA_PROVIDER,
		source: QUOTA_SOURCE,
		state: "ok",
		windows: [weeklyWindow(raw.snapshot)]
	};
	const error = raw.error;
	if (error === void 0) return {
		provider: QUOTA_PROVIDER,
		source: QUOTA_SOURCE,
		state: "no-data"
	};
	if (error.includes("未登录") || error.includes("登录已过期") || error.includes("重新登录")) return {
		provider: QUOTA_PROVIDER,
		source: QUOTA_SOURCE,
		state: "no-credentials"
	};
	if (error.includes("周额度响应缺少")) return {
		provider: QUOTA_PROVIDER,
		source: QUOTA_SOURCE,
		state: "no-data"
	};
	return {
		provider: QUOTA_PROVIDER,
		source: QUOTA_SOURCE,
		state: "error"
	};
}
/**
* 把一份快照写进共享包。`home` 缺省走 `DSH_HOME`（本机 profile）。
*
* 永不 reject：调用点都是 fire-and-forget，写失败只返回结果对象。
*
* 直写路径（本函数）按共享包「瞬时态不覆盖上一次的好快照」规则保护：
* 本次是 no-data / error 时，磁盘上已有的快照原样保留；磁盘本来没有快照
* 时仍如实写一份（读不到 ≠ 零）。ok / no-credentials 稳定态照写。
*/
async function writeGrokQuotaSnapshot(fields, options = {}) {
	if (fields.state !== void 0 && isTransientQuotaState(fields.state)) {
		const previous = await readPreviousQuotaSnapshot({
			home: options.home,
			slug: QUOTA_SLUG
		});
		if (previous !== void 0) return {
			ok: true,
			path: previous.path
		};
	}
	const result = await writeQuotaSnapshot({
		slug: QUOTA_SLUG,
		provider: fields.provider ?? QUOTA_PROVIDER,
		source: fields.source ?? QUOTA_SOURCE,
		state: fields.state,
		...fields.stateDetail === void 0 ? {} : { stateDetail: fields.stateDetail },
		...fields.fetchedAt === void 0 ? {} : { fetchedAt: fields.fetchedAt },
		...fields.windows === void 0 ? {} : { windows: fields.windows },
		...options.home === void 0 ? {} : { home: options.home },
		...options.now === void 0 ? {} : { now: options.now }
	});
	return result.ok ? {
		ok: true,
		path: result.path
	} : {
		ok: false,
		error: result.error
	};
}
/**
* 直写前先看磁盘上有没有上一份快照：有就照旧留着（它的时间戳与内容原样
* 不动，读方按时间戳判新鲜），没有才落到下面的写盘。
*/
async function readPreviousQuotaSnapshot(options) {
	try {
		const file = quotaFilePath({
			slug: options.slug,
			...options.home === void 0 ? {} : { home: options.home }
		});
		const { snapshots } = await readQuotaSnapshots({ ...options.home === void 0 ? {} : { home: options.home } });
		return snapshots.size > 0 ? { path: file } : void 0;
	} catch {
		return;
	}
}
/**
* 起 Grok 额度快照的 5 分钟保温器：装载时 5 秒后首跑，之后每 5 分钟一次。
*
* 取数复用本仓既有的 `fetchWeeklyQuota`（自带 15 分钟过期 + 60 秒退避）。
* 生命周期：返回的句柄必须挂在宿主的 `ctx.effect` 上，`dispose()` 时停拍。
*/
function startGrokQuotaRefresher(options = {}) {
	const fetchImpl = options.fetch ?? defaultGrokQuotaFetch;
	return startQuotaSnapshotRefresher({
		slug: QUOTA_SLUG,
		provider: QUOTA_PROVIDER,
		source: QUOTA_SOURCE,
		everyMs: options.everyMs ?? DEFAULT_QUOTA_REFRESH_MS,
		initialDelayMs: options.initialDelayMs ?? DEFAULT_QUOTA_INITIAL_DELAY_MS,
		...options.home === void 0 ? {} : { home: options.home },
		...options.warn === void 0 ? {} : { warn: options.warn },
		fetch: async () => {
			try {
				return await fetchImpl();
			} catch (error) {
				return {
					ok: false,
					stale: false,
					error: error instanceof Error ? error.message : String(error)
				};
			}
		},
		toSnapshot: (raw) => toQuotaSnapshot(raw)
	});
}
/** 生产取数器：复用本仓的取数实现，自带缓存、退避与凭据解析。 */
const defaultGrokQuotaFetch = () => fetchWeeklyQuota();

//#endregion
//#region src/grok-routes.ts
init_auth();
const name = "acp-grok-global-routes";
const inject = ["webServer", "connection"];
function send(res, data, status = 200) {
	if (res.headersSent) {
		res.end(JSON.stringify(data));
		return;
	}
	res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
	res.end(JSON.stringify(data));
}
/** 把清单读成设置段要的形状。 */
async function listedModels() {
	return (await loadCatalog()).map((m) => ({
		id: m.id,
		name: m.name,
		...m.description === void 0 ? {} : { description: m.description },
		contextWindow: m.contextWindow,
		efforts: m.efforts
	}));
}
/**
* 注册 Grok 宿主路由。
*/
function apply(ctx) {
	ctx.effect(() => {
		const connection = ctx.connection;
		const webServer = ctx.webServer;
		const disposers = [];
		const register = (route) => {
			const dispose = webServer.register(route);
			if (typeof dispose === "function") disposers.push(dispose);
		};
		register({
			kind: "exact",
			path: "/acp-grok-global/session",
			async handler(req, res) {
				const admission = connection.admit(req);
				if ("rejection" in admission) {
					res.writeHead(admission.rejection);
					send(res, {
						ok: false,
						error: "未授权"
					});
					return;
				}
				if (req.method !== "GET") {
					res.writeHead(405, { Allow: "GET" });
					send(res, {
						ok: false,
						error: "方法不支持，仅支持 GET"
					});
					return;
				}
				try {
					const cred = await loadCredential();
					if (cred === void 0) {
						send(res, {
							ok: true,
							signedIn: false,
							reason: "未登录"
						});
						return;
					}
					if (cred.expiresAt !== void 0 && Date.now() >= cred.expiresAt) {
						send(res, {
							ok: true,
							signedIn: false,
							reason: "登录已过期，请重新登录"
						});
						return;
					}
					send(res, {
						ok: true,
						signedIn: true
					});
				} catch {
					send(res, {
						ok: false,
						error: "读取凭据失败"
					});
				}
			}
		});
		register({
			kind: "exact",
			path: "/acp-grok-global/models",
			async handler(req, res) {
				const admission = connection.admit(req);
				if ("rejection" in admission) {
					res.writeHead(admission.rejection);
					send(res, {
						ok: false,
						error: "未授权"
					});
					return;
				}
				if (req.method !== "GET" && req.method !== "POST") {
					res.writeHead(405, { Allow: "GET, POST" });
					send(res, {
						ok: false,
						error: "方法不支持，仅支持 GET/POST"
					});
					return;
				}
				try {
					const models = await listedModels();
					const all = models.map((m) => m.id);
					if (req.method === "POST") {
						const body = await readBody(req);
						if (body.action === "refresh") {
							try {
								const cred = await loadCredential();
								if (cred !== void 0 && cred.expiresAt !== void 0 && Date.now() >= cred.expiresAt - 6e4) await refreshCredential(cred);
							} catch (err) {
								console.warn("[dsh-grok] 刷新模型列表时凭据刷新失败:", err instanceof Error ? err.message : String(err));
							}
							await refreshGrokModels();
							const fresh = await listedModels();
							send(res, {
								ok: true,
								models: fresh,
								selected: currentSelection() ?? fresh.map((m) => m.id),
								custom: currentSelection() !== void 0,
								default: fresh.map((m) => m.id)
							});
							return;
						}
						const ids = body.ids;
						if (ids === void 0) await clearCurrentSelection();
						else await saveSelection(ids);
						refreshGrokModels().catch(() => {});
						send(res, {
							ok: true,
							selected: ids ?? all,
							custom: ids !== void 0
						});
						return;
					}
					const stored = currentSelection();
					send(res, {
						ok: true,
						models,
						selected: stored ?? all,
						custom: stored !== void 0,
						default: all
					});
				} catch {
					send(res, {
						ok: false,
						error: "读取模型清单失败"
					});
				}
			}
		});
		register({
			kind: "exact",
			path: "/acp-grok-global/login",
			async handler(req, res) {
				try {
					const admission = connection.admit(req);
					if ("rejection" in admission) {
						res.writeHead(admission.rejection);
						send(res, {
							ok: false,
							error: "未授权"
						});
						return;
					}
					if (req.method !== "POST") {
						res.writeHead(405, { Allow: "POST" });
						send(res, {
							ok: false,
							error: "方法不支持，仅支持 POST"
						});
						return;
					}
					const { verificationUri, userCode, intervalMs, expiresMs, waitUntilDone } = await startDeviceLogin();
					waitUntilDone.catch(() => {});
					send(res, {
						ok: true,
						url: verificationUri,
						userCode,
						intervalMs,
						expiresMs
					});
				} catch (err) {
					if (res.headersSent) {
						res.end();
						return;
					}
					send(res, {
						ok: false,
						error: err instanceof Error ? err.message : String(err)
					});
				}
			}
		});
		register({
			kind: "exact",
			path: "/acp-grok-global/quota",
			async handler(req, res) {
				const admission = connection.admit(req);
				if ("rejection" in admission) {
					res.writeHead(admission.rejection);
					send(res, {
						ok: false,
						error: "未授权"
					});
					return;
				}
				if (req.method !== "GET") {
					res.writeHead(405, { Allow: "GET" });
					send(res, {
						ok: false,
						error: "方法不支持，仅支持 GET"
					});
					return;
				}
				try {
					const reply = await fetchWeeklyQuota();
					writeGrokQuotaSnapshot(toQuotaSnapshot(reply));
					send(res, reply);
				} catch (err) {
					send(res, {
						ok: false,
						stale: false,
						error: `周额度读取失败：${err instanceof Error ? err.message : String(err)}`
					});
				}
			}
		});
		const refresher = startGrokQuotaRefresher();
		disposers.push(() => refresher.dispose());
		return () => {
			for (const dispose of disposers.reverse()) try {
				dispose();
			} catch {}
		};
	});
}
/**
* 读请求体。
* 三种意思：`ids` 数组 = 勾成这些；`action: 'refresh'` = 重读目录；都没有 = 回默认。
*/
async function readBody(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(Buffer.from(chunk));
	const text = Buffer.concat(chunks).toString("utf8");
	if (text.trim() === "") return {};
	try {
		const parsed = JSON.parse(text);
		if (typeof parsed !== "object" || parsed === null) return {};
		const record = parsed;
		const action = typeof record.action === "string" ? record.action : void 0;
		const ids = Array.isArray(record.ids) ? record.ids.filter((id) => typeof id === "string" && id !== "") : void 0;
		return {
			...ids === void 0 ? {} : { ids },
			...action === void 0 ? {} : { action }
		};
	} catch {
		return {};
	}
}

//#endregion
export { apply, inject, name };
//# sourceMappingURL=grok-routes.js.map