import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { parseFlags } from '../src/args.js';
import { AttachmentStore } from '../src/attachmentStore.js';
import { handleCase } from '../src/caseCommand.js';
import { CaseSnapshotStore } from '../src/caseSnapshotStore.js';
import type { AppConfig } from '../src/config.js';
import { Gateway } from '../src/gateway.js';
import type { RawOverview, RawStepData } from '../src/model.js';
import { finish } from '../src/output.js';
import { TestOpsClient } from '../src/testops/client.js';
import { networkError } from '../src/testops/http.js';
import type { PortResponse, TestOpsPort } from '../src/testops/port.js';
import { attachmentTestJwt } from './fixtures.js';

const sample = (name: string) => readFileSync(new URL(`./fixtures/attachments/${name}`, import.meta.url));
const PDF = sample('points.pdf');
const PNG = Buffer.from([137, 80, 78, 71, 0, 255]);
const TXT = Buffer.from('Текст вложения\r\nВторая строка');
const CSV = Buffer.from('поле,значение\r\nимя,пример');
const TSV = Buffer.from('поле\tзначение\r\nимя\tпример');
const MD = Buffer.from('Текст сценария');
const json = (body: unknown, status = 200): PortResponse => ({
  ok: status === 200,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});
const binary = (body: Buffer, type: string): PortResponse => ({
  ...json({}),
  headers: { get: (name) => (name === 'content-type' ? type : null) },
  arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
});

class AttachmentPort implements TestOpsPort {
  overview: RawOverview = { id: 1, projectId: 1, name: 'Кейс', hasManualScenario: true };
  steps: RawStepData = { root: { children: [1] }, scenarioSteps: { 1: { body: 'Действие' } } };
  files = new Map<number, { body: Buffer; type: string }>();
  urls: string[] = [];
  offline = false;

  async postForm(url: string): Promise<PortResponse> {
    if (this.offline) throw networkError(url, new Error('нет соединения'));
    return json({ access_token: attachmentTestJwt });
  }

  async get(url: string): Promise<PortResponse> {
    this.urls.push(url);
    if (this.offline) throw networkError(url, new Error('нет соединения'));
    const attachment = /\/api\/(testcase|sharedstep)\/attachment\/(\d+)\/content/.exec(url);
    if (attachment) {
      const file = this.files.get(Number(attachment[2]) * (attachment[1] === 'sharedstep' ? -1 : 1));
      return file ? binary(file.body, file.type) : json({}, 404);
    }
    if (url.includes('/overview')) return json(this.overview);
    if (url.includes('/step')) return json(this.steps);
    if (url.includes('/relation')) return json([]);
    if (url.includes('/api/comment?')) return json({ content: [] });
    if (url.includes('/tree')) return json({ content: [] });
    return json({}, 404);
  }
}

let dir: string;
let cfg: AppConfig;
let port: AttachmentPort;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tt-attachment-levels-'));
  cfg = {
    baseUrl: 'https://testops.example',
    token: 'тестовый',
    defaultProjectId: 1,
    projects: {},
    people: {},
    trees: {},
    profileDir: join(dir, 'profile'),
  };
  port = new AttachmentPort();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function gateway(): Gateway {
  const store = new AttachmentStore(cfg.profileDir);
  const warn = () => {};
  const gw = new Gateway(
    cfg,
    new TestOpsClient(cfg, port),
    undefined,
    store,
    warn,
    new CaseSnapshotStore(cfg.profileDir, cfg.baseUrl, warn),
  );
  gw.useTree('none', {}, true);
  return gw;
}

async function html(): Promise<string> {
  const target = join(dir, 'case.html');
  const flags = parseFlags(['1', '--format', 'html', '--out', target]);
  const result = await handleCase(gateway(), flags);
  if (typeof result === 'number') throw new Error(`Код ${result}`);
  const code = finish(result.out, flags, result.htmlName, Date.now(), 0, result.htmlAttachments);
  if (code !== 0) throw new Error(`Код записи ${code}`);
  return readFileSync(target, 'utf8');
}

function expanded(type: string, name: string, body: Buffer): void {
  port.steps = {
    root: { children: [1] },
    scenarioSteps: { 1: { body: 'Действие', attachmentId: 9 } },
    attachments: { 9: { id: 9, name, contentType: type } },
  };
  port.files.set(9, { body, type });
}

function expected(type: string, name: string, body: Buffer, text = 'Результат'): void {
  port.steps = {
    root: { children: [1] },
    scenarioSteps: { 1: { body: 'Действие', expectedResultId: 2 }, 2: { body: text, attachmentId: 9 } },
    attachments: { 9: { id: 9, name, contentType: type } },
  };
  port.files.set(9, { body, type });
}

