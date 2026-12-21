import type { TestCase } from './model.js';
import { tagPicker } from './htmlTagPicker.js';

export function caseFilters(cases: Array<{ tc: TestCase }>): string {
  const tags = new Map<string, number>();
  for (const item of cases) for (const tag of new Set(item.tc.tags)) tags.set(tag, (tags.get(tag) ?? 0) + 1);
  return (
    '<div class="caseFilters">' +
    ('<input class="treeFilter" type="search" autocomplete="off" placeholder="Номер или ' +
      'имя кейса" aria-label="Фильтр кейсов">') +
    tagPicker(tags) +
    '<div class="selectedTags" hidden></div>' +
    `<output class="filterCount" aria-live="polite">Показано ${cases.length} из ${cases.length}</output></div>`
  );
}
