import { describe, expect, it } from 'vitest';
import { compileFingerprints, detect } from '../src/engine/engine.js';
import type { FingerprintDef, SignalBundle } from '../src/engine/types.js';
import { sanitizeBundle } from '../src/shared/sanitize.js';

function bundle(over: Partial<SignalBundle> = {}): SignalBundle {
  return {
    url: 'https://example.com/',
    observedAt: '2026-01-01T00:00:00.000Z',
    partial: false,
    capsHit: [],
    headers: [],
    meta: [],
    scriptUrls: [],
    linkUrls: [],
    resourceUrls: [],
    domMatches: [],
    globals: [],
    cookieNames: [],
    ...over,
  };
}

const defs: FingerprintDef[] = [
  {
    id: 'cms-x',
    name: 'CMS X',
    categories: ['cms'],
    rules: {
      meta: [{ name: 'generator', pattern: '^CMSX\\s+([0-9.]+)', version: 1, confidence: 100 }],
      scriptSrc: [{ pattern: '/cmsx-static/', confidence: 60 }],
    },
    implies: ['lang-y'],
  },
  { id: 'lang-y', name: 'Lang Y', categories: ['backend'], rules: { headers: [{ name: 'x-powered-by', pattern: '^LangY/([0-9.]+)', version: 1, confidence: 100 }] } },
  {
    id: 'weak',
    name: 'Weak',
    categories: ['analytics'],
    rules: { globals: [{ name: 'weakGlobal', confidence: 40 }] },
  },
  {
    id: 'specific',
    name: 'Specific',
    categories: ['cms'],
    rules: { scriptSrc: [{ pattern: '/specific.js', confidence: 100 }, { pattern: 'specific', confidence: 30 }] },
    excludes: ['generic'],
  },
  {
    id: 'generic',
    name: 'Generic',
    categories: ['cms'],
    rules: { scriptSrc: [{ pattern: '/specific\\.js', confidence: 80 }, { pattern: 'generic', confidence: 30 }] },
  },
  {
    id: 'needs-cms',
    name: 'Needs CMS',
    categories: ['ecommerce'],
    rules: { scriptSrc: [{ pattern: '/shop.js', confidence: 100 }] },
    requires: ['cms-x'],
  },
  {
    id: 'single90',
    name: 'Single 90',
    categories: ['hosting'],
    rules: { headers: [{ name: 'x-single90', pattern: '.+', confidence: 90 }] },
  },
  {
    id: 'global-only',
    name: 'Global Only',
    categories: ['analytics'],
    rules: { globals: [{ name: 'globalOnly', confidence: 100 }] },
  },
  {
    id: 'global-capped',
    name: 'Global Capped',
    categories: ['js-frameworks'],
    rules: {
      globals: [{ name: 'capGlobal', confidence: 90 }],
      scriptSrc: [{ pattern: '/cap\\.js', confidence: 20 }],
    },
  },
];

const idx = compileFingerprints(defs);

describe('compile', () => {
  it('has no errors for valid defs', () => {
    expect(idx.errors).toEqual([]);
  });
  it('collects invalid regex instead of throwing', () => {
    const bad = compileFingerprints([
      { id: 'bad', name: 'Bad', categories: ['cms'], rules: { headers: [{ name: 'x', pattern: '([', confidence: 10 }] } },
    ]);
    expect(bad.errors.length).toBe(1);
  });
});

