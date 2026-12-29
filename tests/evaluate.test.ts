// Labeled-fixture evaluation over the REAL authored fingerprint database.
// bundle.json = collector-equivalent SignalBundle captured from page.html.
// Reports precision/recall per case; negative fixtures must yield zero FP.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { compileFingerprints, detect } from '../src/engine/engine.js';
import type { FingerprintDef, SignalBundle } from '../src/engine/types.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const defs = JSON.parse(readFileSync(join(root, 'fingerprints/technologies.json'), 'utf8')) as FingerprintDef[];
const idx = compileFingerprints(defs);

interface Expected {
  include: string[];
  exclude: string[];
  versions?: Record<string, string>;
}

const fixtureCases = readdirSync(join(root, 'tests/fixtures'), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

describe('fingerprint database', () => {
  it('compiles with zero errors', () => {
    expect(idx.errors).toEqual([]);
    expect(defs.length).toBeGreaterThanOrEqual(40);
  });
});

for (const name of fixtureCases) {
  describe(`fixture ${name}`, () => {
    const dir = join(root, 'tests/fixtures', name);
    const bundle = JSON.parse(readFileSync(join(dir, 'bundle.json'), 'utf8')) as SignalBundle;
    const expected = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as Expected;

    it('detects expected technologies with expected versions', () => {
      const { detections } = detect(bundle, idx);
      const byId = new Map(detections.map((d) => [d.techId, d]));
      for (const id of expected.include) {
        expect(byId.has(id), `missing ${id}; got ${[...byId.keys()].join(', ')}`).toBe(true);
      }
      for (const id of expected.exclude) {
        expect(byId.has(id), `unexpected false positive ${id}`).toBe(false);
      }
      for (const [id, version] of Object.entries(expected.versions ?? {})) {
        expect(byId.get(id)?.version, `${id} version`).toBe(version);
        expect(byId.get(id)?.inferred, `${id} must be directly observed`).toBe(false);
      }
      // Recall: all emitted detections (incl. inferred) count as predicted.
      // Precision: only direct (non-inferred) emissions can be false positives.
      const predictedAll = new Set(detections.map((d) => d.techId));
      const predictedDirect = new Set(detections.filter((d) => !d.inferred).map((d) => d.techId));
      const truth = new Set(expected.include);
      const tp = [...truth].filter((id) => predictedAll.has(id)).length;
      const fp = [...predictedDirect].filter((id) => !truth.has(id)).length;
      const fn = truth.size - tp;
      const precision = predictedDirect.size ? tp / Math.max(predictedDirect.size, tp) : 1;
      const recall = truth.size ? tp / truth.size : 1;
      // eslint-disable-next-line no-console
      console.log(`[evaluate] ${name}: precision=${precision.toFixed(2)} recall=${recall.toFixed(2)} tp=${tp} fp=${fp} fn=${fn}`);
      expect(fp, `false positives in ${name}: ${[...predictedDirect].filter((id) => !truth.has(id)).join(', ')}`).toBe(0);
      expect(fn).toBe(0);
    });
  });
}
