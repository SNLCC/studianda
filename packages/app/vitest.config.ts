import { defineConfig } from 'vitest/config';

/**
 * app 包测试基建。
 *
 * - 默认 `node` 环境：纯函数、状态与协议逻辑直接测，速度最快；
 * - 需要渲染组件 / 模拟点击的测试，在文件第一行加
 *   `// @vitest-environment happy-dom`（依赖 `happy-dom` + `@testing-library/react`），
 *   并在 `afterEach` 里 `cleanup()` 清 DOM。
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.{ts,tsx}']
  }
});
