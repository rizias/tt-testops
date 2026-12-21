import type { EmbeddedAssets, HtmlCase, PeopleNames } from './htmlCase.js';
import {
  caseBody,
  caseId,
  caseUrl,
  escapeHtml,
  ICON_AUTO,
  ICON_COPY,
  ICON_MANUAL,
  STATE_LABEL,
  typeIcon,
} from './htmlCase.js';
import { HANDLER } from './htmlScript.js';
import { STYLE } from './htmlStyle.js';
import { reportTemplate } from './htmlTemplate.js';
import { caseFilters } from './htmlControls.js';
import { foldButton } from './htmlFold.js';
import type { FormatProfile } from './profile.js';

export type { EmbeddedAssets, HtmlCase, PeopleNames } from './htmlCase.js';
export { renderMarkdown, renderRich } from './htmlCase.js';
type HtmlAssets = EmbeddedAssets | ((item: HtmlCase) => EmbeddedAssets);
const assetsOf = (assets: HtmlAssets, item: HtmlCase): EmbeddedAssets =>
  typeof assets === 'function' ? assets(item) : assets;
export interface PathGroup {
  name: string;
  count: number;

  project: boolean;

  automated: number;
  manual: number;
  cases: HtmlCase[];
  children: PathGroup[];
}

const NO_SECTION = 'Без раздела';
const NO_PROJECT = 'Проект не указан';

export type ProjectNames = Record<string, string>;

export function projectLabel(id: number | null, names: ProjectNames): string {
  if (id === null) {
    return NO_PROJECT;
  }
  return names[String(id)] ?? `Проект ${id}`;
}

function bySection(a: PathGroup, b: PathGroup): number {
  if (a.project || b.project) {
    return 0;
  }
  if (a.name === NO_SECTION || b.name === NO_SECTION) {
    return Number(a.name === NO_SECTION) - Number(b.name === NO_SECTION);
  }
  return a.name.localeCompare(b.name, 'ru');
}

export function groupByPath(items: HtmlCase[], names: ProjectNames = {}): PathGroup {
  const empty = (name: string, project = false): PathGroup => ({
    name,
    count: 0,
    project,
    automated: 0,
    manual: 0,
    cases: [],
    children: [],
  });
  const root = empty('');
  const manyProjects = new Set(items.map((i) => i.tc.projectId)).size > 1;
  const projectNodes = new Map<number | null, PathGroup>();
  for (const item of items) {
    const sections = item.tc.path.length ? item.tc.path : [NO_SECTION];
    let node = root;
    if (manyProjects) {
      let project = projectNodes.get(item.tc.projectId);
      if (!project) {
        project = empty(projectLabel(item.tc.projectId, names), true);
        projectNodes.set(item.tc.projectId, project);
        root.children.push(project);
      }
      node = project;
    }
    for (const part of sections) {
      let next = node.children.find((c) => c.name === part);
      if (!next) {
        next = empty(part);
        node.children.push(next);
      }
      node = next;
    }
    node.cases.push(item);
  }
  const count = (n: PathGroup): number => {
    n.children.sort(bySection);
    for (const child of n.children) count(child);
    n.count = n.cases.length + n.children.reduce((s, c) => s + c.count, 0);
    n.automated = n.cases.filter((c) => c.tc.automated).length + n.children.reduce((s, c) => s + c.automated, 0);
    n.manual = n.count - n.automated;
    return n.count;
  };
  count(root);
  return root;
}

const pageTemplate = reportTemplate('page');
const caseTemplate = reportTemplate('case-block');
const tocPanel = reportTemplate('toc-panel');
const copyTemplate = reportTemplate('copy-button');
const groupTemplate = reportTemplate('group-block');
const tocRow = reportTemplate('toc-row');
const batchTemplate = reportTemplate('batch');

function page(title: string, body: string): string {
  return pageTemplate({ title: escapeHtml(title), style: STYLE, body });
}

const groupCounts = (g: PathGroup): string => {
  const parts: string[] = [];
  if (g.automated)
    parts.push(`<span class="tally type_auto" title="автоматизировано">${ICON_AUTO}${g.automated}</span>`);
  if (g.manual) parts.push(`<span class="tally type_manual" title="ручных">${ICON_MANUAL}${g.manual}</span>`);
  return parts.join('');
};

function copyButton(c: HtmlCase, baseUrl: string): string {
  if (!baseUrl || c.tc.projectId === null) return '';
  return copyTemplate({
    name: escapeHtml(c.tc.name),
    url: escapeHtml(caseUrl(baseUrl, c.tc.projectId, c.tc.id)),
    id: escapeHtml(c.tc.id),
    icon: ICON_COPY,
  });
}

export function renderCaseHtml(
  c: HtmlCase,
  p: FormatProfile,
  assets: HtmlAssets,
  baseUrl = '',
  people: PeopleNames = {},
  filter = '',
): string {
  const key = typeIcon(c.tc) + caseId(c.tc, baseUrl);
  const name = escapeHtml(c.tc.name);
  const heading = `<h1>${key} ${name}${copyButton(c, baseUrl)}</h1>`;
  const content = caseBody(c, p, assetsOf(assets, c), baseUrl, people);
  return page(`${c.tc.id} · ${c.tc.name}`, [heading, filter + content, HANDLER].join('\n'));
}

