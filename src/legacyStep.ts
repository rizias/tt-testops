export function isLegacyStepAttachment(name: string, title: string): boolean {
  if (name.startsWith('description')) return true;
  const heading = title.trim();
  return name === 'customSteps.md' && (!heading || /^(?:Step \d+|Scenario)$/i.test(heading));
}
