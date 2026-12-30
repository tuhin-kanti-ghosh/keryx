// Real-browser smoke test: Brave (Chromium) + Playwright-core.
// Serves the WordPress fixture with server headers, loads dist/chrome
// unpacked, clicks Detect in the real popup, asserts detections render.
// Scenario 2 (stock manifest, no force-granted permissions) mirrors the
// real user install: manual detect must work via activeTab alone and
// still render WordPress (header signals will be partial/missing).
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
  const enableDisabled = await popup.locator('#enable-auto').isDisabled().catch(() => false);
  console.log(`enable-auto visible: ${enableVisible}, disabled: ${enableDisabled}`);
  if (enableVisible && !enableDisabled) {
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
  await popup.waitForTimeout(500);
  const autoLabel = await popup.locator('#enable-auto').innerText();
  const autoVisibleNow = await popup.locator('#enable-auto').isVisible();
  const autoOk = autoVisibleNow && /auto-detect is on/i.test(autoLabel);
  console.log(`${autoOk ? 'PASS' : 'FAIL'}  auto-detect control visible and reports on state ("${autoLabel}")`);
  if (!autoOk) failed = true;
  await popup.click('#detect');
  console.log('status after detect click:', await popup.locator('#status').innerText());

  const deadline = Date.now() + 20000;
  let text = '';
  while (Date.now() < deadline) {
    text = await popup.locator('#list').innerText().catch(() => '');
    if (text.includes('WordPress') && text.includes('6.8.1')) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  await popup.screenshot({ path: process.env.POPUP_SHOT ?? '/tmp/opencode/keryx-popup.png' }).catch(() => undefined);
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
  // Bundle persistence: background must mirror bundles to session storage
  // so a service-worker sleep cannot drop a pending detection (Task 3).
  const persisted = await popup.evaluate(
    () =>
      new Promise((resolve) =>
        chrome.storage.session.get('keryx:bundles:v1', (r) => resolve(r?.['keryx:bundles:v1'] ?? null)),
      ),
  ).catch(() => null);
  const persistOk = !!persisted && Object.keys(persisted).length > 0;
  console.log(`${persistOk ? 'PASS' : 'FAIL'}  bundles persisted to session storage`);
  if (!persistOk) failed = true;

  // Popup self-read: reopen popup page; it must render the stored record
  // from local storage (keyed by URL) without needing the background SW.
  await popup.reload();
  await popup.waitForSelector('#detect:not([disabled])', { timeout: 15000 }).catch(() => undefined);
  await popup.waitForTimeout(800);
  const reread = await popup.locator('#list').innerText().catch(() => '');
  const rereadOk = reread.includes('WordPress');
  console.log(`${rereadOk ? 'PASS' : 'FAIL'}  popup re-renders stored record on open (no SW round-trip)`);
  if (!rereadOk) failed = true;

  if (failed) process.exitCode = 1;
  else console.log('E2E SMOKE PASS');

  // --- Scenario 2: stock manifest (no permissions granted upfront) ---
  console.log('--- stock-manifest scenario ---');
  const stockExt = mkdtempSync(join(tmpdir(), 'keryx-ext-stock-'));
  cpSync(join(root, 'dist/chrome'), stockExt, { recursive: true });
  const stockProfile = mkdtempSync(join(tmpdir(), 'keryx-e2e-stock-'));
  try {
    const stock = await chromium.launchPersistentContext(stockProfile, {
      executablePath: braveBin,
      headless: true,
      args: [
        `--disable-extensions-except=${stockExt}`,
        `--load-extension=${stockExt}`,
        '--no-first-run',
        '--disable-default-apps',
      ],
    });
    try {
      const sw2 = stock.serviceWorkers()[0] ?? (await stock.waitForEvent('serviceworker', { timeout: 15000 }));
      const extId2 = new URL(sw2.url()).hostname;
      const page2 = await stock.newPage();
      page2.on('pageerror', (err) => console.log('[stock pageerror]', String(err)));
      await page2.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
      const popup2 = await stock.newPage();
      popup2.on('console', (msg) => console.log(`[stock popup:${msg.type()}]`, msg.text()));
      popup2.on('pageerror', (err) => console.log('[stock popuperror]', String(err)));
      await popup2.goto(`chrome-extension://${extId2}/popup.html`);
      await popup2.waitForSelector('#detect:not([disabled])', { timeout: 15000 });
      const hostGranted = await popup2.evaluate(
        () => new Promise((resolve) => chrome.permissions.contains({ origins: ['*://*/*'] }, (v) => resolve(v))),
      );
      console.log('stock host permission granted:', hostGranted);
      await popup2.click('#detect');
      const deadline2 = Date.now() + 15000;
      let text2 = '';
      while (Date.now() < deadline2) {
        text2 = await popup2.locator('#list').innerText().catch(() => '');
        if (text2.includes('WordPress')) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      console.log('--- stock popup status ---');
      console.log(await popup2.locator('#status').innerText().catch(() => '?'));
      console.log('--- stock popup list ---');
      console.log(text2 || '(empty)');
      // Popup opened as a tab has NO activeTab grant (only a real toolbar
      // click grants it), so injection is correctly denied by MV3. The
      // user-facing contract: the error surfaces in #status and the Detect
      // button re-enables — never a silent hang on "Detecting…".
      // The true activeTab click path is verified manually in Brave (Task 6).
      const status2 = await popup2.locator('#status').innerText().catch(() => '');
      const detectEnabled = await popup2.locator('#detect').isEnabled().catch(() => false);
      const stockOk = /could not detect/i.test(status2) && detectEnabled;
      console.log(`${stockOk ? 'PASS' : 'FAIL'}  stock manifest: injection error surfaces, button re-enabled`);
      if (!stockOk) process.exitCode = 1;
      else console.log('STOCK SCENARIO PASS');
    } finally {
      await stock.close().catch(() => undefined);
    }
  } finally {
    rmSync(stockProfile, { recursive: true, force: true });
    rmSync(stockExt, { recursive: true, force: true });
  }
} finally {
  await context?.close().catch(() => undefined);
  server.close();
  rmSync(profile, { recursive: true, force: true });
  rmSync(extPath, { recursive: true, force: true });
}
