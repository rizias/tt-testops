import { markdownTable } from 'markdown-table';
import { csvRecords } from './csvRecords.js';
import { toLf } from './text.js';

function escapeCell(text: string): string {
  return toLf(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_~|]/g, '\\$&')
    .replace(/!(?=\[)|\](?=\(|\[)/g, '\\$&')
    .replace(/\n/g, '<br>');
}

export function markdownCsv(text: string): string[] {
  const rows = csvRecords(text);
  if (!rows?.length) return [];

  return markdownTable(rows.map((row) => row.map(escapeCell))).split('\n');
}
