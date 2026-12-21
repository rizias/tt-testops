import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { CLI, run } from './cliRunner.js';

let home: string;
let project: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'tt-init-home-'));
  project = join(home, 'project');
  mkdirSync(project);
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

function dialog(answers: string[], args: string[] = []) {
  const entry = "process.stdin.isTTY=true; import('node:url').then(m=>import(m.pathToFileURL(process.argv[1])))";
  return spawnSync(process.execPath, ['-e', entry, CLI, 'init', ...args], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
    cwd: project,
    input: answers.join('\n') + '\n',
    encoding: 'utf8',
    timeout: 10000,
  });
}

const skill = (base: string, tool: string) => join(base, '.' + tool, 'skills', 'tt-testops', 'SKILL.md');

it('предлагает все области и ставит только в выбранные каталоги текущего проекта', () => {
  const result = dialog(['1', '1,3', 'y']);
  expect(result.status).toBe(0);
  for (const text of ['Текущий проект', 'Другой проект', 'Глобально', 'Свои каталоги', '.claude', '.codex', '.agents'])
    expect(result.stderr).toContain(text);
  expect(JSON.parse(result.stdout).installed).toHaveLength(2);
  expect(existsSync(skill(project, 'claude'))).toBe(true);
  expect(existsSync(skill(project, 'agents'))).toBe(true);
  expect(existsSync(skill(project, 'codex'))).toBe(false);
});

it('другой проект получает только выбранный Codex', () => {
  const other = join(home, 'другой проект');
  mkdirSync(other);
  const result = dialog(['2', other, 'codex', 'Y']);
  expect(result.status).toBe(0);
  expect(result.stderr).toContain(join(other, '.codex', 'skills', 'tt-testops'));
  expect(existsSync(skill(other, 'codex'))).toBe(true);
  expect(existsSync(join(project, '.codex'))).toBe(false);
});

it('глобальная установка требует отдельного выбора', () => {
  const result = dialog(['3', '2', 'да']);
  expect(result.status).toBe(0);
  expect(existsSync(skill(home, 'codex'))).toBe(true);
  expect(existsSync(skill(home, 'agents'))).toBe(false);
  expect(existsSync(skill(project, 'codex'))).toBe(false);
});

it('свои папки принимаются без добавления каталога инструмента', () => {
  const paths = [join(home, 'one'), join(home, 'two')];
  expect(dialog(['4', ...paths, '', 'y']).status).toBe(0);
  for (const p of paths) expect(existsSync(join(p, 'tt-testops', 'SKILL.md'))).toBe(true);
});

it.each([[''], ['1', ''], ['1', '2', 'n'], ['1', '2', 'yes']].map((answers) => ({ answers })))(
  'отмена без записи $answers',
  ({ answers }) => {
    const result = dialog(answers);
    expect(result.status).toBe(0);
    expect(existsSync(join(home, '.tt-testops'))).toBe(false);
    expect(existsSync(join(project, '.codex'))).toBe(false);
  },
);

it('отказ сохраняет устаревшие копии, реестр и файл вывода', () => {
  const env = { HOME: home, USERPROFILE: home };
  expect(run(['init', project, '--for', 'codex,agents'], env).code).toBe(0);
  const file = skill(project, 'agents');
  const registry = join(home, '.tt-testops', 'skills-registry.json');
  const before = readFileSync(registry);
  writeFileSync(file, 'tt-testops-skill-version: 0.0.1');
  rmSync(join(project, '.codex'), { recursive: true });
  const out = join(home, 'out.json');
  writeFileSync(out, 'оставить');
  expect(dialog(['1', '1', 'n'], ['--out', out]).status).toBe(0);
  expect(readFileSync(file, 'utf8')).toBe('tt-testops-skill-version: 0.0.1');
  expect(readFileSync(registry)).toEqual(before);
  expect(readFileSync(out, 'utf8')).toBe('оставить');
});

it('домашний каталог нельзя выдать за проект', () => {
  const result = run(['init', home, '--for', 'claude,agents'], { HOME: home, USERPROFILE: home });
  expect(result.code).toBe(1);
  expect(result.stderr).toContain('--global');
  expect(existsSync(join(home, '.tt-testops'))).toBe(false);
});

it.each([
  ['--global', '--dir', 'other'],
  ['--for', 'codex,unknown'],
  ['--for', 'agents,'],
  ['--for', 'claude', '--for', 'agents'],
])('ошибка в выборе каталогов не приводит к частичной установке: %s %s', (...args) => {
  const result = dialog([], [project, ...args]);
  expect(result.status).toBe(1);
  expect(existsSync(join(home, '.tt-testops'))).toBe(false);
  for (const tool of ['claude', 'agents', 'codex']) expect(existsSync(skill(project, tool))).toBe(false);
});

it.each(['.claude', '.agents', '.codex'])('свой путь ~/%s/skills требует явной глобальной установки', (dir) => {
  const result = dialog(['4', '~/' + dir + '/skills', '', 'y']);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('--global');
  expect(existsSync(join(home, dir))).toBe(false);
});