function scenarioFile(name = 'файл.pdf', type = 'application/pdf', body = PDF): void {
  port.overview.hasManualScenario = false;
  port.overview.scenario = {
    steps: [{ name: 'Действие' }],
    attachments: [{ id: 9, name, contentType: type }],
  };
  port.files.set(9, { body, type });
}

it('файл прямого ожидаемого результата остаётся внутри expItem', async () => {
  expected('application/pdf', 'файл.pdf', PDF);
  expect(await html()).toContain(
    '<div class="expItem">Результат<div class="stepExtra"><a href="case.html.attachments/case-1/9.pdf"',
  );
});

it('картинка прямого ожидаемого результата без текста получает локальный адрес', async () => {
  expected('image/png', 'вид.png', PNG, '');
  expect(await html()).toContain('src="case.html.attachments/case-1/9.png"');
});

it('оригинальные байты прямого ожидаемого результата доступны в выгрузке', async () => {
  expected('application/pdf', 'файл.pdf', PDF);
  await html();
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', '9.pdf'))).toEqual(PDF);
});

it('TXT сохраняет встроенный текст', async () => {
  expanded('text/plain', 'данные.txt', TXT);
  expect(await html()).toContain('Текст вложения<br>Вторая строка');
});

it('TXT сохраняет оригинальные байты рядом с HTML', async () => {
  expanded('text/plain', 'данные.txt', TXT);
  await html();
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', '9.txt'))).toEqual(TXT);
});

it('CSV отображается таблицей, первая запись задаёт заголовки', async () => {
  expanded('text/csv', 'данные.csv', CSV);
  const page = await html();
  expect(page).toContain('<thead><tr><th scope="col">поле</th><th scope="col">значение</th></tr></thead>');
  expect(page).toContain('<tbody><tr><td>имя</td><td>пример</td></tr></tbody>');
  expect(page).not.toContain('поле,значение<br>');
});

it('HTML и Markdown из ячеек CSV остаются текстом, BOM не попадает в заголовок', async () => {
  const bytes = Buffer.from('\uFEFFполе,значение\r\n<img src=x>,**текст**');
  expected('text/csv; charset=utf-8', 'образец.csv', bytes, '');
  const page = await html();
  expect(page).toContain('<th scope="col">поле</th>');
  expect(page).toContain('<td>&lt;img src=x&gt;</td><td>**текст**</td>');
  expect(page).not.toContain('<img src=x>');
});

it('повреждённый CSV можно скачать без потери байтов', async () => {
  const bytes = Buffer.from('поле,значение\n"нет конца');
  expanded('text/csv', 'ошибка.csv', bytes);
  const page = await html();
  expect(page).not.toContain('<div class="csvPreview">');
  expect(page).toContain('href="case.html.attachments/case-1/9.csv" download="ошибка.csv"');
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', '9.csv'))).toEqual(bytes);
});

it('CSV сохраняет оригинальные байты рядом с HTML', async () => {
  expanded('text/csv', 'данные.csv', CSV);
  await html();
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', '9.csv'))).toEqual(CSV);
});

it('показывает CSV внутри ожидаемого результата и сохраняет оригинал', async () => {
  const body = sample('points.csv');
  port.steps = {
    root: { children: [1] },
    scenarioSteps: {
      1: { body: 'Проверить пункты выдачи', expectedResultId: 2 },
      2: { body: 'Expected Result', children: [3] },
      3: { attachmentId: 9 },
    },
    attachments: { 9: { id: 9, name: 'Пункты выдачи', contentType: 'text/csv' } },
  };
  port.files.set(9, { body, type: 'text/csv' });
  const page = await html();
  const result = page.split('<ol class="expList">')[1]?.split('</ol>')[0];
  expect(result).toContain('<td>Берег, корпус 2</td>');
  expect(result).toContain('<td>Павильон &quot;Маяк&quot;</td><td></td>');
  expect(result).toContain('<td>Будни\nСуббота</td>');
  expect(result).toContain('<td>Окно [Б]</td>');
  expect(result).toContain('href="case.html.attachments/case-1/9.csv" download="Пункты выдачи.csv"');
  expect(page).not.toContain('Attachment [9]');
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', '9.csv'))).toEqual(body);
  port.offline = true;
  expect(await html()).toContain(result);
});

