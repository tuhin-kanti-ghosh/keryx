// Detection engine: compile fingerprints -> index -> score bundles.
// Scoring (see PLAN §6.1): unique pattern confidences sum; emit at >= 90.
// MAIN-probe globals are capped at 70 total per technology and cannot emit alone.
import type {
  Detection,
  DetectResult,
  EvidenceItem,
  FingerprintDef,
  SignalBundle,
  Suppressed,
  UrlRule,
} from './types.js';
import { truncateEvidence } from '../shared/sanitize.js';

const EMIT_THRESHOLD = 90;
const GLOBAL_CONFIDENCE_CAP = 70;
const VERSION_RE = /^[0-9]+(?:\.[0-9A-Za-z-]+)*$/;

interface Compiled<T> {
  techId: string;
  rule: T;
  regex: RegExp;
}

export interface EngineIndex {
  defs: Map<string, FingerprintDef>;
  headers: Map<string, Compiled<{ pattern: string; confidence: number; version?: number }>[]>;
  meta: Map<string, Compiled<{ pattern: string; confidence: number; version?: number }>[]>;
  scriptSrc: Compiled<UrlRule>[];
  css: Compiled<UrlRule>[];
  pageUrl: Compiled<UrlRule>[];
  cookiesExact: Map<string, { techId: string; confidence: number }[]>;
  cookiesPrefix: { techId: string; name: string; confidence: number }[];
  dom: Map<string, Compiled<{ selector: string; confidence: number; textPattern?: string; version?: number }>[]>;
  globals: Map<string, { techId: string; confidence: number }[]>;
  errors: string[];
}

function compileOne<T>(
  errors: string[],
  techId: string,
  rule: T,
  pattern: string,
): Compiled<T> | null {
  try {
    return { techId, rule, regex: new RegExp(pattern, 'i') };
  } catch (e) {
    errors.push(`${techId}: invalid pattern ${JSON.stringify(pattern)}: ${(e as Error).message}`);
    return null;
  }
}

export function compileFingerprints(defs: FingerprintDef[]): EngineIndex {
  const idx: EngineIndex = {
    defs: new Map(),
    headers: new Map(),
    meta: new Map(),
    scriptSrc: [],
    css: [],
    pageUrl: [],
    cookiesExact: new Map(),
    cookiesPrefix: [],
    dom: new Map(),
    globals: new Map(),
    errors: [],
  };
  const push = <K, V>(map: Map<K, V[]>, key: K, val: V) => {
    const arr = map.get(key);
    if (arr) arr.push(val);
    else map.set(key, [val]);
  };

  for (const def of defs) {
    idx.defs.set(def.id, def);
    const r = def.rules;
    if (!r) continue;

    for (const rule of r.headers ?? []) {
      const c = compileOne(idx.errors, def.id, rule, rule.pattern);
      if (c) push(idx.headers, rule.name.toLowerCase(), c);
    }
    for (const rule of r.meta ?? []) {
      const c = compileOne(idx.errors, def.id, rule, rule.pattern);
      if (!c) continue;
      if (rule.name) push(idx.meta, `name:${rule.name.toLowerCase()}`, c);
      if (rule.property) push(idx.meta, `property:${rule.property.toLowerCase()}`, c);
      if (rule.httpEquiv) push(idx.meta, `http-equiv:${rule.httpEquiv.toLowerCase()}`, c);
      if (!rule.name && !rule.property && !rule.httpEquiv) {
        push(idx.meta, 'any:', c);
      }
    }
    for (const rule of r.scriptSrc ?? []) {
      const c = compileOne(idx.errors, def.id, rule, rule.pattern);
      if (c) idx.scriptSrc.push(c);
    }
    for (const rule of r.css ?? []) {
      const c = compileOne(idx.errors, def.id, rule, rule.pattern);
      if (c) idx.css.push(c);
    }
    for (const rule of r.pageUrl ?? []) {
      const c = compileOne(idx.errors, def.id, rule, rule.pattern);
      if (c) idx.pageUrl.push(c);
    }
    for (const rule of r.cookies ?? []) {
      if (rule.prefix) {
        idx.cookiesPrefix.push({ techId: def.id, name: rule.name, confidence: rule.confidence });
      } else {
        push(idx.cookiesExact, rule.name, { techId: def.id, confidence: rule.confidence });
      }
    }
    for (const rule of r.dom ?? []) {
      const c = compileOne(idx.errors, def.id, rule, rule.textPattern ?? '(?:)');
      // textPattern is optional; selector match alone still counts.
      const item = { techId: def.id, rule, regex: c?.regex ?? /(?:)/ };
      push(idx.dom, rule.selector, item);
    }
    for (const rule of r.globals ?? []) {
      push(idx.globals, rule.name, { techId: def.id, confidence: rule.confidence });
    }
  }
  return idx;
}

