import { networkError } from './http.js';
import type { PortResponse } from './port.js';

async function waitForData<T>(work: Promise<T>, timeoutMs: number, abort: AbortController): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          abort.abort();
          reject(new Error(`нет входящих данных ${timeoutMs / 1000} с`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readBody(response: Response, timeoutMs: number, abort: AbortController, url: string): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const got = await waitForData(reader.read(), timeoutMs, abort);
      if (got.done) return Buffer.concat(chunks);
      chunks.push(got.value);
    }
  } catch (cause) {
    void reader.cancel().catch(() => {});
    throw networkError(url, cause);
  } finally {
    reader.releaseLock();
  }
}

export async function idleResponse(url: string, init: RequestInit, timeoutMs: number): Promise<PortResponse> {
  const abort = new AbortController();
  const response = await waitForData(fetch(url, { ...init, signal: abort.signal }), timeoutMs, abort);
  const bytes = () => readBody(response, timeoutMs, abort, url);
  const text = async () => new TextDecoder().decode(await bytes());
  return {
    ok: response.ok,
    status: response.status,
    headers: response.headers,
    text,
    json: async () => JSON.parse(await text()),
    arrayBuffer: async () => {
      const body = await bytes();
      return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
    },
  };
}
