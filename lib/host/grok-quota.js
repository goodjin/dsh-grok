import "node:module";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

//#region rolldown:runtime
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res) => function() {
	return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
};
var __export = (all) => {
	let target = {};
	for (var name in all) __defProp(target, name, {
		get: all[name],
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
function isFiniteNumber(value) {
	return typeof value === "number" && Number.isFinite(value);
}
function isNonEmptyString(value) {
	return typeof value === "string" && value !== "";
}
/**
* 解析 format=credits 响应体为周额度快照。
* 缺关键字段（currentPeriod.type / start / end）抛错——宁缺毋滥，
* 避免胶囊把残缺数据当官方数字显示。
*
* `creditUsagePercent` 缺失不算缺字段：上游在本周 0 用量时不返回它（新周期里
* config 只有周期与余额字段，产生用量后它随 productUsage 一起回来）。周期字段
* 齐全时按 0% 已用处理（剩余 100%）；字段存在但不是 0-100 的有限数字仍抛错。
*/
function parseWeeklyQuota(raw) {
	if (typeof raw !== "object" || raw === null) throw new Error("周额度响应不是 JSON 对象");
	const config = raw.config;
	if (typeof config !== "object" || config === null) throw new Error("周额度响应缺少 config");
	const period = config.currentPeriod;
	if (typeof period !== "object" || period === null) throw new Error("周额度响应缺少 config.currentPeriod");
	if (!isNonEmptyString(period.type)) throw new Error("周额度响应缺少 config.currentPeriod.type");
	if (period.type !== "USAGE_PERIOD_TYPE_WEEKLY") throw new Error(`周额度响应周期类型非周（${period.type}），拒绝展示`);
	if (!isNonEmptyString(period.start)) throw new Error("周额度响应缺少 config.currentPeriod.start");
	if (!isNonEmptyString(period.end)) throw new Error("周额度响应缺少 config.currentPeriod.end");
	const percentRaw = config.creditUsagePercent;
	const percent = percentRaw === void 0 ? 0 : percentRaw;
	if (!isFiniteNumber(percent)) throw new Error(`周额度响应 config.creditUsagePercent 不是数字（实际 ${typeof percentRaw}）`);
	if (percent < 0 || percent > 100) throw new Error(`周额度响应 config.creditUsagePercent 越界（应为 0-100，实际 ${percent}）`);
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
		if (!isFiniteNumber(val)) return void 0;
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
/** 把周期起止格式化成本地时区字符串（title 用）。 */
function formatPeriod(period) {
	const start = new Date(period.start);
	const end = new Date(period.end);
	if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "周期时间未知";
	const fmt = (d) => d.toLocaleString();
	return `${fmt(start)} ~ ${fmt(end)}`;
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
/** 当前快照的拉取时间。 */
function getQuotaUpdatedAt() {
	return updatedAt;
}
/** 最近一次尝试的错误（若有）。 */
function getQuotaError() {
	return lastError;
}
/** 快照是否陈旧。 */
function isStale(now = Date.now()) {
	return now - updatedAt > STALE_AFTER_MS;
}
/** 当前周额度快照（模型行在目录里按 provider 取）。 */
function getQuota() {
	return snapshot;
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
/** 测试用：清空缓存快照。 */
function __resetQuotaCache() {
	snapshot = void 0;
	updatedAt = -Infinity;
	lastAttempt = -Infinity;
	lastError = void 0;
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
export { GROK_WEEKLY_QUOTA_URL, STALE_AFTER_MS, __resetQuotaCache, fetchWeeklyQuota, formatPeriod, getQuota, getQuotaError, getQuotaUpdatedAt, isStale, parseWeeklyQuota };
//# sourceMappingURL=grok-quota.js.map