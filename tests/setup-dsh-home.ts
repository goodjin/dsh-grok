/**
 * 测试全局隔离：每个测试文件用独立的临时目录当 DSH 根。
 *
 * 没有这层隔离，任何触发额度快照/模型目录落盘的测试都会把数据写进用户
 * 真实的 ~/.dsh（DSH 宿主给会话 shell 注入 DSH_HOME=/Users/<user>/.dsh，
 * unset 时也会回退 homedir()/.dsh）。共享包 dsh-model-quota 的路径解析
 * 「调用时才读 process.env」，不设这个变量就写真实目录。
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DSH_HOME = mkdtempSync(join(tmpdir(), 'dsh-grok-test-home-'))
