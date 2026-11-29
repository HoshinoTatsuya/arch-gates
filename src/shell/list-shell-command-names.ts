import { parseShell } from './parse-shell';
import { PROGRAM_WRAPPERS } from './program-wrappers.constant';
import { staticWordText } from './static-word-text';
import type { ShellCommand } from './types/shell-command.type';
import type { ShellWord } from './types/shell-word.type';

/**
 * The names of the commands the shell executes while running `script` — on THIS machine, in
 * order of appearance, with repeats; a path to a command is reduced to the name
 * (`/usr/local/bin/node` → `node`). For the Node floor gate: "does the CI job
 * run node, npm, pnpm…".
 *
 * The parsing is the same tree as in the "tests in groups" rule (`parseShell`): one
 * shell parser per package. Before 0.10 there was a word-based parser of its own here, next to
 * a similar one for the groups rule — two answers for one script.
 *
 *  - commands of lists, pipelines, subshells, groups, branches and loops, function
 *    bodies; substitutions (`$(…)`, backquotes) come before the command
 *    in which they stand; the headers of `for`/`case` are data;
 *  - the first word of a simple command is its name; before it, assignments and
 *    PROGRAM_WRAPPERS wrappers with their flags are skipped (`sudo`, `env`,
 *    `time -p`, `timeout 60`, `gosu user`…); `env -S '<command>'` is a command;
 *  - `command -v|-V X` only looks X up: the name is `command`;
 *  - `sh|bash|… -c '<script>'` and `eval <script>` execute the script right here —
 *    it is parsed recursively; the arguments of any other command (`docker`,
 *    `ssh`) are not;
 *  - the bodies of here-documents are data (substitutions in an unquoted body are commands);
 *  - a substitution as the name (`$(which node) x`) gives `\u0000`: an unknown command, not a skip.
 *
 * A script that is not parsed is a refusal (throws): "could not parse" and
 * "node is not run" are different answers.
 *
 * What is not visible: commands that another program runs from its
 * arguments (`find -exec node`, `make`), and calls of functions by name.
 */
export function listShellCommandNames(script: string): string[] {
  const parsed = parseShell(script);
  if (!parsed.ok) {
    throw new Error(`${parsed.reason} — script not parsed: "${script}"`);
  }
  const SHELLS = new Set(['sh', 'bash', 'dash', 'ash', 'ksh', 'zsh', 'mksh']);
  const names: string[] = [];
  const nameOf = (word: ShellWord): string => {
    const text = staticWordText(word);
    return text === null ? '\u0000' : text.slice(text.lastIndexOf('/') + 1);
  };
  const visitWord = (word: ShellWord): void => {
    for (const part of word.parts) {
      if (part.kind === 'command') {
        visit(part.body);
      } else if (part.kind !== 'literal') {
        visit(part.nested);
      }
    }
  };
  const simple = (words: readonly ShellWord[]): void => {
    const textAt = (at: number): string => {
      const word = words[at];
      return word === undefined ? '' : (staticWordText(word) ?? '\u0000');
    };
    let index = 0;
    for (;;) {
      const word = words[index];
      if (word === undefined) {
        return;
      }
      const name = nameOf(word);
      if (name === 'command' && /^-[vV]$/.test(textAt(index + 1))) {
        names.push('command');
        return;
      }
      const wrapper = PROGRAM_WRAPPERS[name];
      if (wrapper === undefined || wrapper.joinsScript === true) {
        names.push(name);
        break;
      }
      index += 1;
      while (index < words.length) {
        const text = staticWordText(words[index] as ShellWord);
        if (text === null || !text.startsWith('-') || text === '-') {
          break;
        }
        index += 1;
        if (text === '--') {
          break;
        }
        if (wrapper.scriptFlags?.includes(text)) {
          names.push(...listShellCommandNames(textAt(index)));
          return;
        }
        if (!text.includes('=') && wrapper.valued.includes(text)) {
          index += 1;
        }
      }
      while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(textAt(index))) {
        index += 1;
      }
      index += wrapper.operands ?? 0;
    }
    const name = names[names.length - 1] ?? '';
    if (SHELLS.has(name)) {
      const flag = words.findIndex(
        (part, position) => position > index && /^-[A-Za-z]*c[A-Za-z]*$/.test(staticWordText(part) ?? ''),
      );
      const payload = flag === -1 ? undefined : words[flag + 1];
      if (payload !== undefined) {
        names.push(...listShellCommandNames(staticWordText(payload) ?? ''));
      }
    } else if (name === 'eval') {
      names.push(
        ...listShellCommandNames(
          words
            .slice(index + 1)
            .map((part) => staticWordText(part) ?? '')
            .join(' '),
        ),
      );
    }
  };
  const visit = (commands: readonly ShellCommand[]): void => {
    for (const command of commands) {
      if (command.kind === 'compound') {
        command.words.forEach(visitWord);
        visit(command.nested);
        visit(command.body);
      } else {
        for (const assignment of command.assignments) {
          visitWord(assignment.value);
        }
        command.words.forEach(visitWord);
        simple(command.words);
      }
      for (const redirect of command.redirects) {
        visitWord(redirect.target);
        visit(redirect.heredoc?.nested ?? []);
      }
    }
  };
  visit(parsed.commands);
  return names;
}
