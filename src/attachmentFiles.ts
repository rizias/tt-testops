import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, extname, join, win32 } from 'node:path';
import { type AssetDeps, type AttachmentContent, attachment, attachmentRefs } from './assets.js';
import { availabilityFailure, type CaseFailure } from './caseFailures.js';
import { fileKey } from './text.js';
import { errorText } from './errors.js';
import type { CaseAttachment, TestCase } from './model.js';

export interface SavedAttachment {
  key: number;
  path: string;
}

const EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'application/pdf': '.pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/x-zip-compressed': '.zip',
  'application/zip': '.zip',
  'application/json': '.json',
  'text/markdown': '.md',
  'text/plain': '.txt',
  'text/html': '.html',
  'text/csv': '.csv',
};

const TYPES = new Map(Object.entries(EXTENSIONS).map(([type, ext]) => [ext, type]));

export function extensionFor(contentType: string): string {
  const clean = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return EXTENSIONS[clean] ?? '.bin';
}

const contentTypeOf = (path: string): string => TYPES.get(extname(path).toLowerCase()) ?? 'application/octet-stream';

const keyOfName = (name: string): number | null => {
  const m = /^(shared-)?(\d+)\./.exec(name);
  return m ? fileKey(Number(m[2]), m[1] !== undefined) : null;
};

export const CASE_FILE_NAME = /^(?:shared-)?\d+\.(?!.* $)[^./\\<>:"|?*\p{Cc}]+$/u;

const fileName = (key: number, extension: string): string => `${key < 0 ? 'shared-' : ''}${Math.abs(key)}${extension}`;

function originalFileName(key: number, original: string): string | undefined {
  const name = fileName(key, win32.extname(original));
  return CASE_FILE_NAME.test(name) ? name : undefined;
}

export class CaseFiles {
  private readonly existing: string[];
  private readonly paths = new Map<number, string | null>();
  private readonly fresh = new Map<number, AttachmentContent>();
  private readonly failures = new Map<number, string>();
  private readonly unavailable = new Set<number>();
  private readonly blocked = new Set<number>();

  constructor(
    private readonly deps: AssetDeps,
    private readonly caseId: string,
    private readonly names: ReadonlyMap<number, string> = new Map(),
  ) {
    this.existing = deps.store?.caseFileNames(caseId, deps.baseUrl) ?? [];
  }

  private async load(key: number): Promise<void> {
    if (this.paths.has(key) || this.failures.has(key)) return;
    const store = this.deps.store;
    const preferred = originalFileName(key, this.names.get(key) ?? '');
    const stored =
      preferred && this.existing.includes(preferred)
        ? preferred
        : this.existing.find((name) => keyOfName(name) === key);
    if (store && stored !== undefined) {
      const path =
        preferred && stored !== preferred
          ? await store.reuseCaseFile(this.caseId, stored, preferred, this.deps.baseUrl)
          : join(store.caseDir(this.caseId, this.deps.baseUrl), stored);
      this.paths.set(key, path);
      return;
    }
    const got = await attachment(this.deps.client, Math.abs(key), key < 0);
    if (!got.ok) {
      this.failures.set(key, got.reason);
      if (got.transient) this.unavailable.add(key);
      if (got.blocked) this.blocked.add(key);
      return;
    }
    this.fresh.set(key, { bytes: got.bytes, contentType: got.contentType });
    const name = preferred ?? fileName(key, extensionFor(got.contentType));
    this.paths.set(key, store ? await store.putCaseFile(this.caseId, name, got.bytes, this.deps.baseUrl) : null);
  }

  private content(key: number): AttachmentContent | null {
    const fresh = this.fresh.get(key);
    if (fresh) return fresh;
    const path = this.paths.get(key);
    return path ? { bytes: readFileSync(path), contentType: contentTypeOf(path) } : null;
  }

  async text(id: number, shared = false): Promise<string> {
    const key = fileKey(id, shared);
    try {
      await this.load(key);
      const got = this.content(key);
      if (!got) throw new Error(this.failures.get(key) ?? 'причина неизвестна');
      return got.bytes.toString('utf8');
    } catch (error) {
      const reported = this.failures.has(key);
      this.failures.set(key, errorText(error));
      if (availabilityFailure(error)) this.unavailable.add(key);
      else if (!reported) this.blocked.add(key);
      throw error;
    }
  }

  async sync(tc: TestCase, required: ReadonlySet<number>): Promise<CaseAttachment[]> {
    const refs = attachmentRefs(tc);
    const needed = new Set([...refs, ...required]);
    const reported = new Set(this.failures.keys());
    await Promise.all([...needed].map((key) => this.load(key)));
    for (const key of needed) {
      const reason = this.failures.get(key);
      if (reason === undefined || reported.has(key)) continue;
      this.deps.onWarn(`кейс ${this.caseId}: вложение ${Math.abs(key)} не скачалось — ${reason}`);
    }
    const kept = new Set([...this.paths.values()].flatMap((p) => (p ? [basename(p)] : [])));
    await this.deps.store?.dropCaseFiles(
      this.caseId,
      this.existing.filter((name) => !kept.has(name)),
      this.deps.baseUrl,
    );
    return [...refs].map((key) => ({ key, path: this.paths.get(key) ?? null }));
  }

  contents(attachments: CaseAttachment[]): Map<number, AttachmentContent> {
    const out = new Map<number, AttachmentContent>();
    for (const { key } of attachments) {
      const got = this.content(key);
      if (got) out.set(key, got);
    }
    return out;
  }

  usedFiles(): SavedAttachment[] {
    return [...this.paths].flatMap(([key, path]) => (path ? [{ key, path }] : []));
  }

  problems(): CaseFailure[] {
    return [...this.failures].map(([key, reason]) => ({
      part: `вложение ${Math.abs(key)}`,
      reason,
      unavailable: this.unavailable.has(key),
      blocked: this.blocked.has(key),
    }));
  }
}

export function copyAttachments(attachments: CaseAttachment[], dir?: string): SavedAttachment[] {
  const saved = attachments
    .flatMap((a) => (a.path ? [{ key: a.key, path: a.path }] : []))
    .sort((a, b) => a.key - b.key);
  if (dir === undefined || !saved.length) return saved;
  mkdirSync(dir, { recursive: true });
  return saved.map((s) => {
    const path = join(dir, basename(s.path));
    copyFileSync(s.path, path);
    return { key: s.key, path };
  });
}
