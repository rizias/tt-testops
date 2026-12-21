import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

const PDF = Buffer.from('%PDF-1.4\nИсходный файл');
const TXT = Buffer.from('Первая строка\r\nВторая строка');
const MD = Buffer.from('Текст сценария');
const json = (body: unknown, status = 200): PortResponse => ({
  ok: status === 200,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

class SourcePort implements TestOpsPort {
  overview: RawOverview = { id: 1, projectId: 1, name: 'Кейс', hasManualScenario: true };
  steps: RawStepData | null = null;
  body: Buffer = PDF;
  sharedBody?: Buffer;
  type = 'application/pdf';
  offline = false;

  async postForm(url: string): Promise<PortResponse> {
    if (this.offline) throw networkError(url, new Error('нет соединения'));
    return json({ access_token: attachmentTestJwt });
  }

  async get(url: string): Promise<PortResponse> {
    if (this.offline) throw networkError(url, new Error('нет соединения'));
    if (url.includes('/attachment/9/content'))
      return {
        ...json({}),
        headers: { get: (name) => (name === 'content-type' ? this.type : null) },
        arrayBuffer: async () =>
          Uint8Array.from(url.includes('/sharedstep/') ? (this.sharedBody ?? this.body) : this.body).buffer,
      };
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
let port: SourcePort;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tt-attachment-source-'));
  cfg = {
    baseUrl: 'https://testops.example',
    token: 'тестовый',
    defaultProjectId: 1,
    projects: {},
    people: {},
    trees: {},
    profileDir: join(dir, 'profile'),
  };
  port = new SourcePort();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function gatewayForCase(): Gateway {
  const warn = () => {};
  const gateway = new Gateway(
    cfg,
    new TestOpsClient(cfg, port),
    undefined,
    new AttachmentStore(cfg.profileDir),
    warn,
    new CaseSnapshotStore(cfg.profileDir, cfg.baseUrl, warn),
  );
  gateway.useTree('none', {}, true);
  return gateway;
}

async function html(): Promise<string> {
  const gateway = gatewayForCase();
  const target = join(dir, 'case.html');
  const flags = parseFlags(['1', '--format', 'html', '--out', target]);
  const result = await handleCase(gateway, flags);
  if (typeof result === 'number') throw new Error(`Код ${result}`);
  const code = finish(result.out, flags, result.htmlName, Date.now(), 0, result.htmlAttachments);
  if (code !== 0) throw new Error(`Код записи ${code}`);
  return readFileSync(target, 'utf8');
}

function inlineFile(name: string, type: string, body: Buffer): void {
  port.overview.hasManualScenario = false;
  port.overview.scenario = { steps: [{ name: 'Step 0', attachments: [{ id: 9, name, contentType: type }] }] };
  port.body = body;
  port.type = type;
}

it('файл сценария без шагов доступен рядом с сообщением о пустом сценарии', async () => {
  port.overview.hasManualScenario = false;
  port.overview.scenario = { attachments: [{ id: 9, name: 'файл.pdf', contentType: 'application/pdf' }] };
  const page = await html();
  expect(page).toContain('Нет шагов');
  expect(page).toContain('href="case.html.attachments/case-1/9.pdf" download="файл.pdf"');
  expect(page).not.toContain('<li data-n=');
  const md = await gatewayForCase().getTestCase('1');
  expect(md).toContain('> ⚠️ **Нет шагов** (Сценарий пуст)\n\n[файл.pdf](');
});

function expectedWrapper(): void {
  port.steps = {
    root: { children: [1] },
    scenarioSteps: {
      1: { body: 'Действие', expectedResultId: 2 },
      2: { body: 'Expected Result', attachmentId: 9, children: [3] },
      3: { body: 'Результат' },
    },
    attachments: { 9: { id: 9, name: 'файл.pdf', contentType: 'application/pdf' } },
  };
}

it('Markdown из root-каталога не экспортируется повторно после использования в тексте шага', async () => {
  inlineFile('description_0.md', 'text/markdown', MD);
  port.overview.scenario!.attachments = [{ id: 9, name: 'description_0.md', contentType: 'text/markdown' }];
  await html();
  expect(existsSync(join(dir, 'case.html.attachments', 'case-1', '9.md'))).toBe(false);
});

it('файл оболочки Expected Result сохраняет исходные байты в выгрузке', async () => {
  expectedWrapper();
  await html();
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', '9.pdf'))).toEqual(PDF);
});

it('ссылка оболочки Expected Result находится после дочернего списка внутри expected', async () => {
  expectedWrapper();
  const expected = (await html()).match(/<ol class="expList">.*?<\/ol><div class="stepExtra">.*?<\/div><\/div>/)?.[0];
  expect(expected).toBe(
    '<ol class="expList"><li data-n="1.">Результат</li></ol><div class="stepExtra"><a ' +
      'href="case.html.attachments/case-1/9.pdf" download="файл.pdf" title="Скачать файл.pdf">файл.pdf</a></div></div>',
  );
});

it('сохранённая версия восстанавливает вложение оболочки Expected Result', async () => {
  expectedWrapper();
  await html();
  port.offline = true;
  expect(await html()).toContain('href="case.html.attachments/case-1/9.pdf"');
});

it('legacy TXT сохраняет встроенный текст сценария', async () => {
  inlineFile('description_0.txt', 'text/plain', TXT);
  expect(await html()).toContain('Первая строка<br>Вторая строка');
});

it('legacy TXT сохраняет исходные байты рядом с HTML', async () => {
  inlineFile('description_0.txt', 'text/plain', TXT);
  await html();
  expect(readFileSync(join(dir, 'case.html.attachments', 'case-1', '9.txt'))).toEqual(TXT);
});

it.each([
  ['данные.txt', 'text/plain'],
  ['description_0.md', 'text/markdown'],
])('одинаковый номер файла %s не смешивает текст обычного и общего шагов', async (name, contentType) => {
  const file = { id: 9, name, contentType };
  port.steps = {
    root: { children: [1, 2] },
    scenarioSteps: { 1: { body: 'Step 1', attachmentId: 9 }, 2: { sharedStepId: 2 } },
    attachments: { 9: file },
    sharedSteps: { 2: { body: 'Проверка', children: [3] } },
    sharedStepScenarioSteps: { 3: { body: 'Step 2', attachmentId: 9 } },
    sharedStepAttachments: { 9: { ...file } },
  };
  port.type = contentType;
  port.body = Buffer.from('Свой текст');
  port.sharedBody = Buffer.from('Общий текст');
  for (const offline of [false, true]) {
    port.offline = offline;
    const page = await html();
    const markdown = await gatewayForCase().getTestCase('1');
    expect(page.match(/Свой текст|Общий текст/g)).toEqual(['Свой текст', 'Общий текст']);
    expect(markdown?.match(/Свой текст|Общий текст/g)).toEqual(['Свой текст', 'Общий текст']);
  }
});
