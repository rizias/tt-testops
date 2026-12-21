import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import * as lockfile from 'proper-lockfile';
import { StorageError, errorText } from './errors.js';
import { DEFAULT_TIMEOUT_MS } from './settingsSchema.js';

const WAIT_MS = 50;
const BUSY_WITH_LOCK_DIR_CODES = new Set(['EPERM', 'EBUSY']);
const RENAME_RETRY_DELAYS_MS = [10, 20, 40, 80, 160];
const RENAME_WAIT = new Int32Array(new SharedArrayBuffer(4));

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}

function canCreateBeside(dir: string): boolean {
  const probe = `${dir}.probe-${process.pid}-${randomUUID()}`;
  try {
    mkdirSync(probe);
    rmSync(probe, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

function heldByAnotherProcess(dir: string, code: string): boolean {
  if (code === 'ELOCKED') return true;
  if (!BUSY_WITH_LOCK_DIR_CODES.has(code)) return false;
  return existsSync(`${dir}.lock`) || canCreateBeside(dir);
}

async function lockOnce(dir: string, signal?: AbortSignal): Promise<() => Promise<void>> {
  const release = await lockfile.lock(dir, { retries: 0 });
  if (signal?.aborted) {
    await release();
    signal.throwIfAborted();
  }
  return release;
}

async function acquire(
  dir: string,
  onWait: () => void,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<() => Promise<void>> {
  let warned = false;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    signal?.throwIfAborted();
    if (Date.now() >= deadline) throw new StorageError(`Ожидание замка хранилища ${dir} превысило ${timeoutMs} мс.`);
    try {
      return await lockOnce(dir, signal);
    } catch (error) {
      signal?.throwIfAborted();
      const code = errorCode(error) ?? '';
      if (!heldByAnotherProcess(dir, code)) {
        throw new StorageError(`Не удалось взять замок хранилища ${dir}: ${errorText(error)}`);
      }
      if (!warned) {
        onWait();
        warned = true;
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(WAIT_MS, Math.max(1, deadline - Date.now()))));
    }
  }
}

export async function withLock<T>(
  dir: string,
  work: () => Promise<T> | T,
  onWait: () => void = () => {},
  signal?: AbortSignal,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    throw new StorageError(`Хранилище недоступно: ${errorText(error)}`);
  }
  const release = await acquire(dir, onWait, timeoutMs, signal);
  let outcome: { value: T } | { error: unknown };
  try {
    outcome = { value: await work() };
  } catch (error) {
    outcome = { error };
  }
  try {
    await release();
  } catch (error) {
    throw new StorageError(`Замок хранилища потерян: ${errorText(error)}`);
  }
  if ('error' in outcome) throw outcome.error;
  return outcome.value;
}

export function renameAtomic(from: string, to: string): void {
  let attempt = 0;
  for (;;) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const delay = RENAME_RETRY_DELAYS_MS[attempt];
      if (process.platform !== 'win32' || delay === undefined || !BUSY_WITH_LOCK_DIR_CODES.has(errorCode(error) ?? ''))
        throw error;
      Atomics.wait(RENAME_WAIT, 0, 0, delay);
      attempt += 1;
    }
  }
}

export function writeAtomic(dir: string, filename: string, content: string | Buffer): void {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, filename);
  const temporary = join(dir, `.${basename(filename)}.${process.pid}.${randomUUID()}.tmp`);
  let failure: StorageError | null = null;
  try {
    writeFileSync(temporary, content);
    renameAtomic(temporary, target);
  } catch (error) {
    failure = new StorageError(`Не удалось записать файл хранилища: ${errorText(error)}`);
  }
  try {
    rmSync(temporary, { force: true });
  } catch (error) {
    failure ??= new StorageError(`Не удалось удалить временный файл: ${errorText(error)}`);
  }
  if (failure) throw failure;
}
