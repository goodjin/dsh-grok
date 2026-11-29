/**
 * Grok OAuth 凭据管理。
 *
 * 从 ~/.grok/auth.json 读取凭据，支持 OIDC refresh。
 * auth.json 结构：顶层是 client_id dict，里面有 key（access_token）、refresh_token、
 * expires_at、oidc_issuer、oidc_client_id。
 */
/** Grok OAuth 凭据。 */
export type GrokCredential = {
    accessToken: string;
    refreshToken?: string;
    expiresAt?: number;
    oidcIssuer?: string;
    oidcClientId?: string;
};
/**
 * 从 ~/.grok/auth.json 读取 Grok 凭据。
 * @param options - 可选配置，如自定义 home 目录
 * @returns 凭据对象，如果文件缺失或格式错误返回 undefined
 */
export declare function loadCredential(options?: {
    home?: string;
}): Promise<GrokCredential | undefined>;
/**
 * 通过 OIDC refresh_token 刷新 Grok token。
 * @param credential - 当前凭据
 * @param options - 可选配置
 * @returns 新的凭据对象
 */
export declare function refreshCredential(credential: GrokCredential, options?: {
    home?: string;
    fetchImpl?: typeof fetch;
}): Promise<GrokCredential>;
//# sourceMappingURL=auth.d.ts.map