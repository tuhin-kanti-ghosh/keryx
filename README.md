# Keryx

Fast, privacy-first, fully open-source browser extension that detects the
technologies a website is built with — CMS, frameworks, servers, CDNs,
analytics, payments, and more — with transparent per-detection evidence.

Local processing only. No account. No telemetry. No external requests for
detection. See [PLAN.md](PLAN.md) for research, architecture, and trade-offs.

## Status

MVP. Authored fingerprint database (MIT, independently written — see
`fingerprints/README.md`) covering major categories; precision/recall is
measured on labeled fixtures (`npm run evaluate`), not marketed.

## Develop

Requirements: Node ≥ 20, npm.

```bash
npm install
npm run validate   # fingerprint schema + regex lint + provenance
npm test           # engine unit tests + fixture evaluation
npm run build      # dist/chrome + dist/firefox (esbuild, explicit manifests)
```

> Note: some npm environments block dependency install scripts. If
> `esbuild` fails with a missing binary, run `node node_modules/esbuild/install.js`.

### Install unpacked (Chromium: Chrome / Brave / Edge)

```bash
npm run build:chrome
```

1. Open `chrome://extensions` (or `brave://extensions`).
2. Enable **Developer mode**.
3. **Load unpacked** → choose `dist/chrome`.

### Install temporarily (Firefox)

```bash
npm run build:firefox
```

Option A (quick): `about:debugging` → **This Firefox** → **Load Temporary Add-on…** → choose `dist/firefox/manifest.json`.

Option B (with reload): `npx web-ext run --source-dir dist/firefox` (installs `web-ext` first).

## Use

1. Click the Keryx action on any http(s) page, then **Detect this page**
   (works with the small install-time permissions via `activeTab`).
2. Optionally click **Enable auto-detect** to grant site access for automatic
   detection on visited pages plus header/cookie signals. Deny freely —
   detections are then labeled *partial* in the popup.
3. Expand **Evidence** on any technology to see exactly which header, meta,
   script URL, cookie name, DOM match, or page-reported JS global fired.
   Versions appear only when the page exposed one.
4. **Export JSON** downloads the current tab's detections. **Clear history**
   wipes locally stored detections.

## Detection model

- Signals: response headers, HTML meta, script/stylesheet/resource URLs,
  DOM selector matches, cookie **names** (values never leave the background),
  page URL patterns, and JS globals reported by a MAIN-world probe
  (page-claimable, therefore confidence-capped and labeled).
- Pattern confidences sum to ≥100 to emit; `implies` detections are labeled
  *inferred* and never carry invented versions; `requires`/`excludes`
  suppress false positives. See PLAN.md §6.

## Limitations (honest list)

- Server-side technologies with no public trace are **not** detected.
- Without auto-detect permission, header/cookie signals are unavailable
  (partial evidence).
- Compiled CSS frameworks (e.g. build-time Tailwind) and lazily removed
  frameworks can be missed; SPA re-scans are debounced.
- JS-global evidence is reported by the page itself and can be spoofed.
- Firefox verification currently lags Chromium (see PLAN.md §9).

## License

MIT (code and authored fingerprints). See [LICENSE](LICENSE).
