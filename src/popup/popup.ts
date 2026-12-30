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

async function getRecord(tabId: number, url: string): Promise<TabRecord | null> {
  const key = stripUrlSecrets(url);
  const local = (await readLocalRecords())[key];
  if (local) return local;
  try {
    const res = await extCall<any>('runtime.sendMessage', { type: MSG.getTab, tabId });
    return res?.record ?? null;
  } catch {
    return null;
  }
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
    li.textContent = 'No technologies detected from available evidence.';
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
  // Fire-and-forget: background merges headers/cookies and may produce a
  // richer record; popup polls briefly and upgrades if it appears.
  void extCall('runtime.sendMessage', { type: MSG.bundle, bundle }).catch(() => undefined);
  return rec;
}

async function pollForBackgroundRecord(tabId: number, afterAt: string, tries = 4) {
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, 400));
    try {
      const res = await extCall<any>('runtime.sendMessage', { type: MSG.getTab, tabId });
      const rec = res?.record as TabRecord | undefined;
      if (rec && rec.detectedAt > afterAt && rec.detections.length >= (current?.detections.length ?? 0)) {
        await saveLocalRecord(rec);
        render(rec);
        return;
      }
    } catch {
      return;
    }
  }
}

detectBtn.addEventListener('click', async () => {
  if (!activeTabId) return;
  detectBtn.disabled = true;
  statusEl.textContent = 'Detecting…';
  try {
    const rec = await detectLocally(activeTabId);
    render(rec);
    void pollForBackgroundRecord(activeTabId, rec.detectedAt);
  } catch (e) {
    statusEl.textContent = `Could not detect on this page: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    detectBtn.disabled = false;
  }
});

enableBtn.addEventListener('click', async () => {
  enableBtn.disabled = true;
  try {
    const granted = await extCall<boolean>('permissions.request', {
      permissions: ['cookies', 'webRequest'],
      origins: ['*://*/*'],
    });
    if (granted) {
      await extCall('runtime.sendMessage', { type: MSG.registerAuto }).catch(() => undefined);
      statusEl.textContent = 'Auto-detect enabled for sites you visit.';
      enableBtn.hidden = true;
    } else {
      statusEl.textContent = 'Permission denied — manual detection still works.';
    }
  } catch (e) {
    statusEl.textContent = `Could not request permission: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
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
  try {
    const hasHost = await extCall<boolean>('permissions.contains', { origins: ['*://*/*'] });
    enableBtn.hidden = !!hasHost;
  } catch {
    enableBtn.hidden = false;
  }
  render(await getRecord(activeTabId, activeUrl));
  void ext;
})();
