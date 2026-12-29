# ADR 0001: esbuild + explicit manifests instead of WXT (MVP)

**Status:** Accepted for MVP (deviation from PLAN.md §2.4 recommendation).

PLAN.md recommended WXT-on-Vite with CRXJS as fallback. Implementation
chose plain esbuild with two committed manifests (`src/manifests/`)
because Keryx's trust story *is* its permission manifest: explicit,
reviewable, browser-specific files beat framework-generated output for
audit, and the dual background (`service_worker` + `scripts`) and
MAIN-world differences are visible in diffs rather than hidden in
convention magic. Cost: we own ~120 lines of `scripts/build.mjs`
(entry bundling, generated selector/global lists, dist assembly).

Exit condition: if dev-loop reload pain (no HMR) outweighs auditability,
swap the bundler for WXT/CRXJS. Engine, collectors, and popup do not
import bundler APIs, so the swap is build-script-only.
