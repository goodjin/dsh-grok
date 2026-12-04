/**
 * Grok 设备码登录流程（OAuth 2.0 Device Authorization Grant）。
 *
 * grok CLI 支持 `--device-auth`；这里复刻同样的流程，让插件设置段里的「登录」
 * 按钮能在没有本地回调端口的情况下完成授权。
 *
 * 端点（实测 discovery，issuer=https://auth.x.ai）：
 * - device/code: POST https://auth.x.ai/oauth2/device/code
 * - token:      POST https://auth.x.ai/oauth2/token
 *
 * 成功后 token 写入 ~/.grok/auth.json（复用 auth.ts 的结构）。
 */
/** 启动后返回的等待登录信息。 */
export type GrokLoginWait = {
    /** 用户在浏览器里要完成授权的 URL。 */
    readonly verificationUri: string;
    /** 用户要输入的码（有些端点还会给 verification_uri_complete，可直接深链）。 */
    readonly userCode: string;
    /** 轮询间隔（毫秒）。 */
    readonly intervalMs: number;
    /** 过期时间（毫秒）。 */
    readonly expiresMs: number;
    /** 等到登录完成的 Promise；resolve 成新凭据，reject 成错误。 */
    readonly waitUntilDone: Promise<GrokLoginResult>;
};
/** 登录结果。 */
export type GrokLoginResult = {
    readonly accessToken: string;
    readonly refreshToken?: string;
    readonly expiresAt?: number;
    readonly oidcIssuer: string;
    readonly oidcClientId: string;
};
/** 取消当前登录流程（如果有）。 */
export declare function cancelLogin(): void;
/**
 * 启动设备码登录。
 *
 * 向 device/code 申请一个设备码，返回给用户的验证 URL 和码；同时开始在后台
 * 轮询 token 端点，拿到 token 后写入 ~/.grok/auth.json 并 resolve。
 *
 * @param options - 可覆盖 client_id / issuer / openUrl（测试用）。
 * @returns 等待登录信息。
 */
export declare function startDeviceLogin(options?: {
    clientId?: string;
    issuer?: string;
    openUrl?: (url: string) => void;
}): Promise<GrokLoginWait>;
//# sourceMappingURL=login.d.ts.map