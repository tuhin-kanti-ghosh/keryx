# Project Keryx — Implementation Plan

**Status:** Approved and implemented (MVP v0.1.0). Build-tool deviation
recorded in `docs/adr/0001-build-tool.md` (explicit esbuild manifests
instead of WXT). Verified: `validate`, `build`, `typecheck`, 17 Vitest
tests, Brave Chromium E2E smoke (`npm run e2e`). Firefox runtime testing
pending a local Firefox install.
**Date:** 2026-12-30
**Working name:** Keryx (open-source web technology detector, browser extension)

> Decisions marked **[DECISION NEEDED]** need your approval or change at the
> Phase 1 gate. Everything else is a recommendation with rationale.

---

## 0. Environment inspection (verified 2026-12-30)

| Item | Finding |
|---|---|
| Workspace | `/home/tuhin/Projects` — **not** a git repo. No existing `keryx/` project; created empty dir only to hold this plan. |
| Node / npm | Node `v26.15.0`, npm `12.2.3`, registry `https://registry.npmjs.org/` |
| pnpm / yarn / corepack | **Not found** on PATH. Recommendation below pins npm to match local tooling; pnpm is documented as an alternative, not assumed. |
| Git | `2.56.1` available. |
| Browsers installed | **Brave 159.1.101.67** present. Chrome/Chromium/Firefox **not on PATH** — must be installed before Phase 3/6 manual + Firefox testing. |
| Playwright cache | Only `chromium_headless_shell-1254` present. Full Chromium needed for extension E2E (`npx playwright install chromium`). Headless shell cannot load extensions. |
| Disk | 279 GB free on workspace volume. |

**Implication:** Greenfield repo. No legacy code to match. Local dev can start
with Brave (Chromium) unpacked; Firefox verification is blocked until Firefox
is installed — tracked as a Phase 6 acceptance item, not a silent gap.

---

## 1. Requirements and scope

### 1.1 MVP (Phase 2–4) — in scope

- Chromium (Chrome, Brave, Edge) + Firefox WebExtension, Manifest V3.
- Automatic detection on visited pages **after the user grants host access**
  (see §7 permission strategy) + manual "Detect this page" fallback via
  `activeTab` when broad access was denied/never granted.
- Popup: technology name, category, icon placeholder/initial, version **only
  when evidence reliably carries it**, confidence, expandable evidence list,
  refresh, export JSON, clear local history.
- Categories for MVP: CMS, JS frameworks, JS libraries, web servers, backend
  frameworks, e-commerce, CDN, analytics, hosting, CSS frameworks, tag
  managers, payment integrations.
- Signals: response headers, HTML meta, script/link URLs, DOM
  elements/attributes, observed resource URLs, URL patterns, cookie **names**
  (opt-in, see §7), JS globals via MAIN-world probe (opt-in evidence, see §5).
- Local-only storage of recent detections (bounded, clearable). No account,
  no telemetry, no external requests for detection.
- Independently authored fingerprint set for MVP (~150–300 technologies,
  see §6) with labeled fixtures and measured precision/recall.

### 1.2 Explicit non-goals (MVP)

- Server-side / private backend fingerprinting (databases, OS, internal
  frameworks with no public trace). Never claimed without evidence.
- DNS / TLS-certificate fingerprinting (needs capabilities beyond a
  permission-light extension; revisit post-MVP).
- Remote fingerprint updates / remote executable code (MV3 forbids it).
- Cloud sync, accounts, lead lists, market-share analytics, CVE lookup.
- Superiority claims over Wappalyzer without measured comparison on the
  labeled dataset (§9).
- Safari (post-MVP candidate only).

### 1.3 Future enhancements (post-MVP, not promised)

CLI/library reuse of the engine, optional user-supplied GPL dataset import
(never bundled, §6.4), options page (settings, per-site toggles), icon-font
system, Tranco-style coverage statistics, Firefox `userScripts` world.

---

## 2. Research findings

### 2.1 How Wappalyzer (proprietary, closed since Aug 2023) works

