// Real-browser smoke test: Brave (Chromium) + Playwright-core.
// Serves the WordPress fixture with server headers, loads dist/chrome
// unpacked, clicks Detect in the real popup, asserts detections render.
// Run: npm run build && npm run e2e   (BRAVE_BIN=/path/to/brave override)
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'tests/fixtures/wordpress-basic/page.html'), 'utf8');
// Test-variant manifest: headless Brave cannot answer the permission
// prompt, so grant host/cookies/webRequest at install (equivalent to a
// user clicking through in headed Brave). Prompt UX itself is NOT covered
// here — that's the manual checklist (PLAN.md §9).
const extPath = mkdtempSync(join(tmpdir(), 'keryx-ext-'));
cpSync(join(root, 'dist/chrome'), extPath, { recursive: true });
{
  const manifest = JSON.parse(readFileSync(join(extPath, 'manifest.json'), 'utf8'));
  manifest.permissions = [...manifest.permissions, 'cookies', 'webRequest'];
  manifest.host_permissions = ['*://*/*'];
  delete manifest.optional_permissions;
  delete manifest.optional_host_permissions;
  writeFileSync(join(extPath, 'manifest.json'), JSON.stringify(manifest, null, 2));
}
const braveBin = process.env.BRAVE_BIN ?? '/usr/bin/brave';

const server = createServer((req, res) => {
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    server: 'nginx/1.27.0',
    'x-powered-by': 'PHP/8.3.1',
  });
  res.end(html);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const profile = mkdtempSync(join(tmpdir(), 'keryx-e2e-'));

let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: braveBin,
    headless: true,
    args: [
      `--disable-extensions-except=${extPath}`,
      `--load-extension=${extPath}`,
      '--no-first-run',
      '--disable-default-apps',
    ],
  });
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 15000 }));
  const extId = new URL(sw.url()).hostname;
  console.log(`extension id: ${extId}`);
  sw.on('console', (msg) => console.log(`[sw:${msg.type()}]`, msg.text()));

  const page = await context.newPage();
  page.on('console', (msg) => console.log(`[page:${msg.type()}]`, msg.text()));
  page.on('pageerror', (err) => console.log('[pageerror]', String(err)));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });

  const popup = await context.newPage();
  popup.on('console', (msg) => console.log(`[popup:${msg.type()}]`, msg.text()));
  popup.on('pageerror', (err) => console.log('[popuperror]', String(err)));
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  await popup.waitForSelector('#detect:not([disabled])', { timeout: 15000 });

  // The real action-popup click grants activeTab; opening popup.html in a
  // tab does not. Grant host access the same way a user would: popup button.
  const enableVisible = await popup.locator('#enable-auto').isVisible().catch(() => false);
  console.log(`enable-auto visible: ${enableVisible}`);
  if (enableVisible) {
    await popup.click('#enable-auto');
    await popup.waitForTimeout(1500);
    console.log('status after enable:', await popup.locator('#status').innerText());
  }
  const permissionState = await popup.evaluate(
    () =>
      new Promise((resolve) =>
        chrome.permissions.contains({ origins: ['*://*/*'] }, (v) => resolve(v)),
      ),
  );
  console.log('host permission granted:', permissionState);
  await popup.click('#detect');
  console.log('status after detect click:', await popup.locator('#status').innerText());

  const deadline = Date.now() + 20000;
  let text = '';
  while (Date.now() < deadline) {
    text = await popup.locator('#list').innerText().catch(() => '');
    if (text.includes('WordPress') && text.includes('6.8.1')) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  console.log('--- popup list ---');
  console.log(text || '(empty)');
  const checks = [
    ['WordPress', text.includes('WordPress')],
    ['version 6.8.1', text.includes('6.8.1')],
    ['Nginx (header)', text.includes('Nginx')],
    ['PHP direct (X-Powered-By header)', text.includes('PHP') && text.includes('8.3.1')],
  ];
  let failed = false;
  for (const [name, ok] of checks) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
    if (!ok) failed = true;
  }
  if (failed) process.exitCode = 1;
  else console.log('E2E SMOKE PASS');
} finally {
  await context?.close().catch(() => undefined);
  server.close();
  rmSync(profile, { recursive: true, force: true });
  rmSync(extPath, { recursive: true, force: true });
}
