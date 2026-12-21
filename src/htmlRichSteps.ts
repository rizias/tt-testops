import { scenarioBlocks, type NumberedStep } from './scenarioBlocks.js';
import { renderRich } from './htmlRich.js';
import { csvTable } from './htmlCsv.js';
import { type EmbeddedAssets, escapeHtml, renderMarkdown } from './htmlText.js';
import type { RichNode, Scenario, ScenarioStep, StepExpected, StepExtra } from './model.js';
import type { FormatProfile } from './profile.js';
import { lostMark, stepMarker, textBlock } from './scenarioMarkdown.js';

interface Ctx {
  p: FormatProfile;
  assets: EmbeddedAssets;
}

function inlineMarkdown(md: string, assets: EmbeddedAssets): string {
  const html = renderMarkdown(md, assets).trim();
  const single = /^<p>([\s\S]*)<\/p>$/.exec(html);
  return single?.[1] !== undefined && !single[1].includes('<p>') ? single[1] : html;
}

function extraHtml(extra: StepExtra, ctx: Ctx): string {
  if (extra.kind === 'text' && extra.csv) return csvTable(extra.text);
  if (extra.kind === 'text') return `<div class="stepExtra">${renderMarkdown(extra.text, ctx.assets)}</div>`;
  if (extra.kind === 'file' && extra.download) {
    const { key, name } = extra.download;
    const href = ctx.assets.get(key);
    if (href) {
      const filename = escapeHtml(name.replace(/[\\/]/g, '_'));
      const label = escapeHtml(name);
      return (
        `<div class="stepExtra"><a href="${escapeHtml(href)}" download="${filename}" ` +
        `title="Скачать ${label}">${label}</a></div>`
      );
    }
  }
  const md = extra.kind === 'lost' ? lostMark(extra.id) : extra.markdown;
  return `<div class="stepExtra">${inlineMarkdown(md, ctx.assets)}</div>`;
}

function textHtml(step: NumberedStep['step'], ctx: Ctx): string {
  if (step.shared) {
    return inlineMarkdown(
      ctx.p.steps.sharedStep.replace('{name}', () => step.text),
      ctx.assets,
    );
  }
  const rich = step.rich ? renderRich(step.rich, ctx.assets) : '';
  if (rich) return rich;
  if (step.origin === 'editor') return textBlock(step.text).map(escapeHtml).join('<br>');
  const text = step.text.trim();
  return text ? inlineMarkdown(text, ctx.assets) : '';
}

const expectedLabel = (p: FormatProfile): string =>
  `<div class="expLabel">${escapeHtml(p.steps.expectedBlock.replace(/\*\*/g, '').trim())}</div>`;

function expectedHtml(expected: StepExpected | null, ctx: Ctx): string {
  if (!expected) return '';
  const extras = (expected.extras ?? []).map((extra) => extraHtml(extra, ctx)).join('');
  if (expected.kind === 'text') {
    const single = expected.rich && !expected.text.includes('\n');
    const rich = single ? renderRich(expected.rich, ctx.assets) : '';
    const body = expected.csv ? csvTable(expected.text) : rich || inlineMarkdown(expected.text, ctx.assets);
    return `<div class="exp">${expectedLabel(ctx.p)}<div class="expItem">${body}${extras}</div></div>`;
  }
  const items = stepList(expected.items, ctx, 'expList');
  return `<div class="exp">${expectedLabel(ctx.p)}${items}${extras}</div>`;
}

function itemHtml({ step, number }: NumberedStep, ctx: Ctx): string {
  const marker = ` data-n="${escapeHtml(stepMarker(ctx.p, number).trim())}"`;
  const own = [textHtml(step, ctx), ...step.extras.map((extra) => extraHtml(extra, ctx))];
  const body = own.join('') + expectedHtml(step.expected, ctx);
  const children = step.children.length ? stepList(step.children, ctx) : '';
  return `<li${marker}>${body}${children}</li>`;
}

function stepList(source: Scenario | ScenarioStep[], ctx: Ctx, style: 'steps' | 'expList' = 'steps'): string {
  return scenarioBlocks(source)
    .map((block) => {
      if (block.kind === 'extras') return block.extras.map((extra) => extraHtml(extra, ctx)).join('');
      return `<ol class="${style}">${block.items.map((item) => itemHtml(item, ctx)).join('')}</ol>`;
    })
    .join('');
}

export function scenarioHtml(scenario: Scenario, p: FormatProfile, assets: EmbeddedAssets): string {
  const body = stepList(scenario, { p, assets });
  if (scenario.kind === 'empty') {
    const error = scenario.fetchError ? renderMarkdown(p.warnings.stepsFetchError, assets) : '';
    return renderMarkdown(p.warnings.emptyScenario, assets) + error + body;
  }
  return scenario.kind === 'autotest' ? renderMarkdown(p.warnings.autotestScenario, assets) + body : body;
}

function extraSource(extra: StepExtra): string {
  if (extra.kind === 'lost') return '';
  return extra.kind === 'text' ? extra.text : extra.markdown;
}

export function scenarioSources(scenario: Scenario): { texts: string[]; rich: RichNode[] } {
  const texts: string[] = [];
  const rich: RichNode[] = [];
  function collectStep({ step }: NumberedStep): void {
    texts.push(step.text);
    if (step.rich) rich.push(step.rich);
    for (const extra of step.extras) texts.push(extraSource(extra));
    const expected = step.expected;
    for (const extra of expected?.extras ?? []) texts.push(extraSource(extra));
    if (expected?.kind === 'text') {
      texts.push(expected.text);
      if (expected.rich) rich.push(expected.rich);
    }
    if (expected?.kind === 'items') collect(expected.items);
    if (step.children.length) collect(step.children);
  }
  function collect(source: Scenario | ScenarioStep[]): void {
    for (const block of scenarioBlocks(source)) {
      if (block.kind === 'extras') texts.push(...block.extras.map(extraSource));
      else block.items.forEach(collectStep);
    }
  }
  collect(scenario);
  return { texts, rich };
}
