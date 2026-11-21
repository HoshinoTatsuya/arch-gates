import { parseShell } from './parse-shell';
import { staticWordText } from './static-word-text';
import type { ShellCommand } from './types/shell-command.type';

/** Простые команды дерева по порядку — как `программа арг…`, вложенные с отступом `>`. */
const outline = (script: string): string[] => {
  const parsed = parseShell(script);
  if (!parsed.ok) {
    return [`ОТКАЗ: ${parsed.reason}`];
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

describe('parseShell: дерево команд скрипта', () => {
  it('списки и конвейеры, кавычки и экраны, продолжение строк, комментарии', () => {
    expect(outline('a "b c" \\\n  d && e # хвост\ng | h; i || j & k |& l')).toEqual([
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

  it('перенаправления не становятся словами; here-документ — данные, кроме подстановок без кавычек', () => {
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
    expect(outline('cat <<A <<B\nтело а\nA\nтело б\nB\nnext')).toEqual(['cat', 'next']);
  });

  it('подстановки разбираются рекурсивно: $(…), обратные кавычки, ${…:-$(…)}, $((…)), <(…)', () => {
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

  it('составные команды: if/elif/else, циклы, case, функции, группы, подоболочки, [[ ]], (( ))', () => {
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

  it('ключевое слово — только на месте команды; присваивание — только перед командой', () => {
    expect(outline('echo done if then; A=1 B="x y" cmd C=2')).toEqual([
      'echo done if then',
      'A=1 B=x y cmd C=2',
    ]);
  });

  it.each([
    ["jest 'src", 'незакрытая одинарная кавычка'],
    ['jest "src', 'незакрытая двойная кавычка'],
    ['echo $(jest', 'незакрытая подстановка $('],
    ['echo `jest', 'незакрытая обратная кавычка'],
    ['echo ${X', 'незакрытая подстановка ${'],
    ['cat <<EOF\nтело', 'незакрытый here-документ <<EOF'],
    ['a )', 'лишняя )'],
    ['if a; then b', 'нет elif или else или fi'],
    ['for x in a; do b', 'нет done'],
    ['case x in a) b', 'нет ;; или esac'],
    ['{ a }', 'нет }'],
    ['then a', 'неожиданное then'],
    ['a && ', 'пустая команда'],
    ['a > ;', 'нет цели перенаправления >'],
    ['echo $((1 + 2)', 'ожидалось ))'],
    ['echo $((1 + 2', 'незакрытое (('],
  ])('не разобрано — отказ с причиной: %j', (script, reason) => {
    const parsed = parseShell(script);
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? '' : parsed.reason).toContain(reason);
  });

  it('пустой скрипт и только комментарии — ноль команд, а не отказ', () => {
    expect(parseShell('')).toEqual({ ok: true, commands: [] });
    expect(parseShell('# только комментарий\n\n  # ещё\n')).toEqual({ ok: true, commands: [] });
  });

  it('номер строки команды — в тексте скрипта, с учётом продолжений и here-документов', () => {
    const parsed = parseShell('a\nb \\\n c\ncat <<E\nx\nE\nd');
    expect(parsed.ok && parsed.commands.map((command) => command.line)).toEqual([1, 2, 4, 7]);
  });
});
