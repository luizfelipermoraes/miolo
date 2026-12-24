import { defineConfig } from 'vite';
import version from 'vite-plugin-package-version';
import injectHTML from 'vite-plugin-html-inject';

export default defineConfig({
  base: process.env.BASE || '/',
  build: {
    // the landing page and the app
    rollupOptions: { input: ['index.html', 'app/index.html'] },
  },
  test: {
    environment: 'jsdom',
  },
  plugins: [version(), injectHTML()],
});
