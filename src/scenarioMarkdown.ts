import { scenarioBlocks, type NumberedStep } from './scenarioBlocks.js';
import { markdownCsv } from './markdownCsv.js';
import type { RichNode, Scenario, ScenarioStep, StepExpected, StepExtra } from './model.js';
import type { FormatProfile } from './profile.js';

export const lostMark = (attachmentId: number): string => `_вложение ${attachmentId} недоступно_`;

export const stepMarker = (p: FormatProfile, n: number): string => (p.steps.numbered ? `${n}. ` : '- ');

const expectedMarker = (p: FormatProfile, n: number): string => (p.steps.numbered ? `${n}) ` : '* ');

export function textBlock(text: string): string[] {
  const lines = text.split('\n');
  const first = lines.findIndex((l) => l.trim());
  if (first === -1) return [];
  const last = lines.length - 1 - [...lines].reverse().findIndex((l) => l.trim());
  return lines.slice(first, last + 1);
}

function contFor(marker: string, p: FormatProfile): string {
  const unit = p.steps.indent;
  return marker.length <= unit.length ? unit : unit + ' '.repeat(marker.length - unit.length);
}

function withExtras(lines: string[], extras: StepExtra[], indent = ''): string[] {
  const append = (line: string) => lines.push(line ? indent + line : '');
  for (const extra of extras) {
    if (extra.kind === 'text' && extra.csv) {
      const table = markdownCsv(extra.text);
      if (!table.length) continue;
      if (lines.at(-1)) lines.push('');
      table.forEach(append);
      lines.push('');
    } else if (extra.kind === 'text') textBlock(extra.text).forEach(append);
    else append(extra.kind === 'lost' ? lostMark(extra.id) : extra.markdown);
  }
  return lines;
}

function expectedTextBody(lines: string[], at: string, p: FormatProfile): string[] {
  if (lines.length <= 1) {
    const single = lines[0] ?? '';
    return [`${at}${p.steps.expectedInline.replace('{text}', () => single)}`];
  }
  const [before = '', after = ''] = p.steps.expectedInline.split('{text}');
  const body = lines.map((l) => (l ? `${at}${l}` : ''));
  const tail = after.trim() ? [`${at}${after.trim()}`] : [];
  return [`${at}${before.trimEnd()}`, '', ...body, ...tail];
}

function ownLines(lines: string[], at: string, marker: string): string[] {
  const [first, ...rest] = lines;
  const cont = ' '.repeat(marker.length);
  const head = first ? `${at}${marker}${first}` : `${at}${marker}`.trimEnd();
  return [head, ...rest.map((line) => (line ? `${at}${cont}${line}` : ''))];
}

function expectedBody(expected: StepExpected | null, p: FormatProfile, at: string): string[] {
  if (!expected) return [];
  const lines =
    expected.kind === 'items'
      ? [`${at}${p.steps.expectedBlock}`, '', ...stepLines(expected.items, p, at, expectedMarker)]
      : expectedTextBody(expected.csv ? markdownCsv(expected.text) : textBlock(expected.text), at, p);
  if (expected.kind === 'text' && expected.csv) lines.push('');
  return withExtras(lines, expected.extras ?? [], at);
}

function tailLines(blocks: string[][], leadsWithContent: boolean): string[] {
  return blocks
    .filter((block) => block.length > 0)
    .flatMap((block, i) => (i === 0 && !leadsWithContent ? block : ['', ...block]));
}

function stepLines(
  source: Scenario | ScenarioStep[],
  p: FormatProfile,
  indent: string,
  markerOf: (p: FormatProfile, n: number) => string,
): string[] {
  const blocks = scenarioBlocks(source).map((block) =>
    block.kind === 'extras'
      ? withExtras([], block.extras, indent)
      : block.items.flatMap((item) => stepBody(item, p, indent, markerOf(p, item.number))),
  );
  return tailLines(blocks, false);
}

function stepBody({ step }: NumberedStep, p: FormatProfile, indent: string, marker: string): string[] {
  const childAt = indent + contFor(marker, p);
  const title = step.shared ? [p.steps.sharedStep.replace('{name}', () => step.text)] : textBlock(step.text);
  const body = withExtras(title, step.extras);
  const tail = tailLines(
    [
      expectedBody(step.expected, p, childAt),
      step.children.length ? stepLines(step.children, p, childAt, stepMarker) : [],
    ],
    body.length > 0,
  );
  return [...ownLines(body, indent, marker), ...tail];
}

function expectedHasContent(expected: StepExpected | null): boolean {
  if (!expected) return false;
  return (
    !!expected.extras?.length ||
    (expected.kind === 'text' ? expected.text.trim() !== '' : stepsHaveContent(expected.items))
  );
}

const RICH_LEAVES = new Set(['image', 'parameter']);

const richHasContent = (node: RichNode | null | undefined): boolean =>
  !!node &&
  ((node.text ?? '').trim() !== '' || RICH_LEAVES.has(node.type ?? '') || (node.content ?? []).some(richHasContent));

const stepHasContent = (step: ScenarioStep): boolean =>
  step.text.trim() !== '' ||
  richHasContent(step.rich) ||
  step.extras.length > 0 ||
  expectedHasContent(step.expected) ||
  stepsHaveContent(step.children);

export function stepsHaveContent(steps: ScenarioStep[]): boolean {
  return steps.some(stepHasContent);
}

export function scenarioLines(scenario: Scenario, p: FormatProfile): string[] {
  const lines = stepLines(scenario, p, '', stepMarker);
  if (scenario.kind === 'empty') {
    const warnings = [p.warnings.emptyScenario];
    if (scenario.fetchError) warnings.push('', p.warnings.stepsFetchError);
    return [...warnings, ...tailLines([lines], true)];
  }
  return scenario.kind === 'autotest' ? [p.warnings.autotestScenario, ...lines] : lines;
}
