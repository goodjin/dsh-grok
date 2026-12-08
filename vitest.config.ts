import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // 凭据隔离：测试一律写到临时目录，绝不碰用户真实的 ~/.grok
    setupFiles: ['./tests/setup-credential-isolation.ts', './tests/setup-dsh-home.ts'],
  },
})
