import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseFlags } from '../src/args.js';
import { AttachmentStore } from '../src/attachmentStore.js';
import { handleCase } from '../src/caseCommand.js';
import { CaseSnapshotStore } from '../src/caseSnapshotStore.js';
import type { AppConfig } from '../src/config.js';
import { Gateway } from '../src/gateway.js';
import { finish } from '../src/output.js';
import { TestOpsClient } from '../src/testops/client.js';
import { networkError } from '../src/testops/http.js';
import type { PortResponse, TestOpsPort } from '../src/testops/port.js';

const IMAGE = Buffer.from([137, 80, 78, 71, 0, 255, 42]);
const PDF = Buffer.from('%PDF-1.4\nисходное вложение');
const jwt = 'h.eyJleHAiOjQwMDAwMDAwMDB9.s';
const response = (body: unknown, status = 200): PortResponse => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});
const binary = (value: Buffer, type: string): PortResponse => ({
  ...response({}),
  headers: { get: (name) => (name === 'content-type' ? type : null) },
  arrayBuffer: async () => value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer,
});

class CasePort implements TestOpsPort {
  idleTimeoutMs = 0;
  version = 1;
  offline = false;
  primaryStatus = 200;
  commentsStatus = 200;
  authStatus = 200;
  manual = false;
  brokenJson = false;
  source = '';
  failures = new Map<number, number>();
  urls: string[] = [];

  async postForm(url: string): Promise<PortResponse> {
    this.urls.push(url);
    if (this.offline) throw networkError(url, new Error('нет соединения'));
    return response({ access_token: jwt }, this.authStatus);
  }

  overview(id: number): unknown {
    const v = this.version;
    return {
      id,
      projectId: 1,
      name: `Кейс версии ${v}${this.source}`,
      description: `Описание ${v}`,
      precondition: `Предусловие ${v}`,
      hasManualScenario: this.manual,
      status: { name: 'Active' },
      members: [{ name: 'Пользователь', role: { name: 'Owner' } }],
      tags: [{ name: 'Smoke' }],
      scenario: {
        steps: [
          {
            name: 'Step 0',
            attachments: [
              { id: 100 + v, name: 'description_0.md', contentType: 'text/markdown' },
              { id: 110 + v, name: 'expected_0.md', contentType: 'text/markdown' },
              { id: 200 + v, name: 'картинка.png', contentType: 'image/png' },
              { id: 300 + v, name: 'документ.pdf', contentType: 'application/pdf' },
            ],
          },
        ],
      },
    };
  }

  private attachment(id: number): PortResponse {
    const status = this.failures.get(id);
    if (status) return response({}, status);
    if (id >= 100 && id < 110) return binary(Buffer.from(`Шаг версии ${id - 100}${this.source}`), 'text/markdown');
    if (id >= 110 && id < 120) return binary(Buffer.from(`Ожидаемый результат ${id - 110}`), 'text/markdown');
    const bytes = Buffer.concat([id >= 300 && id < 400 ? PDF : IMAGE, Buffer.from(this.source)]);
    return binary(bytes, id >= 300 && id < 400 ? 'application/pdf' : 'image/png');
  }

  async get(url: string): Promise<PortResponse> {
    this.urls.push(url);
    if (this.offline) throw networkError(url, new Error('нет соединения'));
    const attachment = /\/attachment\/(\d+)\/content/.exec(url);
    if (attachment) return this.attachment(Number(attachment[1]));
    if (url.includes('/api/comment?'))
      return response(
        {
          content: [
            {
              id: 1,
              body: `Комментарий ${this.version}\n![вид](/api/testcase/attachment/401/content)`,
              createdDate: 1,
              createdBy: 'Автор',
            },
          ],
        },
        this.commentsStatus,
      );
    const overview = /\/testcase\/(\d+)\/overview/.exec(url);
    if (overview) {
      if (this.brokenJson)
        return {
          ...response({}),
          json: async () => {
            throw new SyntaxError('некорректный JSON');
          },
        };
      return response(this.overview(Number(overview[1])), this.primaryStatus);
    }
    if (url.includes('/relation'))
      return response([{ type: 'clones', target: { id: 2, name: 'Связанный кейс', projectId: 1 } }]);
    if (url.includes('/step')) return response({}, 503);
    if (url.includes('/tree')) return response({ content: [] });
    return response({}, 404);
  }
}

