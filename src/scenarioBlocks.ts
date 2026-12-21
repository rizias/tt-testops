import type { Scenario, ScenarioStep, StepExtra } from './model.js';

export interface NumberedStep {
  step: Omit<ScenarioStep, 'bare'>;
  number: number;
}

type Block = { kind: 'steps'; items: NumberedStep[] } | { kind: 'extras'; extras: StepExtra[] };

export function scenarioBlocks(source: Scenario | ScenarioStep[]): Block[] {
  const blocks: Block[] = [];
  function append(extras?: StepExtra[]): void {
    if (extras?.length) blocks.push({ kind: 'extras', extras });
  }
  function visit(steps: ScenarioStep[]): void {
    let number = 0;
    for (const step of steps) {
      if (step.bare) {
        visit(step.children);
        append(step.extras);
        continue;
      }
      const last = blocks.at(-1);
      const item = { step, number: ++number };
      if (last?.kind === 'steps') last.items.push(item);
      else blocks.push({ kind: 'steps', items: [item] });
    }
  }
  if (Array.isArray(source)) visit(source);
  else {
    if (source.kind !== 'empty') visit(source.steps);
    append(source.extras);
  }
  return blocks;
}
