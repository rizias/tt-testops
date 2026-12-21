import type { RawStepData, RawStepNode, ScenarioStep, StepExpected, StepExtra } from './model.js';
import { cleanText } from './text.js';
import { isLegacyStepAttachment } from './legacyStep.js';
import { isCsv, stepFile } from './stepFile.js';

const EXPECTED_HEADERS = new Set(['Expected Result', 'Expected result']);

export type AttachmentText = (id: number, shared: boolean) => string | undefined;

interface Walk {
  data: RawStepData;
  expanded?: AttachmentText;
  shared: boolean;
}

const newStep = (fields: Partial<ScenarioStep>): ScenarioStep => ({
  origin: 'editor',
  text: '',
  rich: null,
  shared: false,
  bare: false,
  extras: [],
  expected: null,
  children: [],
  ...fields,
});

function attachmentOf(step: RawStepNode, w: Walk) {
  if (step.attachmentId === undefined) return null;
  const att = w.data.attachments?.[String(step.attachmentId)];
  if (!att || typeof att.id !== 'number') return null;
  return { ...att, content: w.expanded?.(att.id, w.shared) };
}

function extrasOf(step: RawStepNode, w: Walk): StepExtra[] {
  const att = attachmentOf(step, w);
  if (!att) return [];
  const img = (att.contentType ?? '').startsWith('image/');
  const kind = w.shared ? 'sharedstep' : 'testcase';
  const url = `/api/${kind}/attachment/${att.id}/content`;
  const { content } = att;
  const original: StepExtra = img
    ? { kind: 'link', markdown: `![${att.name ?? ''}](${url})` }
    : stepFile(att, url, w.shared);
  if (!content) return [original];
  const expanded: StepExtra = { kind: 'text', text: content, csv: isCsv(att) ? 'expanded' : undefined };
  const markdown = att.contentType === 'text/markdown' || /\.md$/i.test(att.name ?? '');
  return markdown ? [expanded] : [expanded, original];
}

const isExpectedBlock = (node: RawStepNode | undefined): boolean =>
  !!node && !!node.body && EXPECTED_HEADERS.has(node.body) && (node.children?.length ?? 0) > 0;

const isAttachmentRow = (node: RawStepNode): boolean =>
  node.attachmentId !== undefined &&
  !(node.body ?? '').trim() &&
  !node.children?.length &&
  !node.expectedResultId &&
  !node.sharedStepId;

interface Folded {
  steps: ScenarioStep[];
  lead: StepExtra[];
}

function foldRows(ids: (string | number)[], w: Walk, build: (node: RawStepNode) => ScenarioStep | null): Folded {
  const folded: Folded = { steps: [], lead: [] };
  for (const rawId of ids) {
    const node = w.data.scenarioSteps?.[String(rawId)];
    if (!node) continue;
    if (isAttachmentRow(node) && ids.length === 1) {
      folded.lead.push(...extrasOf(node, w));
      continue;
    }
    const step = build(node);
    if (step) folded.steps.push(step);
  }
  return folded;
}

function absorbLead({ steps, lead }: Folded): ScenarioStep[] {
  if (!lead.length) return steps;
  const [first, ...rest] = steps;
  if (!first) return [newStep({ extras: lead })];
  return [{ ...first, extras: [...lead, ...first.extras] }, ...rest];
}

function stepText(node: RawStepNode): string {
  return cleanText(node.body ?? '');
}

function legacyText(node: RawStepNode, title: string, w: Walk): string | null {
  const att = attachmentOf(node, w);
  if (!att || !isLegacyStepAttachment(att.name ?? '', title)) return null;
  const { content } = att;
  return content?.trim() ? content : null;
}

function nodeStep(node: RawStepNode, w: Walk): ScenarioStep {
  const title = stepText(node);
  const content = legacyText(node, title, w);
  return newStep({
    origin: content === null ? 'editor' : 'text',
    text: content ?? title,
    rich: content === null ? (node.bodyJson ?? null) : null,
    extras: content === null ? extrasOf(node, w) : extrasOf(node, w).filter((extra) => extra.kind !== 'text'),
  });
}

interface LegacyChild {
  id: string | number;
  text: string;
  expected: boolean;
  extras: StepExtra[];
}

function legacyChildren(node: RawStepNode, w: Walk): LegacyChild[] {
  const rows: LegacyChild[] = [];
  for (const id of node.children ?? []) {
    const child = w.data.scenarioSteps?.[String(id)];
    if (!child || !isAttachmentRow(child)) continue;
    const att = attachmentOf(child, w);
    if (!att) continue;
    const name = att.name ?? '';
    const expected = name.startsWith('expected');
    if (!expected && !isLegacyStepAttachment(name, stepText(node))) continue;
    const { content } = att;
    if (content?.trim())
      rows.push({ id, text: content, expected, extras: extrasOf(child, w).filter((extra) => extra.kind !== 'text') });
  }
  return rows;
}

