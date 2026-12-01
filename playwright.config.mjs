import { defineConfig } from '@playwright/test';

const targets = [
  { name: 'pages', port: 14831, prefix: '/icexiv-db/' },
  { name: 'domestic', port: 14832, prefix: '/' },
];
export default defineConfig({
  testDir: './tests/browser',
  workers: 2,
  use: { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } },
  projects: targets.map(({ name, port, prefix }) => ({
    name, use: { baseURL: `http://127.0.0.1:${port}${prefix}` },
  })),
  webServer: targets.map(({ name, port, prefix }) => ({
    command: `python3 tests/browser/serve.py dist/${name} ${port} ${prefix}`,
    url: `http://127.0.0.1:${port}${prefix}index.html`,
  })),
});
