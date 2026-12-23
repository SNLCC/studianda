import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(root, '../..');
const e2e = process.env.STUDIANDA_E2E === '1';

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        output: {
          format: 'cjs',
          entryFileNames: 'index.cjs'
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        output: {
          format: 'cjs',
          entryFileNames: 'index.cjs'
        }
      }
    }
  },
  renderer: {
    root: path.join(root, 'src/renderer'),
    define: {
      __STUDIANDA_E2E__: JSON.stringify(e2e)
    },
    resolve: {
      alias: {
        // 子路径别名必须放在包别名之前：Vite alias 对字符串 find 是按前缀匹配的。
        '@studianda/ui/styles.css': path.join(repo, 'packages/ui/src/styles/styles.css'),
        '@studianda/app': path.join(repo, 'packages/app/src/index.ts'),
        '@studianda/ui': path.join(repo, 'packages/ui/src/index.ts'),
        '@studianda/api-client': path.join(repo, 'packages/api-client/src/index.ts'),
        '@studianda/shared': path.join(repo, 'packages/shared/src/index.ts')
      }
    },
    plugins: [react()],
    server: {
      fs: {
        allow: [repo]
      }
    }
  }
});
