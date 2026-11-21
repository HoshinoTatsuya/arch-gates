import { parseShell } from './parse-shell';
import { programNameOf } from './program-name-of';
import { PROGRAM_WRAPPERS } from './program-wrappers.constant';
import { staticWordText } from './static-word-text';
import type { ProgramCall } from './types/program-call.type';
import type { ProgramCalls } from './types/program-calls.type';
import type { ShellCommand } from './types/shell-command.type';
import type { ShellWord } from './types/shell-word.type';
import type { UnresolvedCall } from './types/unresolved-call.type';

/**
 * Вызовы программ `programs` в скрипте оболочки — по дереву разбора
 * (`parseShell`), а не по словам: имя программы ищется только в ПОЗИЦИИ
 * команды, после присваиваний и обёрток. Прежний поиск по словам засчитывал
 * `jest --outputFile=reports/jest-groups` вызовом `jest-groups`, `rm -rf
 * node_modules/jest` и `pnpm add -D jest` — вызовом jest, и не видел `sh -c
 * 'jest'`, `(jest)`, `$(jest)` и `node node_modules/jest/bin/jest.js`.
 *
 * Что раскрывается:
 *  - вложенные команды: подоболочки, группы, ветки `if`/`case`, циклы, тела
 *    функций, `$(…)`, обратные кавычки, `<(…)`, подстановки в here-документах;
 *  - обёртки PROGRAM_WRAPPERS (`env`, `time`, `nice`, `timeout 10`, `xargs`…);
 *  - менеджеры пакетов: `npx`/`pnpx`/`bunx`, `pnpm|yarn|bun [exec|dlx|x]`,
 *    `npm exec|x`, `yarn run <bin>`; прочие подкоманды (`pnpm add jest`,
 *    `npm run test`) программу не запускают;
 *  - `node`/`nodejs [ключи] <скрипт>` — программа по имени скрипта
 *    (`node_modules/jest/bin/jest.js` → `jest`); `node -e` — не определяется;
 *  - `sh|bash|… -c '<скрипт>'`, `bash <<EOF`, `eval`, `concurrently "…"`,
 *    `npx -c`, `env -S` — скрипт разбирается рекурсивно, окружение наследуется;
 *  - `export ИМЯ=значение` раньше в скрипте — окружение следующих вызовов.
 *
 * Чего не видно — и это отдельный ответ, а не «вызова нет»: программа задана
 * подстановкой (`$J`, `"$@"`), скрипт `sh -c "$X"` или `eval "$X"` —
 * `unresolved`. Скрипт, который не разбирается, — `ok: false`.
 */
