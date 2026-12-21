import { cpSync } from 'node:fs';

cpSync(new URL('../src/report-assets', import.meta.url), new URL('../dist/report-assets', import.meta.url), {
  recursive: true,
});
