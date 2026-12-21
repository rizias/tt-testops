import readline from 'node:readline';
import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Flags } from '../args.js';
import { ConfigError } from '../errors.js';
import { homeDirFrom } from '../settingsPaths.js';
import { pathKey, samePath } from './updaterState.js';

const tools = [
  { id: 'claude', name: 'Claude Code' },
  { id: 'codex', name: 'Codex' },
  { id: 'agents', name: 'Agents' },
];
const baseFor = (root: string, id: string) => join(root, '.' + id, 'skills');
type Question = (prompt: string) => Promise<string>;

function absolute(input: string): string {
  const name = input.trim();
  if (!name) throw new ConfigError('Укажите непустой путь.');
  return /^~(?:[\\/]|$)/.test(name) ? resolve(homeDirFrom(process.env), name.slice(2)) : resolve(name);
}

function checkLocal(root: string): string {
  const home = homeDirFrom(process.env);
  if (samePath(root, home) || tools.some(({ id }) => samePath(root, baseFor(home, id))))
    throw new ConfigError(`Для глобальной установки выберите «Глобально» или укажите --global. Путь: ${root}`);
  return root;
}

function project(input: string): string {
  const root = checkLocal(absolute(input));
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory())
    throw new ConfigError(`Проекта нет по пути: ${root}. Ничего не создано.`);
  return root;
}

function selectTools(root: string, value: string, interactive: boolean): string[] {
  return value.split(',').map((part) => {
    const name = part.trim().toLowerCase();
    const tool = tools.find(({ id }, index) => id === name || (interactive && String(index + 1) === name));
    if (!tool) throw new ConfigError('Укажите один или несколько инструментов через запятую: claude, codex, agents.');
    return baseFor(root, tool.id);
  });
}

function unique(paths: string[]): string[] {
  return [...new Map(paths.map((p) => [pathKey(p), p])).values()];
}

async function custom(ask: Question): Promise<string[]> {
  const paths: string[] = [];
  for (;;) {
    const prompt = paths.length
      ? 'Ещё каталог (Enter — закончить): '
      : 'Каталог для папки tt-testops (Enter — отмена): ';
    const value = (await ask(prompt)).trim();
    if (!value) return unique(paths);
    paths.push(checkLocal(absolute(value)));
  }
}

async function chooseRoot(ask: Question): Promise<string | string[]> {
  const answer = (
    await ask(
      [
        'Куда установить скилл tt-testops?',
        '  1. Текущий проект: ' + process.cwd(),
        '  2. Другой проект',
        '  3. Глобально: ' + homeDirFrom(process.env),
        '  4. Свои каталоги',
        'Выберите номер (Enter — отмена): ',
      ].join('\n'),
    )
  ).trim();
  if (!answer) return [];
  if (answer === '1') return project(process.cwd());
  if (answer === '2') {
    const input = (await ask('Путь к проекту (Enter — отмена): ')).trim();
    return input ? project(input) : [];
  }
  if (answer === '3') return homeDirFrom(process.env);
  if (answer === '4') return custom(ask);
  throw new ConfigError('Выберите один из вариантов от 1 до 4.');
}

async function interactivePaths(f: Flags, ask: Question): Promise<string[]> {
  const root = f.global ? homeDirFrom(process.env) : f._[0] ? project(f._[0]) : await chooseRoot(ask);
  if (Array.isArray(root)) return root;
  const choices = tools.map(({ id, name }, i) => `  ${i + 1}. ${name} → ${baseFor(root, id)}`);
  const answer = (
    await ask(
      [
        'Для каких инструментов?',
        ...choices,
        'Один или несколько номеров через запятую. Все три: 1,2,3. Enter — отмена: ',
      ].join('\n'),
    )
  ).trim();
  return answer ? unique(selectTools(root, answer, true)) : [];
}

function validate(f: Flags): void {
  if (f._.length > 1 || (f.global && f._.length)) throw new ConfigError('Укажите один проект или --global.');
  if (f.dirs && (f.global || f._.length || f.for !== undefined))
    throw new ConfigError('Используйте --dir отдельно от проекта, --global и --for.');
  if (f.used.filter((flag) => flag === '--for').length > 1)
    throw new ConfigError('Перечислите инструменты через запятую после одного --for.');
}

export async function destinations(f: Flags): Promise<string[]> {
  validate(f);
  if (f.dirs) return unique(f.dirs.map((input) => checkLocal(absolute(input))));
  if (f.for !== undefined) {
    const root = f.global ? homeDirFrom(process.env) : project(f._[0] ?? process.cwd());
    return unique(selectTools(root, f.for, false));
  }
  if (!process.stdin.isTTY)
    throw new ConfigError('Нет терминала. Укажите --for claude,codex,agents или --dir <каталог>.');
  const reader = readline.createInterface({ input: process.stdin, output: process.stderr });
  const lines = reader[Symbol.asyncIterator]();
  try {
    return await confirmPaths(f, async (prompt) => {
      process.stderr.write(prompt);
      return (await lines.next()).value ?? '';
    });
  } finally {
    reader.close();
  }
}

async function confirmPaths(f: Flags, ask: Question): Promise<string[]> {
  const paths = await interactivePaths(f, ask);
  if (!paths.length) return [];
  const preview = paths.map((p) => '  ' + join(p, 'tt-testops')).join('\n');
  const answer = await ask('Папки для установки:\n' + preview + '\nУстановить скилл? [да/y, Enter — отмена]: ');
  return /^(y|да|д)$/i.test(answer.trim()) ? paths : [];
}
