import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CLI, run } from './cliRunner.js';

let home: string;
let counterDir: string;

afterEach(() => {
  if (home) rmSync(home, { recursive: true, force: true });
  if (counterDir) rmSync(counterDir, { recursive: true, force: true });
});

function spawnCli(args: string[], env: NodeJS.ProcessEnv): Promise<{ args: string[]; code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: { ...process.env, ...env },
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ args, code: code ?? 1, stderr }));
  });
}

describe('параллельная запись общего состояния через CLI', () => {
  it('config use сохраняет профиль при временно занятом Windows-файле и сообщает постоянный отказ', async () => {
    home = mkdtempSync(join(tmpdir(), 'tt-rename-reader-home-'));
    const env = { HOME: home, USERPROFILE: home };
    expect(run(['config', 'init'], env).code).toBe(0);
    expect(run(['config', 'init', '--profile', 'other'], env).code).toBe(0);
    const file = join(home, '.tt-testops', 'config.json');
    const fault = pathToFileURL(join(process.cwd(), 'test', 'fixtures', 'configRenameFault.mjs')).href;
    const injected = { ...env, NODE_OPTIONS: `--import=${fault}`, TT_TEST_CONFIG_RENAME_MODE: 'once' };
    for (const code of ['EPERM', 'EBUSY']) {
      const result = run(['config', 'use', 'other'], { ...injected, TT_TEST_CONFIG_RENAME_CODE: code });
      expect(result.code, result.stderr).toBe(0);
      expect(result.stderr).toContain(`config.json rename 1: ${code}`);
      expect(result.stderr).toContain('config.json rename 2: OK');
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ profile: 'other' });
    }
    const previous = readFileSync(file, 'utf8');
    const refused = run(['config', 'use', 'default'], {
      ...injected,
      TT_TEST_CONFIG_RENAME_MODE: 'persistent',
      TT_TEST_CONFIG_RENAME_CODE: 'EPERM',
    });
    expect(refused.code, refused.stderr).toBe(1);
    expect(refused.stderr).toContain('Error: Не удалось записать файл хранилища: EPERM');
    expect(readFileSync(file, 'utf8')).toBe(previous);
  }, 15_000);

  it('занятое состояние ограничено настройкой, а config use не повреждает прежний профиль', async () => {
    home = mkdtempSync(join(tmpdir(), 'tt-lock-timeout-home-'));
    const env = { HOME: home, USERPROFILE: home, TT_TESTOPS_LOCK_TIMEOUT_MS: '100' };
    expect(run(['config', 'init'], env).code).toBe(0);
    const root = join(home, '.tt-testops');
    const file = join(root, 'config.json');
    const original = readFileSync(file, 'utf8');
    const holder = spawn(process.execPath, [join(process.cwd(), 'test', 'fixtures', 'holdStateLock.mjs'), root], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    const output = holder.stdout;
    if (!output) throw new Error('Нет потока готовности держателя замка');
    const closed = new Promise<void>((resolve) => holder.on('close', () => resolve()));
    await new Promise<void>((resolve, reject) => {
      holder.on('error', reject);
      output.on('data', (chunk) => {
        if (String(chunk).includes('READY')) resolve();
      });
    });
    try {
      const result = run(['config', 'use', 'default'], env);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain(root);
      expect(result.stderr).toContain('100 мс');
      expect(readFileSync(file, 'utf8')).toBe(original);
    } finally {
      holder.send('release');
      await closed;
    }
  }, 15_000);

  it('8 параллельных config init создают все профили, config.json остаётся валидным', async () => {
    home = mkdtempSync(join(tmpdir(), 'tt-lock-parallel-home-'));
    const env = { HOME: home, USERPROFILE: home };
    const first = run(['config', 'init'], env);
    expect(first.code, first.stderr).toBe(0);

    const profileNames = Array.from({ length: 8 }, (_, i) => `p${i}`);
    const initResults = await Promise.all(
      profileNames.map((name) => spawnCli(['config', 'init', '--profile', name], env)),
    );
    for (const result of initResults) expect(result.code, `${result.args.join(' ')}\n${result.stderr}`).toBe(0);

    for (const name of profileNames) {
      const profileFile = join(home, '.tt-testops', 'profiles', name, 'profile.json');
      const credentialsFile = join(home, '.tt-testops', 'profiles', name, 'credentials.json');
      expect(existsSync(profileFile)).toBe(true);
      expect(existsSync(credentialsFile)).toBe(true);
      expect(() => JSON.parse(readFileSync(profileFile, 'utf8'))).not.toThrow();
      expect(readFileSync(credentialsFile, 'utf8').length).toBeGreaterThan(0);
    }

    const common = join(home, '.tt-testops', 'config.json');
    expect(() => JSON.parse(readFileSync(common, 'utf8'))).not.toThrow();

    const useResults = await Promise.all(profileNames.map((name) => spawnCli(['config', 'use', name], env)));
    for (const result of useResults) expect(result.code, `${result.args.join(' ')}\n${result.stderr}`).toBe(0);

    const afterUse = JSON.parse(readFileSync(common, 'utf8')) as { profile: string };
    expect(profileNames).toContain(afterUse.profile);
    expect(readFileSync(common, 'utf8').length).toBeGreaterThan(0);
  }, 60_000);
});

describe('замок хранилища выдерживает параллельные процессы напрямую', () => {
  it('8 процессов по 10 приращений дают ровно 80', async () => {
    counterDir = mkdtempSync(join(tmpdir(), 'tt-lock-counter-'));
    mkdirSync(counterDir, { recursive: true });
    const fixture = join(process.cwd(), 'test', 'fixtures', 'stateLockCounter.mjs');
    const runs = Array.from(
      { length: 8 },
      () =>
        new Promise<number>((resolve, reject) => {
          const child = spawn(process.execPath, [fixture, counterDir, '10']);
          let stderr = '';
          child.stderr.on('data', (chunk) => {
            stderr += String(chunk);
          });
          child.on('error', reject);
          child.on('close', (code) => {
            if (code !== 0) reject(new Error(`fixture failed: ${stderr}`));
            else resolve(code);
          });
        }),
    );
    await Promise.all(runs);
    const counterFile = join(counterDir, 'counter.json');
    const counter = JSON.parse(readFileSync(counterFile, 'utf8')) as { count: number };
    expect(counter.count).toBe(80);
  }, 60_000);
});
