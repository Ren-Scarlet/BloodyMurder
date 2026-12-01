import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  build: {
    rollupOptions: {
      input: {
        // 默认入口是实时猎杀；回合制旧版留在 legacy.html，代码与数据都没删。
        main: 'index.html',
        legacy: 'legacy.html',
      },
    },
  },
});
