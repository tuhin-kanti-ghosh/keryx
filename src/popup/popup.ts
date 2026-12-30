import { compileFingerprints, detect, type EngineIndex } from '../engine/engine.js';
import type { FingerprintDef, SignalBundle } from '../engine/types.js';
import { MSG, type TabRecord } from '../shared/messages.js';
import { ext, extCall } from '../shared/browser.js';
import { sanitizeBundle, stripUrlSecrets } from '../shared/sanitize.js';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const statusEl = $('status');
const listEl = $('list') as HTMLUListElement;
const partialEl = $('partial');
const detectBtn = $('detect') as HTMLButtonElement;
const enableBtn = $('enable-auto') as HTMLButtonElement;
const exportBtn = $('export') as HTMLButtonElement;
const clearBtn = $('clear') as HTMLButtonElement;

const RECORDS_KEY = 'keryx:records:v1';

let activeTabId: number | null = null;
let activeUrl = '';
let current: TabRecord | null = null;
let indexPromise: Promise<EngineIndex> | null = null;

function loadIndex(): Promise<EngineIndex> {
  if (!indexPromise) {
    indexPromise = (async () => {
      const res = await fetch(ext.runtime.getURL('fingerprints.json'));
      if (!res.ok) throw new Error(`fingerprints.json HTTP ${res.status}`);
      return compileFingerprints((await res.json()) as FingerprintDef[]);
    })();
    indexPromise.catch(() => { indexPromise = null; });
  }
  return indexPromise;
}

