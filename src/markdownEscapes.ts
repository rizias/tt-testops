import { marked, type Token } from 'marked';

function removable(text: string, at: number): boolean {
  const symbol = text[at + 1]!;
  const before = text[at - 1] ?? ' ';
  const after = text[at + 2] ?? ' ';
  if (symbol === '*' || symbol === '_') return /\s/.test(before) && /\s/.test(after);
  if (symbol === '<') return !/[a-zA-Z/!?]/.test(after);
  if (symbol === '!') return after !== '[';
  if (symbol === '(') return before !== ']';
  if (!/[.#>+)-]/.test(symbol)) return symbol !== '\\' && symbol !== '`';
  if (!/\s/.test(after)) return true;
  const prefix = text.slice(Math.max(0, at - 14), at);
  return !/(?:^|\n) {0,3}(?:\d{1,9})?$/.test(prefix);
}

function collect(text: string, tokens: Token[], start: number, remove: Set<number>, refs: Set<string>): void {
  const open: number[] = [];
  let cursor = start;
  for (const token of tokens) {
    const at = text.indexOf(token.raw, cursor);
    if (at < 0) return;
    cursor = at + token.raw.length;
    if (token.type === 'escape') {
      if (token.text === '[') open.push(at);
      else if (token.text === ']') {
        const left = open.pop();
        if (left === undefined || /^[(:\[]/.test(text[cursor] ?? '')) continue;
        if (
          refs.size &&
          refs.has(
            text
              .slice(left + 2, at)
              .trim()
              .replace(/\s+/g, ' ')
              .toLowerCase(),
          )
        )
          continue;
        remove.add(left);
        remove.add(at);
      } else if (removable(text, at)) remove.add(at);
      continue;
    }
    const children = token.type === 'list' ? token.items : 'tokens' in token ? token.tokens : undefined;
    if (children) collect(text, children, at, remove, refs);
  }
}

export function canonicalMarkdown(text: string, refs: Set<string>): string {
  if (!text.includes('\\')) return text;
  const remove = new Set<number>();
  collect(text, marked.lexer(text), 0, remove, refs);
  return text.replace(/\\/g, (slash, at) => (remove.has(at) ? '' : slash));
}