it.each([
  ['points.pdf', 'application/pdf'],
  ['points.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ['points.zip', 'application/zip'],
  ['points.zip', 'application/x-zip-compressed'],
])('ссылка на %s открывает исходный файл рядом с HTML', async (name, type) => {
  const bytes = sample(name);
  expanded(type, name, bytes);
  port.steps.scenarioSteps = { 1: { body: 'Действие', children: [2] }, 2: { attachmentId: 9 } };
  const page = await html();
  const links = [...page.matchAll(/href="(case\.html\.attachments\/case-1\/9\.\w+)"/g)];
  expect(links).toHaveLength(1);
  expect(page).toContain(`href="case.html.attachments/case-1/9.${name.split('.')[1]}" download="${name}"`);
  expect(page).toContain(`>${name}</a>`);
  expect(page.match(/<li data-n=/g)).toHaveLength(1);
  expect(page).not.toContain('Attachment [9]');
  expect(readFileSync(join(dir, links[0]![1]!))).toEqual(bytes);
});

it('TSV сохраняет встроенный текст', async () => {
  expanded('text/tab-separated-values', 'данные.tsv', TSV);
  expect(await html()).toContain('поле\tзначение<br>имя\tпример');
});

it('TSV сохраняет оригинальные байты с расширением исходного имени', async () => {
  expanded('text/tab-separated-values', 'данные.tsv', TSV);
  await html();
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', '9.tsv'))).toEqual(TSV);
});

it('TXT даёт ровно одну ссылку на исходный файл', async () => {
  expanded('text/plain', 'данные.txt', TXT);
  expect((await html()).match(/href="case.html.attachments\/case-1\/9.txt"/g)).toHaveLength(1);
});

it('текст выбранного expected-вложения не повторяется в extras', async () => {
  expected('text/plain', 'данные.txt', TXT, '');
  expect((await html()).match(/Текст вложения/g)).toHaveLength(1);
});

it('развёрнутый Markdown не попадает в папку HTML', async () => {
  expanded('text/markdown', 'description_0.md', MD);
  await html();
  expect(existsSync(join(dir, 'case.html.attachments', 'case-1', '9.md'))).toBe(false);
});

it('файл всего сценария возвращается командой attachments', async () => {
  scenarioFile();
  const saved = await gateway().saveAttachments('1', join(dir, 'files'));
  expect(saved).toEqual([{ key: 9, path: join(dir, 'files', '9.pdf') }]);
});

it('TXT остаётся доступен командой attachments', async () => {
  expanded('text/plain', 'данные.txt', TXT);
  const saved = await gateway().saveAttachments('1', join(dir, 'files'));
  expect(saved).toEqual([{ key: 9, path: join(dir, 'files', '9.txt') }]);
});

it('expected extras сохраняются при добавлении legacy expected из дочернего файла', async () => {
  expected('application/pdf', 'файл.pdf', PDF);
  port.steps.scenarioSteps![1]!.children = [3];
  port.steps.scenarioSteps![3] = { attachmentId: 10 };
  port.steps.attachments![10] = { id: 10, name: 'description_0.md', contentType: 'text/markdown' };
  port.steps.scenarioSteps![4] = { attachmentId: 11 };
  port.steps.scenarioSteps![1]!.children!.push(4);
  port.steps.attachments![11] = { id: 11, name: 'expected_0.md', contentType: 'text/markdown' };
  port.files.set(10, { body: MD, type: 'text/markdown' });
  port.files.set(11, { body: Buffer.from('Другой результат'), type: 'text/markdown' });
  expect(await html()).toContain('href="case.html.attachments/case-1/9.pdf"');
});

it('сохранённая версия восстанавливает файл прямого expected', async () => {
  expected('application/pdf', 'файл.pdf', PDF);
  await html();
  port.offline = true;
  expect(await html()).toContain('href="case.html.attachments/case-1/9.pdf"');
});

it('полнота включает достижимое вложение служебного editor-узла', async () => {
  port.steps = {
    root: { children: [1] },
    scenarioSteps: {
      1: { body: 'Действие', expectedResultId: 2 },
      2: { body: 'Expected Result', children: [3], attachmentId: 9 },
      3: { body: 'Результат' },
    },
    attachments: { 9: { id: 9, name: 'файл.pdf', contentType: 'application/pdf' } },
  };
  await html();
  const record = JSON.parse(
    readFileSync(join(cfg.profileDir, 'cases', '55c8eb3f8a2d', 'case-1', 'case.json'), 'utf8'),
  ) as { complete: boolean };
  expect(record.complete).toBe(false);
});

function standaloneExpectedFile(): void {
  port.steps = {
    root: { children: [1] },
    scenarioSteps: {
      1: { body: 'Expected Result', children: [2], attachmentId: 9 },
      2: { body: 'Результат' },
    },
    attachments: { 9: { id: 9, name: 'файл.pdf', contentType: 'application/pdf' } },
  };
  port.files.set(9, { body: PDF, type: 'application/pdf' });
}

it('достижимый служебный файл защищён вместе с сохранённой версией', async () => {
  standaloneExpectedFile();
  await html();
  const files = join(cfg.profileDir, 'cases', '55c8eb3f8a2d', 'case-1', 'files');
  const digest = readdirSync(files)[0]!;
  expect(readFileSync(join(files, digest, '9.pdf'))).toEqual(PDF);
});

it('недостижимый файл editor-словаря не запрашивается', async () => {
  port.steps.attachments = { 9: { id: 9, name: 'файл.pdf', contentType: 'application/pdf' } };
  await html();
  expect(port.urls.filter((url) => url.includes('/attachment/9/content'))).toEqual([]);
});

function sharedStepFile(): void {
  port.steps = {
    root: { children: [1] },
    scenarioSteps: { 1: { sharedStepId: 2 } },
    sharedSteps: { 2: { body: 'Общий шаг', children: [3] } },
    sharedStepScenarioSteps: { 3: { attachmentId: 9 } },
    sharedStepAttachments: { 9: { id: 9, name: 'данные.txt', contentType: 'text/plain' } },
  };
  port.files.set(-9, { body: TXT, type: 'text/plain' });
}

it.each([
  ['Markdown всего сценария', () => scenarioFile('заметка.md', 'text/markdown', MD), '9.md', 'заметка.md', MD],
  ['PDF отдельного узла результата', standaloneExpectedFile, '9.pdf', 'файл.pdf', PDF],
  ['единственный TXT общего шага', sharedStepFile, 'shared-9.txt', 'данные.txt', TXT],
])('%s виден в HTML и Markdown и восстанавливается без сети', async (_, setup, filename, name, bytes) => {
  setup();
  const href = `case.html.attachments/case-1/${filename}`;
  const file = join(dir, href);
  const working = join(cfg.profileDir, 'attachments', '55c8eb3f8a2d', 'case-1', filename);
  for (const offline of [false, true]) {
    if (offline) {
      rmSync(file);
      rmSync(working);
    }
    port.offline = offline;
    const page = await html();
    const [steps, after] = page.split('<h3>Сценарий</h3>')[1]!.split('</section>')[0]!.split('</ol>');
    const block = setup === sharedStepFile ? steps : after;
    expect(block).toContain(`href="${href}" download="${name}"`);
    expect(block).toContain(`>${name}</a>`);
    expect(page.match(/<li data-n="[^"]*"/g)).toEqual(['<li data-n="1."']);
    expect(readFileSync(file)).toEqual(bytes);

    const markdown = await gateway().getTestCase('1');
    expect(markdown?.match(/^[ \t]*\d+[.)](?=[ \t]|$)/gm)).toEqual(['1.']);
    const line = markdown?.split('\n').find((item) => item.trimStart().startsWith(`[${name}](`));
    const localPath = line?.match(/\]\(<?(.+?)>? "/)?.[1];
    expect(localPath?.startsWith(`${cfg.profileDir.replaceAll('\\', '/')}/`)).toBe(true);
    expect(localPath?.endsWith(`/${filename}`)).toBe(true);
    expect(readFileSync(localPath!)).toEqual(bytes);
  }
});

it('отдельный body ожидаемого результата сохраняет текст TXT-вложения', async () => {
  expected('text/plain', 'данные.txt', TXT);
  expect(await html()).toContain('Текст вложения<br>Вторая строка');
});

it('неудачное обновление raw-вложения сохраняет прежнюю полную копию', async () => {
  scenarioFile();
  port.overview.name = 'Первая версия';
  await html();
  port.overview.name = 'Вторая версия';
  port.overview.scenario!.attachments = [{ id: 10, name: 'другой.pdf', contentType: 'application/pdf' }];
  await html();
  port.offline = true;
  expect(await html()).toContain('Первая версия');
});

it('rich-only ссылка в итоговом HTML ведёт на файл рядом с документом', async () => {
  port.steps = {
    root: { children: [1] },
    scenarioSteps: {
      1: {
        body: 'Скачать документ',
        bodyJson: {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'Документ',
              marks: [{ type: 'link', attrs: { href: '/api/testcase/attachment/9/content' } }],
            },
          ],
        },
      },
    },
  };
  port.files.set(9, { body: PDF, type: 'application/pdf' });
  expect(await html()).toContain('href="case.html.attachments/case-1/9.pdf"');
});

