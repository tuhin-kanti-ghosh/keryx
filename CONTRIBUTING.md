# Contributing

## Setup

```bash
npm install
npm run validate && npm test && npm run build
```

All three must pass before opening a PR. CI (when configured) runs the same commands.

## Rules that keep Keryx trustworthy

- **Fingerprints are independently authored** from public documentation.
  Never copy proprietary databases, and never vendor the GPL-3.0
  `enthec/webappanalyzer` / `HTTPArchive/wappalyzer` datasets into this
  MIT bundle (PLAN.md §6.4). Every fingerprint needs `provenance.sources`.
- Every technology needs a positive fixture **and** must not fire on the
  `negative-empty` fixture. See `fingerprints/README.md`.
- Never invent version numbers: versions come only from capture groups.
- Engine code (`src/engine/`) must stay browser-independent — no
  `chrome.*`, `browser.*`, or DOM APIs there.
- Keep permissions minimal and justify additions in the PR description.

## Style

TypeScript strict, ESM. No UI framework for the popup. Prefer deletion
over abstraction; match neighboring code.
