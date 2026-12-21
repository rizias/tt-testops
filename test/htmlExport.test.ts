import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseFlags } from '../src/args.js';
import { AttachmentStore } from '../src/attachmentStore.js';
import { handleCase } from '../src/caseCommand.js';
import type { AppConfig } from '../src/config.js';
import { Gateway } from '../src/gateway.js';
import { handleList } from '../src/listCommand.js';
import { finish, type CommandResult } from '../src/output.js';
import { TestOpsClient } from '../src/testops/client.js';
import type { PortResponse, TestOpsPort } from '../src/testops/port.js';
import { attachmentTestJwt } from './fixtures.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8qUAAAAASUVORK5CYII=',
  'base64',
);
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const PDF = Buffer.from('%PDF-1.4\nисходный файл\n%%EOF');
const BINARY = Buffer.from([0, 1, 255, 128, 42]);
const DESCRIPTION =
  'Открыть форму\n\n![форма](/api/testcase/attachment/11/content)\n\n[данные](/api/testcase/attachment/15/content)';
const EXPECTED = 'Форма открыта';
const json = (body: unknown, status = 200): PortResponse => ({
  ok: status === 200,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

function bytes(bytes: Buffer, type: string): PortResponse {
  return {
    ...json({}),
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    headers: { get: (name) => (name === 'content-type' ? type : null) },
  };
}

function fixturePort(): TestOpsPort {
  const overview = (id: number) =>
    id === 1
      ? {
          id,
          projectId: 1,
          name: 'Кейс с Markdown',
          hasManualScenario: false,
          description: 'Описание кейса',
          precondition: 'Предусловие кейса',
          scenario: {
            steps: [
              {
                name: 'Step 0',
                attachments: [
                  { id: 21, name: 'description_0.md', contentType: 'text/markdown' },
                  { id: 22, name: 'expected_0.md', contentType: 'text/markdown' },
                  { id: 14, name: 'документ.pdf', contentType: 'application/pdf' },
                ],
              },
            ],
          },
        }
      : { id, projectId: 1, name: 'Кейс с общим шагом', hasManualScenario: true };
  const steps = {
    root: { children: [1, 2] },
    scenarioSteps: {
      1: {
        body: 'Проверить иллюстрацию',
        bodyJson: {
          type: 'paragraph',
          content: [{ type: 'image', attrs: { src: '/api/testcase/attachment/11/content' } }],
        },
      },
      2: { sharedStepId: 9 },
    },
    sharedSteps: { 9: { body: 'Общий шаг', children: [101] } },
    sharedStepScenarioSteps: { 101: { body: 'Общая картинка', attachmentId: 11 } },
    sharedStepAttachments: { 11: { id: 11, name: 'общий.gif', contentType: 'image/gif' } },
    attachments: {},
  };
  return {
    postForm: async () => json({ access_token: attachmentTestJwt }),
    get: async (url) => {
      const attachment = /\/api\/(testcase|sharedstep)\/attachment\/(\d+)\/content/.exec(url);
      if (attachment) {
        if (attachment[1] === 'sharedstep') return bytes(GIF, 'image/gif');
        const id = Number(attachment[2]);
        if (id === 21) return bytes(Buffer.from(DESCRIPTION), 'text/markdown');
        if (id === 22) return bytes(Buffer.from(EXPECTED), 'text/markdown');
        if (id === 14) return bytes(PDF, 'application/pdf');
        if (id === 15) return bytes(BINARY, 'application/octet-stream');
        return bytes(PNG, 'image/png');
      }
      if (url.includes('/api/comment?'))
        return json({
          content: url.includes('testCaseId=1&')
            ? [
                {
                  id: 5,
                  body: '![комментарий](/api/testcase/attachment/12/content)',
                  createdBy: 'автор',
                  createdDate: 1,
                },
              ]
            : [],
        });
      const testcase = /\/api\/testcase\/(\d+)\/(overview|step|relation)/.exec(url);
      if (testcase) {
        const id = Number(testcase[1]);
        if (testcase[2] === 'overview') return json(overview(id));
        if (testcase[2] === 'step') return json(steps);
        return json([]);
      }
      if (url.includes('/tree')) return json({ content: [] });
      return json({}, 404);
    },
  };
}

let dir: string;
let gateway: Gateway;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tt-html-export-'));
  const cfg: AppConfig = {
    baseUrl: 'https://testops.example',
    token: 'тестовый',
    defaultProjectId: 1,
    projects: { '1': 'WEB' },
    people: {},
    trees: {},
    profileDir: join(dir, 'profile'),
  };
  gateway = new Gateway(
    cfg,
    new TestOpsClient(cfg, fixturePort()),
    undefined,
    new AttachmentStore(cfg.profileDir),
    () => {},
  );
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function write(result: CommandResult | number, target?: string): void {
  if (typeof result === 'number') throw new Error(`Команда завершилась кодом ${result}`);
  expect(
    finish(
      result.out,
      parseFlags(target ? ['--out', target] : []),
      result.htmlName,
      Date.now(),
      0,
      result.htmlAttachments,
    ),
  ).toBe(0);
}

describe('HTML с внешними вложениями', () => {
  it('case сохраняет текст в HTML, исходные файлы рядом, а Markdown сценария не копирует', async () => {
    const target = join(dir, 'Чаты & smoke.html');
    write(await handleCase(gateway, parseFlags(['1', '--format', 'html'])), target);
    const html = readFileSync(target, 'utf8');
    const prefix = '%D0%A7%D0%B0%D1%82%D1%8B%20%26%20smoke.html.attachments/case-1/';
    expect(html).toContain('Описание кейса');
    expect(html).toContain('Предусловие кейса');
    expect(html).toContain('Открыть форму');
    expect(html).toContain(EXPECTED);
    expect(html).toContain(`src="${prefix}11.png" loading="lazy"`);
    expect(html).toContain(`src="${prefix}12.png" loading="lazy"`);
    expect(html).toContain(`href="${prefix}14.pdf"`);
    expect(html).toContain(`href="${prefix}15.bin"`);
    expect(html).not.toContain('data:image/png;base64,');
    expect(html).not.toContain('file:///');
    expect(html).not.toContain('description_0.md');
    const files = join(dir, 'Чаты & smoke.html.attachments', 'case-1');
    expect(readdirSync(files).sort()).toEqual(['11.png', '12.png', '14.pdf', '15.bin']);
    expect(readFileSync(join(files, '11.png'))).toEqual(PNG);
    expect(readFileSync(join(files, '14.pdf'))).toEqual(PDF);
    expect(readFileSync(join(files, '15.bin'))).toEqual(BINARY);
    expect(existsSync(join(dir, 'profile', 'attachments', '55c8eb3f8a2d', 'case-1', '21.md'))).toBe(true);
  });

  it('list сохраняет вложения по кейсам, включая общий шаг, и переносится с папкой', async () => {
    const target = join(dir, 'cases.html');
    const result = await handleList(gateway, parseFlags(['id in [1, 2]', '--format', 'html']));
    write(result, target);
    const html = readFileSync(target, 'utf8');
    expect(html).toContain('id="case-1"');
    expect(html).toContain('id="case-2"');
    expect(html).toContain('src="cases.html.attachments/case-1/11.png" loading="lazy"');
    expect(html).toContain('src="cases.html.attachments/case-2/11.png" loading="lazy"');
    expect(html).toContain('src="cases.html.attachments/case-2/shared-11.gif" loading="lazy"');
    expect(html).toContain('Открыть форму');
    expect(html).not.toContain('data:image/');
    const moved = join(dir, 'перенесено');
    mkdirSync(moved);
    renameSync(target, join(moved, 'cases.html'));
    renameSync(join(dir, 'cases.html.attachments'), join(moved, 'cases.html.attachments'));
    rmSync(join(dir, 'profile'), { recursive: true, force: true });
    const relocated = readFileSync(join(moved, 'cases.html'), 'utf8');
    const links = [...relocated.matchAll(/\b(?:href|src)="(cases\.html\.attachments\/[^"#]*)"/g)].map((match) =>
      decodeURIComponent(match[1]!),
    );
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(existsSync(join(moved, link)), link).toBe(true);
    expect(readFileSync(join(moved, 'cases.html.attachments', 'case-2', 'shared-11.gif'))).toEqual(GIF);
  });

  it('два HTML и автоматически выбранное свободное имя имеют независимые папки', async () => {
    const result = await handleCase(gateway, parseFlags(['1', '--format', 'html']));
    write(result, join(dir, 'first.html'));
    write(result, join(dir, 'second.html'));
    write(result, join(dir, 'first.htm'));
    expect(readFileSync(join(dir, 'first.html'), 'utf8')).toContain('first.html.attachments/case-1/11.png');
    expect(readFileSync(join(dir, 'second.html'), 'utf8')).toContain('second.html.attachments/case-1/11.png');
    expect(readFileSync(join(dir, 'first.htm'), 'utf8')).toContain('first.htm.attachments/case-1/11.png');
    const target = join(dir, 'automatic.html');
    writeFileSync(target, 'предыдущий HTML');
    mkdirSync(join(dir, 'automatic-2.html.attachments'));
    if (typeof result === 'number') throw new Error('Нет результата');
    write({ ...result, htmlName: target });
    expect(readFileSync(target, 'utf8')).toBe('предыдущий HTML');
    expect(readFileSync(join(dir, 'automatic-3.html'), 'utf8')).toContain('automatic-3.html.attachments/case-1/11.png');
    expect(readFileSync(join(dir, 'automatic-3.html.attachments', 'case-1', '11.png'))).toEqual(PNG);
  });
});
