import { readFileSync } from 'node:fs';
import { marked } from 'marked';
import { expect, it } from 'vitest';
import { resolveToTestCase } from '../src/contentResolver.js';
import type { RawStepNode } from '../src/model.js';
import { defaultProfile } from '../src/profile.js';
import { renderCase } from '../src/render.js';

const sample = readFileSync(new URL('./fixtures/attachments/points.csv', import.meta.url), 'utf8');
const link = '[points.csv](https://ts.example/api/testcase/attachment/9/content)';

async function scenario(nodes: Record<number, RawStepNode>, csv = sample) {
  const tc = await resolveToTestCase(
    {
      overview: { id: 1, name: 'Пункты', hasManualScenario: true },
      steps: {
        root: { children: [1, 4] },
        scenarioSteps: { ...nodes, 4: { body: 'Готово' } },
        attachments: { 9: { id: 9, name: 'points.csv', contentType: 'text/csv' } },
      },
    },
    defaultProfile,
    { baseUrl: 'https://ts.example', fetchAttachment: async () => csv },
  );
  return renderCase(tc, defaultProfile).split('### Сценарий\n')[1]!.trimEnd();
}

const step = { 1: { body: 'Проверить', children: [2] }, 2: { attachmentId: 9 } };

it('вставляет выровненную таблицу между действием и ссылкой, сохраняя нумерацию', async () => {
  const md = await scenario(step, 'Код,Имя\r\n123,Юг');
  expect(md).toBe(
    [
      '1. Проверить',
      '',
      '   | Код | Имя |',
      '   | --- | --- |',
      '   | 123 | Юг  |',
      '',
      '   ' + link,
      '2. Готово',
    ].join('\n'),
  );
});

it.each<Record<number, RawStepNode>>([
  { 1: { body: 'Проверить', expectedResultId: 2 }, 2: { attachmentId: 9 } },
  {
    1: { body: 'Проверить', expectedResultId: 2 },
    2: { body: 'Expected Result', children: [3] },
    3: { attachmentId: 9 },
  },
])('сохраняет CSV в ожидаемом результате и не превращает ссылку в строку таблицы', async (nodes) => {
  const md = await scenario(nodes);
  expect(md).toContain('Окно [Б]');
  expect(md).toContain('Павильон "Маяк"');
  const html = marked.parse(md, { async: false });
  expect(html).toMatch(/Ожидаемый результат[\s\S]*<table>[\s\S]*<\/table>[\s\S]*points\.csv<\/a>[\s\S]*Готово/);
  expect(html.match(/<td>/g)).toHaveLength(15);
  expect(html).toContain('<td>Берег, корпус 2</td>');
  expect(html).toContain('<td>Будни<br>Суббота</td>');
  expect(html).toContain('<td></td>');
});

it('защищает границы столбцов и выводит разметку как текст', async () => {
  const md = await scenario(step, 'Имя,Значение\nА|Б,<img src=x> **текст**');
  const html = marked.parse(md, { async: false });
  expect(html).toContain('<td>А|Б</td>');
  expect(html).toContain('<td>&lt;img src=x&gt; **текст**</td>');
});

it.each(['', 'Поле,Данные\n"нет конца'])('оставляет ссылку без таблицы для %j', async (csv) => {
  expect(await scenario(step, csv)).toBe(['1. Проверить', '   ' + link, '2. Готово'].join('\n'));
});
