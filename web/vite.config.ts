import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

// Single source of the version: pyproject.toml at the repository root.
const pyproject = readFileSync(new URL('../pyproject.toml', import.meta.url), 'utf8');
const version = /^version = "(.+)"$/m.exec(pyproject)?.[1] ?? '0.0.0';
const apiPort = process.env.ITADAKI_API_PORT ?? '4540';

// R-PUSH-01: the service worker and the manifest are served at the root (the scope of the service worker).
const PWA_FILES = { 'sw.js': 'text/javascript', 'manifest.webmanifest': 'application/manifest+json' };
const pwaFiles = (): Plugin => ({
  name: 'itadaki-pwa-files',
  generateBundle() {
    for (const name of Object.keys(PWA_FILES))
      this.emitFile({
        type: 'asset',
        fileName: name,
        source: readFileSync(new URL(`./pwa/${name}`, import.meta.url)),
      });
  },
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const name = req.url?.slice(1) as keyof typeof PWA_FILES | undefined;
      if (!name || !(name in PWA_FILES)) return next();
      res.setHeader('Content-Type', PWA_FILES[name]);
      res.end(readFileSync(new URL(`./pwa/${name}`, import.meta.url)));
    });
  },
});

export default defineConfig({
  plugins: [react(), tailwindcss(), pwaFiles()],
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
