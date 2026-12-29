# Security policy

## Reporting

Report vulnerabilities privately to the maintainers (open a minimal public
issue only saying "security report", then share details on request until a
private channel exists). Please include affected browser/version, steps to
reproduce, and impact. Allow reasonable time for a fix before disclosure.

## Design commitments

- Local processing only; no telemetry, no external detection requests.
- Cookie **values** are never read into evidence, storage, exports, or logs
  (names only, resolved in the background worker).
- Page content and fingerprint patterns are treated as untrusted input:
  hard size caps, regex linting at validation time, runtime message guards.
- No remote executable code (Manifest V3 requirement).
