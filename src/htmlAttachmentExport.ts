import { copyFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { HtmlAttachment } from './htmlAssets.js';
import { escapeHtml } from './htmlText.js';

export function htmlAttachmentDirectory(htmlPath: string): string {
  return join(dirname(htmlPath), `${basename(htmlPath)}.attachments`);
}

export function exportHtmlAttachments(html: string, htmlPath: string, files: HtmlAttachment[]): string {
  const directory = htmlAttachmentDirectory(htmlPath);
  mkdirSync(directory, { recursive: true });
  const urls = new Map<string, string>();
  for (const file of files) {
    if (!/^\d+$/.test(file.caseId)) throw new Error('Номер кейса в экспорте вложений должен быть числом.');
    const parts = [basename(directory), `case-${file.caseId}`, basename(file.path)];
    const target = join(dirname(htmlPath), ...parts);
    mkdirSync(dirname(target), { recursive: true });
    if (resolve(file.path) !== resolve(target)) copyFileSync(file.path, target);
    urls.set(escapeHtml(pathToFileURL(file.path).href), parts.map(encodeURIComponent).join('/'));
  }
  return html.replace(/(\s)(href|src)="([^"]*)"/g, (whole, space: string, attr: string, url: string) => {
    const local = urls.get(url);
    return local ? `${space}${attr}="${local}"` : whole;
  });
}