it.each([
  ['пример.tar.formattest', 'application/octet-stream', '9.formattest'],
  ['пример.FormatTest', 'text/csv', '9.FormatTest'],
  ['пример', 'application/pdf', '9.pdf'],
  ['пример', 'application/octet-stream', '9.bin'],
])('вложение шага %s с типом %s выгружается как %s', async (name, type, filename) => {
  const bytes = type === 'text/csv' ? CSV : PDF;
  expanded(type, name, bytes);

  expect(await html()).toContain(`href="case.html.attachments/case-1/${filename}" download="${name}"`);
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', filename))).toEqual(bytes);
  const saved = await gateway().saveAttachments('1', join(dir, 'files'));
  expect(saved).toEqual([{ key: 9, path: join(dir, 'files', filename) }]);
  expect(readFileSync(join(dir, 'files', filename))).toEqual(bytes);
  expect(await gateway().getTestCase('1')).toContain(`/case-1/${filename} "`);
});

it('текст вложенного шага сохраняет расширение исходного файла', async () => {
  port.overview.hasManualScenario = false;
  port.overview.scenario = {
    steps: [{ name: 'Шаг', steps: [{ attachments: [{ id: 9, name: 'description_0.FormatTest' }] }] }],
  };
  port.files.set(9, { body: TXT, type: 'text/plain' });

  const markdown = await gateway().getTestCase('1');
  expect(markdown).toContain('Текст вложения');
  expect(markdown).toContain('/case-1/9.FormatTest "');
  expect(readFileSync(join(cfg.profileDir, 'attachments', '55c8eb3f8a2d', 'case-1', '9.FormatTest'))).toEqual(TXT);
});

