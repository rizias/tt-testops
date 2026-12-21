import { readFileSync } from 'node:fs';

export function reportAsset(name: string): string {
  return readFileSync(new URL(`./report-assets/${name}`, import.meta.url), 'utf8').trimEnd();
}

export function reportTemplate(name: string): (values: Record<string, string | number>) => string {
  const template = reportAsset(`${name}.html`);
  return (values) =>
    template.replace(/%%(\w+)%%/g, (_match, key: string) => {
      const value = values[key];
      if (value === undefined) throw new Error(`Шаблон ${name}: отсутствует значение ${key}`);
      return String(value);
    });
}