function caseBlock(
  c: HtmlCase,
  p: FormatProfile,
  assets: HtmlAssets,
  baseUrl: string,
  people: PeopleNames,
  depth = 0,
): string {
  const marks: string[] = [];
  if (p.showMarks && c.state !== 'current') marks.push(`<span class="tag warn">${STATE_LABEL[c.state]}</span>`);
  const retired = /inactive|outdated|deprecated|archiv/i.test(c.tc.status);
  if (c.tc.status) marks.push(`<span class="tag${retired ? ' tag_retired' : ''}">${escapeHtml(c.tc.status)}</span>`);
  if (c.tc.comments.length) marks.push(`<span class="tag">комментариев: ${c.tc.comments.length}</span>`);

  const copy = copyButton(c, baseUrl);
  const top = `calc(var(--toolbar-h) + var(--filters-h) + ${depth} * var(--section-h))`;
  const find = escapeHtml(`${c.tc.id} ${c.tc.name}`.toLowerCase());
  const tags = escapeHtml(JSON.stringify(c.tc.tags.map((tag) => tag.toLowerCase())));
  return caseTemplate({
    id: escapeHtml(c.tc.id),
    find,
    tags,
    top,
    z: 60 - depth,
    actions: copy + foldButton('case', c.tc.name),
    key: typeIcon(c.tc) + caseId(c.tc, baseUrl),
    name: escapeHtml(c.tc.name),
    marks: marks.join(''),
    body: caseBody(c, p, assetsOf(assets, c), baseUrl, people),
  });
}

function groupBlock(
  g: PathGroup,
  p: FormatProfile,
  assets: HtmlAssets,
  baseUrl: string,
  people: PeopleNames,
  depth: number,
  ids: { next: number },
): string {
  const id = `section-${ids.next++}`;
  const top = `calc(var(--toolbar-h) + var(--filters-h) + ${depth} * var(--section-h))`;
  const style =
    `--sticky-top:${top};--sticky-z:${60 - depth};` + `--anchor-offset:calc(${top} + var(--section-h) + 8px)`;

  const inner = [
    ...g.children.map((c) => groupBlock(c, p, assets, baseUrl, people, depth + 1, ids)),
    ...g.cases.map((c) => caseBlock(c, p, assets, baseUrl, people, depth + 1)),
  ].join('\n');

  return groupTemplate({
    id,
    depth,
    style,
    name: escapeHtml(g.name),
    counts: groupCounts(g),
    fold: foldButton('section', g.name),
    z: 59 - depth,
    inner,
  });
}

function tocTree(node: PathGroup, trail: string[], ids: { next: number }): string {
  const items = node.children
    .map((child) => {
      const id = `section-${ids.next++}`;
      const path = [...trail, child.name];
      const inner = tocTree(child, path, ids);
      return tocRow({
        id,
        search: escapeHtml(path.join(' ').toLowerCase()),
        name: escapeHtml(child.name),
        counts: groupCounts(child),
        inner,
      });
    })
    .join('');
  return items ? `<ul>${items}</ul>` : '';
}

function countSections(g: PathGroup): number {
  return g.children.reduce((sum, c) => sum + (c.project ? 0 : 1) + countSections(c), 0);
}

function zeroState(cases: HtmlCase[], tree: PathGroup, names: ProjectNames): string {
  const automated = cases.filter((c) => c.tc.automated).length;
  const projects = [...new Set(cases.map((c) => projectLabel(c.tc.projectId, names)))];
  const row = (label: string, value: string) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`;
  const rows = [
    row('Кейсов', String(cases.length)),
    row('Из них автоматизировано', String(automated)),
    row('Разделов', String(countSections(tree))),
    row(projects.length > 1 ? 'Проекты' : 'Проект', projects.join(', ')),
  ].join('');
  return (
    '<div class="paneZero" id="pane-zero"><h2>Выгрузка тест-кейсов</h2><dl>' +
    `${rows}` +
    '</dl><p class="paneHint">Выберите кейс слева.</p></div>'
  );
}

export function renderBatchHtml(
  cases: HtmlCase[],
  p: FormatProfile,
  assets: HtmlAssets,
  baseUrl = '',
  names: ProjectNames = {},
  people: PeopleNames = {},
  filter = '',
): string {
  const only = cases[0];
  if (cases.length === 1 && only) return renderCaseHtml(only, p, assets, baseUrl, people, filter);

  const tree = groupByPath(cases, names);
  const blockIds = { next: 0 };
  const blocks = tree.children.map((g) => groupBlock(g, p, assets, baseUrl, people, 0, blockIds)).join('\n');
  const toc = tocTree(tree, [], { next: 0 });

  const withMarks = cases.filter((c) => c.state !== 'current').length;
  const summary = p.showMarks
    ? `<p class="summary">Кейсов: ${cases.length}. Требуют переписывания перед автоматизацией: ${withMarks}.</p>`
    : '';

  const body = batchTemplate({
    summary,
    filter,
    panel: toc ? tocPanel({ toc }) : '',
    tree: caseFilters(cases) + blocks,
    pane: zeroState(cases, tree, names),
    script: HANDLER,
  });
  return page(`Тест-кейсы (${cases.length})`, body);
}
