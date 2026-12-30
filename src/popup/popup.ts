import { MSG, type TabRecord } from '../shared/messages.js';
import { ext, extCall } from '../shared/browser.js';

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const statusEl = $('status');
const listEl = $('list') as HTMLUListElement;
const partialEl = $('partial');
const detectBtn = $('detect') as HTMLButtonElement;
const enableBtn = $('enable-auto') as HTMLButtonElement;
const exportBtn = $('export') as HTMLButtonElement;
const clearBtn = $('clear') as HTMLButtonElement;

let activeTabId: number | null = null;
let current: TabRecord | null = null;

async function activeTab(): Promise<number | null> {
  try {
    const tabs = await extCall<any[]>('tabs.query', { active: true, currentWindow: true });
    const url: string = tabs?.[0]?.url ?? '';
    if (tabs?.[0]?.id && /^https?:\/\//i.test(url)) return tabs[0].id;
    // Fallback: popup UI opened in its own tab (dev/e2e) — pick the most
    // recently used http(s) tab in this window instead of the active one.
    const all = await extCall<any[]>('tabs.query', { currentWindow: true });
    const candidates = (all ?? [])
      .filter((t) => t?.id && /^https?:\/\//i.test(t.url ?? ''))
      .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
    if (candidates[0]?.id) return candidates[0].id;
  } catch {
    /* tabs API unavailable */
  }
  return null;
}

async function getRecord(tabId: number): Promise<TabRecord | null> {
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

async function pollForRecord(tabId: number, previousAt: string | null, tries = 14) {
  for (let i = 0; i < tries; i++) {
    const rec = await getRecord(tabId);
    // Any record renders — including an empty-detection one (render shows
    // the "No technologies detected" state). Previously a stale empty
    // record was ignored and the popup hung on "Detecting…".
    if (rec && (rec.detectedAt !== previousAt || rec.detections.length || i === tries - 1)) {
      render(rec);
      return rec;
    }
    await new Promise((r) => setTimeout(r, 450));
  }
  statusEl.textContent = 'Detection timed out — restricted page or permission denied.';
  return null;
}

detectBtn.addEventListener('click', async () => {
  if (!activeTabId) return;
  detectBtn.disabled = true;
  statusEl.textContent = 'Detecting…';
  const prevAt = current?.detectedAt ?? null;
  try {
    const res = await extCall<any>('runtime.sendMessage', { type: MSG.detectTab, tabId: activeTabId });
    if (res?.error) {
      statusEl.textContent = `Could not detect on this page: ${res.error}`;
      return;
    }
    await pollForRecord(activeTabId, prevAt);
  } catch (e) {
    statusEl.textContent = `Could not detect: ${e instanceof Error ? e.message : String(e)}`;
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
    await extCall('runtime.sendMessage', { type: MSG.clearHistory });
  } catch {
    /* storage may be cleared anyway on next load */
  }
  render(null);
});

void (async () => {
  activeTabId = await activeTab();
  if (!activeTabId) {
    statusEl.textContent = 'Open a http(s) page to use Keryx.';
    detectBtn.disabled = true;
    enableBtn.disabled = true;
    return;
  }
  try {
    const hasHost = await extCall<boolean>('permissions.contains', { origins: ['*://*/*'] });
    enableBtn.hidden = !!hasHost;
  } catch {
    enableBtn.hidden = false;
  }
  render(await getRecord(activeTabId));
  void ext;
})();
