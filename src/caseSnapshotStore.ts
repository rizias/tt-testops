import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { SavedAttachment } from './attachmentFiles.js';
import type { CaseFailure } from './caseFailures.js';
import { caseSnapshotSchema, snapshotFileName, type StoredCaseSnapshot } from './caseSnapshotSchema.js';
import { StorageError, errorText } from './errors.js';
import type { RawCase, TestCase } from './model.js';
import { serverKey } from './sessionStore.js';
import { withLock, writeAtomic } from './stateLock.js';
import { DEFAULT_TIMEOUT_MS } from './settingsSchema.js';
import type { ProjectTree } from './tree.js';

export interface CaseSnapshot {
  raw: RawCase;
  tc: TestCase;
  savedAt: string;
  complete: boolean;
  problems: CaseFailure[];
  tree?: ProjectTree | null;
}

function protectedFile(source: SavedAttachment, directory: string): StoredCaseSnapshot['files'][number] {
  const name = snapshotFileName.parse(basename(source.path));
  const bytes = readFileSync(source.path);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const dir = join(directory, 'files', digest);
  const target = join(dir, name);
  mkdirSync(dir, { recursive: true });
  const correct = existsSync(target) && createHash('sha256').update(readFileSync(target)).digest('hex') === digest;
  if (!correct) {
    if (existsSync(target)) writeAtomic(dir, name, bytes);
    else {
      try {
        linkSync(source.path, target);
      } catch {
        writeAtomic(dir, name, bytes);
      }
    }
  }
  return { key: source.key, name, digest, bytes: bytes.length };
}

export class CaseSnapshotStore {
  private readonly directory: string;
  private readonly lock: string;
  private readonly server: string;

  constructor(
    profileDir: string,
    baseUrl: string,
    private readonly onWarn: (message: string) => void,
    private readonly lockTimeoutMs = DEFAULT_TIMEOUT_MS,
  ) {
    this.server = baseUrl.replace(/\/$/, '');
    this.directory = join(profileDir, 'cases', serverKey(this.server));
    this.lock = join(profileDir, 'attachments');
  }

  private caseDirectory(id: string): string {
    if (!/^\d+$/.test(id)) throw new StorageError('Номер сохранённого кейса должен быть числом.');
    return join(this.directory, `case-${id}`);
  }

  private read(id: string): CaseSnapshot | null {
    const directory = this.caseDirectory(id);
    const recordPath = join(directory, 'case.json');
    if (!existsSync(recordPath)) return null;
    const record = caseSnapshotSchema.parse(JSON.parse(readFileSync(recordPath, 'utf8')));
    if (record.server !== this.server || record.tc.id !== id)
      throw new StorageError('Сохранённый кейс относится к другому источнику.');
    const problems = [...record.problems];
    const paths = new Map<number, string>();
    for (const file of record.files) {
      const path = join(directory, 'files', file.digest, file.name);
      if (existsSync(path) && statSync(path).isFile() && statSync(path).size === file.bytes) paths.set(file.key, path);
      else
        problems.push({
          part: `вложение ${Math.abs(file.key)}`,
          reason: 'сохранённый файл недоступен',
          unavailable: false,
        });
    }
    const tc: TestCase = {
      ...record.tc,
      attachments: record.tc.attachments.map((a) => ({ key: a.key, path: paths.get(a.key) ?? null })),
    };
    return {
      raw: record.raw,
      tc,
      tree: record.tree,
      savedAt: record.savedAt,
      complete: record.complete && problems.length === 0,
      problems,
    };
  }

  async load(id: string): Promise<CaseSnapshot | null> {
    if (!/^\d+$/.test(id)) return null;
    try {
      return this.read(id);
    } catch (error) {
      this.onWarn(`кейс ${id}: сохранённую версию прочесть не удалось — ${errorText(error)}`);
      return null;
    }
  }

  async save(
    raw: RawCase,
    tc: TestCase,
    files: SavedAttachment[],
    problems: CaseFailure[],
    tree: ProjectTree | null,
  ): Promise<boolean> {
    return withLock(
      this.lock,
      () => {
        let previous: CaseSnapshot | null = null;
        try {
          previous = this.read(tc.id);
        } catch (error) {
          if (problems.length) throw error;
        }
        if (problems.length && previous?.complete) return false;
        const directory = this.caseDirectory(tc.id);
        const protectedFiles = files.map((file) => protectedFile(file, directory));
        const record = caseSnapshotSchema.parse({
          version: 1,
          server: this.server,
          savedAt: new Date().toISOString(),
          complete: problems.length === 0,
          raw,
          tree,
          problems,
          files: protectedFiles,
          tc: {
            ...tc,
            attachments: tc.attachments.map((a) => ({ key: a.key, path: a.path ? basename(a.path) : null })),
          },
        });
        writeAtomic(directory, 'case.json', JSON.stringify(record));
        return true;
      },
      undefined,
      undefined,
      this.lockTimeoutMs,
    ).catch((error) => {
      throw new StorageError(`Не удалось сохранить кейс ${tc.id}: ${errorText(error)}`);
    });
  }
}
