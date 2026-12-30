// Hard caps. Enforced at adapters AND in sanitizeBundle (defense in depth).
export const CAPS = {
  headers: 100,
  headerValueChars: 2048,
  meta: 100,
  metaContentChars: 512,
  scriptUrls: 500,
  linkUrls: 500,
  resourceUrls: 500,
  urlChars: 2048,
  domMatches: 500,
  domTextChars: 200,
  globals: 500,
  cookieNames: 200,
  evidenceChars: 160,
  historyRecords: 200,
  tabRecords: 50,
} as const;

export const STORAGE_KEYS = {
  history: 'keryx:history:v1',
  tabs: 'keryx:tabs:v1',
  bundles: 'keryx:bundles:v1',
} as const;

export const AUTO_SCRIPT_ID = 'keryx-auto';
export const PROBE_EVENT = 'keryx:probe-result';
