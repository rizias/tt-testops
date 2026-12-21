import { HtmlRenderer, Parser } from 'commonmark';
import { describe, expect, it } from 'vitest';
import { resolveToTestCase } from '../src/contentResolver.js';
import { renderCaseHtml } from '../src/html.js';
import type { RawCase } from '../src/model.js';
import { defaultProfile as profile } from '../src/profile.js';
import { renderBatch, renderCase } from '../src/render.js';

const resolve = (description: string, precondition = '', expectedResult = '', body = '') => {
  const raw = {
    overview: { id: 1, name: 'Текст', description, precondition, expectedResult },
    comments: body ? [{ body }] : [],
  } as RawCase;
  return resolveToTestCase(raw, profile, { baseUrl: '', fetchAttachment: async () => '' });
};

const html = (md: string) => new HtmlRenderer().render(new Parser().parse(md));

describe('Экранирование в Markdown кейса', () => {
  it('оба способа сохранения дают одинаковый Markdown во всех текстовых разделах', async () => {
    const plain = 'В блоке [А] для категории [Б]';
    const escaped = 'В блоке \\[А\\] для категории \\[Б\\]';
    const tc = await resolve(escaped, escaped, escaped, escaped);
    const page = () => renderCaseHtml({ tc, state: 'current' }, profile, new Map());
    const before = page();
    const md = renderCase(tc, profile);
    expect(md).toBe(renderCase(await resolve(plain, plain, plain, plain), profile));
    expect(md.split(plain)).toHaveLength(5);
    expect(page()).toBe(before);
  });

  it.each([
    '`\\[код\\]`',
    '```\n\\[код\\]\n```',
    '    \\[код\\]',
    '\\[текст\\](https://example.com)',
    '\\*текст\\*',
    '1\\. пункт',
    '[ссылка](https://example.com) и ![img](url)',
    '\\[текст\\][id]\n\n[id]: /url',
  ])('сохраняет %s', async (source) => {
    expect(renderCase(await resolve(source), profile)).toContain(source);
  });

  it('убирает лишнее экранирование рядом со значимым без изменения рендера', async () => {
    const source = 'В \\[А\\] \\* \\_ \\< \\> \\# \\+ \\- \\. \\! \\(Б\\) и \\[В\\](url) `\\[Г\\]`';
    const clean = 'В [А] * _ < > # + - . ! (Б) и \\[В\\](url) `\\[Г\\]`';
    const md = renderCase(await resolve(source), profile);
    expect(md).toContain(clean);
    expect(html(md)).toBe(html(md.replace(clean, source)));
  });

  it('обрабатывает длинное описание до конца, сохраняя значимые экранирования', async () => {
    const source = 'В блоке \\[А\\] текст \\[Б\\](url) и \\*пример\\*.\n'.repeat(80) + 'Конец \\[В\\]';
    const clean = 'В блоке [А] текст \\[Б\\](url) и \\*пример\\*.\n'.repeat(80) + 'Конец [В]';
    const md = renderCase(await resolve(source), profile);
    expect(md).toContain(clean);
    expect(html(md)).toBe(html(md.replace(clean, source)));
  });

  it('снимает экранирование рядом с готовой ссылкой редактора', async () => {
    const source = 'В блоке \\[А\\] и [Б](https://example.com)';
    const expected = 'В блоке [А] и [Б](https://example.com)';
    expect(renderCase(await resolve(source), profile)).toContain(expected);
    expect(html(expected)).toBe('<p>В блоке [А] и <a href="https://example.com">Б</a></p>\n');
  });

  it('учитывает определение ссылки в соседнем кейсе', async () => {
    const cases = [await resolve('В блоке \\[А\\] и \\[Б\\]'), await resolve('[Б]: /url')];
    const raw = cases.map(({ name }, id) => ({ overview: { id, name }, steps: null }) as RawCase);
    expect(renderBatch(raw, profile, '', cases, () => null, {})).toContain('В блоке [А] и \\[Б\\]');
  });
});
