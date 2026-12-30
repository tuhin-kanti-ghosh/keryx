// Single browser-API shim. Chrome MV3 and Firefox `browser.*` return
// promises; only old callback-style `chrome.*` surfaces need a callback.
// extCall is promise-first: call with the caller's args only; if the
// result is a thenable, return it. Otherwise retry with a callback and
// check runtime.lastError. Appending a callback to a promise API is a
// bug (junk arg on Firefox, ignored/never resolve on some Chrome APIs).
/* eslint-disable @typescript-eslint/no-explicit-any */
export const ext: any = (globalThis as any).browser ?? (globalThis as any).chrome;

export function extCall<T = any>(path: string, ...args: any[]): Promise<T> {
  const parts = path.split('.');
  let target: any = ext;
  for (let i = 0; i < parts.length - 1; i++) target = target?.[parts[i] as string];
  const fn = target?.[parts[parts.length - 1] as string];
  if (typeof fn !== 'function') {
    return Promise.reject(new Error(`No such API: ${path}`));
  }
  let maybePromise: any;
  try {
    maybePromise = fn.call(target, ...args);
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)));
  }
  if (maybePromise && typeof maybePromise.then === 'function') {
    return maybePromise as Promise<T>;
  }
  return new Promise<T>((resolve, reject) => {
    try {
      fn.call(target, ...args, (value: any) => {
        const err = ext?.runtime?.lastError;
        if (err) reject(new Error(err.message ?? String(err)));
        else resolve(value as T);
      });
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
