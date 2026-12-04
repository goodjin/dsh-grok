/**
 * 测试全局隔离：每个测试文件用独立的临时目录当 Grok 凭据根。
 *
 * 没有这层隔离，任何触发 refreshCredential 的测试都会把假 token 写进用户
 * 真实的 ~/.grok/auth.json，把正在用的 Grok 登录态顶掉。
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.GROK_HOME = mkdtempSync(join(tmpdir(), 'grok-home-'))
