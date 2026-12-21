import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { run } from './cliRunner.js';

let home: string;

afterEach(() => {
  if (home) rmSync(home, { recursive: true, force: true });
});

function makeHome(profileJson: Record<string, unknown>, credentialsJson: Record<string, unknown> = {}): string {
  home = mkdtempSync(join(tmpdir(), 'tt-values-home-'));
  const dir = join(home, '.tt-testops', 'profiles', 'default');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'profile.json'), JSON.stringify(profileJson), 'utf8');
  writeFileSync(join(dir, 'credentials.json'), JSON.stringify(credentialsJson), 'utf8');
  return home;
}

function envFor(h: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { HOME: h, USERPROFILE: h, ...extra } as NodeJS.ProcessEnv;
}

describe('порядок источника значения', () => {
  it('переменная перекрывает значение из файла', () => {
    const h = makeHome(
      { servers: { testops: { baseUrl: 'https://x.test' } }, defaultProject: 50 },
      { testops: { token: 'tok' } },
    );
    const cfg = loadConfig({}, envFor(h, { TT_TESTOPS_DEFAULT_PROJECT: '77' }));
    expect(cfg.defaultProjectId).toBe(77);
  });

  it('файл перекрывает умолчание', () => {
    const h = makeHome(
      { servers: { testops: { baseUrl: 'https://x.test' } }, defaultProject: 45 },
      { testops: { token: 'tok' } },
    );
    const cfg = loadConfig({}, envFor(h));
    expect(cfg.defaultProjectId).toBe(45);
  });

  it('пустая строка в переменной считается заданным значением', () => {
    const h = makeHome({ servers: { testops: { baseUrl: 'https://file.test' } } }, { testops: { token: 'tok' } });
    const cfg = loadConfig({}, envFor(h, { TT_TESTOPS_SERVER_TESTOPS_BASE_URL: '' }));
    expect(cfg.baseUrl).toBe('');
  });

  it('отсутствие переменной считается отсутствием значения', () => {
    const h = makeHome({ servers: { testops: { baseUrl: 'https://file.test' } } }, { testops: { token: 'tok' } });
    const cfg = loadConfig({}, envFor(h));
    expect(cfg.baseUrl).toBe('https://file.test');
  });
});

describe('числовые переменные', () => {
  it('нечисловое значение переменной приводит к ошибке с её именем', () => {
    const h = makeHome({ servers: { testops: { baseUrl: 'https://x.test' } } }, { testops: { token: 'tok' } });
    expect(() => loadConfig({}, envFor(h, { TT_TESTOPS_DEFAULT_PROJECT: 'скоро' }))).toThrow(
      /TT_TESTOPS_DEFAULT_PROJECT/,
    );
  });
});

describe('настройки ожидания в выводе CLI', () => {
  it('показывает умолчание, значение файла и приоритет переменной', () => {
    const h = makeHome({ timeouts: { lockMs: 250 } });
    const defaults = run(['config'], envFor(h));
    expect(defaults.code).toBe(0);
    expect(defaults.stdout).toContain('timeouts.idleMs: 30000 (default)');
    expect(defaults.stdout).toContain('timeouts.lockMs: 250 (file)');
    const overridden = run(
      ['config'],
      envFor(h, { TT_TESTOPS_IDLE_TIMEOUT_MS: '80', TT_TESTOPS_LOCK_TIMEOUT_MS: '150' }),
    );
    expect(overridden.code).toBe(0);
    expect(overridden.stdout).toContain('timeouts.idleMs: 80 (env)');
    expect(overridden.stdout).toContain('timeouts.lockMs: 150 (env)');
  });

  it.each([0, -1, 1.5, 2_147_483_648])('отклоняет недопустимое ожидание %s с полем и файлом', (value) => {
    const h = makeHome({ timeouts: { idleMs: value } });
    const result = run(['config'], envFor(h));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('timeouts.idleMs');
    expect(result.stderr).toContain(join(h, '.tt-testops', 'profiles', 'default', 'profile.json'));
  });

  it('отклоняет недопустимую переменную с её именем', () => {
    const h = makeHome({});
    const result = run(['config'], envFor(h, { TT_TESTOPS_LOCK_TIMEOUT_MS: '0' }));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('TT_TESTOPS_LOCK_TIMEOUT_MS');
  });
});

describe('путь formatFile', () => {
  it('относительный путь разбирается от каталога profile.json', () => {
    const h = makeHome(
      { servers: { testops: { baseUrl: 'https://x.test' } }, formatFile: 'вложенный/формат.json' },
      { testops: { token: 'tok' } },
    );
    const cfg = loadConfig({}, envFor(h));
    expect(cfg.formatFile).toBe(join(home, '.tt-testops', 'profiles', 'default', 'вложенный', 'формат.json'));
  });

  it('начальное ~ разворачивается в домашний каталог запущенного процесса', () => {
    home = mkdtempSync(join(tmpdir(), 'tt-values-home-'));
    const dir = join(home, '.tt-testops', 'profiles', 'default');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'profile.json'),
      JSON.stringify({
        servers: { testops: { baseUrl: 'https://ts.example' } },
        formatFile: '~/мой-формат.json',
      }),
      'utf8',
    );
    writeFileSync(join(dir, 'credentials.json'), JSON.stringify({ testops: { token: 'tok' } }), 'utf8');
    const r = run(['config'], { HOME: home, USERPROFILE: home });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`formatFile: ${JSON.stringify(join(home, 'мой-формат.json'))} (file)`);
  });
});

describe('BOM в начале profile.json', () => {
  it('файл с BOM читается как обычный JSON', () => {
    home = mkdtempSync(join(tmpdir(), 'tt-values-home-'));
    const dir = join(home, '.tt-testops', 'profiles', 'default');
    mkdirSync(dir, { recursive: true });
    const withBom = `﻿${JSON.stringify({ servers: { testops: { baseUrl: 'https://bom.test' } } })}`;
    writeFileSync(join(dir, 'profile.json'), withBom, 'utf8');
    writeFileSync(join(dir, 'credentials.json'), JSON.stringify({ testops: { token: 'tok' } }), 'utf8');
    const cfg = loadConfig({}, envFor(home));
    expect(cfg.baseUrl).toBe('https://bom.test');
  });
});
