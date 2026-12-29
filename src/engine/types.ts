// Browser-independent types. The engine consumes SignalBundle, emits Detection[].
// No chrome/browser/DOM references allowed in this directory.

export interface HeaderSignal {
  name: string;
  value: string;
}

export interface MetaSignal {
  name?: string;
  property?: string;
  httpEquiv?: string;
  content: string;
}

export interface DomMatch {
  selector: string;
  tag?: string;
  id?: string;
  classes?: string[];
  text?: string;
}

export interface GlobalMatch {
  name: string;
  type?: string;
}

export interface SignalBundle {
  url: string;
  observedAt: string;
  partial: boolean;
  capsHit: string[];
  headers: HeaderSignal[];
  meta: MetaSignal[];
  scriptUrls: string[];
  linkUrls: string[];
  resourceUrls: string[];
  domMatches: DomMatch[];
  globals: GlobalMatch[];
  cookieNames: string[];
}

export interface HeaderRule {
  name: string;
  pattern: string;
  confidence: number;
  version?: number;
}

export interface MetaRule {
  name?: string;
  property?: string;
  httpEquiv?: string;
  pattern: string;
  confidence: number;
  version?: number;
}

export interface UrlRule {
  pattern: string;
  confidence: number;
  version?: number;
  hostSuffixes?: string[];
}

export interface CookieRule {
  name: string;
  prefix?: boolean;
  confidence: number;
}

export interface DomRule {
  selector: string;
  confidence: number;
  textPattern?: string;
  version?: number;
}

export interface GlobalRule {
  name: string;
  confidence: number;
}

export interface FingerprintDef {
  id: string;
  name: string;
  categories: string[];
  website?: string;
  docsUrl?: string;
  rules?: {
    headers?: HeaderRule[];
    meta?: MetaRule[];
    scriptSrc?: UrlRule[];
    css?: UrlRule[];
    pageUrl?: UrlRule[];
    cookies?: CookieRule[];
    dom?: DomRule[];
    globals?: GlobalRule[];
  };
  implies?: string[];
  requires?: string[];
  excludes?: string[];
  provenance?: {
    author?: string;
    license?: string;
    sources?: string[];
    notes?: string;
  };
}

export interface EvidenceItem {
  signal: string;
  detail: string;
  pattern?: string;
}

export interface Detection {
  techId: string;
  name: string;
  categories: string[];
  confidence: number;
  version?: string;
  inferred: boolean;
  evidence: EvidenceItem[];
}

export interface Suppressed {
  techId: string;
  reason: string;
}

export interface DetectResult {
  detections: Detection[];
  suppressed: Suppressed[];
}
