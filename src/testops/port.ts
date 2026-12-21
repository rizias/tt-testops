import { networkError } from './http.js';
import { idleResponse } from './idleResponse.js';

export interface PortResponse {
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
  text(): Promise<string>;
  arrayBuffer?(): Promise<ArrayBuffer>;
  headers?: { get(name: string): string | null };
}

export interface TestOpsPort {
  readonly idleTimeoutMs?: number;
  get(url: string, headers: Record<string, string>): Promise<PortResponse>;
  postForm(url: string, form: Record<string, string>, headers: Record<string, string>): Promise<PortResponse>;
}

export class FetchPort implements TestOpsPort {
  constructor(readonly idleTimeoutMs = 0) {}

  async get(url: string, headers: Record<string, string>): Promise<PortResponse> {
    try {
      if (this.idleTimeoutMs) return await idleResponse(url, { headers }, this.idleTimeoutMs);
      return await fetch(url, { headers });
    } catch (cause) {
      throw networkError(url, cause);
    }
  }

  async postForm(url: string, form: Record<string, string>, headers: Record<string, string>): Promise<PortResponse> {
    try {
      const init: RequestInit = {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(form),
      };
      return this.idleTimeoutMs ? await idleResponse(url, init, this.idleTimeoutMs) : await fetch(url, init);
    } catch (cause) {
      throw networkError(url, cause);
    }
  }
}