export function findProgramCalls(script: string, programs: readonly string[]): ProgramCalls {
  const wanted = new Set(programs);
  const calls: ProgramCall[] = [];
  const unresolved: UnresolvedCall[] = [];
  const SHELLS = new Set(['sh', 'bash', 'dash', 'zsh', 'ksh', 'ash', 'mksh']);
  const NODES = new Set(['node', 'nodejs']);
  const NODE_VALUED = new Set([
    '-r',
    '--require',
    '--import',
    '--loader',
    '--experimental-loader',
    '-C',
    '--conditions',
    '--input-type',
    '--title',
    '--env-file',
    '--watch-path',
    '--inspect-port',
  ]);
  const NODE_EVAL = new Set(['-e', '--eval', '-p', '--print']);
  const RUNNERS = new Set(['npx', 'pnpx', 'bunx']);
  const MANAGERS = new Set(['pnpm', 'yarn', 'npm', 'bun']);
  const MANAGER_VALUED = new Set([
    '-C',
    '--dir',
    '--filter',
    '-F',
    '--cwd',
    '--prefix',
    '-w',
    '--workspace',
    '-p',
    '--package',
    '--reporter',
    '--loglevel',
  ]);
  const MANAGER_EXEC = new Set(['exec', 'dlx', 'x']);
  const CONCURRENTLY_VALUED = new Set([
    '-n',
    '--names',
    '-c',
    '--prefix-colors',
    '-p',
    '--prefix',
    '-s',
    '--success',
    '-m',
    '--max-processes',
    '--restart-tries',
    '--restart-after',
    '--kill-signal',
    '-t',
    '--timestamp-format',
    '-l',
    '--prefix-length',
    '--name-separator',
  ]);
  const textOf = (words: readonly ShellWord[]): string => words.map((word) => word.raw).join(' ');

  const visit = (
    commands: readonly ShellCommand[],
    exported: Record<string, ShellWord>,
    via: readonly string[],
  ): void => {
    for (const command of commands) {
      if (command.kind === 'compound') {
        command.words.forEach(visitWord);
        visit(command.nested, exported, via);
        visit(command.body, exported, via);
      } else {
        for (const assignment of command.assignments) {
          visitWord(assignment.value);
        }
        command.words.forEach(visitWord);
        resolve(command, exported, via);
      }
      for (const redirect of command.redirects) {
        visitWord(redirect.target);
        visit(redirect.heredoc?.nested ?? [], exported, via);
      }
    }

    function visitWord(word: ShellWord): void {
      for (const part of word.parts) {
        if (part.kind === 'command') {
          visit(part.body, exported, [...via, '$(…)']);
        } else if (part.kind !== 'literal') {
          visit(part.nested, exported, [...via, '$(…)']);
        }
      }
    }
  };

  /** Вложенный скрипт из текста аргумента: разбирается и обходится с тем же окружением. */
  const visitScript = (
    text: string,
    line: number,
    exported: Record<string, ShellWord>,
    via: readonly string[],
  ): void => {
    const parsed = parseShell(text);
    if (!parsed.ok) {
      unresolved.push({ reason: `вложенный скрипт не разобран: ${parsed.reason}`, line, text });
      return;
    }
    visit(parsed.commands, exported, via);
  };

  const resolve = (
    command: Extract<ShellCommand, { kind: 'simple' }>,
    exported: Record<string, ShellWord>,
    outerVia: readonly string[],
  ): void => {
    const env: Record<string, ShellWord> = { ...exported };
    for (const assignment of command.assignments) {
      env[assignment.name] = assignment.value;
    }
    const words = command.words;
    const via = [...outerVia];
    const line = command.line;
    let appendedArgs = false;
    let index = 0;
    const giveUp = (reason: string): void => {
      unresolved.push({ reason, line, text: textOf(words) });
    };
    /** Текст слова, известный без исполнения; иначе отказ «не определено». */
    const scriptOf = (word: ShellWord | undefined, what: string): string | null => {
      if (word === undefined) {
        giveUp(`${what}: нет скрипта`);
        return null;
      }
      const text = staticWordText(word);
      if (text === null) {
        giveUp(`${what}: скрипт задан подстановкой ${word.raw}`);
      }
      return text;
    };
    const skipFlags = (valued: ReadonlySet<string> | readonly string[]): void => {
      const takesValue = (flag: string): boolean =>
        Array.isArray(valued) ? valued.includes(flag) : (valued as ReadonlySet<string>).has(flag);
      while (index < words.length) {
        const text = staticWordText(words[index] as ShellWord);
        if (text === null || !text.startsWith('-') || text === '-') {
          return;
        }
        index += 1;
        if (text === '--') {
          return;
        }
        if (!text.includes('=') && takesValue(text)) {
          index += 1;
        }
      }
    };

    if (words.length === 0) {
      // Только присваивания: `export` без команды — нет, это `A=1` для оболочки.
      return;
    }
    for (;;) {
      const word = words[index];
      if (word === undefined) {
        return;
      }
      const name = programNameOf(word);
      if (name === null) {
        giveUp(`программа задана подстановкой ${word.raw}`);
        return;
      }
      if (wanted.has(name)) {
        calls.push({
          program: name,
          env,
          args: words.slice(index + 1),
          via,
          appendedArgs,
          line,
          text: textOf(words),
        });
        return;
      }
      if (name === 'export' || name === 'declare' || name === 'typeset') {
        for (const argument of words.slice(index + 1)) {
          const text = staticWordText(argument);
          const assignment = text === null ? null : /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(text);
          if (assignment !== null && assignment[1] !== undefined && text !== null) {
            exported[assignment[1]] = {
              parts: [{ kind: 'literal', text: text.slice(assignment[0].length), quoted: true }],
              raw: text.slice(assignment[0].length),
            };
          }
        }
        return;
      }
      if (
        name === 'command' &&
        /^-[vV]$/.test(staticWordText(words[index + 1] ?? { parts: [], raw: '' }) ?? '')
      ) {
        return;
      }
      const wrapper = PROGRAM_WRAPPERS[name];
      if (wrapper !== undefined) {
        via.push(name);
        index += 1;
        appendedArgs ||= wrapper.appendsArgs === true;
        while (index < words.length) {
          const text = staticWordText(words[index] as ShellWord);
          if (text === null || !text.startsWith('-') || text === '-') {
            break;
          }
          index += 1;
          if (text === '--') {
            break;
          }
          const flag = text.includes('=') ? text.slice(0, text.indexOf('=')) : text;
          if (wrapper.scriptFlags?.includes(flag)) {
            const script = text.includes('=')
              ? text.slice(text.indexOf('=') + 1)
              : scriptOf(words[index], `${name} ${flag}`);
            if (script !== null) {
              visitScript(script, line, env, [...via]);
            }
            return;
          }
          if (!text.includes('=') && wrapper.valued.includes(text)) {
            index += 1;
          }
        }
        while (wrapper.assignments === true && index < words.length) {
          const text = staticWordText(words[index] as ShellWord);
          const assignment = text === null ? null : /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(text);
          if (assignment === null || assignment[1] === undefined || text === null) {
            break;
          }
          env[assignment[1]] = {
            parts: [{ kind: 'literal', text: text.slice(assignment[0].length), quoted: true }],
            raw: text.slice(assignment[0].length),
          };
          index += 1;
        }
        index += wrapper.operands ?? 0;
        if (wrapper.joinsScript === true) {
          const rest = words.slice(index).map((item) => staticWordText(item));
          if (rest.some((item) => item === null)) {
            giveUp(`${name}: команда задана подстановкой`);
            return;
          }
          visitScript(rest.join(' '), line, env, [...via]);
          return;
        }
        continue;
      }
      if (RUNNERS.has(name)) {
        via.push(name);
        index += 1;
        while (index < words.length) {
          const text = staticWordText(words[index] as ShellWord);
          if (text === null || !text.startsWith('-')) {
            break;
          }
          index += 1;
          if (text === '--') {
            break;
          }
          if (text === '-c' || text === '--call') {
            const script = scriptOf(words[index], `${name} ${text}`);
            if (script !== null) {
              visitScript(script, line, env, [...via]);
            }
            return;
          }
          if (['-p', '--package'].includes(text)) {
            index += 1;
          }
        }
        continue;
      }
      if (MANAGERS.has(name)) {
        index += 1;
        skipFlags(MANAGER_VALUED);
        const sub = staticWordText(words[index] ?? { parts: [], raw: '' });
        if (sub === null) {
          giveUp(`${name}: подкоманда задана подстановкой`);
          return;
        }
        if (MANAGER_EXEC.has(sub) || ((name === 'yarn' || name === 'bun') && sub === 'run')) {
          via.push(`${name} ${sub}`);
          index += 1;
          if (name === 'pnpm' || name === 'npm') {
            while (index < words.length) {
              const text = staticWordText(words[index] as ShellWord);
              if (text === null || !text.startsWith('-')) {
                break;
              }
              index += 1;
              if (text === '--') {
                break;
              }
              if (['-c', '--call', '--shell-mode'].includes(text)) {
                const rest = text === '--shell-mode' ? words.slice(index) : words.slice(index, index + 1);
                const parts = rest.map((item) => staticWordText(item));
                if (parts.some((item) => item === null) || parts.length === 0) {
                  giveUp(`${name} ${sub} ${text}: скрипт задан подстановкой`);
                  return;
                }
                visitScript(parts.join(' '), line, env, [...via]);
                return;
              }
              if (MANAGER_VALUED.has(text)) {
                index += 1;
              }
            }
          }
          continue;
        }
        // `pnpm jest`, `yarn jest`, `bun jest` запускают бинарь пакета; прочие
        // подкоманды (`add`, `install`, `run test`) — свои действия менеджера.
        if (name !== 'npm' && wanted.has(sub)) {
          via.push(name);
          continue;
        }
        return;
      }
      if (NODES.has(name)) {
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
          const flag = text.includes('=') ? text.slice(0, text.indexOf('=')) : text;
          if (NODE_EVAL.has(flag)) {
            // Программа — код на JS в аргументе, а не скрипт: имени нет.
            return;
          }
          if (!text.includes('=') && NODE_VALUED.has(text)) {
            index += 1;
          }
        }
        if (index >= words.length) {
          return;
        }
        via.push(name);
        const scriptName = programNameOf(words[index] as ShellWord);
        if (scriptName === null) {
          giveUp(`${name}: скрипт задан подстановкой ${(words[index] as ShellWord).raw}`);
          return;
        }
        if (!wanted.has(scriptName)) {
          return;
        }
        continue;
      }
      if (SHELLS.has(name)) {
        index += 1;
        let script: ShellWord | undefined;
        let hasScript = false;
        while (index < words.length) {
          const text = staticWordText(words[index] as ShellWord);
          if (text === null || !/^[-+]/.test(text)) {
            break;
          }
          index += 1;
          if (text === '--') {
            break;
          }
          if (/^-[A-Za-z]*c[A-Za-z]*$/.test(text)) {
            hasScript = true;
            script = words[index];
            break;
          }
          if (text === '-o' || text === '+o' || text === '-O' || text === '+O') {
            index += 1;
          }
        }
        if (hasScript) {
          const text = scriptOf(script, `${name} -c`);
          if (text !== null) {
            visitScript(text, line, env, [...via, `${name} -c`]);
          }
          return;
        }
        if (index >= words.length) {
          // Скрипт со стандартного ввода: here-документ или here-строка.
          for (const redirect of command.redirects) {
            if (redirect.heredoc !== undefined) {
              if (redirect.heredoc.quoted || redirect.heredoc.nested.length === 0) {
                visitScript(redirect.heredoc.body, line, env, [...via, `${name} <<`]);
              } else {
                giveUp(`${name} <<: скрипт содержит подстановки`);
              }
            } else if (redirect.operator === '<<<') {
              const text = scriptOf(redirect.target, `${name} <<<`);
              if (text !== null) {
                visitScript(text, line, env, [...via, `${name} <<<`]);
              }
            }
          }
        }
        // `bash scripts/x.sh` исполняет файл: он судится, если назван хуком.
        return;
      }
      if (name === 'eval') {
        const rest = words.slice(index + 1).map((item) => staticWordText(item));
        if (rest.some((item) => item === null)) {
          giveUp('eval: скрипт задан подстановкой');
          return;
        }
        visitScript(rest.join(' '), line, env, [...via, 'eval']);
        return;
      }
      if (name === 'concurrently') {
        index += 1;
        while (index < words.length) {
          const text = staticWordText(words[index] as ShellWord);
          if (text === null) {
            giveUp(`concurrently: команда задана подстановкой ${(words[index] as ShellWord).raw}`);
          } else if (text.startsWith('-')) {
            if (!text.includes('=') && CONCURRENTLY_VALUED.has(text)) {
              index += 1;
            }
          } else {
            visitScript(text, line, env, [...via, 'concurrently']);
          }
          index += 1;
        }
        return;
      }
      return;
    }
  };

  const parsed = parseShell(script);
  if (!parsed.ok) {
    return parsed;
  }
  visit(parsed.commands, {}, []);
  return { ok: true, calls, unresolved };
}
