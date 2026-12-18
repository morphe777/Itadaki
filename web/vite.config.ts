import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Single source of the version: pyproject.toml at the repository root.
const pyproject = readFileSync(new URL('../pyproject.toml', import.meta.url), 'utf8');
const version = /^version = "(.+)"$/m.exec(pyproject)?.[1] ?? '0.0.0';
const apiPort = process.env.ITADAKI_API_PORT ?? '4540';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 4541,
    host: true,
    proxy: {
      '/api': `http://127.0.0.1:${apiPort}`,
      '/mcp': `http://127.0.0.1:${apiPort}`,
    },
  },
  publicDir: '../images',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Flags (R-COUNTRY-01) stay separate files, loaded only when shown, instead of ~270 images inside the CSS.
    assetsInlineLimit: (file) => (file.includes('flag-icons') ? false : undefined),
  },
});
