import { visibleSelection } from "./selection.js";

//#region src/grok/registration.ts
let host;
let route;
let handle;
/** 这个句柄当前是否真的占着路由（`replace([])` 之后为 false）。 */
let mounted = false;
/** 启动读勾选完成、允许首次注册。 */
let ready = false;
/**
* 挂上注册控制（entry 在适配器建好后调用）。
* @param next - 宿主能力（注册 + 目录变更通知）。
* @param nextRoute - 这一行的 provider 路由。
* @returns 摘下控制的清理函数。
*/
function attachGrokRegistration(next, nextRoute) {
	host = next;
	route = nextRoute;
	handle = void 0;
	mounted = false;
	ready = false;
	return () => {
		host = void 0;
		route = void 0;
		handle = void 0;
		mounted = false;
		ready = false;
	};
}
/** 启动读完勾选后调用：从这里开始才允许首次注册，并按勾选决定挂不挂。 */
function startGrokRegistration() {
	ready = true;
	reconcileGrokRegistration();
}
/**
* 按当前勾选同步运行时路由。
*
* - `undefined`（从未设置）/ 有可见模型 → 挂上（首次走 register，之后只在需要时 replace）；
* - 可见名单为空（显式 `[]`，或勾选全被隐藏）→ 撤掉（`replace([])`）；从未注册过则什么都不做。
*/
function reconcileGrokRegistration() {
	if (!ready || host === void 0 || route === void 0) return;
	const selection = visibleSelection();
	if (selection === void 0 || selection.length > 0) {
		if (handle === void 0) {
			handle = host.register([route]);
			mounted = true;
			host.changed();
			return;
		}
		if (!mounted) {
			handle.replace([route]);
			mounted = true;
			host.changed();
		}
		return;
	}
	if (handle !== void 0 && mounted) {
		handle.replace([]);
		mounted = false;
	}
}
/** 清单变了（非空时）：通知宿主目录重读这个 provider 的模型。 */
function notifyGrokModelsUpdated() {
	if (!ready || host === void 0) return;
	const selection = visibleSelection();
	if (selection !== void 0 && selection.length === 0) return;
	host.changed();
}

//#endregion
export { attachGrokRegistration, notifyGrokModelsUpdated, reconcileGrokRegistration, startGrokRegistration };
//# sourceMappingURL=registration.js.map