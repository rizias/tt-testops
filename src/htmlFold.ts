import { escapeHtml } from './htmlText.js';

export function foldButton(kind: 'section' | 'case', name: string): string {
  const label = escapeHtml(name);
  return (
    '<button class="ctl foldControl ' +
    `${kind}` +
    'Fold" data-act="toggle-' +
    `${kind}` +
    '" data-fold-name="' +
    `${label}` +
    '" aria-expanded="false" aria-label="Развернуть ' +
    `${label}` +
    '" title="Развернуть ' +
    `${label}` +
    '">развернуть</button>'
  );
}
