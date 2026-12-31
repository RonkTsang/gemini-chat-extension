import { defineConfig } from 'vitest/config';
import path from 'path';

const disableNodeWebStorage = '--no-experimental-webstorage';

export default defineConfig({
  test: {
    globals: true,
    environment: 'happy-dom',
    // Vitest keeps existing globals, so Node's Web Storage can mask Happy DOM's storage.
    execArgv: process.allowedNodeEnvironmentFlags.has(disableNodeWebStorage)
      ? [disableNodeWebStorage]
      : [],
    setupFiles: [],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      exclude: [
        'node_modules/',
        '.wxt/',
        'dist/',
        '**/*.config.*',
        '**/*.d.ts',
      ],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '~': path.resolve(__dirname, './src'),
      '#imports': path.resolve(__dirname, './src/test/mocks/wxt-imports.ts'),
      '#i18n': path.resolve(__dirname, './src/test/mocks/wxt-i18n.ts'),
    },
  },
});