function appendExpected(expected: StepExpected | null, rows: LegacyChild[]): StepExpected | null {
  if (!rows.length) return expected;
  if (!expected)
    return {
      kind: 'text',
      text: rows.map((row) => row.text).join('\n\n'),
      rich: null,
      extras: rows.flatMap((row) => row.extras),
    };
  const items =
    expected.kind === 'items'
      ? expected.items
      : [newStep({ origin: 'text', text: expected.text, rich: expected.rich, extras: expected.extras ?? [] })];
  return {
    kind: 'items',
    extras: expected.kind === 'items' ? expected.extras : undefined,
    items: [...items, ...rows.map((row) => newStep({ origin: 'text', text: row.text, extras: row.extras }))],
  };
}

function fullNodeStep(node: RawStepNode, w: Walk): ScenarioStep {
  const own = nodeStep(node, w);
  const rows = legacyChildren(node, w);
  const descriptions = rows.filter((row) => !row.expected).map((row) => row.text);
  const selected = own.origin === 'text' || descriptions.length ? rows : [];
  const [first = '', ...under] = own.origin === 'text' ? ['', ...descriptions] : descriptions;
  const resolved = first ? { ...own, origin: 'text' as const, text: first, rich: null } : own;
  const ids = (node.children ?? []).filter((id) => !selected.some((row) => row.id === id));
  const { steps, lead } = walkFolded(ids, w);
  return {
    ...resolved,
    extras: [
      ...resolved.extras,
      ...under.map((text): StepExtra => ({ kind: 'text', text })),
      ...selected.filter((row) => !row.expected).flatMap((row) => row.extras),
      ...lead,
    ],
    expected: appendExpected(
      expectedOf(node, w),
      selected.filter((row) => row.expected),
    ),
    children: steps,
  };
}

function expectedOf(step: RawStepNode, w: Walk): StepExpected | null {
  if (!step.expectedResultId) return null;
  const exp = w.data.scenarioSteps?.[String(step.expectedResultId)];
  if (!exp) return null;
  if (isExpectedBlock(exp)) {
    return {
      kind: 'items',
      extras: extrasOf(exp, w),
      items: absorbLead(foldRows(exp.children ?? [], w, (child) => fullNodeStep(child, w))),
    };
  }
  return expectedText(exp, w);
}

function expectedText(exp: RawStepNode, w: Walk): StepExpected | null {
  const parts = extrasOf(exp, w);
  const expanded = parts.find((part) => part.kind === 'text');
  const title = stepText(exp);
  const text = title || expanded?.text.trim() || '';
  const extras = title ? parts : parts.filter((part) => part !== expanded);
  if (!text && !extras.length && !exp.bodyJson) return null;
  return { kind: 'text', text, rich: exp.bodyJson ?? null, extras, csv: !title && !!expanded?.csv };
}

function sharedStep(step: RawStepNode, w: Walk): ScenarioStep | null {
  const shared = w.data.sharedSteps?.[String(step.sharedStepId)];
  if (!shared) return null;
  const inner: Walk = {
    ...w,
    shared: true,
    data: {
      ...w.data,
      scenarioSteps: w.data.sharedStepScenarioSteps ?? {},
      attachments: w.data.sharedStepAttachments ?? w.data.attachments,
    },
  };
  const { steps, lead } = walkFolded(shared.children ?? [], inner);
  return newStep({ text: shared.body ?? '', shared: true, extras: lead, children: steps });
}

function anyStep(step: RawStepNode, w: Walk): ScenarioStep | null {
  if (step.sharedStepId) return sharedStep(step, w);
  if (isExpectedBlock(step))
    return newStep({ bare: true, extras: extrasOf(step, w), children: walkSteps(step.children ?? [], w) });
  return fullNodeStep(step, w);
}

function walkFolded(stepIds: (string | number)[], w: Walk): Folded {
  return foldRows(stepIds, w, (step) => anyStep(step, w));
}

function walkSteps(stepIds: (string | number)[], w: Walk): ScenarioStep[] {
  return absorbLead(walkFolded(stepIds, w));
}

export function buildEditorSteps(data: RawStepData, expanded?: AttachmentText): ScenarioStep[] {
  return walkSteps(data.root?.children ?? [], { data, expanded, shared: false });
}