describe('scoring', () => {
  it('emits strong single signal with captured version and implies', () => {
    const { detections } = detect(
      bundle({ meta: [{ name: 'generator', content: 'CMSX 2.4.1' }] }),
      idx,
    );
    const cms = detections.find((d) => d.techId === 'cms-x');
    expect(cms?.version).toBe('2.4.1');
    expect(cms?.inferred).toBe(false);
    const lang = detections.find((d) => d.techId === 'lang-y');
    expect(lang?.inferred).toBe(true);
    expect(lang?.version).toBeUndefined();
  });

  it('corroborates weak signals across types only at threshold', () => {
    const weakOnly = detect(bundle({ globals: [{ name: 'weakGlobal', type: 'object' }] }), idx);
    expect(weakOnly.detections.map((d) => d.techId)).not.toContain('weak');
    expect(weakOnly.suppressed.some((s) => s.techId === 'weak')).toBe(true);
  });

  it('dedupe: same pattern matching twice counts once', () => {
    const { detections } = detect(
      bundle({ scriptUrls: ['https://cdn.example.com/cmsx-static/a.js', 'https://cdn.example.com/cmsx-static/b.js'] }),
      idx,
    );
    // 60 alone < 90 -> suppressed, not emitted twice-counted
    expect(detections.map((d) => d.techId)).not.toContain('cms-x');
  });

  it('emits a strong single signal at the 90 threshold', () => {
    const { detections } = detect(bundle({ headers: [{ name: 'x-single90', value: 'yes' }] }), idx);
    expect(detections.map((d) => d.techId)).toContain('single90');
  });

  it('never emits a technology from globals alone', () => {
    const { detections, suppressed } = detect(
      bundle({ globals: [{ name: 'globalOnly', type: 'object' }] }),
      idx,
    );
    expect(detections.map((d) => d.techId)).not.toContain('global-only');
    expect(suppressed).toContainEqual({ techId: 'global-only', reason: 'globals alone cannot emit' });
  });

  it('caps global contribution at 70 total per technology', () => {
    const { detections } = detect(
      bundle({
        globals: [{ name: 'capGlobal', type: 'object' }],
        scriptUrls: ['https://example.com/cap.js'],
      }),
      idx,
    );
    const capped = detections.find((d) => d.techId === 'global-capped');
    expect(capped?.confidence).toBe(90); // 70 global cap + 20 script, not 110
  });

  it('excludes: winner suppresses loser deterministically', () => {
    const { detections, suppressed } = detect(
      bundle({ scriptUrls: ['https://example.com/specific.js', 'https://example.com/generic.js'] }),
      idx,
    );
    const ids = detections.map((d) => d.techId);
    expect(ids).toContain('specific');
    expect(ids).not.toContain('generic');
    expect(suppressed.some((s) => s.techId === 'generic' && s.reason.includes('excluded by specific'))).toBe(true);
  });

  it('requires: suppressed when requirement missing', () => {
    const { detections, suppressed } = detect(bundle({ scriptUrls: ['https://example.com/shop.js'] }), idx);
    expect(detections.map((d) => d.techId)).not.toContain('needs-cms');
    expect(suppressed.some((s) => s.techId === 'needs-cms')).toBe(true);
  });

  it('requires: emitted when requirement present', () => {
    const { detections } = detect(
      bundle({
        meta: [{ name: 'generator', content: 'CMSX 1.0' }],
        scriptUrls: ['https://example.com/shop.js'],
      }),
      idx,
    );
    expect(detections.map((d) => d.techId)).toContain('needs-cms');
  });

  it('drops invalid version captures', () => {
    const { detections } = detect(
      bundle({ headers: [{ name: 'x-powered-by', value: 'LangY/beta!' }] }),
      idx,
    );
    const lang = detections.find((d) => d.techId === 'lang-y');
    expect(lang?.version).toBeUndefined();
  });
});

describe('sanitizeBundle', () => {
  it('strips query strings and sensitive headers, keeps cookie names only', () => {
    const clean = sanitizeBundle({
      url: 'https://example.com/path?token=secret#frag',
      headers: [
        { name: 'Server', value: 'nginx/1.27.0' },
        { name: 'Set-Cookie', value: 'session=abc' },
        { name: 'Authorization', value: 'Bearer x' },
      ],
      cookieNames: ['_ga', 'bad name'],
      scriptUrls: ['https://cdn.example.com/a.js'],
    });
    expect(clean?.url).toBe('https://example.com/path');
    expect(clean?.headers.map((h) => h.name)).toEqual(['server']);
    expect(clean?.cookieNames).toEqual(['_ga']);
  });

  it('rejects non-http bundles', () => {
    expect(sanitizeBundle({ url: 'chrome://extensions/' })).toBeNull();
    expect(sanitizeBundle(null)).toBeNull();
  });
});
