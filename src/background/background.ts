// Background: Chromium MV3 service worker AND Firefox MV3 event page.
// MUST stay DOM-free (no window/document) so one bundle runs in both.
// All listeners register synchronously at top level (SW wake contract).
import { compileFingerprints, detect, type EngineIndex } from '../engine/engine.js';
import type { FingerprintDef, HeaderSignal, SignalBundle } from '../engine/types.js';
import { AUTO_SCRIPT_ID, CAPS, STORAGE_KEYS } from '../shared/caps.js';
import { MSG, type TabRecord } from '../shared/messages.js';
import { sanitizeBundle, stripUrlSecrets } from '../shared/sanitize.js';
import { ext, extCall } from '../shared/browser.js';

interface HistoryRecord {
  url: string;
  detectedAt: string;
  detections: TabRecord['detections'];
}

const HEADERS_KEY = 'keryx:headers:v1';
const headersByTab = new Map<number, { url: string; headers: HeaderSignal[]; ts: number }>();
const bundlesByTab = new Map<number, SignalBundle>();
const recordsByTab = new Map<number, TabRecord>();

let indexPromise: Promise<EngineIndex> | null = null;
function loadIndex(): Promise<EngineIndex> {
  if (!indexPromise) {
    indexPromise = (async () => {
      const url = ext.runtime.getURL('fingerprints.json');
      const res = await fetch(url);
      if (!res.ok) throw new Error(`fingerprints.json HTTP ${res.status}`);
      const defs = (await res.json()) as FingerprintDef[];
      const idx = compileFingerprints(defs);
      if (idx.errors.length) console.warn('[keryx] fingerprint compile errors', idx.errors);
      return idx;
    })();
    indexPromise.catch(() => {
      indexPromise = null; // allow retry on next wake
    });
  }
  return indexPromise;
}

// --- storage helpers (session preferred, local fallback for Firefox quirks) ---
async function storageGet(area: string, key: string): Promise<any> {
  try {
    const r = await extCall<any>(`storage.${area}.get`, key);
    return r?.[key];
  } catch {
    return undefined;
  }
}
async function storageSet(area: string, key: string, value: unknown): Promise<boolean> {
  try {
    await extCall(`storage.${area}.set`, { [key]: value });
    return true;
  } catch {
    return false;
  }
}
async function sessionGet(key: string) {
  const v = await storageGet('session', key);
  if (v !== undefined) return v;
  return storageGet('local', key);
}
async function sessionSet(key: string, value: unknown) {
  if (!(await storageSet('session', key, value))) {
    await storageSet('local', key, value);
  }
}

async function persistTabs() {
  const obj: Record<string, TabRecord> = {};
  for (const [tabId, rec] of [...recordsByTab.entries()].slice(-CAPS.tabRecords)) {
    obj[String(tabId)] = rec;
  }
  await sessionSet(STORAGE_KEYS.tabs, obj);
}

async function loadTabs(): Promise<void> {
  if (recordsByTab.size) return;
  const obj = (await sessionGet(STORAGE_KEYS.tabs)) as Record<string, TabRecord> | undefined;
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const id = Number(k);
      if (Number.isFinite(id) && v && Array.isArray(v.detections)) recordsByTab.set(id, v);
    }
  }
}

async function persistHeaders(): Promise<void> {
  const obj: Record<string, { url: string; headers: HeaderSignal[]; ts: number }> = {};
  for (const [tabId, h] of [...headersByTab.entries()].slice(-20)) obj[String(tabId)] = h;
  await sessionSet(HEADERS_KEY, obj);
}

async function loadHeaders(tabId: number): Promise<void> {
  if (headersByTab.has(tabId)) return;
  const obj = (await sessionGet(HEADERS_KEY)) as Record<string, { url: string; headers: HeaderSignal[]; ts: number }> | undefined;
  const h = obj?.[String(tabId)];
  if (h && Array.isArray(h.headers)) headersByTab.set(tabId, h);
}

