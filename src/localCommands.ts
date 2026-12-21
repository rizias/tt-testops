import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Flags } from './args.js';
import { AttachmentStore, humanSize } from './attachmentStore.js';
import {
  configInit,
  configProfiles,
  configUse,
  configView,
  renderConfigText,
  renderProfilesText,
} from './configCommand.js';
import { loadConfig, loadTimeouts } from './config.js';
import { ConfigError } from './errors.js';
import { resolveProfile } from './settingsPaths.js';
import { setupAdvice } from './setup.js';
import { runInit, runUpdate } from './skills/setup.js';

export const LOCAL_COMMANDS = ['setup', 'config', 'init', 'update'];

export function storeCommand(cmd: string, f: Flags): boolean {
  return cmd === 'attachments' && (f._[0] === undefined || f._[0] === 'clear');
}
interface LocalCommandResult {
  output: string;
  code: number;
}

async function storeOutput(f: Flags, env: NodeJS.ProcessEnv): Promise<string> {
  const settingsFlags = { profile: f.profile };
  const selection = resolveProfile(settingsFlags, env);
  const store = new AttachmentStore(selection.profileDir, loadTimeouts(settingsFlags, env).lockMs);
  if (f._[0] === 'clear') {
    const before = store.stats();
    const hadCases = existsSync(join(selection.profileDir, 'cases'));
    await store.clear(() => process.stderr.write('Предупреждение: ожидание освобождения хранилища перед очисткой\n'));
    const removed = hadCases
      ? 'сессии, списки деревьев и сохранённые кейсы удалены.'
      : 'сессии и списки деревьев удалены.';
    return `Очищено: файлов вложений ${before.files}, ${humanSize(before.bytes)}; ${removed}`;
  }
  const s = store.stats();
  const cfg = loadConfig(settingsFlags, env);
  const saved = store.getSession(cfg.baseUrl, cfg.token);
  return [
    `Хранилище: ${s.dir}`,
    `Файлов вложений: ${s.files}`,
    `Занимает: ${humanSize(s.bytes)}`,
    saved
      ? saved.expiresAt === null
        ? 'Сессия настроенной пары без срока: действует, пока сервер её не отверг.'
        : `Сессия настроенной пары действует до: ${new Date(saved.expiresAt).toISOString()}`
      : 'Сессия для настроенной пары отсутствует.',
  ].join('\n');
}

async function configOutput(f: Flags, env: NodeJS.ProcessEnv): Promise<LocalCommandResult> {
  const settingsFlags = { profile: f.profile };
  const words = f._;
  const sub = words[0];
  if (sub === 'init') {
    const { created } = await configInit(f.profile ?? 'default', env);
    return {
      output: created.length ? `Создано:\n${created.join('\n')}` : 'Уже создано, изменений нет.',
      code: 0,
    };
  }
  if (sub === 'use') {
    const name = words[1];
    if (!name)
      throw new ConfigError(
        'Команде config use нужно имя профиля: tt-testops config use <профиль>. Список — tt-testops config profiles.',
      );
    await configUse(name, env);
    return { output: `Текущий профиль: ${name}`, code: 0 };
  }
  if (sub === 'profiles') {
    const list = configProfiles(env);
    return {
      output: renderProfilesText(list),
      code: 0,
    };
  }
  const view = configView(settingsFlags, env);
  return {
    output: renderConfigText(view),
    code: 0,
  };
}

async function initOutput(f: Flags): Promise<LocalCommandResult> {
  const report = await runInit(f);
  if (!report) return { output: '', code: 0 };
  return {
    output: JSON.stringify(report, null, 2),
    code: report.skipped.length === 0 ? 0 : 1,
  };
}

export async function localCommand(
  cmd: string,
  f: Flags,
  version: string,
  toolDir: string,
): Promise<LocalCommandResult> {
  if (cmd === 'setup') {
    const advice = setupAdvice(f._[0] ?? process.cwd(), toolDir, version);
    return { output: advice.lines.join('\n'), code: 0 };
  }
  if (cmd === 'attachments') return { output: await storeOutput(f, process.env), code: 0 };
  if (cmd === 'config') return configOutput(f, process.env);
  if (cmd === 'update') {
    const code = runUpdate();
    process.exitCode = code;
    return { output: '', code };
  }
  return initOutput(f);
}
