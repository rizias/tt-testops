import { reportTemplate } from './htmlTemplate.js';
import { escapeHtml } from './htmlText.js';

const pickerTemplate = reportTemplate('tag-picker');

export function tagPicker(tags: Map<string, number>): string {
  const options = [...tags]
    .sort(([a], [b]) => a.localeCompare(b, 'ru'))
    .map(
      ([tag, count]) =>
        '<label class="tagOption" data-tag-search="' +
        `${escapeHtml(tag.toLowerCase())}` +
        '"><input type="checkbox" value="' +
        `${escapeHtml(tag)}` +
        '"><span>' +
        `${escapeHtml(tag)}` +
        '</span><small>' +
        `${count}` +
        '</small></label>',
    )
    .join('');
  return pickerTemplate({ options });
}
