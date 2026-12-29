// Isolated-world collector. Bounded DOM work, debounced SPA re-scan.
// Sends SignalBundle to background; background merges headers/cookies.
import { DOM_RULES } from '../generated/domRules.js';
import { CAPS, PROBE_EVENT } from '../shared/caps.js';
import { MSG } from '../shared/messages.js';
import type { GlobalMatch, SignalBundle } from '../engine/types.js';
/* eslint-disable @typescript-eslint/no-explicit-any */
const ext: any = (globalThis as any).chrome ?? (globalThis as any).browser;

if (!(globalThis as any).__keryxContentInstalled) {
  (globalThis as any).__keryxContentInstalled = true;

  let cached: SignalBundle | null = null;
  let cachedAt = 0;
  let observerSends = 0;
  let lastDomSignature = '';

  function waitGlobals(timeoutMs = 1200): Promise<{ globals: GlobalMatch[]; timedOut: boolean }> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (globals: GlobalMatch[], timedOut: boolean) => {
        if (settled) return;
        settled = true;
        window.removeEventListener(PROBE_EVENT, onProbe as EventListener);
        resolve({ globals, timedOut });
      };
      const onProbe = (e: Event) => {
        const detail = (e as CustomEvent).detail;
        const globals: GlobalMatch[] = Array.isArray(detail)
          ? detail
              .filter((g) => g && typeof g.name === 'string')
              .map((g) => ({ name: String(g.name).slice(0, 128), type: typeof g.type === 'string' ? g.type.slice(0, 32) : undefined }))
              .slice(0, CAPS.globals)
          : [];
        finish(globals, false);
      };
      window.addEventListener(PROBE_EVENT, onProbe as EventListener);
      try {
        const script = document.createElement('script');
        script.src = ext.runtime.getURL('probe-main.js');
        script.addEventListener('error', () => finish([], true), { once: true });
        (document.documentElement || document.head).appendChild(script);
        script.remove();
      } catch {
        finish([], true);
        return;
      }
      setTimeout(() => finish([], true), timeoutMs);
    });
  }

  async function collect(force = false): Promise<SignalBundle> {
    const now = Date.now();
    if (!force && cached && now - cachedAt < 2000) return cached;

    const capsHit: string[] = [];
    const globalsPromise = waitGlobals();

    const meta: SignalBundle['meta'] = [];
    document.querySelectorAll('meta').forEach((el) => {
      if (meta.length >= CAPS.meta) return;
      const content = el.getAttribute('content')?.slice(0, CAPS.metaContentChars);
      if (!content) return;
      const item: SignalBundle['meta'][number] = { content };
      const name = el.getAttribute('name');
      const property = el.getAttribute('property');
      const httpEquiv = el.getAttribute('http-equiv');
      if (name) item.name = name.slice(0, 64);
      if (property) item.property = property.slice(0, 64);
      if (httpEquiv) item.httpEquiv = httpEquiv.slice(0, 64);
      meta.push(item);
    });

    const scriptUrls = Array.from(document.querySelectorAll('script[src]'))
      .slice(0, CAPS.scriptUrls)
      .map((el) => (el as HTMLScriptElement).src)
      .filter(Boolean);
    const linkUrls = Array.from(document.querySelectorAll('link[href]'))
      .slice(0, CAPS.linkUrls)
      .map((el) => (el as HTMLLinkElement).href)
      .filter(Boolean);

    let resourceUrls: string[] = [];
    try {
      resourceUrls = performance
        .getEntriesByType('resource')
        .map((e) => e.name)
        .slice(-CAPS.resourceUrls);
    } catch {
      capsHit.push('resource-timing-unavailable');
    }

    const domMatches: SignalBundle['domMatches'] = [];
    for (const rule of DOM_RULES) {
      if (domMatches.length >= CAPS.domMatches) {
        if (!capsHit.includes('dom-cap')) capsHit.push('dom-cap');
        break;
      }
      let nodes: NodeListOf<Element>;
      try {
        nodes = document.querySelectorAll(rule.selector);
      } catch {
        continue; // invalid selector in authored data: validator should catch, stay safe
      }
      nodes.forEach((el, i) => {
        if (i >= 2 || domMatches.length >= CAPS.domMatches) return;
        const item: SignalBundle['domMatches'][number] = { selector: rule.selector };
        if (el.tagName) item.tag = el.tagName.toLowerCase();
        if (el.id) item.id = el.id.slice(0, 128);
        if (el.classList.length) item.classes = Array.from(el.classList).slice(0, 20);
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, CAPS.domTextChars);
        if (text) item.text = text;
        domMatches.push(item);
      });
    }
    if (document.querySelectorAll('*').length > 5000) capsHit.push('dom-walk-cap');

    const { globals, timedOut } = await globalsPromise;
    if (timedOut) capsHit.push('probe-timeout');

    const bundle: SignalBundle = {
      url: location.href,
      observedAt: new Date().toISOString(),
      partial: timedOut,
      capsHit,
      headers: [],
      meta,
      scriptUrls,
      linkUrls,
      resourceUrls,
      domMatches,
      globals,
      cookieNames: [],
    };
    cached = bundle;
    cachedAt = Date.now();
    return bundle;
  }

  function sendBundle(bundle: SignalBundle) {
    try {
      const p = ext.runtime.sendMessage({ type: MSG.bundle, bundle });
      if (p && typeof p.catch === 'function') p.catch(() => undefined);
    } catch {
      /* background unreachable (e.g. extension reloading): bundle dropped */
    }
  }

  ext.runtime.onMessage.addListener((msg: any, _sender: any, sendResponse: any) => {
    if (!msg || msg.type !== MSG.collectRequest) return undefined;
    collect(true).then((bundle) => {
      sendBundle(bundle);
      sendResponse({ ok: true, bundle });
    });
    return true;
  });

  // Initial automatic collection (document_idle when registered/injected).
  collect(true).then((bundle) => {
    lastDomSignature = bundle.domMatches.map((d) => d.selector).join('|');
    sendBundle(bundle);
  });

  // SPA: re-scan (debounced) when DOM markers change.
  let debounce: ReturnType<typeof setTimeout> | undefined;
  try {
    const observer = new MutationObserver(() => {
      if (observerSends >= 20) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(async () => {
        if (observerSends >= 20) return;
        const bundle = await collect(true);
        const sig = bundle.domMatches.map((d) => d.selector).join('|');
        if (sig !== lastDomSignature) {
          lastDomSignature = sig;
          observerSends++;
          sendBundle(bundle);
        }
      }, 800);
    });
    if (document.documentElement) {
      observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
    }
  } catch {
    /* MutationObserver unavailable: static pages still work */
  }
}