async function persistBundles(): Promise<void> {
  const obj: Record<string, SignalBundle> = {};
  for (const [tabId, bundle] of [...bundlesByTab.entries()].slice(-CAPS.tabRecords)) {
    obj[String(tabId)] = bundle;
  }
  await sessionSet(STORAGE_KEYS.bundles, obj);
}

async function loadBundles(): Promise<void> {
  if (bundlesByTab.size) return;
  const obj = (await sessionGet(STORAGE_KEYS.bundles)) as Record<string, SignalBundle> | undefined;
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const id = Number(k);
      if (Number.isFinite(id) && v && typeof v === 'object') bundlesByTab.set(id, v as SignalBundle);
    }
  }
}

async function appendHistory(rec: TabRecord) {
  const existing = ((await storageGet('local', STORAGE_KEYS.history)) as HistoryRecord[] | undefined) ?? [];
  const filtered = existing.filter((h) => h.url !== rec.url);
  filtered.unshift({ url: rec.url, detectedAt: rec.detectedAt, detections: rec.detections });
  await storageSet('local', STORAGE_KEYS.history, filtered.slice(0, CAPS.historyRecords));
}

async function hasPermission(name: string): Promise<boolean> {
  try {
    return !!(await extCall<boolean>('permissions.contains', { permissions: [name] }));
  } catch {
    return false;
  }
}

async function hasHostAccess(): Promise<boolean> {
  try {
    return !!(await extCall<boolean>('permissions.contains', { origins: ['*://*/*'] }));
  } catch {
    return false;
  }
}

let ensureAutoPromise: Promise<boolean> | null = null;
function ensureAutoRegistration(): Promise<boolean> {
  // Memoized: onInstalled + wake-time init race each other; concurrent
  // registerContentScripts calls throw "Duplicate script ID".
  if (!ensureAutoPromise) {
    ensureAutoPromise = ensureAutoRegistrationInner().finally(() => {
      ensureAutoPromise = null;
    });
  }
  return ensureAutoPromise;
}

async function ensureAutoRegistrationInner(): Promise<boolean> {
  if (!(await hasHostAccess())) return false;
  try {
    const existing = (await extCall<any[]>('scripting.getRegisteredContentScripts', {
      ids: [AUTO_SCRIPT_ID],
    })) ?? [];
    if (!existing.length) {
      await extCall('scripting.registerContentScripts', [
        {
          id: AUTO_SCRIPT_ID,
          js: ['content.js'],
          matches: ['*://*/*'],
          runAt: 'document_idle',
          persistAcrossSessions: true,
        },
      ]);
    }
    return true;
  } catch (e) {
    console.warn('[keryx] auto registration failed', e);
    return false;
  }
}

async function injectProbe(tabId: number): Promise<void> {
  try {
    await extCall('scripting.executeScript', {
      target: { tabId },
      files: ['probe-main.js'],
      world: 'MAIN',
    });
  } catch {
    // Firefox <128 / restricted pages: content script tag fallback still runs.
  }
}

async function collectFromTab(tabId: number, manual: boolean): Promise<{ started: boolean; error?: string }> {
  void injectProbe(tabId);
  // Manual path: inject FIRST. A real action-popup click grants activeTab
  // for this tab, so executeScript works without any host permission.
  // (Popup opened as a tab in dev/e2e has activeTab too via the button click.)
  if (manual) {
    try {
      await extCall('scripting.executeScript', {
        target: { tabId },
        files: ['content.js'],
      });
    } catch (e) {
      return { started: false, error: e instanceof Error ? e.message : String(e) };
    }
    await new Promise((r) => setTimeout(r, 350));
    try {
      const res = await extCall<any>('tabs.sendMessage', tabId, { type: MSG.collectRequest });
      if (res?.ok) return { started: true };
    } catch {
      /* injected script may still be initializing; bundle arrives async */
    }
    return { started: true };
  }
  // Auto path: collector already present (auto-registered). Don't force-inject.
  try {
    const res = await extCall<any>('tabs.sendMessage', tabId, { type: MSG.collectRequest });
    if (res?.ok) return { started: true };
  } catch {
    /* not injected yet */
  }
  return { started: false };
}

