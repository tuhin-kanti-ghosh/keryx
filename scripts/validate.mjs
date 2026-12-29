// Hand-rolled fingerprint validator (no runtime deps). CI gate for contributors.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const defs = JSON.parse(readFileSync(join(root, 'fingerprints/technologies.json'), 'utf8'));
const errors = [];
const ids = new Set();

const checkPattern = (where, pattern) => {
  if (typeof pattern !== 'string' || !pattern) return errors.push(`${where}: pattern missing`);
  try {
    new RegExp(pattern, 'i');
  } catch (e) {
    errors.push(`${where}: invalid regex ${JSON.stringify(pattern)}: ${e.message}`);
  }
  // Cheap ReDoS smell lint: nested quantifier like (a+)+ — a quantified
  // group whose body ends in a quantifier, with no literal separator.
  // Groups starting with a literal (e.g. (?:\.[0-9]+)*) are safe: each
  // repetition must consume the separator, so no ambiguity blow-up.
  for (const m of pattern.matchAll(/\(([^()]*)\)([+*])/g)) {
    const body = m[1];
    if (/[+*]$/.test(body) && !body.includes('\\.') && !body.includes('|')) {
      errors.push(`${where}: suspicious nested quantifier in ${JSON.stringify(pattern)}`);
      break;
    }
  }
};
const checkConf = (where, c) => {
  if (!Number.isInteger(c) || c < 1 || c > 100) errors.push(`${where}: confidence must be int 1..100, got ${c}`);
};

if (!Array.isArray(defs)) {
  console.error('technologies.json must be an array');
  process.exit(1);
}

for (const t of defs) {
  const where = t.id ?? '<no-id>';
  if (!/^[a-z0-9-]+$/.test(t.id ?? '')) errors.push(`${where}: id must be slug`);
  if (ids.has(t.id)) errors.push(`${where}: duplicate id`);
  ids.add(t.id);
  if (!t.name) errors.push(`${where}: name missing`);
  if (!Array.isArray(t.categories) || !t.categories.length) errors.push(`${where}: categories missing`);
  if (!t.provenance?.sources?.length) errors.push(`${where}: provenance.sources required (independent authorship)`);
  if (t.provenance?.license && t.provenance.license !== 'MIT') {
    errors.push(`${where}: provenance.license must be MIT for bundled data, got ${t.provenance.license}`);
  }
  const r = t.rules ?? {};
  for (const rule of r.headers ?? []) { checkPattern(where, rule.pattern); checkConf(where, rule.confidence); if (!rule.name) errors.push(`${where}: header rule needs name`); }
  for (const rule of r.meta ?? []) { checkPattern(where, rule.pattern); checkConf(where, rule.confidence); if (!rule.name && !rule.property && !rule.httpEquiv) errors.push(`${where}: meta rule needs name/property/httpEquiv`); }
  for (const key of ['scriptSrc', 'css', 'pageUrl']) {
    for (const rule of r[key] ?? []) { checkPattern(where, rule.pattern); checkConf(where, rule.confidence); }
  }
  for (const rule of r.cookies ?? []) { checkConf(where, rule.confidence); if (!rule.name) errors.push(`${where}: cookie rule needs name`); }
  for (const rule of r.dom ?? []) { checkConf(where, rule.confidence); if (!rule.selector) errors.push(`${where}: dom rule needs selector`); if (rule.textPattern) checkPattern(where, rule.textPattern); }
  for (const rule of r.globals ?? []) { checkConf(where, rule.confidence); if (!rule.name) errors.push(`${where}: global rule needs name`); }
}

for (const t of defs) {
  for (const rel of ['implies', 'requires', 'excludes']) {
    for (const target of t[rel] ?? []) {
      if (!ids.has(target)) errors.push(`${t.id}: ${rel} references unknown id ${target}`);
    }
  }
}

if (errors.length) {
  console.error(`FAIL: ${errors.length} fingerprint problem(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`OK: ${defs.length} technologies validated`);
