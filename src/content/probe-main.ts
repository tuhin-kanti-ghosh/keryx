// MAIN-world probe. Runs in the page realm: cannot use extension APIs,
// and the page can observe/spoof it. Answers only: for each candidate
// global name, does it exist (and typeof). Re-runnable (no install guard).
import { PROBE_GLOBALS } from '../generated/probeGlobals.js';
import { PROBE_EVENT } from '../shared/caps.js';

try {
  const w = window as unknown as Record<string, unknown>;
  const found: { name: string; type?: string }[] = [];
  for (const name of PROBE_GLOBALS) {
    try {
      if (name in w && w[name] !== undefined) {
        found.push({ name, type: typeof w[name] });
      }
    } catch {
      // Cross-realm accessors can throw; treat as absent.
    }
  }
  window.dispatchEvent(new CustomEvent(PROBE_EVENT, { detail: found }));
} catch {
  // Probe must never break the page.
}
