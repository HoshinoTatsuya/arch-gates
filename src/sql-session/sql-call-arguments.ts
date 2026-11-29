/**
 * The top-level call arguments from `(` at position `open` in SQL code without
 * strings (the `masked` of the parse): nested `(…)` and `[…]` do not split. Each one is
 * the text without surrounding spaces and the start position. `undefined` means the parentheses are not closed.
 */
export function sqlCallArguments(
  code: string,
  open: number,
): Array<{ readonly text: string; readonly start: number }> | undefined {
  const args: Array<{ text: string; start: number }> = [];
  const push = (from: number, to: number): void => {
    const raw = code.slice(from, to);
    args.push({ text: raw.trim(), start: from + (raw.length - raw.trimStart().length) });
  };
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < code.length; i += 1) {
    const char = code[i];
    if (char === '(' || char === '[') {
      depth += 1;
    } else if (char === ')' || char === ']') {
      depth -= 1;
      if (depth === 0) {
        push(start, i);
        return args;
      }
    } else if (char === ',' && depth === 1) {
      push(start, i);
      start = i + 1;
    }
  }
  return undefined;
}
