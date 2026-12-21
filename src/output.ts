import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Flags } from './args.js';
import type { HtmlAttachment } from './htmlAssets.js';
import { exportHtmlAttachments, htmlAttachmentDirectory } from './htmlAttachmentExport.js';
import { exportReport } from './report.js';

export interface CommandResult {
  out: string;
  htmlName: string | null;
  htmlAttachments?: HtmlAttachment[];
}

export function freeName(path: string, html = false): string {
  const occupied = (name: string) => existsSync(name) || (html && existsSync(htmlAttachmentDirectory(name)));
  if (!occupied(path)) return path;
  const dot = path.lastIndexOf('.');
  const head = dot === -1 ? path : path.slice(0, dot);
  const tail = dot === -1 ? '' : path.slice(dot);
  for (let n = 2; ; n++) {
    const next = `${head}-${n}${tail}`;
    if (!occupied(next)) return next;
  }
}

export function finish(
  out: string,
  f: Flags,
  htmlName: string | null,
  startedAt: number,
  code = 0,
  htmlAttachments: HtmlAttachment[] = [],
): number {
  const target = f.out ?? htmlName;
  if (!target) {
    process.stdout.write(`${out}\n`);
    return code;
  }
  const finalPath = f.out ? target : freeName(target, htmlName !== null);
  const document = htmlName === null ? out : exportHtmlAttachments(out, finalPath, htmlAttachments);
  writeFileSync(finalPath, document);
  const report = exportReport(resolve(finalPath), Buffer.byteLength(document, 'utf8'), Date.now() - startedAt);
  process.stderr.write(`${report}\n`);
  return code;
}
