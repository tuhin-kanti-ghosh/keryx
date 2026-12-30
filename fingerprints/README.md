# Fingerprints

`technologies.json` is the MVP database: independently authored rules (MIT),
each with public `provenance.sources`. No proprietary or GPL dataset is
vendored here — see PLAN.md §6.4 for the data strategy and the optional
post-MVP local-import tool design.

## Adding a technology

1. Add an entry with stable `id` (slug, never renamed), `name`, `categories`.
2. Rules must be evidence-based and host/path-constrained when generic.
   The engine emits at total ≥90; a single 90+ signal must be unambiguous
   (exact generator meta, vendor CDN host…). JavaScript globals contribute
   at most 70 total and never emit alone.
3. Set `provenance.sources` to public docs/pages the rule was authored from.
4. Add a fixture in `tests/fixtures/<id>/` (positive + `negative` case)
   and run `npm run validate && npm run evaluate && npm test`.
5. Versions: only via a capture group (`version: 1`) validated by the engine.
   Never hardcode a version number the page did not expose.

Categories (slugs): `cms`, `ecommerce`, `js-frameworks`, `js-libraries`,
`web-servers`, `backend`, `cdn`, `analytics`, `hosting`, `css-frameworks`,
`tag-managers`, `payments`, `video`.