interface Candidate {
  def: FingerprintDef;
  raw: number;
  globalRaw: number;
  hasNonGlobal: boolean;
  evidence: EvidenceItem[];
  seen: Set<string>;
  version?: { value: string; score: number };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function hostAllowed(rule: UrlRule, url: string): boolean {
  if (!rule.hostSuffixes?.length) return true;
  const host = hostOf(url);
  if (!host) return true; // relative URL: path pattern decides
  return rule.hostSuffixes.some((s) => {
    const suffix = s.toLowerCase().replace(/^\./, '');
    return host === suffix || host.endsWith(`.${suffix}`);
  });
}

function validVersion(v: string | undefined): string | undefined {
  if (!v || v.length > 32 || !VERSION_RE.test(v)) return undefined;
  return v;
}

export function detect(bundle: SignalBundle, idx: EngineIndex): DetectResult {
  const candidates = new Map<string, Candidate>();
  const get = (techId: string): Candidate | null => {
    const def = idx.defs.get(techId);
    if (!def) return null;
    let c = candidates.get(techId);
    if (!c) {
      c = { def, raw: 0, globalRaw: 0, hasNonGlobal: false, evidence: [], seen: new Set() };
      candidates.set(techId, c);
    }
    return c;
  };

  const add = (
    techId: string,
    key: string,
    confidence: number,
    evidence: EvidenceItem,
    versionValue?: string,
  ) => {
    const c = get(techId);
    if (!c || c.seen.has(key)) return;
    c.seen.add(key);
    if (evidence.signal === 'js-global') {
      const contribution = Math.max(0, Math.min(confidence, GLOBAL_CONFIDENCE_CAP - c.globalRaw));
      c.globalRaw += contribution;
      c.raw += contribution;
    } else {
      c.hasNonGlobal = true;
      c.raw += confidence;
    }
    c.evidence.push({
      ...evidence,
      detail: truncateEvidence(evidence.detail),
      ...(evidence.pattern ? { pattern: truncateEvidence(evidence.pattern) } : {}),
    });
    const v = validVersion(versionValue);
    if (v && (!c.version || confidence > c.version.score)) {
      c.version = { value: v, score: confidence };
    }
  };

  const testPattern = (
    techId: string,
    confidence: number,
    regex: RegExp,
    pattern: string,
    versionGroup: number | undefined,
    input: string,
    signal: string,
    detail: string,
  ) => {
    const m = regex.exec(input.slice(0, 4096));
    if (!m) return;
    add(techId, `${signal}|${pattern}|${m[0]}`, confidence, { signal, detail, pattern }, versionGroup ? m[versionGroup] : undefined);
  };

  // Headers (by name)
  for (const h of bundle.headers) {
    for (const c of idx.headers.get(h.name.toLowerCase()) ?? []) {
      testPattern(c.techId, c.rule.confidence, c.regex, c.rule.pattern, c.rule.version, h.value, 'header', `${h.name}: ${h.value}`);
    }
  }

  // Meta (by name/property/http-equiv)
  for (const m of bundle.meta) {
    const keys = [
      m.name ? `name:${m.name.toLowerCase()}` : null,
      m.property ? `property:${m.property.toLowerCase()}` : null,
      m.httpEquiv ? `http-equiv:${m.httpEquiv.toLowerCase()}` : null,
      'any:',
    ].filter(Boolean) as string[];
    for (const key of keys) {
      for (const c of idx.meta.get(key) ?? []) {
        testPattern(c.techId, c.rule.confidence, c.regex, c.rule.pattern, c.rule.version, m.content, 'meta', `${key} = ${m.content}`);
      }
    }
  }

  // Script + resource URLs
  const scriptLike = [...new Set([...bundle.scriptUrls, ...bundle.resourceUrls])];
  for (const url of scriptLike) {
    for (const c of idx.scriptSrc) {
      if (!hostAllowed(c.rule, url)) continue;
      testPattern(c.techId, c.rule.confidence, c.regex, c.rule.pattern, c.rule.version, url, 'script-url', url);
    }
  }
  // CSS URLs
  for (const url of bundle.linkUrls) {
    for (const c of idx.css) {
      if (!hostAllowed(c.rule, url)) continue;
      testPattern(c.techId, c.rule.confidence, c.regex, c.rule.pattern, c.rule.version, url, 'css-url', url);
    }
  }
  // Page URL patterns
  for (const c of idx.pageUrl) {
    if (!hostAllowed(c.rule, bundle.url)) continue;
    testPattern(c.techId, c.rule.confidence, c.regex, c.rule.pattern, c.rule.version, bundle.url, 'page-url', bundle.url);
  }

  // Cookies (names only)
  for (const name of bundle.cookieNames) {
    for (const hit of idx.cookiesExact.get(name) ?? []) {
      add(hit.techId, `cookie|${name}`, hit.confidence, { signal: 'cookie', detail: `${name} (value redacted)` });
    }
    for (const hit of idx.cookiesPrefix) {
      if (name.startsWith(hit.name)) {
        add(hit.techId, `cookie-prefix|${hit.name}`, hit.confidence, { signal: 'cookie', detail: `${name} (value redacted)` });
      }
    }
  }

  // DOM selector matches (collected in page)
  for (const d of bundle.domMatches) {
    for (const c of idx.dom.get(d.selector) ?? []) {
      if (c.rule.textPattern) {
        if (!d.text || !c.regex.test(d.text.slice(0, 4096))) continue;
        const m = c.regex.exec(d.text);
        add(c.techId, `dom|${d.selector}|text`, c.rule.confidence, { signal: 'dom', detail: `${d.selector} text: ${d.text}` }, c.rule.version ? m?.[c.rule.version] : undefined);
      } else {
        const detail = [d.tag, d.id ? `#${d.id}` : '', d.classes?.length ? `.${d.classes.join('.')}` : ''].join('');
        add(c.techId, `dom|${d.selector}`, c.rule.confidence, { signal: 'dom', detail: `${d.selector} -> ${detail}` });
      }
    }
  }

  // JS globals (page-reported via MAIN probe)
  for (const g of bundle.globals) {
    for (const hit of idx.globals.get(g.name) ?? []) {
      add(hit.techId, `global|${g.name}`, hit.confidence, { signal: 'js-global', detail: `${g.name} (page-reported${g.type ? `, typeof ${g.type}` : ''})` });
    }
  }

  // Emit + resolve relationships
  const suppressed: Suppressed[] = [];
  const emitted = new Map<string, Candidate>();
  for (const c of candidates.values()) {
    if (!c.hasNonGlobal) {
      suppressed.push({ techId: c.def.id, reason: 'globals alone cannot emit' });
    } else if (c.raw >= EMIT_THRESHOLD) {
      emitted.set(c.def.id, c);
    } else {
      suppressed.push({ techId: c.def.id, reason: `score ${c.raw} < ${EMIT_THRESHOLD}` });
    }
  }

  // Excludes: higher raw wins; deterministic tie-break by techId.
  const byScore = [...emitted.values()].sort((a, b) => b.raw - a.raw || a.def.id.localeCompare(b.def.id));
  const alive = new Set(emitted.keys());
  for (const c of byScore) {
    if (!alive.has(c.def.id)) continue;
    for (const other of c.def.excludes ?? []) {
      if (alive.has(other) && other !== c.def.id) {
        const oc = emitted.get(other);
        if (oc && c.raw >= oc.raw) {
          alive.delete(other);
          suppressed.push({ techId: other, reason: `excluded by ${c.def.id}` });
        }
      }
    }
  }
  for (const id of [...alive]) {
    const c = emitted.get(id);
    if (c && (c.def.excludes ?? []).some((x) => alive.has(x) && (emitted.get(x)?.raw ?? 0) > c.raw)) {
      // handled above via winner pass; keep for safety
    }
  }

  // Requires: iterate until fixpoint.
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...alive]) {
      const c = emitted.get(id);
      const missing = (c?.def.requires ?? []).filter((r) => !alive.has(r));
      if (missing.length) {
        alive.delete(id);
        suppressed.push({ techId: id, reason: `requires missing: ${missing.join(', ')}` });
        changed = true;
      }
    }
  }

  const detections: Detection[] = [];
  const queue: { techId: string; from: string }[] = [];
  for (const id of alive) {
    const c = emitted.get(id);
    if (!c) continue;
    detections.push({
      techId: c.def.id,
      name: c.def.name,
      categories: c.def.categories,
      confidence: Math.min(100, c.raw),
      ...(c.version ? { version: c.version.value } : {}),
      inferred: false,
      evidence: c.evidence,
    });
    for (const imp of c.def.implies ?? []) queue.push({ techId: imp, from: id });
  }

  // Implies (BFS, cycle-safe). Inferred detections never carry versions.
  const have = new Set(detections.map((d) => d.techId));
  const seenImply = new Set<string>();
  while (queue.length) {
    const { techId, from } = queue.shift() as { techId: string; from: string };
    if (have.has(techId) || seenImply.has(techId)) continue;
    seenImply.add(techId);
    const def = idx.defs.get(techId);
    if (!def) continue;
    const missingReq = (def.requires ?? []).filter((r) => !have.has(r) && !alive.has(r));
    if (missingReq.length) {
      suppressed.push({ techId, reason: `implied by ${from} but requires missing: ${missingReq.join(', ')}` });
      continue;
    }
    have.add(techId);
    detections.push({
      techId: def.id,
      name: def.name,
      categories: def.categories,
      confidence: 85,
      inferred: true,
      evidence: [{ signal: 'implies', detail: `implied by ${idx.defs.get(from)?.name ?? from}` }],
    });
    for (const imp of def.implies ?? []) queue.push({ techId: imp, from: techId });
  }

  detections.sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name));
  return { detections, suppressed };
}
