import { csvRecords } from './csvRecords.js';
import { escapeHtml } from './htmlText.js';

export function csvTable(text: string): string {
  const records = csvRecords(text);
  if (!records) return '<p>Не удалось прочитать CSV. Скачайте исходный файл.</p>';
  const [header, ...rows] = records;
  if (!header) return '';

  const headings = header.map((cell) => `<th scope="col">${escapeHtml(cell)}</th>`).join('');
  const body = rows
    .map((row) => {
      const cells = row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('');
      return `<tr>${cells}</tr>`;
    })
    .join('');

  return [
    '<div class="csvPreview"><table>',
    `<thead><tr>${headings}</tr></thead>`,
    `<tbody>${body}</tbody>`,
    '</table></div>',
  ].join('');
}
