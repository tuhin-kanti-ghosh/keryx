import { afterEach, describe, expect, test, vi } from 'vitest';

afterEach(() => {
  vi.resetModules();
  delete (globalThis as any).browser;
  delete (globalThis as any).chrome;
});

describe('extCall', () => {
  test('does not append a callback to promise APIs (Firefox browser.*)', async () => {
    const calls: unknown[][] = [];
    (globalThis as any).browser = {
      tabs: {
        query: (...a: unknown[]) => {
          calls.push(a);
          return Promise.resolve([{ id: 7, url: 'https://example.com/' }]);
        },
      },
      runtime: {},
    };
    const { extCall } = await import('../src/shared/browser.js');
    const res = await extCall<any[]>('tabs.query', { active: true });
    expect(res).toEqual([{ id: 7, url: 'https://example.com/' }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual([{ active: true }]);
    expect(typeof calls[0]?.[calls[0].length - 1]).not.toBe('function');
  });

  test('falls back to callback style when API returns no promise (old chrome.*)', async () => {
    (globalThis as any).chrome = {
      tabs: {
        query: (q: unknown, cb?: (v: unknown) => void) => {
          if (typeof cb === 'function') queueMicrotask(() => cb([{ id: 3 }]));
          return undefined;
        },
      },
      runtime: { lastError: undefined },
    };
    const { extCall } = await import('../src/shared/browser.js');
    await expect(extCall('tabs.query', { active: true })).resolves.toEqual([{ id: 3 }]);
  });

  test('rejects with lastError message in callback style', async () => {
    (globalThis as any).chrome = {
      tabs: {
        query: (_q: unknown, cb?: (v: unknown) => void) => {
          (globalThis as any).chrome.runtime.lastError = { message: 'boom' };
          if (typeof cb === 'function') queueMicrotask(() => cb(undefined));
          return undefined;
        },
      },
      runtime: { lastError: undefined },
    };
    const { extCall } = await import('../src/shared/browser.js');
    await expect(extCall('tabs.query', { active: true })).rejects.toThrow('boom');
  });

  test('rejects clearly for a missing API path', async () => {
    (globalThis as any).chrome = { runtime: {} };
    const { extCall } = await import('../src/shared/browser.js');
    await expect(extCall('tabs.query', {})).rejects.toThrow('No such API: tabs.query');
  });
});
