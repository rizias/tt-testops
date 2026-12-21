import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../src/config.js';
import { Gateway } from '../src/gateway.js';
import { defaultProfile } from '../src/profile.js';
import { TestOpsClient } from '../src/testops/client.js';
import { FetchPort } from '../src/testops/port.js';

const cfg = { baseUrl: 'https://testops.example', token: 'test-token' } as AppConfig;
const auth = () =>
  new Response(JSON.stringify({ access_token: 'test-jwt' }), {
    headers: { 'content-type': 'application/json' },
  });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('ожидание входящих данных кейса', () => {
  it('получение кейса использует настроенные 100 мс вместо умолчания', async () => {
    const profileDir = mkdtempSync(join(tmpdir(), 'tt-case-deadline-'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let start: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') return auth();
      start();
      return new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener('abort', () => reject(new Error('нет ответа'))),
      );
    });
    try {
      const gateway = Gateway.fromConfig(
        { ...cfg, profileDir, trees: {}, projects: {}, people: {}, timeouts: { idleMs: 100, lockMs: 30_000 } },
        defaultProfile,
        true,
      );
      const checked = expect(gateway.getTestCase('1')).rejects.toThrow('нет входящих данных 0.1 с');
      await started;
      await vi.advanceTimersByTimeAsync(100);
      await checked;
    } finally {
      rmSync(profileDir, { recursive: true, force: true });
    }
  });

  it('отсутствие ответа 30 секунд превращается в ошибку связи', async () => {
    vi.useFakeTimers();
    let start: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') return auth();
      start();
      return new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener('abort', () => reject(new Error('нет ответа'))),
      );
    });
    const result = new TestOpsClient(cfg, new FetchPort(30_000)).fetchOverview('1');
    const checked = expect(result).rejects.toMatchObject({ kind: 'network' });
    await started;
    await vi.advanceTimersByTimeAsync(30_000);
    await checked;
  });

  it('пауза в теле ответа также ограничена 30 секундами', async () => {
    vi.useFakeTimers();
    let start: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') return auth();
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"id":1,'));
          },
          pull() {
            start();
          },
        }),
      );
    });
    const result = new TestOpsClient(cfg, new FetchPort(30_000)).fetchOverview('1');
    const checked = expect(result).rejects.toMatchObject({ kind: 'network' });
    await started;
    await vi.advanceTimersByTimeAsync(30_000);
    await checked;
  });

  it('продолжающаяся передача дольше 30 секунд получает файл целиком', async () => {
    vi.useFakeTimers();
    let start: () => void = () => {};
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') return auth();
      return new Response(
        new ReadableStream({
          start(controller) {
            start();
            controller.enqueue(Uint8Array.from([1, 2]));
            setTimeout(() => controller.enqueue(Uint8Array.from([3, 4])), 20_000);
            setTimeout(() => controller.enqueue(Uint8Array.from([5])), 40_000);
            setTimeout(() => controller.close(), 60_000);
          },
        }),
        { headers: { 'content-type': 'application/octet-stream' } },
      );
    });
    const result = new TestOpsClient(cfg, new FetchPort(30_000)).fetchAttachment(1);
    await started;
    await vi.advanceTimersByTimeAsync(60_000);
    const got = await result;
    expect(got.ok).toBe(true);
    if (got.ok) expect(got.bytes).toEqual(Buffer.from([1, 2, 3, 4, 5]));
  });
});
