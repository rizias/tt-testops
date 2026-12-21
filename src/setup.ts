import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface SetupAdvice {
  project: string;
  isNpmProject: boolean;
  lines: string[];
}

export function setupAdvice(projectDir: string, toolDir: string, version: string): SetupAdvice {
  const project = resolve(projectDir);
  const isNpmProject = existsSync(join(project, 'package.json'));
  const lines: string[] = [
    `Проект: ${project}`,
    `Версия инструмента: ${version}`,
    '',
    'Саму команду можно поставить на машину — тогда она доступна из любого каталога:',
    '',
    `  npm i -g ${toolDir}`,
    '',
    'Скилл устанавливается отдельно. Для всех проектов выбери --global, для этого проекта:',
    '',
  ];

  if (isNpmProject) {
    lines.push(
      'Это npm-проект — подключи инструмент зависимостью прямо из его папки:',
      '',
      `  npm i -D file:${toolDir}`,
      '  npx tt-testops init',
      '',
      'После этого агент в этом проекте зовёт инструмент как `npx tt-testops <команда>`.',
    );
  } else {
    lines.push(
      'Это не npm-проект (нет package.json), поэтому зависимостью инструмент не подключить.',
      'Зови его по пути из папки самого инструмента:',
      '',
      `       node ${toolDir}/dist/cli.js init ${project}`,
      `       node ${toolDir}/dist/cli.js case <id>`,
      '',
      'Команда setup только показывает инструкцию.',
    );
  }

  lines.push(
    '',
    'Команда init спросит, куда установить скилл. До подтверждения не создаётся ни один файл.',
    'Предложи текущий проект, другой проект, глобальную установку или свои каталоги (--dir).',
    'Спроси, какие папки нужны: Claude (.claude/skills), Codex (.codex/skills), Agents (.agents/skills).',
    'Можно выбрать одну или несколько. Передай выбор через --for, например --for codex,agents.',
  );

  return { project, isNpmProject, lines };
}
