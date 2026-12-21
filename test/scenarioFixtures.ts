import { scenarioHtml } from '../src/htmlRichSteps.js';
import type { RawStepData, Scenario, ScenarioStep } from '../src/model.js';
import type { FormatProfile } from '../src/profile.js';
import { scenarioLines } from '../src/scenarioMarkdown.js';
import { fileKey } from '../src/text.js';
import { buildEditorSteps } from '../src/stepBuilder.js';

export const step = (text: string, fields: Partial<ScenarioStep> = {}): ScenarioStep => ({
  origin: 'editor',
  text,
  rich: null,
  shared: false,
  bare: false,
  extras: [],
  expected: null,
  children: [],
  ...fields,
});

export const stepsOf = (...steps: (string | ScenarioStep)[]): Scenario => ({
  kind: 'steps',
  steps: steps.map((s) => (typeof s === 'string' ? step(s) : s)),
});

const editorScenario = (ids: number[], data: RawStepData, expanded?: Map<number, string>): Scenario => ({
  kind: 'steps',
  steps: buildEditorSteps({ ...data, root: { children: ids } }, (id, shared) => expanded?.get(fileKey(id, shared))),
});

export const editorLines = (
  ids: number[],
  data: RawStepData,
  profile: FormatProfile,
  expanded?: Map<number, string>,
): string[] => scenarioLines(editorScenario(ids, data, expanded), profile);

export const editorHtml = (
  ids: number[],
  data: RawStepData,
  profile: FormatProfile,
  expanded?: Map<number, string>,
): string => scenarioHtml(editorScenario(ids, data, expanded), profile, new Map());
