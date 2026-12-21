import { pathToFileURL } from 'node:url';
import type { CaseFiles } from './attachmentFiles.js';
import { embedAssets } from './assets.js';
import type { HtmlCase } from './htmlCase.js';
import type { EmbeddedAssets } from './htmlText.js';
import type { TestCase } from './model.js';

export interface HtmlAttachment {
  caseId: string;
  path: string;
}

export function prepareHtmlAssets(items: Array<{ tc: TestCase; files: CaseFiles }>): {
  assets: (item: HtmlCase) => EmbeddedAssets;
  files: HtmlAttachment[];
} {
  const byCase = new Map<string, EmbeddedAssets>();
  const files: HtmlAttachment[] = [];
  for (const item of items) {
    const missingPaths = item.tc.attachments.filter((a) => !a.path);
    const assets = embedAssets([item.files.contents(missingPaths)]);
    for (const attachment of item.tc.attachments) {
      if (!attachment.path) continue;
      assets.set(attachment.key, pathToFileURL(attachment.path).href);
      files.push({ caseId: item.tc.id, path: attachment.path });
    }
    byCase.set(item.tc.id, assets);
  }
  return { assets: (item) => byCase.get(item.tc.id) ?? new Map(), files };
}
