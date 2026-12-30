// Regression tests against the REAL authored fingerprint database.
// Covers the "No technologies detected" bug: strong single-signal rules at
// confidence 90 were authored but could never reach the emit threshold.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compileFingerprints, detect } from '../src/engine/engine.js';
import type { FingerprintDef, SignalBundle } from '../src/engine/types.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const defs = JSON.parse(readFileSync(join(root, 'fingerprints/technologies.json'), 'utf8')) as FingerprintDef[];
const idx = compileFingerprints(defs);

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

const ids = (over: Partial<SignalBundle>) =>
  detect(bundle(over), idx).detections.map((d) => d.techId);

describe('real-world calibration', () => {
  it('emits strong single-signal 90 fingerprints', () => {
    expect(ids({ headers: [{ name: 'x-vercel-id', value: 'abc' }] })).toContain('vercel');
    expect(ids({ headers: [{ name: 'x-nf-request-id', value: 'abc' }] })).toContain('netlify');
    expect(ids({ scriptUrls: ['https://cdn.segment.com/analytics.js/v1/x/analytics.min.js'] })).toContain('segment');
    expect(ids({ scriptUrls: ['https://static.hotjar.com/c/hotjar-1.js'] })).toContain('hotjar');
  });

  it('does not label github.com as GitHub Pages', () => {
    const got = ids({
      url: 'https://github.com/tuhin-kanti-ghosh/keryx',
      headers: [
        { name: 'server', value: 'github.com' },
        { name: 'x-frame-options', value: 'deny' },
        { name: 'x-github-request-id', value: '100A:29C657:B1DB94:FA6E05:6B34D44D' },
      ],
    });
    expect(got).not.toContain('github-pages');
    expect(got).toContain('github');
  });

  it('emits github-pages on github.io even when headers are unavailable', () => {
    const got = ids({ url: 'https://tuhin-kanti-ghosh.github.io/' });
    expect(got).toContain('github-pages');
    expect(got).not.toContain('github');
  });

  it('detects YouTube on youtube.com', () => {
    expect(ids({ url: 'https://www.youtube.com/watch?v=abc' })).toContain('youtube');
    expect(ids({ url: 'https://studio.youtube.com/channel/x' })).toContain('youtube');
  });

  it('caps globals at 70 contribution and never emits from globals alone', () => {
    expect(ids({ globals: [{ name: '__remixContext', type: 'object' }] })).not.toContain('remix');
    const corroborated = detect(
      bundle({
        globals: [{ name: '__remixContext', type: 'object' }],
        scriptUrls: ['https://example.com/build/root-abc123.js'],
      }),
      idx,
    );
    expect(corroborated.detections.map((d) => d.techId)).toContain('remix');
    const remix = corroborated.detections.find((d) => d.techId === 'remix');
    expect(remix?.confidence).toBe(100);
  });
});