let dir: string;
let cfg: AppConfig;
let port: CasePort;
let warnings: string[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tt-saved-cases-'));
  cfg = {
    baseUrl: 'https://testops.example',
    token: 'private-test-token',
    defaultProjectId: 1,
    projects: { '1': 'WEB' },
    people: {},
    trees: {},
    profileDir: join(dir, 'profile'),
  };
  port = new CasePort();
  warnings = [];
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

function gateway(config = cfg, now?: () => number, observe?: (message: string) => void): Gateway {
  const store = new AttachmentStore(config.profileDir);
  const warn = (message: string) => {
    warnings.push(message);
    observe?.(message);
  };
  const client = new TestOpsClient(config, port, warn, store, now);
  const saved = new CaseSnapshotStore(config.profileDir, config.baseUrl, warn);
  const result = new Gateway(config, client, undefined, store, warn, saved);
  result.useTree('none', {}, true);
  return result;
}

function picturePath(markdown: string): string {
  const match = /!\[картинка.png\]\((?:<([^>]+)>|([^ )]+)) "/.exec(markdown);
  expect(match).not.toBeNull();
  return (match?.[1] ?? match?.[2]) as string;
}

describe('сохранённый кейс при сбое TestOps', () => {
  it('возвращает целый кейс и исходные файлы после успешного получения', async () => {
    const live = await gateway().getTestCase('1');
    expect(live).toContain('Шаг версии 1');
    expect(live).toContain('Ожидаемый результат 1');
    port.offline = true;
    const copy = await gateway().getTestCase('1');
    for (const text of [
      'Кейс версии 1',
      'Описание 1',
      'Предусловие 1',
      'Шаг версии 1',
      'Ожидаемый результат 1',
      'Комментарий 1',
      'Связанный кейс',
      'Smoke',
      'Пользователь',
    ]) {
      expect(copy).toContain(text);
    }
    expect(readFileSync(picturePath(copy ?? ''))).toEqual(IMAGE);
    expect(warnings.some((message) => /выдана сохранённая версия от \d{4}-/.test(message))).toBe(true);
    expect(warnings.join('\n')).not.toContain(cfg.token);
  });

  it('неполное обновление не портит полную модель и её файлы после рабочей очистки', async () => {
    await gateway().getTestCase('1');
    port.version = 2;
    port.failures.set(102, 404);
    const partial = await gateway().getTestCase('1');
    expect(partial).toContain('Кейс версии 2');
    expect(existsSync(join(cfg.profileDir, 'attachments', '55c8eb3f8a2d', 'case-1', '201.png'))).toBe(false);
    expect(warnings.join('\n')).toContain('полная сохранённая копия не заменена');
    port.offline = true;
    const copy = await gateway().getTestCase('1');
    expect(copy).toContain('Кейс версии 1');
    expect(copy).toContain('Шаг версии 1');
    expect(copy).not.toContain('Кейс версии 2');
    expect(readFileSync(picturePath(copy ?? ''))).toEqual(IMAGE);
  });

  it.each(['шаги', 'комментарии', 'Markdown'])(
    'сбой после карточки при получении %s возвращает целую копию',
    async (part) => {
      await gateway().getTestCase('1');
      port.version = 2;
      if (part === 'шаги') port.manual = true;
      if (part === 'комментарии') port.commentsStatus = 503;
      if (part === 'Markdown') port.failures.set(102, 503);
      const copy = await gateway().getTestCase('1');
      expect(copy).toContain('Кейс версии 1');
      expect(copy).toContain('Шаг версии 1');
      expect(copy).not.toContain('Кейс версии 2');
      expect(readFileSync(picturePath(copy ?? ''))).toEqual(IMAGE);
    },
  );

  it('сохраняет первую неполную копию и заменяет её полной, когда сервер восстановился', async () => {
    port.failures.set(101, 404);
    await gateway().getTestCase('1');
    expect(warnings.join('\n')).toContain('сохранена неполная версия');
    port.offline = true;
    const partial = await gateway().getTestCase('1');
    expect(partial).toContain('Кейс версии 1');
    expect(warnings.join('\n')).toContain('сохранённая версия неполная');
    port.offline = false;
    port.version = 2;
    port.failures.clear();
    await gateway().getTestCase('1');
    warnings.length = 0;
    port.offline = true;
    const complete = await gateway().getTestCase('1');
    expect(complete).toContain('Кейс версии 2');
    expect(complete).toContain('Шаг версии 2');
    expect(warnings.join('\n')).not.toContain('неполная');
  });

  it('новая полная версия становится последней сохранённой', async () => {
    await gateway().getTestCase('1');
    port.version = 2;
    await gateway().getTestCase('1');
    port.offline = true;
    expect(await gateway().getTestCase('1')).toContain('Шаг версии 2');
  });

  it.each([401, 403, 404, 400])('не скрывает HTTP %s сохранённой копией', async (status) => {
    await gateway().getTestCase('1');
    warnings.length = 0;
    port.primaryStatus = status;
    if (status === 404) expect(await gateway().getTestCase('1')).toBeNull();
    else await expect(gateway().getTestCase('1')).rejects.toThrow(`HTTP ${status}`);
    expect(warnings.join('\n')).not.toContain('выдана сохранённая');
  });

  it('не маскирует ошибку обработки данных', async () => {
    await gateway().getTestCase('1');
    port.brokenJson = true;
    await expect(gateway().getTestCase('1')).rejects.toThrow('некорректный JSON');
  });

  it('сбой другой части не скрывает явный отказ доступа', async () => {
    await gateway().getTestCase('1');
    warnings.length = 0;
    port.version = 2;
    port.commentsStatus = 403;
    port.failures.set(102, 503);
    expect(await gateway().getTestCase('1')).toContain('Кейс версии 2');
    expect(warnings.join('\n')).toContain('403');
    expect(warnings.join('\n')).not.toContain('выдана сохранённая');
  });

  it('использует копию и при сбое обмена JWT после истечения сессии', async () => {
    await gateway().getTestCase('1');
    port.offline = true;
    expect(await gateway(cfg, () => 5_000_000_000_000).getTestCase('1')).toContain('Шаг версии 1');
  });

  it('сохранённый кейс читается при занятом обмене JWT и ожидание ограничено', async () => {
    await gateway().getTestCase('1');
    let held: () => void = () => {};
    let release: () => void = () => {};
    const acquired = new Promise<void>((resolve) => {
      held = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holding = new AttachmentStore(cfg.profileDir).withSessionLock(async () => {
      held();
      await gate;
    });
    await acquired;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    port.idleTimeoutMs = 30_000;
    let started: () => void = () => {};
    const waiting = new Promise<void>((resolve) => {
      started = resolve;
    });
    try {
      const result = gateway(
        cfg,
        () => 5_000_000_000_000,
        (message) => {
          if (message.includes('ожидание чужого обмена')) started();
        },
      ).getTestCase('1');
      await waiting;
      await vi.advanceTimersByTimeAsync(30_100);
      expect(await result).toContain('Шаг версии 1');
      expect(warnings.join('\n')).toContain('выдана сохранённая версия');
    } finally {
      vi.useRealTimers();
      release();
      await holding;
    }
  });

  it('без сохранённой версии выдаёт понятную ошибку', async () => {
    port.offline = true;
    await expect(gateway().getTestCase('1')).rejects.toThrow('сохранённой версии нет');
  });

  it('не берёт копию из другого сервера или профиля', async () => {
    await gateway().getTestCase('1');
    port.offline = true;
    await expect(gateway({ ...cfg, baseUrl: 'https://other.example' }).getTestCase('1')).rejects.toThrow(
      'сохранённой версии нет',
    );
    await expect(gateway({ ...cfg, profileDir: join(dir, 'other-profile') }).getTestCase('1')).rejects.toThrow(
      'сохранённой версии нет',
    );
  });

  it('выгрузка пачки сохраняет кейс для последующего получения по ID', async () => {
    await gateway().getTestCasesList([{ rql: 'id in [1]' }]);
    port.offline = true;
    expect(await gateway().getTestCase('1')).toContain('Шаг версии 1');
  });

  it('одинаковые ID на двух серверах не смешивают Markdown и файлы живого и сохранённого кейса', async () => {
    port.source = ' сервера А';
    const a = await gateway().getTestCase('1');
    const other = { ...cfg, baseUrl: 'https://other.example' };
    port.source = ' сервера Б';
    const b = await gateway(other).getTestCase('1');
    expect(a).toContain('Шаг версии 1 сервера А');
    expect(b).toContain('Шаг версии 1 сервера Б');
    expect(readFileSync(picturePath(a ?? ''))).toEqual(Buffer.concat([IMAGE, Buffer.from(' сервера А')]));
    expect(readFileSync(picturePath(b ?? ''))).toEqual(Buffer.concat([IMAGE, Buffer.from(' сервера Б')]));
    const requests = port.urls.filter((url) => url.includes('/attachment/101/content'));
    expect(requests).toEqual([
      'https://testops.example/api/testcase/attachment/101/content',
      'https://other.example/api/testcase/attachment/101/content',
    ]);
    await gateway(other).getTestCase('1');
    expect(port.urls.filter((url) => url.includes('/attachment/101/content'))).toEqual(requests);
    port.offline = true;
    expect(await gateway().getTestCase('1')).toContain('Шаг версии 1 сервера А');
    expect(await gateway(other).getTestCase('1')).toContain('Шаг версии 1 сервера Б');
  });

  it('HTML из сохранённой версии переносит файлы рядом и не включает исходный Markdown', async () => {
    await gateway().getTestCase('1');
    port.offline = true;
    const f = parseFlags(['1', '--format', 'html', '--out', join(dir, 'saved.html')]);
    const result = await handleCase(gateway(), f);
    if (typeof result === 'number') throw new Error(`Код ${result}`);
    expect(finish(result.out, f, result.htmlName, Date.now(), 0, result.htmlAttachments)).toBe(0);
    const html = readFileSync(f.out as string, 'utf8');
    expect(html).toContain('Шаг версии 1');
    expect(html).toContain('src="saved.html.attachments/case-1/201.png"');
    expect(html).toContain('href="saved.html.attachments/case-1/301.pdf"');
    expect(html).not.toContain('data:image/png;base64');
    expect(existsSync(join(dir, 'saved.html.attachments', 'case-1', '101.md'))).toBe(false);
    expect(readFileSync(join(dir, 'saved.html.attachments', 'case-1', '301.pdf'))).toEqual(PDF);
  });

  it('raw при сбое возвращает исходные данные уже сохранённого кейса', async () => {
    await gateway().getTestCase('1');
    port.offline = true;
    expect((await gateway().getTestCaseRaw('1'))?.overview.name).toBe('Кейс версии 1');
  });

  it('явная очистка удаляет и сохранённые кейсы', async () => {
    await gateway().getTestCase('1');
    await new AttachmentStore(cfg.profileDir).clear();
    port.offline = true;
    await expect(gateway().getTestCase('1')).rejects.toThrow('сохранённой версии нет');
  });
});
