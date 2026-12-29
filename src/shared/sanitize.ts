import type { SignalBundle } from '../engine/types.js';
import { CAPS } from './caps.js';

const SENSITIVE_HEADERS = new Set([
  'set-cookie',
  'cookie',
  'authorization',
  'proxy-authorization',
]);

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}

function strArray(v: unknown, maxItems: number, maxChars: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v.slice(0, maxItems)) {
    const s = str(item, maxChars);
    if (s) out.push(s);
  }
  return out;
}

export function stripUrlSecrets(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}`;
  } catch {
    return raw.split(/[?#]/)[0] ?? '';
  }
}

/** Validate + cap an untrusted bundle (from content script / storage). Returns null if unusable. */
export function sanitizeBundle(input: unknown): SignalBundle | null {
  if (!input || typeof input !== 'object') return null;
  const b = input as Record<string, unknown>;
  const urlRaw = str(b.url, CAPS.urlChars);
  if (!/^https?:\/\//i.test(urlRaw)) return null;
  const url = stripUrlSecrets(urlRaw);

  const headers: SignalBundle['headers'] = [];
  if (Array.isArray(b.headers)) {
    for (const h of b.headers.slice(0, CAPS.headers)) {
      if (!h || typeof h !== 'object') continue;
      const rec = h as Record<string, unknown>;
      const name = str(rec.name, 64).toLowerCase();
      if (!name || SENSITIVE_HEADERS.has(name)) continue;
      headers.push({ name, value: str(rec.value, CAPS.headerValueChars) });
    }
  }

  const meta: SignalBundle['meta'] = [];
  if (Array.isArray(b.meta)) {
    for (const m of b.meta.slice(0, CAPS.meta)) {
      if (!m || typeof m !== 'object') continue;
      const rec = m as Record<string, unknown>;
      const item: SignalBundle['meta'][number] = {
        content: str(rec.content, CAPS.metaContentChars),
      };
      const name = str(rec.name, 64);
      const property = str(rec.property, 64);
      const httpEquiv = str(rec.httpEquiv, 64);
      if (name) item.name = name;
      if (property) item.property = property;
      if (httpEquiv) item.httpEquiv = httpEquiv;
      if (item.content) meta.push(item);
    }
  }

  const domMatches: SignalBundle['domMatches'] = [];
  if (Array.isArray(b.domMatches)) {
    for (const d of b.domMatches.slice(0, CAPS.domMatches)) {
      if (!d || typeof d !== 'object') continue;
      const rec = d as Record<string, unknown>;
      const selector = str(rec.selector, 256);
      if (!selector) continue;
      const item: SignalBundle['domMatches'][number] = { selector };
      const tag = str(rec.tag, 32);
      const id = str(rec.id, 128);
      const text = str(rec.text, CAPS.domTextChars);
      if (tag) item.tag = tag;
      if (id) item.id = id;
      if (text) item.text = text;
      item.classes = strArray(rec.classes, 20, 64);
      domMatches.push(item);
    }
  }

  const globals: SignalBundle['globals'] = [];
  if (Array.isArray(b.globals)) {
    for (const g of b.globals.slice(0, CAPS.globals)) {
      if (!g || typeof g !== 'object') continue;
      const rec = g as Record<string, unknown>;
      const name = str(rec.name, 128);
      if (!name) continue;
      const item: SignalBundle['globals'][number] = { name };
      const type = str(rec.type, 32);
      if (type) item.type = type;
      globals.push(item);
    }
  }

  const cookieNames = strArray(b.cookieNames, CAPS.cookieNames, 128).filter((n) =>
    /^[!#$%&'*+\-.0-9A-Z^_`a-z|~]+$/.test(n),
  );

  return {
    url,
    observedAt: str(b.observedAt, 40) || new Date().toISOString(),
    partial: b.partial === true,
    capsHit: strArray(b.capsHit, 20, 64),
    headers,
    meta,
    scriptUrls: strArray(b.scriptUrls, CAPS.scriptUrls, CAPS.urlChars),
    linkUrls: strArray(b.linkUrls, CAPS.linkUrls, CAPS.urlChars),
    resourceUrls: strArray(b.resourceUrls, CAPS.resourceUrls, CAPS.urlChars),
    domMatches,
    globals,
    cookieNames,
  };
}

export function truncateEvidence(s: string): string {
  return s.length > CAPS.evidenceChars ? `${s.slice(0, CAPS.evidenceChars)}…` : s;
}