- Public-signal matching: HTML, scripts, cookies, HTTP headers, DNS, TLS
  certs against thousands of rules; extension-collected + crawled data for
  its hosted database (100M+ sites/yr claimed) — the *hosted* product.
  [Wappalyzer methodology](https://www.wappalyzer.com/methodology)
- Docs/API state the honest limit Keryx will adopt verbatim in spirit:
  *"Software that runs entirely behind the scenes may leave no public trace."*
  Versions shown only when a site exposes a detectable version.
  [Wappalyzer docs](http://www.wappalyzer.com/docs/methodology)
- Pattern model (from last open release, via community continuations):
  per-technology `headers`, `cookies`, `js`, `html`, `dom`, `scriptSrc`,
  `meta`, etc.; per-pattern `;confidence:N` (weak signals need corroboration)
  and `;version:\1` capture extraction; relationships `implies`, `requires`,
  `excludes`; detection requires summed confidence ≥ 100.
  [dochne/wappalyzer DeepWiki](https://deepwiki.com/dochne/wappalyzer/2.2-technology-database)
- **License trap (load-bearing):** the upstream repo went private in 2023.
  Its commercial terms forbid sublicensing/publishing the hosted data
  without written permission. [Wappalyzer terms](https://www.wappalyzer.com/terms)
  Community continuations — [enthec/webappanalyzer](https://github.com/enthec/webappanalyzer),
  [HTTPArchive/wappalyzer](https://github.com/HTTPArchive/wappalyzer) — are
  **GPL-3.0**. Recent 2026 projects demonstrate the split:
  code MIT + fingerprints/icons GPL-3.0-only in separate packages
  (k3dom/openwapp), or MIT code that *fetches* GPL data to the user's machine
  at their request and never redistributes it (Houseofmvps/opentechalyzer).
  Vendoring GPL-3 fingerprint JSON into a permissively licensed extension
  bundle is the one option that silently relicenses the whole product.

### 2.2 Competing open-source projects (2026 landscape)

| Project | Form | Data | License note |
|---|---|---|---|
| enthec/webappanalyzer | fingerprint DB | continuation of last open Wappalyzer set, ~7k techs | GPL-3.0 (data) |
| HTTPArchive/wappalyzer | DB + engine for monthly crawl | subset scoped to crawled public pages | GPL-3.0 |
| k3dom/openwapp | engine/collector/CLI monorepo | enthec data, kept in sync | matcher/collector MIT; fingerprints+icons GPL-3.0-only |
| opentechalyzer | CLI/lib/MCP | own MIT DB (~588 techs), optional GPL import | MIT |
| stackprint / tech-stack-detector | server/Apify bulk lookup | webappanalyzer overlay, ~7.6k | AGPL/GPL-3.0 |
| projectdiscovery/wappalyzergo | Go library | enthec + HTTPArchive | MIT code, upstream data terms apply |
| vibestax | Python lib | independently authored incl. modern edge/auth stack | Apache-2.0 |

**Takeaway:** nobody credible ships the GPL dataset inside a permissive
product without separating it. Keryx follows the openwapp/opentechalyzer
pattern (§6.4). Engine ideas (confidence summation, implies/requires/excludes,
indexed patterns) are reimplemented independently with our own schema.

### 2.3 Browser platform constraints (the real architecture driver)

**Chromium MV3**
- `webRequestBlocking` removed for store extensions; *observational*
  `webRequest` (URLs, status, headers with `extraHeaders`) still works and
  needs `webRequest` + host permissions for the observed URLs. Blocking is
  replaced by `declarativeNetRequest` — irrelevant here, Keryx never blocks.
  [Chrome webRequest docs](https://developer.chrome.com/docs/extensions/reference/api/webRequest)
- `extraHeaders` is required for `Cookie`/`Set-Cookie`, `Referer`,
  `Accept-Language/Encoding` and carries a documented perf cost — opt-in and
  narrowly filtered, never on every request by default.
- Service worker: stops after ~30 s inactivity (event/API activity resets
  the timer since Chrome 110), single-request cap 5 min, fetch cap 30 s.
  **No globals survive; no DOM; no `localStorage`.** Listeners must register
  at top level. State goes to `storage.session` (10 MB, survives SW restart,
  cleared on browser restart) or `storage.local`.
  [SW lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
- Isolated-world content scripts **cannot see page JS globals**. MAIN-world
  injection (`world: "MAIN"`) shares the page realm: readable by the page,
  no extension APIs, spoofable by the site. [Content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- `cookies` API needs `cookies` permission + host permissions; returns
  HttpOnly values too — therefore values are treated as secrets (§10).

**Firefox MV3 (divergent — budget for it)**
- **No service worker.** Background is a non-persistent *event page*
  (`background.scripts`) with a DOM. One manifest lists both
  `background.service_worker` and `background.scripts` pointing at the same
  file; Chrome ≥121 ignores `scripts`, Firefox ≥121 ignores
  `service_worker`. Code must assume **no DOM** to run in Chrome.
  [MDN background](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background)
- MAIN world for manifest content scripts is ignored in Firefox (since
  FF128, `scripting.executeScript(world:"MAIN")` works; manifest-declared
  MAIN is Chromium-only). Needs a browser adapter + runtime registration.
  [MDN ExecutionWorld](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/ExecutionWorld) ·
  [Firefox 128 notes](https://blog.mozilla.org/addons/2024/07/10/manifest-v3-updates-landed-in-firefox-128)
- Blocking `webRequest` still exists in Firefox — Keryx deliberately uses
  only the observational subset so one code path serves both.
- `browser_specific_settings.gecko.id` + AMO source-zip requirements.

**Testing asymmetry**
- Playwright extension support is Chromium-only, persistent context,
  `--load-extension`, `channel:"chromium"` (headless shell unsupported;
  stable Chrome/Edge removed the flags). Firefox has **no equivalent** —
  verification is `web-ext run` + WebDriver BiDi / manual checklist.
  [Playwright docs](https://playwright.dev/docs/chrome-extensions)
- Therefore: engine correctness is proven in Vitest (browser-independent,
  §11); Playwright covers Chromium integration; Firefox is a manual/BiDi
  gate in Phase 6. Anyone promising "Playwright Firefox extension tests"
  is selling something that does not exist.

### 2.4 Build tooling evaluation

| Option | Verdict for Keryx |
|---|---|
| **WXT** (Vite-based framework) | **Recommended primary.** File-entry discovery, auto Chromium/Firefox manifests, extension ZIPs + Firefox source ZIP, active maintenance, framework-agnostic. Risk: convention magic hides manifest decisions — mitigated by disabling auto-imports, snapshotting built manifests in tests, and keeping engine/UI free of WXT imports so exit to plain Vite is cheap. |
| CRXJS (Vite plugin) | Close second. Explicit manifest = auditable permissions (attractive for this product), real content-script HMR. Weaker Firefox story, 2025 archival scare (revived as 2.0). Fallback if WXT manifest fidelity blocks MAIN-world/dual-background cases. |
| Plasmo | Rejected: React/Parcel-centric, larger bundles, wrong default for a vanilla popup. |
| Plain Vite, hand-rolled manifests | Rejected for MVP: full control but we would own dual-manifest generation, Firefox zip, and reload plumbing — exactly the boilerplate a framework exists to remove. Documented escape hatch. |
| React/Vue/Svelte for popup | Rejected: popup is a list + detail + export. Framework runtime (~100+ KB) buys nothing; vanilla TS with typed render functions is smaller and auditable. |
| Paper/spec-only custom bundler | Rejected: no benefit over Vite. |

---

## 3. Recommended technology stack

| Layer | Choice | Justification |
|---|---|---|
| Language | TypeScript (strict, ESM) | Engine correctness, schema types shared with validators/fixtures. |
| Build | **WXT** on Vite; npm (pinned); Node ≥22 (local: 26) | See §2.4. Escape hatch: drop to Vite+CRXJS without touching `src/engine`. |
| UI | Vanilla TypeScript popup (no framework) | Smallest bundle, no hydration/lifecycle surprises in a 360px popup. |
| Unit/fixture tests | Vitest | Fast, TS-native, runs engine + schema + evaluation harness in Node. |
| E2E | Playwright (Chromium persistent context) + `web-ext` (Firefox, Phase 6) | Only supported routes (§2.3). |
| Lint/format | ESLint (flat) + Prettier | CI gates; no custom style bikeshedding. |
| Schema validation | AJV **dev-only** (build/CI), hand-rolled compiled index at runtime | Zero runtime dep for validation; fingerprints are a build-time input, validated before bundling. |
| Regex safety | Pattern linter in validator (reject nested quantifiers / huge alternations), input caps before every test | Page + fingerprint content are untrusted (§10). JS RegExp has no timeout — prevention > cure. |
| Icons | Text initials / inline SVG placeholders for MVP | Vendor logo SVGs carry trademark + license baggage; revisit with cleared assets. |

No backend, no database server, no AI. Fingerprint DB ships as bundled JSON,
partitioned by signal type (§5.3), loaded lazily — MV3 forbids remote code,
and remote *data* updates are post-MVP at earliest (signing + review burden).

**[DECISION NEEDED — License]** Recommendation: **MIT for code and for
independently authored fingerprints.** Simplest OSI-approved reuse story,
matches the MIT-code side of every credible 2026 competitor, embed-friendly
in browsers/tools/CI alike. Apache-2.0 is the acceptable alternative if you
want an explicit patent grant; it changes nothing technical. What matters is
the §6.4 data rule either way: **no GPL dataset is ever vendored into the
MIT bundle.** If you instead want maximum day-one coverage and accept
GPL-3.0 for the whole extension, say so now — it is a one-way door for the
bundle and changes store/distribution obligations.

---

## 4. Architecture and data flow

Core principle: **the detection engine knows nothing about browsers.**
Browsers are adapters that produce a bounded `SignalBundle`; the engine
consumes bundles and emits `Detection[]` with evidence. Same bundle in,
same detections out — in Vitest, in a future CLI, in the popup.

```
                 ┌──────────────────── browser adapters ────────────────────┐
 navigation ───► │ background (SW ⇄ FF event page)                        │
 (tabs/webRequest)│  • collects main-frame response headers (observational)│
 cookies (opt-in)│  • collects cookie NAMES (opt-in)                         │
                 │  • persists per-tab partial bundles (storage.session)   │
                 └──────────────┬──────────────────────────────▲───────────┘
                                │ SignalBundle (validated)    │ detections
                 ┌──────────────▼──────────────┐   ┌──────────┴───────────┐
   page load ──► │ content script (ISOLATED)   │   │ popup (vanilla TS)   │
                 │  meta, DOM, script/link URLs │   │  list/detail/evidence │
                 │  resource-timing URLs        │   │  refresh/export/clear │
                 │  MAIN probe → globals EXISTS │   └──────────────────────┘
                 └─────────────────────────────┘
                                │
                 ┌──────────────▼─────────────────────────────┐
                 │ engine (browser-independent, pure)          │
                 │  indexed patterns → candidates → scoring →  │
                 │  implies/requires/excludes → Detection[]    │
                 └─────────────────────────────────────────────┘
```

### 4.1 Modules

| Module | Responsibility | Browser deps |
|---|---|---|
| `src/engine/` | Types (`SignalBundle`, `Detection`, `Evidence`), pattern index, scorer, relationship resolver, version extractor, redaction. Pure functions. | None |
| `src/fingerprints/` | Authored JSON (partitioned), generated index, provenance sidecars | None |
| `src/adapters/` | `BrowserAdapter` interface; Chromium + Firefox impls (background, MAIN-world strategy, storage) | `chrome.*`/`browser.*` only here |
| `src/background/` | Top-level listener registration, per-tab bundle assembly, SW-restart-safe persistence, message validation | High |
| `src/content/` | Isolated collector (bounded DOM walk, resource timing) + MAIN probe client | Medium |
| `src/content/probe-main.ts` | Tiny MAIN-world script: answers "does global X exist / typeof" for a candidate name list only. No page data exfiltration beyond booleans. | Medium |
| `src/popup/` | Render detections for active tab, evidence expansion, refresh/export/clear | Low |
| `src/shared/` | Message types + runtime validators (guards on every `onMessage`), storage keys, caps/constants | None |
| `tools/` | Fingerprint validator/linter, fixture evaluator (precision/recall), benchmark runner, manifest snapshot checker | Node only |
| `tests/` | Vitest units, fixture corpus, Playwright Chromium e2e, Firefox manual checklist (`tests/firefox-checklist.md`) | — |

### 4.2 SignalBundle (the contract)

```ts
interface SignalBundle {
  url: string;                 // final navigation URL (redacted before storage)
  observedAt: string;          // ISO
  headers: Record<string,string>[];   // main-frame response headers, capped
  meta: { name?:string; property?:string; content:string }[];
  scriptUrls: string[];        // DOM + resource-timing, deduped, capped
  linkUrls: string[];
  dom: DomEvidence[];          // selector-matched elements: tag, attrs (allowlist), bounded text
  globals: { name:string; exists:true; type?:string }[];  // from MAIN probe
  cookieNames: string[];       // names only — NEVER values (§10)
  resourceUrls: string[];      // observed subresource URLs (CDN/host signals)
  partial: boolean;            // true when headers/cookies/globals unavailable
  capsHit: string[];           // e.g. ["html-truncated"] — shown in evidence/debug
}
```

Every field is size-capped (§8). The background validates bundles from
content scripts with a runtime guard before scoring — content-script
messages are untrusted input even though they come from our own script
(the page can post fake messages to extension listeners via
`externally_connectable` only if misconfigured; we never configure it,
and we validate anyway).

### 4.3 Fingerprint index (performance-critical design)

Fingerprints are **partitioned by signal type and keyed**, never scanned
brute-force against every page:

- `headers`: keyed by lower-cased header name → patterns for that header only.
- `meta`: keyed by meta name/property → patterns.
- `scriptUrls`/`resourceUrls`: keyed by registrable host suffix + path
  prefix buckets; host-literal rules (e.g. `cdn.example.com`) resolve in O(1).
- `dom`: keyed by selector signature (tag/class/id/attribute) — collector
  queries indexed selectors only, capped walk.
- `cookies`: keyed by exact cookie name; presence is the fast path,
  value-pattern only when a rule demands it (names still only shipped to engine).
- `globals`: candidate name list sent to MAIN probe; probe cost is one
  `in`-check per candidate, no enumeration of page globals.

Pattern compilation happens once at engine load (background SW wake);
compiled regexes are cached in the SW instance and rebuilt after restart
from bundled JSON — cost measured in §8 benchmarks.

---

## 5. Fingerprint schema design

One JSON file per signal partition under `fingerprints/` (generated index
committed, sources authored per-technology). JSON Schema (`schema.json`,
AJV-validated in CI) is the contract; contributor docs in
`fingerprints/README.md`.

```jsonc
{
  "id": "wordpress",                    // stable slug, never renamed
  "name": "WordPress",
  "categories": ["cms"],
  "website": "https://wordpress.org",
  "docsUrl": "https://developer.wordpress.org/",
  "rules": {
    "meta": [
      { "name": "generator", "pattern": "^WordPress\\s+([0-9.]+)$",
        "version": 1, "confidence": 100 }
    ],
    "headers": [
      { "name": "x-generator", "pattern": "WordPress\\s+([0-9.]+)",
        "version": 1, "confidence": 80 }
    ],
    "scriptUrls": [
      { "pattern": "/wp-content/", "confidence": 60 },
      { "pattern": "/wp-includes/js/", "confidence": 60 }
    ],
    "dom": [
      { "selector": "link#wp-admin-bar-css", "confidence": 80 }
    ],
    "cookies": [                        // names only; pattern matched in SW
      { "name": "wordpress_logged_in_", "prefix": true, "confidence": 70 }
    ]
  },
  "implies": ["php"],                   // emitted only if `wordpress` emitted
  "requires": [],                       // gate: emit only if these also emitted
  "excludes": [],                       // veto: do-not-emit if these emitted
  "negative": [],                       // signals that suppress (subtract/veto)
  "provenance": {
    "author": "keryx contributors",
    "license": "MIT",
    "sources": ["https://developer.wordpress.org/…"],
    "notes": "Authored from public docs; verified on fixture wp-basic.html"
  }
}
```

Rules:

- **Version** comes only from a named capture group, validated against a
  per-technology version pattern. No capture → no version field. Ever.
- **Confidence** is per-pattern (0–100). Corroboration sums with caps (§10.1).
- **Provenance is mandatory.** A fingerprint without `sources` + fixture
  fails CI. This is how independent authorship stays provable.
- **Hosts/paths constraints** are first-class rule fields
  (`hostSuffixes`, `pathPrefixes`) so generic patterns (e.g. `/cart`)
  cannot fire globally — the classic false-positive source.
- Icons: `icon: null` for MVP (initial avatar rendered by popup).

### 5.3/6.4 Data strategy — **[DECISION NEEDED, default recommended]**

1. **MVP ships only independently authored rules** (~150–300 techs across
   the 12 required categories), each with a labeled fixture. Slower coverage
   growth, clean license, defensible precision numbers.
2. **Optional local import (post-MVP tool):** a `tools/import-enthec`
   script that fetches the GPL-3 dataset to the *user's machine* at their
   explicit request, converts to Keryx schema, and stamps converted files
   GPL-3.0 with a banner. Never bundled, never in the store build. Mirrors
   opentechalyzer's published approach.
3. **Rejected:** vendoring enthec/HTTPArchive JSON into the MIT bundle.
   If you want this instead, the project license becomes GPL-3.0 — decide
   at this gate, not after rules exist.

---

## 6. Detection accuracy strategy

### 6.1 Scoring (transparent, testable)

- Each matched pattern contributes its `confidence`, with diminishing
  returns within the same signal type (two header hits from one server
  header family ≠ two independent signals).
- **Emit threshold: total ≥ 100.** Single-pattern 100 = strong signal
  (exact generator meta, exact cookie name + value shape, vendor CDN host).
  Weak patterns (25–60) require corroboration from a *different* signal type.
- `excludes` = hard veto. `requires` unmet = suppress. `negative` patterns
  subtract and are recorded in evidence ("suppressed by …").
- `implies` fires only when the implying technology emits; implied
  detections are labeled `inferred: true` in the UI/export — never presented
  as directly observed.
- MAIN-probe globals cap at 70 contribution and can never emit alone:
  the page owns that realm and can forge or delete globals. Corroborate or drop.
- Conflicting versions: keep the highest-confidence capture, record the
  conflict in evidence. No averaging, no guessing.

### 6.2 False-positive discipline

- Generic patterns require host/path constraints (above).
- Specific beats generic via `excludes` (platform before "generic cart").
- Every fingerprint ships with a **negative fixture** (a page that must
  *not* trigger it) — CI-enforced.
- Fixture corpus is the labeled evaluation dataset (§9): HTML + headers +
  cookies fixture → expected detections. Precision/recall reported per
  technology and per category; regressions fail CI.

### 6.3 Evidence model (what the popup/export shows)

```ts
interface Detection {
  techId: string; name: string; categories: string[];
  confidence: number;            // 0–100 final score
  version?: string;              // only when captured + validated
  inferred: boolean;             // via implies/requires chain
  evidence: EvidenceItem[];      // {signal, pattern?, match (redacted), source}
  suppressedBy?: string[];       // why a candidate did NOT emit (debug/export)
}
```

Evidence strings are rendered from the *actual matched input* (header name,
script host, meta content) — redacted per §10 — so a user can audit every
line the popup shows. "WordPress because reasons" is not an output Keryx emits.

---

## 7. Browser permission strategy

Minimum permissions, staged by consent. **Install-time prompt stays small;
broad access is an explicit opt-in, explained in plain language.**

| Permission | When | Why | If denied |
|---|---|---|---|
| `storage` | Install | Recent-detection history (local) | — (tiny prompt) |
| `activeTab` + `scripting` | Install | Manual "Detect this page" popup flow; MAIN probe on demand | Auto-detect unavailable; manual still works |
| `tabs` (minimal: use `activeTab` where possible; `tabs` only for tab-id keying of partial bundles) | Install, justified in store listing | Correlate headers↔tab↔navigation | Degrades to popup-initiated scans |
| **Optional** `host_permissions: *://*/*` | **First-run opt-in screen** ("Auto-detect on sites I visit") | Content-script injection + observational `webRequest` + cookies on arbitrary origins | Manual mode; detections labeled `partial: true` |
| **Optional** `cookies` | Same opt-in, separate toggle | Cookie-name signals (Shopify, analytics…) | Cookie rules skipped, labeled in popup |
| **Optional** `webRequest` | Same opt-in | Main-frame response headers | Header rules skipped, labeled `partial` |
| `alarms` | Install | SW-safe periodic housekeeping (history pruning) — no polling timers | — |

Firefox notes: same permission names; `gecko.id` required; optional-host
request UX differs (about:addons per-site toggles interact) — Phase 6
checklist covers grant/deny/revoke on both browsers. Chrome Web Store
requires a user-data disclosure for browsing-activity data if `webRequest`
ships; the privacy policy text is a Phase 6 deliverable, drafted in Phase 3.

**[DECISION NEEDED]** Default above = opt-in broad access with graceful
degradation. The alternative (install-time `<all_urls>`, Wappalyzer-style)
maximizes coverage and minimizes code but maximizes store-review scrutiny
and user distrust. The plan's code must support *both* postures behind one
adapter flag; only the default differs.

---

## 8. Performance targets and benchmark methodology

Targets are acceptance gates, measured on the fixture corpus + Playwright
Chromium runs on a documented reference machine (recorded in benchmark
output; local machine at planning time: Node 26 / Brave 159 class).

| Metric | MVP target | Method |
|---|---|---|
| Engine detect (typical bundle: ≤2 MB HTML-equiv signals) | p95 < 50 ms | Vitest benchmark harness, 100 runs/fixture |
| Engine detect (worst capped bundle) | p95 < 100 ms, hard caps enforced | Synthetic max-size fixtures |
| SW wake → index ready (300 authored rules) | < 20 ms parse+compile | Playwright SW timing probe |
| Content-script collection (typical page) | < 30 ms on-page work, idle-deferred non-critical parts | Playwright page-side timing |
| Popup render after SW awake | < 100 ms to first paint | Playwright |
| Extension JS (gzip, excl. fingerprint JSON) | background < 120 KB, popup < 80 KB | Build artifact check in CI |
| Resident engine memory (MVP rules) | < 15 MB heap in SW | Benchmark harness estimate + Playwright `performance.memory` sanity |
| Background idle cost | Zero polling; SW sleeps between events | Alarm/storage design review + manual SW-state check |

Hard input caps (enforced in adapters *and* engine — defense in depth):
HTML/text examined ≤ 512 KB (truncation flagged), DOM elements visited
≤ 5,000, script/link/resource URLs ≤ 500 each, headers ≤ 100, meta ≤ 100,
cookie names ≤ 200, single string matched ≤ 8 KB. SPA handling: content
script uses `MutationObserver` debounced 500 ms, re-collects *changed
regions only* against indexed selectors, re-emits bundle; no full rescans.

Benchmarks run in CI (Phase 5 gate): fixture timings + bundle-size budgets
fail the build on regression > 20% vs recorded baseline.

---

## 9. Testing strategy

| Layer | Tool | Covers |
|---|---|---|
| Unit | Vitest | Index lookup, scoring math, implies/requires/excludes, version extraction, redaction, message guards, caps |
| Schema/pattern lint | AJV + custom linter (CI) | Every fingerprint validates; regex danger lint; provenance + fixture presence enforced |
| Fixture evaluation | Vitest harness over labeled corpus | Precision/recall per tech/category (target: no FP on negative fixtures; report, don't hand-wave) |
| Integration | Playwright Chromium (persistent ctx) | Navigation → headers+DOM bundle → popup shows expected tech; refresh; export JSON shape; history clear; permission-denied path; SPA mutation re-detect |
| SW lifecycle | Playwright (force SW terminate/restart between events) | Partial-bundle survival via `storage.session`; top-level listener registration |
| Firefox | `web-ext run` + BiDi/manual checklist | Grant/deny, MAIN probe via `scripting`, event-page background, popup parity |
| Performance | Benchmark harness (§8) | Regression budgets |

Labeled dataset: `tests/fixtures/<tech>/<case>.html` + `headers.json` +
`expected.json` + `negative.html`. Fixtures are hand-authored/minimized —
never scraped pages committed wholesale (size + license hygiene).

---

## 10. Security and privacy considerations

- **Local only.** No network calls for detection. No account, no telemetry,
  no analytics SDK. `fetch` appears nowhere in detection paths.
- **Cookie values are secrets.** Engine receives cookie *names* (+ boolean
  value-shape match done in SW). Values never stored, exported, or logged.
  Evidence shows `cookie: _shopify_y (value redacted)`.
- **Redaction before storage/export:** strip query strings from stored URLs
  (keep origin+path), drop `Authorization`/token-like headers from bundles,
  cap evidence strings, never store page body text beyond selector-matched
  snippets ≤ 200 chars.
- **Message validation:** every `runtime.onMessage` handler runs a runtime
  type guard from `src/shared`. Unknown shapes are dropped + counted, never
  spread into state.
- **Untrusted inputs are three:** page content, fingerprint JSON (if a
  future import tool exists), and MAIN-probe answers. All capped, linted,
  and treated as data — no `eval`, no `Function`, no remote code (MV3 ban).
- **MAIN-world honesty:** probe results are page-claimable. Capped
  confidence (§6.1), labeled in evidence as `js-global (page-reported)`.
  Pages may also *detect* the probe — documented limitation, not hidden.
- **Isolated-world limit stated plainly:** globals set after probe time,
  lazily-loaded frameworks, and shadow-DOM internals may be missed.
  MutationObserver mitigates, never eliminates.
- **History:** bounded ring (e.g. last 200 detections / 30 days, whichever
  smaller), one-click clear, clear also wipes `storage.session` partials.
- `SECURITY.md` (disclosure policy) drafted in Phase 3, shipped Phase 6.

---

## 11. Proposed directory structure

```
keryx/
├── PLAN.md                  # this file (Phase 1 deliverable)
├── README.md  ARCHITECTURE.md  CONTRIBUTING.md  SECURITY.md  LICENSE  CHANGELOG.md
├── package.json  tsconfig.json  eslint.config.*  .prettierrc
├── wxt.config.ts            # build tool only — no engine imports from wxt
├── schema.json              # fingerprint JSON Schema (AJV, dev-only)
├── fingerprints/
│   ├── README.md            # contributor guide: how to author a rule
│   ├── headers/*.json  meta/*.json  scriptUrls/*.json  dom/*.json  cookies/*.json  globals/*.json
│   └── index.generated.json # built index (committed? no — generated in CI/build)
├── src/
│   ├── engine/              # types, index, scorer, resolver, version, redaction (pure)
│   ├── adapters/            # browser abstraction: chromium.ts / firefox.ts
│   ├── background/          # SW/event-page entry (DOM-free code only)
│   ├── content/             # isolated collector + probe-client.ts
│   │   └── probe-main.ts    # MAIN-world probe (tiny, no APIs)
│   ├── popup/               # vanilla TS UI
│   └── shared/              # messages + guards, constants/caps, storage keys
├── tools/
│   ├── validate-fingerprints.ts   # AJV + regex lint + provenance checks
│   ├── evaluate-fixtures.ts       # precision/recall report
│   └── benchmark.ts               # §8 budgets
├── tests/
│   ├── engine/*.test.ts
│   ├── fixtures/<tech>/<case>/{page.html,headers.json,expected.json}
│   ├── e2e/*.spec.ts              # Playwright Chromium
│   └── firefox-checklist.md
└── docs/adr/                      # architecture decision records (license, WXT, permissions…)
```

---

## 12. Milestone roadmap and acceptance criteria

Effort = focused solo-dev days (not calendar weeks). Authoring fingerprints
dominates — rules without fixtures don't count as done.

### Phase 1 — Planning (this document)
- **Deliver:** this PLAN.md; decisions recorded (§3 license, §6.4 data, §7 permissions).
- **Accept:** you approve, or request changes, at this gate. No code before.

### Phase 2 — Detection engine (browser-independent)
- Engine types, index, scorer, resolver, version extraction, redaction; schema + validator/linter.
- **Accept:** Vitest green; scoring unit tests cover corroboration/excludes/conflicts; malformed fingerprints fail validation with actionable errors. *No browser code.*

### Phase 3 — Browser extension shell
- WXT Chromium+Firefox builds, dual-background manifest, adapters, content collector + MAIN probe, background bundle assembly, popup (list/detail/evidence/refresh/export/clear), optional-permission flows, message guards.
- **Accept:** Brave unpacked works end-to-end on fixture server; Playwright Chromium suite green incl. SW-restart + permission-denied cases; built manifests snapshotted and reviewed.

### Phase 4 — Fingerprints (authored MVP set)
- ~150–300 authored technologies across the 12 categories, each with positive + negative fixture and `sources`.
- **Accept:** evaluator report committed: per-category precision/recall on labeled corpus; zero negative-fixture false positives; every rule provenance-complete.

### Phase 5 — Accuracy & performance hardening
- False-positive investigations from Phase 4 report, index tuning, benchmark budgets in CI.
- **Accept:** §8 targets met on reference fixtures; no budget regressions; known-miss list documented honestly in README limitations.

### Phase 6 — Release readiness
- Firefox verification (install Firefox locally — currently absent, §0), store listings (Chrome Web Store policy disclosures, AMO source ZIP), docs set (README incl. unpacked-Chromium + temporary-Firefox install steps, ARCHITECTURE, CONTRIBUTING, SECURITY, CHANGELOG), tags/releases.
- **Accept:** Firefox checklist green; both store packages build from clean checkout via documented commands; README limitations match measured behavior.

**Total MVP effort estimate: ~35–55 focused dev days** (engine 6–9, extension
12–18, fingerprints 12–20, hardening/release 5–8). The wide range is mostly
Phase 4 authoring speed — the only honest way to narrow it is a Phase 2/4
pilot (10 technologies end-to-end) before committing to the full set.

---

## 13. Known limitations and trade-offs (stated now, not discovered later)

1. **Coverage vs license:** authored-only MVP (~300 techs) vs GPL-forced
   ~7k. This is the project's defining trade — §6.4.
2. **Opt-in permissions** (§7) mean partial evidence for users who decline;
   popup must say so per-scan (`partial`), never silently under-report.
3. **MAIN-world globals are page-reported** — forgeable, deletable,
   sometimes CSP-blocked (Firefox `scripting` MAIN bypasses page CSP;
   Chromium MAIN content scripts likewise run privileged — but the *page can
   still detect/interfere* with the probe's observable effects).
4. **Headers need host access** (§7); without it, server/CDN/hosting
   categories degrade to URL/DOM-only inference.
5. **SPAs:** late-loaded frameworks detected via mutation re-scan; code
   loaded and removed before observation is missed. No retroactive truth.
6. **Firefox E2E is manual/BiDi** — slower feedback, checklist discipline.
7. **WXT magic** risks manifest drift — snapshot tests + exit hatch (§2.4).
8. **No icons/trademarks in MVP** — initial avatars until cleared assets exist.
9. **Version honesty:** many techs expose no version; popup shows "—" rather
   than a guess. Recall on versions will look worse than Wappalyzer's
   marketing and be more trustworthy.

---

## 14. Risks register

| # | Risk | Impact | Mitigation (in plan) |
|---|---|---|---|
| R1 | GPL dataset vendored by accident (copy-paste a rule) contaminates MIT bundle | License breach, forced relicense | Provenance-required CI (§5), authorship from docs+fixtures, import tool separated (§6.4) |
| R2 | SW suspension drops in-flight state | Missed detections, heisenbugs | Top-level listeners, `storage.session` partials, forced-restart Playwright test (§9) |
| R3 | Catastrophic regex on hostile page/fingerprint | Popup/background hang | Danger lint, input caps, indexed lookup (§4.3, §8) |
| R4 | Firefox divergence (no SW, MAIN world, event page) underestimated | Phase 6 slip | Adapter isolation, DOM-free shared background, early Firefox smoke in Phase 3 |
| R5 | Store rejection (broad permissions, user-data policy) | Release blocked | Optional permissions (§7), minimal collection, disclosures drafted Phase 3 |
| R6 | Cookie/header data leak via export/logs | Privacy incident | Names-only cookies, redaction layer unit-tested (§10) |
| R7 | Framework (WXT) churn breaks build | Velocity loss | Engine/UI decoupled, CRXJS fallback documented (§2.4) |
| R8 | Scope creep to Wappalyzer's hosted features | Never ships | §1.2 non-goals are acceptance criteria, not aspirations |

---

## 15. Sources

- Wappalyzer methodology & docs: https://www.wappalyzer.com/methodology · http://www.wappalyzer.com/docs/methodology
- Wappalyzer terms (hosted-data licensing): https://www.wappalyzer.com/terms
- Community fingerprint continuations (GPL-3.0): https://github.com/enthec/webappanalyzer · https://github.com/HTTPArchive/wappalyzer
- License-separation precedents: https://github.com/k3dom/openwapp · https://github.com/Houseofmvps/opentechalyzer · https://github.com/projectdiscovery/wappalyzergo
- Chrome MV3 webRequest (observational only): https://developer.chrome.com/docs/extensions/reference/api/webRequest
- Chrome SW lifecycle (30 s idle, storage rules): https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle
- Chrome cookies API + permissions: https://developer.chrome.com/docs/extensions/reference/api/cookies
- MDN background (SW vs event page, dual-key manifest): https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background
- MDN ExecutionWorld (MAIN world warning): https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/scripting/ExecutionWorld
- Firefox 128 MAIN-world support: https://blog.mozilla.org/addons/2024/07/10/manifest-v3-updates-landed-in-firefox-128
- Playwright Chrome extensions (Chromium-only, persistent context): https://playwright.dev/docs/chrome-extensions
- WXT vs CRXJS vs Plasmo (2025 comparisons): https://redreamality.com/blog/the-2025-state-of-browser-extension-frameworks-a-comparative-analysis-of-plasmo-wxt-and-crxjs · https://github.com/crxjs/chrome-extension-tools/releases/tag/%40crxjs/vite-plugin%402.0.0

---

## Approval gate

Reply with one of:

- **Approve** — proceed to Phase 2 (engine + validator), with defaults:
  MIT license, authored-only data, opt-in broad permissions, WXT build.
- **Approve with changes** — name the decision(s) to flip (§3 license,
  §6.4 data scope, §7 permission posture, §2.4 build tool, Phase 4 size).
- **Request more research** — name the question; Phase 1 extends, no code.

*No application code exists yet. `PLAN.md` is the only file created in
Phase 1 (plus this directory).*
