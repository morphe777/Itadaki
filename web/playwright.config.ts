import { defineConfig } from '@playwright/test';

// Key user journeys against the real server (fake LLM, throw-away database, invented data).
// E2E_SLOT: a second, independent server, to run two spec files at the same time.
const slot = process.env.E2E_SLOT ?? '';
const data = `data/e2e${slot}`;
const port = 4549 + Number(slot || 0);
export default defineConfig({
  testDir: './e2e',
  outputDir: `test-results${slot}`,
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    viewport: { width: 1440, height: 1000 },
    // R-OFF-01: it answers in place of the network, and the tests that forge an answer would not see it. Allowed in the
    // tests that are about it.
    serviceWorkers: 'block',
  },
  webServer: {
    command: [
      `rm -rf ../${data} && mkdir -p ../${data} && cd ..`,
      `export ITADAKI_DATA_DIR=${data} ITADAKI_FAKE_LLM=true ITADAKI_SECURE_COOKIES=false ITADAKI_WEB_DIR=web/dist`,
      'uv run itadaki import tests/fixtures/e2e-seed.json',
      `uv run itadaki serve --host 127.0.0.1 --port ${port} > ${data}/server.log 2>&1`,
    ].join(' && '),
    url: `http://127.0.0.1:${port}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