it('словари обычных и общих шагов различают вложения с одинаковым номером', async () => {
  expanded('application/octet-stream', 'файл.Формат_1+#', PNG);
  port.steps.root!.children!.push(2);
  port.steps.scenarioSteps![2] = { sharedStepId: 3 };
  port.steps.sharedSteps = { 3: { body: 'Общий шаг', children: [4] } };
  port.steps.sharedStepScenarioSteps = { 4: { body: 'Действие', attachmentId: 9 } };
  port.steps.sharedStepAttachments = { 9: { id: 9, name: 'общий.Shared-Test', contentType: 'text/plain' } };
  port.files.set(-9, { body: TXT, type: 'text/plain' });

  const page = await html();
  expect(page).toContain('href="case.html.attachments/case-1/9.%D0%A4%D0%BE%D1%80%D0%BC%D0%B0%D1%82_1%2B%23"');
  expect(page).toContain('href="case.html.attachments/case-1/shared-9.Shared-Test"');
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', '9.Формат_1+#'))).toEqual(PNG);
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', 'shared-9.Shared-Test'))).toEqual(TXT);
  expect(await gateway().getTestCase('1')).toContain('/case-1/9.Формат_1+%23 "');
});

it.each([
  ['данные', '9.bin'],
  ['данные.formattest', '9.formattest'],
])('файл %s из хранилища получает расширение .FormatTest и восстанавливается без сети', async (previous, filename) => {
  expanded('text/tab-separated-values', previous, TSV);
  const working = join(cfg.profileDir, 'attachments', '55c8eb3f8a2d', 'case-1');
  expect(await gateway().getTestCase('1')).toContain(`/case-1/${filename} "`);
  expect(readdirSync(working)).toEqual([filename]);
  expect(port.urls.filter((url) => url.includes('/attachment/9/content'))).toHaveLength(1);

  port.steps.attachments![9]!.name = 'данные.FormatTest';
  port.files.clear();
  const localLink = 'href="case.html.attachments/case-1/9.FormatTest" download="данные.FormatTest"';
  expect(await html()).toContain(localLink);
  expect(readdirSync(working)).toEqual(['9.FormatTest']);
  expect(readFileSync(join(working, '9.FormatTest'))).toEqual(TSV);
  expect(port.urls.filter((url) => url.includes('/attachment/9/content'))).toHaveLength(1);

  const exported = join(dir, 'case.html.attachments', 'case-1', '9.FormatTest');
  rmSync(join(working, '9.FormatTest'));
  rmSync(exported);
  port.offline = true;
  expect(await html()).toContain(localLink);
  expect(readFileSync(exported)).toEqual(TSV);
  expect(await gateway().getTestCase('1')).toContain('/9.FormatTest "');
  expect(port.urls.filter((url) => url.includes('/attachment/9/content'))).toHaveLength(1);
});
