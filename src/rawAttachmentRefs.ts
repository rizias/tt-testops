import type {
  RawAttachment,
  RawCase,
  RawRunStep,
  RawScenarioStep,
  RawStepData,
  RichNode,
  ScenarioSource,
} from './model.js';
import { ATTACHMENT_URL, attachmentKey, fileKey } from './text.js';
import { scenarioPlan } from './scenarioSource.js';

const initialTexts = (raw: RawCase): (string | undefined)[] => [
  raw.overview.description,
  raw.overview.precondition,
  raw.overview.expectedResult,
  ...(raw.comments ?? []).map((comment) => comment.body),
];

export function rawAttachmentNames(raw: RawCase): Map<number, string> {
  const names = new Map<number, string>();
  const add = (attachments: RawAttachment[], shared = false): void => {
    for (const att of attachments) if (att?.name) names.set(fileKey(att.id, shared), att.name);
  };
  const inline = (steps: RawScenarioStep[]): void => {
    for (const step of steps) {
      add(step.attachments ?? []);
      inline(step.steps ?? []);
    }
  };
  const scenario = raw.overview.scenario;
  add(scenario?.attachments ?? []);
  inline(scenario?.steps ?? []);
  const editor = raw.steps;
  if (editor) {
    add(Object.values(editor.attachments ?? {}));
    add(Object.values(editor.sharedStepAttachments ?? editor.attachments ?? {}), true);
  }
  return names;
}

function sharedData(data: RawStepData): RawStepData {
  return {
    ...data,
    scenarioSteps: data.sharedStepScenarioSteps ?? {},
    attachments: data.sharedStepAttachments ?? data.attachments,
  };
}

export function rawAttachmentSources(
  raw: RawCase,
  source: ScenarioSource,
): { required: Set<number>; stepOwned: Set<number> } {
  const refs = new Set<number>();
  const stepOwned = new Set<number>();
  const text = (value: string | null | undefined): void => {
    for (const match of (value ?? '').matchAll(ATTACHMENT_URL)) refs.add(attachmentKey(match[0], String(match[1])));
  };
  const rich = (node: RichNode | undefined): void => {
    if (!node) return;
    text(node.attrs?.src);
    text(node.attrs?.url);
    for (const mark of node.marks ?? []) text(mark.attrs?.href);
    for (const child of node.content ?? []) rich(child);
  };
  const inline = (steps: RawScenarioStep[] | RawRunStep[]): void => {
    for (const step of steps) {
      text(step.name);
      text(step.expectedResult);
      if ('attachments' in step)
        for (const att of step.attachments ?? []) {
          refs.add(att.id);
          stepOwned.add(att.id);
        }
      inline(step.steps ?? []);
    }
  };
  const visited = new Set<string>();
  const attachmentOf = (id: string | number | undefined, data: RawStepData): number | undefined =>
    id === undefined ? undefined : data.attachments?.[String(id)]?.id;
  const editor = (ids: (string | number)[], data: RawStepData, shared: boolean): void => {
    for (const id of ids) {
      const key = `${shared ? 'shared' : 'case'}-${id}`;
      if (visited.has(key)) continue;
      visited.add(key);
      const node = data.scenarioSteps?.[String(id)];
      if (!node) continue;
      text(node.body);
      rich(node.bodyJson);
      const attachment = attachmentOf(node.attachmentId, data);
      if (attachment !== undefined) {
        const signed = fileKey(attachment, shared);
        refs.add(signed);
        stepOwned.add(signed);
      }
      editor(node.children ?? [], data, shared);
      if (node.expectedResultId !== undefined) editor([node.expectedResultId], data, shared);
      if (node.sharedStepId === undefined) continue;
      const body = data.sharedSteps?.[String(node.sharedStepId)];
      text(body?.body);
      editor(body?.children ?? [], sharedData(data), true);
    }
  };
  for (const value of initialTexts(raw)) text(value);
  for (const att of raw.overview.scenario?.attachments ?? []) refs.add(att.id);
  const plan = scenarioPlan(raw);
  if (plan.kind === 'inline') inline(plan.steps);
  if (source === 'autotestRun') inline(raw.runScenario?.steps ?? []);
  if (plan.kind === 'editor') editor(plan.data.root?.children ?? [], plan.data, false);
  return { required: refs, stepOwned: source === 'newSteps' || source === 'inlineSteps' ? stepOwned : new Set() };
}

export function rawAttachmentRefs(raw: RawCase, source: ScenarioSource): Set<number> {
  return rawAttachmentSources(raw, source).required;
}
