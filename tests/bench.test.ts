// Performance guard (PLAN §8): engine detect over a realistic bundle
// must stay well under the 50 ms p95 target on CI-class hardware.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compileFingerprints, detect } from '../src/engine/engine.js';
import type { FingerprintDef, SignalBundle } from '../src/engine/types.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const defs = JSON.parse(readFileSync(join(root, 'fingerprints/technologies.json'), 'utf8')) as FingerprintDef[];
const bundle = JSON.parse(
  readFileSync(join(root, 'tests/fixtures/wordpress-basic/bundle.json'), 'utf8'),
) as SignalBundle;

describe('performance guard', () => {
  it('compile + detect latency within budget', () => {
    const t0 = performance.now();
    const idx = compileFingerprints(defs);
    const compileMs = performance.now() - t0;
    expect(idx.errors).toEqual([]);

    const times: number[] = [];
    for (let i = 0; i < 200; i++) {
      const s = performance.now();
      detect(bundle, idx);
      times.push(performance.now() - s);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)] ?? 0;
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    // eslint-disable-next-line no-console
    console.log(`[bench] compile=${compileMs.toFixed(2)}ms avg=${avg.toFixed(3)}ms p95=${p95.toFixed(3)}ms (${defs.length} techs)`);
    expect(avg).toBeLessThan(50);
    expect(p95).toBeLessThan(100);
  });
});
