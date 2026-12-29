# Keryx — Improvement Roadmap

**Status:** Planning only. Nothing here is implemented yet.
**Baseline (v0.1.0):** 51 authored fingerprints, 17 Vitest tests pass,
Brave/Chromium E2E smoke passes. Firefox runtime untested, coverage is the
main gap. See `PLAN.md` for the original architecture and `README.md`
limitations.

Effort key: **S** < 1 day · **M** 1–3 days · **L** > 3 days.
Priority: **P0** release-blocking · **P1** accuracy/coverage ·
**P2** UX/DX · **P3** future/design-first.

---

## Wave 1 — Release blockers (P0) — do first, in this order

| # | Improvement | Effort | Acceptance |
|---|---|---|---|
| 1.1 | **Firefox verification:** install Firefox locally, `web-ext run` against `dist/firefox`, exercise detect/auto-register/MAIN-probe/export/clear; fix event-page vs SW divergences | M–L | `tests/firefox-checklist.md` all pass on real Firefox; bugs found are fixed, not listed-and-shipped |
| 1.2 | **Headed permission UX check** (Chrome + Brave + Firefox): install prompt, Enable auto-detect prompt, deny path labels detections `partial` | S | Grant/deny/revoke screenshots/notes in checklist; denied flow still detects manually |
| 1.3 | **Expand E2E suite** beyond the single WordPress smoke (`scripts/e2e-smoke.mjs`): Shopify fixture (cookies+CDN), Next.js fixture (DOM+global), permission-denied/manual path, export-JSON downloads, clear-history wipes storage, SW restart mid-flow (partial bundle survives) | M | `npm run e2e` runs all cases headless; each asserts popup text/storage |
| 1.4 | **Store/release packaging:** zip scripts for Chrome + Firefox, `web-ext lint` clean, AMO source ZIP, `PRIVACY.md` (local-only, cookie-names-only), store listing copy (single-purpose + permission justifications) | M | Both store artifacts build from clean checkout; lint zero errors |
| 1.5 | **CI + lint/format:** GitHub Actions (validate → typecheck → test → build → e2e-smoke), ESLint flat config + Prettier (codebase currently has neither) | S–M | CI green on push; `npm run lint`/`format:check` pass |

## Wave 2 — Detection accuracy & fingerprint coverage (P1)

Coverage is the product. Author in batches of ~25 techs, each with
positive + negative fixture and measured precision/recall deltas.
Batch order by user visibility (real-site frequency), not alphabet:

| Batch | Targets (examples) | New signal work needed |
|---|---|---|
| 2a SaaS widgets people see daily | Intercom, Drift, Crisp, Zendesk, HubSpot, Salesforce (chat/CRM), Mailchimp, Klaviyo | Inline-script snippet patterns (widget keys/bootstrap URLs) — engine needs a bounded inline-script signal (cap count/chars, no full body text in evidence) |
| 2b Mainstream frameworks/libs | Astro, SolidJS, Qwik, Lit, Alpine.js, HTMX, Three.js, D3, Chart.js, Highlight.js, Swiper | Mostly existing signals; DOM/global rules |
| 2c CMS/e-commerce long tail | Payload, Sanity, Strapi, Contentful (headless signals are weak — honest misses OK), VTEX, Salesforce Commerce, OpenCart, osCommerce-class legacy | Host/path constraints to avoid FP; several will be URL/DOM-only |
| 2d Infrastructure | AWS (ALB/CloudFront already), Google Cloud (`x-goog-*` headers), Azure (`x-azure-ref`), Heroku, DigitalOcean, Linode, WP Engine, Pantheon | Header-rule batches only; cheap wins |
| 2e Analytics/marketing long tail | Mixpanel, Amplitude, FullStory,heap, Microsoft Clarity, Yandex Metrika, Baidu Tongji | Script-host rules; cookie-name rules where public |
| 2f CSS/UI kits | Bulma, Material UI (heuristic, low confidence), Ant Design, Primer | CSS URL patterns; JS-global corroboration |

Plus accuracy infrastructure (do alongside 2a, not after):

