// Single browser-API shim. Chrome MV3 APIs return promises; Firefox exposes
// both `browser` (promises) and some callback-style `chrome` surfaces.
// extCall normalizes: promise if returned, else callback + lastError check.
/* eslint-disable @typescript-eslint/no-explicit-any */
export const ext: any = (globalThis as any).browser ?? (globalThis as any).chrome;

export function extCall<T = any>(path: string, ...args: any[]): Promise<T> {
  const parts = path.split('.');
  let target: any = ext;
  for (let i = 0; i < parts.length - 1; i++) target = target?.[parts[i] as string];
  const last = parts[parts.length - 1] as string;
  const fn = target?.[last];
  if (typeof fn !== 'function') {
    return Promise.reject(new Error(`No such API: ${path}`));
  }
  return new Promise<T>((resolve, reject) => {
    try {
      const maybePromise = fn.call(target, ...args, (value: any) => {
        const err = ext?.runtime?.lastError;
        if (err) reject(new Error(err.message ?? String(err)));
        else resolve(value as T);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolve, reject);
      }
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

export const hasApi = (path: string): boolean => {
  let target: any = ext;
  for (const part of path.split('.')) target = target?.[part];
  return typeof target === 'function' || typeof target === 'object';
};