async function runDetect(tabId: number): Promise<TabRecord | null> {
  if (!bundlesByTab.has(tabId)) await loadBundles(); // SW slept between bundle + detect
  const bundle = bundlesByTab.get(tabId);
  if (!bundle) return null;
  const idx = await loadIndex();

  // Merge response headers for this navigation (origin+path must match).
  // Headers may predate a service-worker sleep, so fall back to session;
  // if the tab loaded before this worker/listener saw it, HEAD the URL.
  await loadHeaders(tabId);
  const hdr = headersByTab.get(tabId);
  let headers: HeaderSignal[] =
    hdr && stripUrlSecrets(hdr.url) === bundle.url && Date.now() - hdr.ts < 5 * 60 * 1000 ? hdr.headers : [];
  if (!headers.length && (await hasHostAccess())) {
    try {
      const res = await fetch(bundle.url, { method: 'HEAD', credentials: 'omit', cache: 'no-store' });
      if (res.ok) {
        const fetched: HeaderSignal[] = [];
        res.headers.forEach((value, name) => {
          if (fetched.length < CAPS.headers) {
            fetched.push({
              name: name.toLowerCase().slice(0, 64),
              value: value.slice(0, CAPS.headerValueChars),
            });
          }
        });
        headers = fetched;
      }
    } catch {
      /* opaque/blocked host: DOM-only evidence remains */
    }
  }

  // Cookie NAMES only (SW-side). Values never leave the cookies API result.
  let cookieNames = bundle.cookieNames;
  if (await hasPermission('cookies')) {
    try {
      const cookies = (await extCall<any[]>('cookies.getAll', { url: bundle.url })) ?? [];
      cookieNames = cookies.map((c) => String(c.name)).filter(Boolean).slice(0, CAPS.cookieNames);
    } catch {
      /* permission raced/revoked */
    }
  }

  const merged: SignalBundle = {
    ...bundle,
    headers: headers.length ? headers : bundle.headers,
    cookieNames,
    partial: bundle.partial || headers.length === 0,
  };
  const { detections, suppressed } = detect(merged, idx);
  const rec: TabRecord = {
    tabId,
    url: merged.url,
    detectedAt: new Date().toISOString(),
    partial: merged.partial,
    detections,
    suppressed,
  };
  recordsByTab.set(tabId, rec);
  await persistTabs();
  await appendHistory(rec);
  return rec;
}

async function handleBundle(tabId: number, raw: unknown): Promise<boolean> {
  const bundle = sanitizeBundle(raw);
  if (!bundle) return false;
  const prev = bundlesByTab.get(tabId);
  if (prev && prev.url === bundle.url) {
    // Merge partial updates (probe result may arrive after DOM bundle).
    bundlesByTab.set(tabId, {
      ...prev,
      meta: bundle.meta.length ? bundle.meta : prev.meta,
      scriptUrls: bundle.scriptUrls.length ? bundle.scriptUrls : prev.scriptUrls,
      linkUrls: bundle.linkUrls.length ? bundle.linkUrls : prev.linkUrls,
      domMatches: bundle.domMatches.length ? bundle.domMatches : prev.domMatches,
      globals: [...new Map([...prev.globals, ...bundle.globals].map((g) => [g.name, g])).values()],
      partial: bundle.globals.length ? false : prev.partial && bundle.partial,
      capsHit: [...new Set([...prev.capsHit, ...bundle.capsHit])],
      observedAt: bundle.observedAt,
    });
  } else {
    bundlesByTab.set(tabId, bundle);
  }
  void persistBundles().catch(() => undefined);
  return true;
}

