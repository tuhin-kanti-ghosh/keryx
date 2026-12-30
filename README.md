<p align="center">
  <img src="docs/assets/keryx-logo.webp" alt="Keryx mascot — a Greek spy wearing an orange crown" width="220">
</p>

<h1 align="center">Keryx</h1>

<p align="center">
  A fast, privacy-first browser extension that detects the technologies behind any website you visit — with the evidence for every detection.
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="Manifest V3" src="https://img.shields.io/badge/manifest-v3-orange.svg">
  <img alt="Chromium + Firefox" src="https://img.shields.io/badge/browsers-Chromium%20%7C%20Firefox-5865F2.svg">
</p>

---

## What it does

Keryx identifies what a site is built with from signals already visible in your browser: CMS, frameworks, web servers, CDNs, analytics, payment providers, and more. It runs entirely on your machine. No account, no telemetry, no network requests for detection.

| Feature | What it shows |
|---|---|
| **Per-detection evidence** | The exact header, meta tag, script URL, cookie name, DOM match, or page global that fired |
| **One-click detection** | Works on any http(s) tab via `activeTab` without granting access to every site |
| **Opt-in auto-detect** | Grants host access for automatic detection on visited pages, including response headers |
| **Versions when available** | Extracted only from captured signals — never guessed |
| **Human-readable categories** | Grouped by purpose, with confidence and inference labels |
| **Export and clear** | Download the current tab's results as JSON; wipe locally stored history |

## Install

Keryx is distributed as source only. Build it once, then load the unpacked extension.

Requirements: **Node.js 20+** and **npm**.

```bash
git clone git@github.com:tuhin-kanti-ghosh/keryx.git
cd keryx
npm install
npm run build
```

### Chromium — Chrome, Brave, Edge, Vivaldi

```bash
npm run build:chrome
```

1. Open `chrome://extensions` (Brave: `brave://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select `dist/chrome`.
4. Pin Keryx from the extensions menu.

### Firefox

```bash
npm run build:firefox
```

Temporary install (until the browser restarts):

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select `dist/firefox/manifest.json`.

Or run `npx web-ext run --source-dir dist/firefox` for a reloading dev session.

## Use

1. Open any `https://` or `http://` page.
2. Click the Keryx icon, then **Detect this page**.
3. Expand **Evidence** on a technology to see why it matched.
4. Optional: click **Enable auto-detect** to let Keryx run automatically on pages you visit. Deny if you prefer manual-only.
5. Use **Export JSON** to save the current results, or **Clear history** to remove locally stored detections.

With auto-detect off, header and cookie signals are unavailable, so results are marked as **partial**.

## Permissions

Keryx requests the smallest set it can work with.

| Permission | Why |
|---|---|
| `storage` | Save settings and recent detections locally |
| `activeTab` | Detect on the current tab when you click the button |
| `scripting` | Inject the local detector scripts |
| `tabs` | Read tab metadata so detection is scoped to the right tab |
| `cookies` *(optional)* | Read cookie **names** as a detection signal; values never leave the background |
| `webRequest` *(optional)* | Read response headers as a detection signal |
| `*://*/*` *(optional host access)* | Required for auto-detect and header/cookie signals; only requested when you opt in |

## Detection model

- **Signals:** response headers, HTML meta tags, script and stylesheet URLs, DOM selectors, cookie names, page URL patterns, and JavaScript globals reported by a page-context probe.
- **Scoring:** pattern confidences must sum to at least 90 before a technology is emitted. JavaScript globals contribute at most 70 total and never emit a technology alone.
- **Inference:** implied technologies are labelled *inferred*; versions are never invented.
- **Constraints:** `requires` and `excludes` rules suppress false positives.
- **Page-reported signals:** JavaScript globals are claimed by the page and can be spoofed, so they are confidence-capped and clearly labelled.

The full design is in [PLAN.md](PLAN.md); the fingerprint set is independently authored and MIT-licensed (see [fingerprints/README.md](fingerprints/README.md)).

## Limitations

Keryx is an MVP, not a commercial scanner.

- Server-side technologies with no public browser-visible trace cannot be detected.
- Without auto-detect permission, header and cookie signals are missing and results are **partial**.
- Build-time compiled CSS frameworks (for example Tailwind) and frameworks removed after load can be missed.
- Results for single-page apps refresh after debounced re-scans rather than instantly.
- JavaScript-global evidence is reported by the page itself and can be spoofed.
- Firefox support is implemented but verified less thoroughly than Chromium. In the current build, background API calls use a Chromium-style callback wrapper; if detection fails in Firefox, check `src/shared/browser.ts`.
- Auto-detect tab records and captured headers live in extension session storage (with a local-storage fallback), so they survive service-worker sleeps but clear when the browser session ends.

## Development

```bash
npm run validate   # fingerprint schema, regex lint, provenance
npm run typecheck  # TypeScript strict check
npm test           # engine tests + fixture evaluation
npm run evaluate   # precision/recall on labelled fixtures only
npm run build      # dist/chrome + dist/firefox
```

Project layout:

```text
src/engine/        browser-independent scoring engine
src/shared/        shared types and browser API wrapper
src/background/    service worker: detection orchestration, storage
src/content/       content script, MAIN-world probe
src/popup/         popup UI
fingerprints/      authored technology database + fixtures
scripts/           build, validation, smoke checks
docs/              architecture decisions and assets
```

Some npm environments block dependency install scripts. If esbuild reports a missing binary, run `node node_modules/esbuild/install.js`.

## License

MIT. Code and authored fingerprints are covered by [LICENSE](LICENSE).

---

<p align="center">
  <img src="docs/assets/keryx-mascot.png" alt="Keryx mascot" width="96">
</p>
