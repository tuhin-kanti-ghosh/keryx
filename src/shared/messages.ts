export const MSG = {
  bundle: 'keryx:bundle',
  collectRequest: 'keryx:collect-request',
  getTab: 'keryx:get-tab',
  detectTab: 'keryx:detect-tab',
  registerAuto: 'keryx:register-auto',
  clearHistory: 'keryx:clear-history',
  getHistory: 'keryx:get-history',
} as const;

export interface TabRecord {
  tabId: number;
  url: string;
  detectedAt: string;
  partial: boolean;
  detections: import('../engine/types.js').Detection[];
  suppressed: import('../engine/types.js').Suppressed[];
}