// --- top-level listener registration (do not move into async init) ---
try {
  ext.tabs?.onUpdated?.addListener((tabId: number, info: any, tab: any) => {
    if (info?.status !== 'complete' || !(tabId > 0)) return;
    const url: string = tab?.url ?? info?.url ?? '';
    if (!/^https?:\/\//i.test(url)) return;
    void collectFromTab(tabId, false);
  });
  ext.tabs?.onRemoved?.addListener((tabId: number) => {
    headersByTab.delete(tabId);
    bundlesByTab.delete(tabId);
    recordsByTab.delete(tabId);
    void persistTabs();
    void persistHeaders();
  });
} catch (e) {
  console.warn('[keryx] tabs listeners unavailable', e);
}

try {
  const onHeaders = (details: any) => {
    if (!details || details.type !== 'main_frame' || !(details.tabId >= 0)) return;
    const headers: HeaderSignal[] = (details.responseHeaders ?? [])
      .filter((h: any) => h && typeof h.name === 'string')
      .map((h: any) => ({
        name: String(h.name).toLowerCase().slice(0, 64),
        value: String(h.value ?? '').slice(0, CAPS.headerValueChars),
      }))
      .slice(0, CAPS.headers);
    headersByTab.set(details.tabId, { url: String(details.url ?? ''), headers, ts: Date.now() });
    void persistHeaders();
  };
  try {
    ext.webRequest.onHeadersReceived.addListener(
      onHeaders,
      { urls: ['*://*/*'], types: ['main_frame'] },
      ['responseHeaders', 'extraHeaders'],
    );
  } catch {
    ext.webRequest.onHeadersReceived.addListener(onHeaders, { urls: ['*://*/*'], types: ['main_frame'] }, ['responseHeaders']);
  }
} catch {
  // webRequest unavailable without optional permission: header detection degrades to partial.
}

ext.runtime.onMessage.addListener((msg: any, sender: any, sendResponse: any) => {
  void (async () => {
    try {
      if (sender?.id && ext.runtime?.id && sender.id !== ext.runtime.id) {
        sendResponse({ ok: false, error: 'foreign sender' });
        return;
      }
      switch (msg?.type) {
        case MSG.bundle: {
          // Content scripts carry sender.tab; the popup passes tabId explicitly.
          const tabId = sender?.tab?.id ?? Number(msg.tabId);
          if (!(tabId > 0)) {
            sendResponse({ ok: false, error: 'no tab' });
            return;
          }
          const ok = await handleBundle(tabId, msg.bundle);
          const record = ok ? await runDetect(tabId) : null;
          sendResponse({ ok, record });
          return;
        }
        case MSG.getTab: {
          await loadTabs();
          sendResponse({ ok: true, record: recordsByTab.get(msg.tabId) ?? null });
          return;
        }
        case MSG.detectTab: {
          const tabId = Number(msg.tabId);
          if (!(tabId > 0)) {
            sendResponse({ ok: false, error: 'bad tabId' });
            return;
          }
          const res = await collectFromTab(tabId, true);
          sendResponse({ ok: true, started: res.started, ...(res.error ? { error: res.error } : {}) });
          return;
        }
        case MSG.registerAuto: {
          sendResponse({ ok: await ensureAutoRegistration() });
          return;
        }
        case MSG.clearHistory: {
          recordsByTab.clear();
          bundlesByTab.clear();
          await sessionSet(STORAGE_KEYS.bundles, {});
          await sessionSet(STORAGE_KEYS.tabs, {});
          await storageSet('local', STORAGE_KEYS.history, []);
          sendResponse({ ok: true });
          return;
        }
        case MSG.getHistory: {
          const history = ((await storageGet('local', STORAGE_KEYS.history)) as HistoryRecord[] | undefined) ?? [];
          sendResponse({ ok: true, history });
          return;
        }
        default:
          sendResponse({ ok: false, error: 'unknown message' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  })();
  return true;
});

ext.runtime.onInstalled?.addListener(() => {
  void ensureAutoRegistration();
});
ext.runtime.onStartup?.addListener(() => {
  void ensureAutoRegistration();
});

// Wake-time housekeeping (also re-registers auto script if permission kept).
void ensureAutoRegistration().catch(() => undefined);
void loadTabs().catch(() => undefined);
void loadBundles().catch(() => undefined);
