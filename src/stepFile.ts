import { win32 } from 'node:path';
import { fileKey } from './text.js';
import type { RawAttachment, StepExtra } from './model.js';

export function isCsv(att: Pick<RawAttachment, 'name' | 'contentType'>): boolean {
  return /^text\/csv(?:;|$)/i.test(att.contentType ?? '') || /\.csv$/i.test(att.name ?? '');
}

export function stepFile(att: RawAttachment, url: string, shared = false): StepExtra {
  const name = att.name || String(att.id);
  const filename = win32.extname(name).length <= 1 && isCsv(att) ? `${name}.csv` : name;
  const download = { key: fileKey(att.id, shared), name: filename };
  return { kind: 'file', markdown: `[${att.name || url}](${url})`, download };
}
