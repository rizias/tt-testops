import type { Flags } from './args.js';
import type { Gateway } from './gateway.js';
import { finish, type CommandResult } from './output.js';
import { stampFor } from './report.js';

export async function caseOutput(gw: Gateway, id: string, format?: string): Promise<string | null> {
  if (format === 'html') return gw.getTestCaseHtml(id);
  if (format === 'raw') {
    const raw = await gw.getTestCaseRaw(id);
    return raw ? JSON.stringify(raw, null, 2) : null;
  }
  return gw.getTestCase(id);
}

export async function handleCase(gw: Gateway, f: Flags): Promise<CommandResult | number> {
  const id = f._[0];
  if (!id) throw new Error('case <id> required');
  const found = await caseOutput(gw, id, f.format);
  if (found === null) {
    process.stderr.write(`Кейс ${id} не найден.\n`);
    return 1;
  }
  const htmlName = f.format === 'html' ? `case-${id}-${stampFor()}.html` : null;
  return { out: found, htmlName, ...(htmlName && { htmlAttachments: gw.htmlAttachments() }) };
}

export async function handleAttachments(gw: Gateway, f: Flags, startedAt: number): Promise<number> {
  const id = f._[0] as string;
  const saved = await gw.saveAttachments(id, f.out);
  if (saved === null) {
    process.stderr.write(`Кейс ${id} не найден.\n`);
    return 1;
  }
  const out = saved.map((s) => s.path).join('\n') || 'У кейса нет вложений.';
  return finish(out, { ...f, out: undefined }, null, startedAt);
}
