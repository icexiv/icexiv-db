import { defineConfig } from '@playwright/test';

const port = Number(process.env.PLAYWRIGHT_PORT || 14832);
const webgpu = process.env.TEST_WEBGPU === '1';

export default defineConfig({
  testDir: './tests/browser',
  testMatch: webgpu ? 'renderer-webgpu.spec.mjs' : 'site.spec.mjs',
  workers: webgpu ? 1 : 2,
  use: {
    baseURL: `http://127.0.0.1:${port}/`,
    headless: true,
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
      args: webgpu
        ? ['--headless=new', '--enable-gpu', '--disable-vulkan-surface', '--use-vulkan=native', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan']
        : ['--headless=new'],
    },
  },
  projects: [{ name: 'domestic' }],
  webServer: {
    command: `HOST=127.0.0.1 PORT=${port} bun ./dist/domestic/server/entry.mjs`,
    url: `http://127.0.0.1:${port}/healthz`,
  },
});