| # | Improvement | Effort | Acceptance |
|---|---|---|---|
| 2g | **Negative corpus growth:** 10+ adversarial fixtures (generic `/cart`, `dataLayer` without GTM, `$` global without jQuery, server header spoofing…) | M | Zero FP on all negatives in `npm run evaluate` |
| 2h | **Real-site labeled sample protocol:** documented hand-labeling of ~50 public sites (manually verified stacks), run as manual/offline eval — never committed scraped data | M | Report committed with per-tech precision/recall; misses become new fixtures or documented known-misses |
| 2i | **Inline script + JSON-LD/generator signals** (bounded): `<script type="application/ld+json">` generator hints, inline bootstrap URLs | M | Caps enforced in collector+sanitize; evidence shows matched host/path snippet only |
| 2j | **Redirect/header-chain handling:** record final + intermediate main-frame `Server`/`X-Powered-By` (CDN fronting origin) | S | Fixture with redirect chain detects both layers, labeled |

Explicitly **not** planned: favicon hashing, DNS/TLS fingerprinting in the
extension (needs network capabilities that break the local-only promise;
revisit only for a future CLI mode).

## Wave 3 — Popup & settings UX (P2)

| # | Improvement | Effort | Why |
|---|---|---|---|
| 3.1 | Letter avatars per technology (colored initials, no vendor logos/trademark risk) | S | Popup currently text-only; scanability |
| 3.2 | Group by category + filter/search box; collapsed inferred section | S–M | 20+ detections unreadable as flat list |
| 3.3 | Options page: auto-detect toggle, cookie/header signal toggles, history retention (days/count), clear-all | M | Settings currently only via popup prompts; power users need persistence |
| 3.4 | Full history view (extension page, not 360 px popup): search history, re-detect, per-site diff over time | M | History records exist but are only exportable/clearable today |
| 3.5 | Export CSV alongside JSON | S | Spreadsheet users; JSON stays canonical |
| 3.6 | Per-site "not this tech" suppression stored locally + exportable feedback bundle for contributors | M | Turns FP reports into fixture candidates |

## Wave 4 — Performance & scale hardening (P2)

| # | Improvement | Effort | Acceptance |
|---|---|---|---|
| 4.1 | Partitioned fingerprint loading (per-signal-type JSON, lazy by need) instead of one 29 KB file — matters at 1,000+ rules, not 51 | M | SW wake parse time measured before/after at synthetic 2,000-rule load |
| 4.2 | Incremental SPA re-scan: MutationObserver currently recollects full DOM (capped 20 sends); re-query only indexed selectors in mutated subtree | M | Playwright SPA fixture: mutation → updated detection without full rescan timing regression |
| 4.3 | Benchmark expansion: worst-case capped bundle timing, compile-time scaling curve, content-collector on-page timing in E2E | S–M | Budgets in PLAN §8 enforced in CI for all three |
| 4.4 | `storage.session` divergence audit (Firefox fallback writes tab records to `local` → survives restart longer than intended) + TTL prune on wake | S | Tab records older than session are dropped on startup in both browsers |

## Wave 5 — Future, design-first (P3 — needs its own PLAN round)

| # | Idea | Blocker / decision needed |
|---|---|---|
| 5.1 | Signed remote fingerprint updates (offline-capable, signature-verified JSON only — never remote code) | Store policy review + key management story; MV3 allows data updates but trust model must be designed first |
| 5.2 | CLI/library reuse of the engine (`npx keryx <url>`) | Network-fetching mode contradicts extension privacy posture — separate package, separate README promises |
| 5.3 | Safari port | WebKit background/MAIN differences; only after Firefox is proven |
| 5.4 | Optional GPL dataset import tool (`tools/import-enthec`, local-only, stamped GPL-3.0 output) | PLAN §6.4 decision; never bundled — legal review of conversion output |
| 5.5 | CVE/version-risk hints | Only in CLI mode with verified versions; extension must never invent risk from weak versions |

---

## Recommended sequence

1. **Wave 1 complete** (Firefox → headed prompts → E2E suite → packaging/CI).
   This is the difference between "works on my Brave" and "releasable".
2. **Wave 2 batches 2a + 2d + 2g** (highest visibility, cheapest rules,
   negative-corpus safety net) — target ~120 techs with measured recall.
3. **Wave 3.1–3.3** (avatars, grouping, options) — small, makes the
   coverage gains visible.
4. Everything else by appetite; Wave 5 each needs fresh approval.

## Open decisions for you

- **D1:** Firefox-first or coverage-first? (Wave 1.1 vs Wave 2.) Recommendation: Firefox first — shipping an untested Firefox build is worse than shipping Chromium-only honestly.
- **D2:** Remote fingerprint updates (5.1) — want the design explored, or keep local-only forever?
- **D3:** Options page + history page (3.3/3.4) in MVP scope, or keep popup-only minimal?