async function activeTab(): Promise<{ id: number; url: string } | null> {
  try {
    const tabs = await extCall<any[]>('tabs.query', { active: true, currentWindow: true });
    const t = tabs?.[0];
    if (t?.id && /^https?:\/\//i.test(t.url ?? '')) return { id: t.id, url: t.url };
    const all = await extCall<any[]>('tabs.query', { currentWindow: true });
    const candidates = (all ?? [])
      .filter((x) => x?.id && /^https?:\/\//i.test(x.url ?? ''))
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
    if (candidates[0]?.id) return { id: candidates[0].id, url: candidates[0].url };
  } catch {
    /* tabs API unavailable */
  }
  return null;
}

async function readLocalRecords(): Promise<Record<string, TabRecord>> {
  try {
    const r = await extCall<any>('storage.local.get', RECORDS_KEY);
    const v = r?.[RECORDS_KEY];
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

async function saveLocalRecord(rec: TabRecord): Promise<void> {
  try {
    const all = await readLocalRecords();
    all[stripUrlSecrets(rec.url)] = rec;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 50))) delete all[k];
    await extCall('storage.local.set', { [RECORDS_KEY]: all });
  } catch {
    /* storage unavailable: detection still shown */
  }
}

function pickRecord(a: TabRecord | null, b: TabRecord | null): TabRecord | null {
  if (!a) return b;
  if (!b) return a;
  if (b.detections.length !== a.detections.length) return b.detections.length > a.detections.length ? b : a;
  if (a.partial !== b.partial) return b.partial ? a : b;
  return b.detectedAt >= a.detectedAt ? b : a;
}

async function getRecord(tabId: number, url: string): Promise<TabRecord | null> {
  const key = stripUrlSecrets(url);
  const local = (await readLocalRecords())[key] ?? null;
  let remote: TabRecord | null = null;
  try {
    const res = await extCall<any>('runtime.sendMessage', { type: MSG.getTab, tabId });
    remote = res?.record ?? null;
  } catch {
    /* background unavailable: local record still renders */
  }
  const chosen = pickRecord(local, remote);
  if (chosen && chosen !== local) void saveLocalRecord(chosen);
  return chosen;
}

function render(rec: TabRecord | null) {
  current = rec;
  listEl.replaceChildren();
  partialEl.hidden = !rec?.partial;
  exportBtn.disabled = !rec;
  clearBtn.disabled = !rec;
  if (!rec) {
    statusEl.textContent = 'No detection yet for this tab. Use “Detect this page”.';
    return;
  }
  statusEl.textContent = `${rec.url} — ${new Date(rec.detectedAt).toLocaleTimeString()}`;
  if (!rec.detections.length) {
    const li = document.createElement('li');
    li.textContent = rec.partial
      ? 'No technologies detected from available evidence. Enable auto-detect for headers & cookies.'
      : 'No technologies in the built-in database matched this page.';
    listEl.appendChild(li);
    return;
  }
  for (const d of rec.detections) {
    const li = document.createElement('li');
    const head = document.createElement('div');
    head.className = 'tech';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = d.name;
    head.appendChild(name);
    if (d.version) {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = d.version;
      head.appendChild(b);
    }
    const conf = document.createElement('span');
    conf.className = 'badge';
    conf.textContent = `${d.confidence}%`;
    head.appendChild(conf);
    if (d.inferred) {
      const b = document.createElement('span');
      b.className = 'badge inferred';
      b.textContent = 'inferred';
      head.appendChild(b);
    }
    const cats = document.createElement('span');
    cats.className = 'cats';
    cats.textContent = d.categories.join(', ');
    head.appendChild(cats);
    li.appendChild(head);

    if (d.evidence.length) {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Evidence';
      details.appendChild(summary);
      const ul = document.createElement('ul');
      for (const e of d.evidence) {
        const item = document.createElement('li');
        item.textContent = `${e.signal}: ${e.detail}`;
        ul.appendChild(item);
      }
      details.appendChild(ul);
      li.appendChild(details);
    }
    listEl.appendChild(li);
  }
}

// Popup-self-sufficient detect: inject/collect from the popup context
// (a real action-popup click grants activeTab here too), run the engine
// locally, store by URL. The background SW is only an enhancer (headers
// merge via its own record, picked up on a short follow-up poll) — the
// popup never hard-depends on it.
async function detectLocally(tabId: number): Promise<TabRecord> {
  let bundle: SignalBundle | null = null;
  try {
    const res = await extCall<any>('tabs.sendMessage', tabId, { type: MSG.collectRequest });
    bundle = sanitizeBundle(res?.bundle);
  } catch {
    /* not injected yet */
  }
  if (!bundle) {
    await extCall('scripting.executeScript', { target: { tabId }, files: ['content.js'] });
    const res = await extCall<any>('tabs.sendMessage', tabId, { type: MSG.collectRequest });
    bundle = sanitizeBundle(res?.bundle);
  }
  if (!bundle) throw new Error('no signal bundle returned by content script');
  const idx = await loadIndex();
  const { detections, suppressed } = detect(bundle, idx);
  const rec: TabRecord = {
    tabId,
    url: bundle.url,
    detectedAt: new Date().toISOString(),
    partial: bundle.partial,
    detections,
    suppressed,
  };
  await saveLocalRecord(rec);
  // Background merges response headers + cookie names and returns the
  // upgraded record in the same round-trip (tabId is explicit: a popup
  // message has no sender.tab). Local record remains the offline fallback.
  let finalRec = rec;
  try {
    const res = await extCall<any>('runtime.sendMessage', { type: MSG.bundle, tabId, bundle });
    if (res?.record) {
      const merged = pickRecord(rec, res.record as TabRecord);
      if (merged) {
        finalRec = merged;
        await saveLocalRecord(finalRec);
      }
    }
  } catch {
    /* background unavailable: keep local DOM-only record */
  }
  return finalRec;
}

detectBtn.addEventListener('click', async () => {
  if (!activeTabId) return;
  detectBtn.disabled = true;
  statusEl.textContent = 'Detecting…';
  try {
    const rec = await detectLocally(activeTabId);
    render(rec);
  } catch (e) {
    statusEl.textContent = `Could not detect on this page: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    detectBtn.disabled = false;
  }
});

async function refreshAutoState() {
  enableBtn.hidden = false;
  let hasHost = false;
  try {
    hasHost = !!(await extCall<boolean>('permissions.contains', { origins: ['*://*/*'] }));
  } catch {
    /* permissions API unavailable */
  }
  if (!hasHost) {
    enableBtn.textContent = 'Enable Auto-Detect';
    enableBtn.disabled = false;
    return;
  }
  let ok = false;
  try {
    const r = await extCall<any>('runtime.sendMessage', { type: MSG.registerAuto });
    ok = !!r?.ok;
  } catch {
    /* SW waking/failed: permission alone is still enough for headers */
  }
  enableBtn.textContent = ok ? 'Auto-detect is on' : 'Enable Auto-Detect';
  enableBtn.disabled = ok;
}

enableBtn.addEventListener('click', async () => {
  enableBtn.disabled = true;
  try {
    const granted = await extCall<boolean>('permissions.request', {
      permissions: ['cookies', 'webRequest'],
      origins: ['*://*/*'],
    });
    if (granted) {
      await extCall('runtime.sendMessage', { type: MSG.registerAuto }).catch(() => undefined);
      await refreshAutoState();
      statusEl.textContent = 'Auto-detect enabled for sites you visit.';
    } else {
      statusEl.textContent = 'Permission denied — manual detection still works.';
      enableBtn.disabled = false;
    }
  } catch (e) {
    statusEl.textContent = `Could not request permission: ${e instanceof Error ? e.message : String(e)}`;
    enableBtn.disabled = false;
  }
});

exportBtn.addEventListener('click', async () => {
  if (!current) return;
  const payload = {
    exportedAt: new Date().toISOString(),
    url: current.url,
    detectedAt: current.detectedAt,
    partial: current.partial,
    detections: current.detections,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'keryx-detection.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

clearBtn.addEventListener('click', async () => {
  try {
    const all = await readLocalRecords();
    delete all[stripUrlSecrets(activeUrl)];
    await extCall('storage.local.set', { [RECORDS_KEY]: all });
  } catch {
    /* ignore */
  }
  try {
    await extCall('runtime.sendMessage', { type: MSG.clearHistory });
  } catch {
    /* storage may be cleared anyway on next load */
  }
  render(null);
});

void (async () => {
  const tab = await activeTab();
  if (!tab) {
    statusEl.textContent = 'Open a http(s) page to use Keryx.';
    detectBtn.disabled = true;
    enableBtn.disabled = true;
    return;
  }
  activeTabId = tab.id;
  activeUrl = tab.url;
  void refreshAutoState();
  render(await getRecord(activeTabId, activeUrl));
  void ext;
})();
