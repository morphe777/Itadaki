import { defineConfig } from '@playwright/test';

// Key user journeys against the real server (fake LLM, throw-away database, invented data).
const port = 4549;
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 1440, height: 1000 } },
  webServer: {
    command: [
      'rm -rf ../data/e2e && mkdir -p ../data/e2e && cd ..',
      `export ITADAKI_DATA_DIR=data/e2e ITADAKI_FAKE_LLM=true ITADAKI_SECURE_COOKIES=false ITADAKI_WEB_DIR=web/dist`,
      'uv run itadaki import tests/fixtures/e2e-seed.json',
      `uv run itadaki serve --host 127.0.0.1 --port ${port} > data/e2e/server.log 2>&1`,
    ].join(' && '),
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
