import { defineConfig } from '@playwright/test';

const targets = [
  { name: 'pages', port: 14831, prefix: '/icexiv-db/' },
  { name: 'domestic', port: 14832, prefix: '/' },
];
const webgpu = process.env.TEST_WEBGPU === '1';
export default defineConfig({
  testDir: './tests/browser',
  testMatch: webgpu ? 'renderer-webgpu.spec.mjs' : 'site.spec.mjs',
  workers: webgpu ? 1 : 2,
  use: {
    headless: !webgpu,
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
      args: webgpu ? ['--ozone-platform=x11', '--class=capture-chromium', '--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan'] : [],
    },
  },
  projects: targets.map(({ name, port, prefix }) => ({
    name, use: { baseURL: `http://127.0.0.1:${port}${prefix}` },
  })),
  webServer: targets.map(({ name, port, prefix }) => ({
    command: `python3 tests/browser/serve.py dist/${name} ${port} ${prefix}`,
    url: `http://127.0.0.1:${port}${prefix}index.html`,
  })),
});
