import { parseShell } from './parse-shell';
import { staticWordText } from './static-word-text';
import type { ShellCommand } from './types/shell-command.type';

/** Simple commands of the tree in order — as `program arg…`, nested ones indented with `>`. */
const outline = (script: string): string[] => {
  const parsed = parseShell(script);
  if (!parsed.ok) {
    return [`REFUSAL: ${parsed.reason}`];
  }
  const out: string[] = [];
  const walk = (commands: readonly ShellCommand[], depth: string): void => {
    for (const command of commands) {
      const nested: ShellCommand[] = [];
      const fromWord = (word: { parts: readonly { kind: string }[] }): void => {
        for (const part of word.parts as ReadonlyArray<
          | { kind: 'literal' }
          | { kind: 'command'; body: readonly ShellCommand[] }
          | { kind: 'parameter' | 'arithmetic'; nested: readonly ShellCommand[] }
        >) {
          if (part.kind === 'command') {
            nested.push(...part.body);
          } else if (part.kind !== 'literal') {
            nested.push(...part.nested);
          }
        }
      };
      if (command.kind === 'simple') {
        command.words.forEach(fromWord);
        for (const assignment of command.assignments) {
          fromWord(assignment.value);
        }
        const assignments = command.assignments.map(
          (assignment) => `${assignment.name}=${staticWordText(assignment.value) ?? '?'}`,
        );
        const words = command.words.map((word) => staticWordText(word) ?? `?${word.raw}`);
        out.push(`${depth}${[...assignments, ...words].join(' ')}`);
      } else {
        command.words.forEach(fromWord);
        nested.push(...command.nested);
        out.push(`${depth}[${command.keyword}${command.name === undefined ? '' : ` ${command.name}`}]`);
        walk(command.body, `${depth}  `);
      }
      for (const redirect of command.redirects) {
        fromWord(redirect.target);
        nested.push(...(redirect.heredoc?.nested ?? []));
      }
      walk(nested, `${depth}> `);
    }
  };
  walk(parsed.commands, '');
  return out;
};

describe('parseShell: the command tree of a script', () => {
  it('lists and pipelines, quotes and escapes, line continuations, comments', () => {
    expect(outline('a "b c" \\\n  d && e # tail\ng | h; i || j & k |& l')).toEqual([
      'a b c d',
      'e',
      'g',
      'h',
      'i',
      'j',
      'k',
      'l',
    ]);
    expect(outline(`echo "step #1" 'a|b' a#b \\" "x \\" | y" $'t\\'q'`)).toEqual([
      `echo step #1 a|b a#b " x " | y t'q`,
    ]);
  });

  it('redirections do not become words; a here-document is data, except for unquoted substitutions', () => {
    expect(outline('jest --ci 2>&1 | tee log\njest > out.txt <in 2>>err &>all >&2')).toEqual([
      'jest --ci',
      'tee log',
      'jest',
    ]);
    expect(outline("cat <<'EOF'\njest $(nope)\nEOF\ncat <<-EOF\n\t$(jest)\n\tEOF\necho done")).toEqual([
      'cat',
      'cat',
      '> jest',
      'echo done',
    ]);
    expect(outline('cat <<A <<B\nbody a\nA\nbody b\nB\nnext')).toEqual(['cat', 'next']);
  });

  it('substitutions are parsed recursively: $(…), backquotes, ${…:-$(…)}, $((…)), <(…)', () => {
    expect(outline('echo $(a $(b)) `c` "${X:-$(d)}" $(( $(e) + 1 )) <(f) "$(g "h")"')).toEqual([
      'echo ?$(a $(b)) ?`c` ?"${X:-$(d)}" ?$(( $(e) + 1 )) ?<(f) ?"$(g "h")"',
      '> a ?$(b)',
      '> > b',
      '> c',
      '> d',
      '> e',
      '> f',
      '> g h',
    ]);
  });

  it('compound commands: if/elif/else, loops, case, functions, groups, subshells, [[ ]], (( ))', () => {
    expect(
      outline(
        [
          'if a; then b; elif c; then d; else e; fi',
          'while f; do g; done; until h; do i; done',
          'for x in 1 $(j); do k; done; for ((n=0; n<$(l); n++)); do m; done',
          'case "$x" in a|b) n ;; (c) o ;& *) p ;; esac',
          'q() { r; }; function s { t; }; function u() ( v )',
          '{ w; } > log 2>&1; (x; y)',
          '[[ -n $(z) && $a == "b" ]] && (( $(aa) < 24 )) || ! bb',
          'arr=(one $(cc) three) dd',
        ].join('\n'),
      ),
    ).toEqual([
      '[if]',
      '  a',
      '  b',
      '  c',
      '  d',
      '  e',
      '[while]',
      '  f',
      '  g',
      '[until]',
      '  h',
      '  i',
      '[for]',
      '  k',
      '> j',
      '[for]',
      '  m',
      '> l',
      '[case]',
      '  n',
      '  o',
      '  p',
      '[function q]',
      '  [group]',
      '    r',
      '[function s]',
      '  [group]',
      '    t',
      '[function u]',
      '  [subshell]',
      '    v',
      '[group]',
      '  w',
      '[subshell]',
      '  x',
      '  y',
      '[test]',
      '> z',
      '[arithmetic]',
      '> aa',
      'bb',
      'arr=? dd',
      '> cc',
    ]);
  });

  it('a keyword only in command position; an assignment only before a command', () => {
    expect(outline('echo done if then; A=1 B="x y" cmd C=2')).toEqual([
      'echo done if then',
      'A=1 B=x y cmd C=2',
    ]);
  });

  it.each([
    ["jest 'src", 'unclosed single quote'],
    ['jest "src', 'unclosed double quote'],
    ['echo $(jest', 'unclosed substitution $('],
    ['echo `jest', 'unclosed backquote'],
    ['echo ${X', 'unclosed substitution ${'],
    ['cat <<EOF\nbody', 'unclosed here-document <<EOF'],
    ['a )', 'extra )'],
    ['if a; then b', 'no elif or else or fi'],
    ['for x in a; do b', 'no done'],
    ['case x in a) b', 'no ;; or esac'],
    ['{ a }', 'no }'],
    ['then a', 'unexpected then'],
    ['a && ', 'empty command'],
    ['a > ;', 'no redirection target >'],
    ['echo $((1 + 2)', 'expected ))'],
    ['echo $((1 + 2', 'unclosed (('],
  ])('not parsed is a refusal with a reason: %j', (script, reason) => {
    const parsed = parseShell(script);
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? '' : parsed.reason).toContain(reason);
  });

  it('an empty script and only comments give zero commands, not a refusal', () => {
    expect(parseShell('')).toEqual({ ok: true, commands: [] });
    expect(parseShell('# only a comment\n\n  # more\n')).toEqual({ ok: true, commands: [] });
  });

  it('the line number of a command is in the script text, taking continuations and here-documents into account', () => {
    const parsed = parseShell('a\nb \\\n c\ncat <<E\nx\nE\nd');
    expect(parsed.ok && parsed.commands.map((command) => command.line)).toEqual([1, 2, 4, 7]);
  });
});
