import { type Dirent, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';

/**
 * Файлы рабочего дерева, которые `.dockerignore` пускает в контекст сборки.
 * Пути — относительно `root`, через `/`.
 *
 * Зачем ФАЙЛЫ, а не правила. Гейт спрашивал git про каждое разрешение
 * `!каталог` целиком: «в каталоге отслеживается хоть что-то». Файл ключа,
 * положенный в `scripts/` и игнорируемый git'ом, уезжал бы в контекст и в слой
 * builder'а при зелёном гейте. Доказывает только
 * перечисление того, что реально попадёт в контекст.
 *
 * Семантика — та же, что у docker (moby/patternmatcher, по нему фильтрует
 * контекст BuildKit):
 *  - пустые строки и `#`-комментарии пропускаются, `!` — исключение
 *    (возврат в контекст), ведущий `/` и `./` снимаются;
 *  - `*` — любые символы кроме `/`, `?` — один такой символ, `**` — любое число
 *    уровней (включая ноль), `\` экранирует следующий символ, `[...]` — класс
 *    символов (диапазоны, `[^...]`; разбор у `compileClass`);
 *  - правило срабатывает на пути или (через результат родителя) на его
 *    каталогах, выигрывает последнее сработавшее — с оговоркой, разобранной у
 *    `matchUsingParent`.
 * Совпадение с настоящим docker сверено сборкой, печатающей содержимое
 * контекста (`COPY . /ctx` + `find`), на этом репозитории с подброшенными
 * неотслеживаемыми файлами и на изменённом `.dockerignore` с исключениями
 * через `**`: списки совпали построчно.
 *
 * Исключённый каталог не обходится, если ни одно исключение не может вернуть
 * что-то из его глубины (`mayReturnFrom`, по уровням шаблона). Иначе обход ушёл
 * бы в `node_modules` и `.git` на сотни тысяч записей.
 *
 * Символические ссылки не раскрываются: docker кладёт в контекст саму ссылку.
 */
export function listDockerContextFiles(root: string, dockerignore: string): string[] {
  type Compiled = {
    regex: RegExp;
    /** Класс символов может совпасть с `/`: правило не раскладывается по уровням пути. */
    crossesSlash: boolean;
  };
  type Rule = Compiled & {
    exception: boolean;
    /** Уровни шаблона (через `/`) — `null`, если шаблон по уровням не раскладывается. */
    segments: Compiled[] | null;
    /** Номер первого уровня с `**` (дальше — любая глубина) или -1. */
    globstarAt: number;
  };

  const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
  const fail = (pattern: string, why: string): never => {
    throw new Error(`.dockerignore: ${why}: ${pattern}`);
  };

  /**
   * Класс символов `[...]` с позиции `start` (на `[`) — как его понимает docker.
   *
   * moby/patternmatcher переносит `[` и `]` в регулярное выражение Go (RE2)
   * КАК ЕСТЬ, а синтаксис заранее проверяет `filepath.Match(шаблон, ".")`
   * (ошибка — отказ сборки). Отсюда семантика:
   *  - `[^…]` — отрицание; `[!…]` — НЕ отрицание, а класс из `!` и прочего
   *    (`filepath.Match` и RE2 знают только `^`, в отличие от gitignore);
   *  - диапазоны `a-z`; `\x` — символ `x`;
   *  - класс НЕ исключает `/`: `[^a]` совпадает и с разделителем (RE2 так же).
   * Что `filepath.Match` отвергает (пустой класс, `-` или `]` на месте символа,
   * незакрытый класс) — отказ, как у docker. Формы, где RE2 толкует класс не
   * как `filepath.Match` (`*` и `?` внутри — moby переписывает их в `[^/]*`
   * посреди класса; `[:alpha:]`; `\d`, `\w` и прочие буквенные экраны;
   * перевёрнутый диапазон — ошибка компиляции RE2), — отказ разбора: «не смог
   * разобрать» не должно стать «совпало как литерал».
   */
  const compileClass = (pattern: string, start: number): { source: string; end: number; slash: boolean } => {
    let index = start + 1;
    const negated = pattern[index] === '^';
    if (negated) {
      index += 1;
    }
    const ranges: [number, number][] = [];
    const readChar = (): number => {
      let char = pattern[index];
      if (char === undefined || char === '-' || char === ']') {
        return fail(pattern, 'класс символов не по синтаксису docker (filepath.Match)');
      }
      if (char === '\\') {
        index += 1;
        char = pattern[index];
        if (char === undefined) {
          return fail(pattern, 'класс символов не закрыт');
        }
        if (/[A-Za-z0-9]/.test(char)) {
          return fail(
            pattern,
            `экран \\${char} в классе docker толкует как класс RE2 — не поддержан разбором`,
          );
        }
      } else if (char === '*' || char === '?') {
        return fail(
          pattern,
          `«${char}» внутри класса moby переписывает в подстановку — не поддержан разбором`,
        );
      } else if (char === '[' && /[:.=]/.test(pattern[index + 1] ?? '')) {
        return fail(pattern, 'класс POSIX внутри класса символов не поддержан разбором');
      }
      const code = char.charCodeAt(0);
      if (code >= 0xd800 && code <= 0xdfff) {
        return fail(pattern, 'символ вне BMP в классе символов не поддержан разбором');
      }
      index += 1;
      if (pattern[index] === undefined) {
        return fail(pattern, 'класс символов не закрыт');
      }
      return code;
    };
    while (!(pattern[index] === ']' && ranges.length > 0)) {
      const low = readChar();
      let high = low;
      if (pattern[index] === '-') {
        index += 1;
        high = readChar();
      }
      if (high < low) {
        fail(pattern, 'диапазон класса символов перевёрнут (RE2 не компилирует)');
      }
      ranges.push([low, high]);
    }
    const slashInside = ranges.some(([low, high]) => low <= 0x2f && 0x2f <= high);
    const body = ranges
      .map(([low, high]) =>
        low === high
          ? escapeRegex(String.fromCharCode(low))
          : `${escapeRegex(String.fromCharCode(low))}-${escapeRegex(String.fromCharCode(high))}`,
      )
      .join('');

    return { source: `[${negated ? '^' : ''}${body}]`, end: index, slash: negated !== slashInside };
  };

  const compile = (pattern: string): Compiled => {
    let source = '^';
    let crossesSlash = false;
    for (let index = 0; index < pattern.length; index += 1) {
      const char = pattern[index] ?? '';
      if (char === '*') {
        if (pattern[index + 1] === '*') {
          index += 1;
          if (pattern[index + 1] === '/') {
            index += 1;
          }
          source += index + 1 >= pattern.length ? '.*' : '(.*/)?';
        } else {
          source += '[^/]*';
        }
      } else if (char === '?') {
        source += '[^/]';
      } else if (char === '\\') {
        index += 1;
        const escaped = pattern[index];
        if (escaped === undefined) {
          return fail(pattern, '«\\» в конце шаблона (filepath.Match отвергает)');
        }
        if (/[A-Za-z0-9]/.test(escaped)) {
          // moby кладёт `\x` в RE2 как есть: `\d` там — цифра, `\e` — ошибка.
          return fail(pattern, `экран \\${escaped} docker толкует как класс RE2 — не поддержан разбором`);
        }
        crossesSlash ||= escaped === '/';
        source += escapeRegex(escaped);
      } else if (char === '[') {
        const compiled = compileClass(pattern, index);
        source += compiled.source;
        crossesSlash ||= compiled.slash;
        index = compiled.end;
      } else {
        source += escapeRegex(char);
      }
    }

    return { regex: new RegExp(`${source}$`), crossesSlash };
  };

  const rules: Rule[] = dockerignore
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => {
      const exception = line.startsWith('!');
      const raw = (exception ? line.slice(1) : line).trim();
      const cleaned = posix.normalize(raw).replace(/^\/+/, '').replace(/\/+$/, '');

      const pattern = cleaned === '.' ? '' : cleaned;
      const compiled = compile(pattern);
      const parts = pattern.split('/');

      return {
        exception,
        ...compiled,
        segments: compiled.crossesSlash ? null : parts.map(compile),
        globstarAt: parts.findIndex((part) => part.includes('**')),
      };
    });

  /**
   * Исключён ли путь — алгоритмом `MatchesUsingParentResults` из
   * moby/patternmatcher, которым BuildKit фильтрует контекст при обходе.
   *
   * Он НЕ равен «последнее правило, совпавшее с путём или родителем»: правило,
   * пропущенное на родителе (обычное правило не проверяется, пока путь уже
   * исключён; исключение — пока путь не исключён), записывается родителю как
   * «не совпало», и на потомках проверяется только против САМОГО пути. Так
   * `!**\/tsconfig*.json` после `**\/dist` возвращает `dist/lib/tsconfig.json`,
   * хотя `**\/dist` совпадает с его родителем. Разница поймана сверкой с
   * настоящим docker, а не чтением документации.
   *
   * `parent` — результаты по правилам для родительского каталога; `null` у
   * записей корня (родителя нет, и проверять родительские пути не у кого).
   */
  const matchUsingParent = (
    path: string,
    parent: boolean[] | null,
  ): { excluded: boolean; results: boolean[] } => {
    let excluded = false;
    const results = rules.map(() => false);
    rules.forEach((rule, index) => {
      let match = parent?.[index] ?? false;
      if (!match) {
        if (rule.exception !== excluded) {
          return;
        }
        match = rule.regex.test(path);
      }
      results[index] = match;
      if (match) {
        excluded = !rule.exception;
      }
    });

    return { excluded, results };
  };

  /**
   * Может ли какое-нибудь исключение вернуть что-то из глубины исключённого
   * каталога `dir`: совпасть с путём СТРОГО глубже него. Результаты правил на
   * самом `dir` его потомки наследуют (`matchUsingParent`), поэтому отличиться
   * от `dir` потомок может только правилом, которое проверяется на нём заново.
   *
   * Судится по уровням шаблона: уровень без `**` совпадает ровно с одним уровнем
   * пути, значит `!*.ts` (один уровень) из `.git` и `node_modules` ничего не
   * вернёт, и обход туда не идёт. Прежняя проверка по литеральному началу
   * шаблона (до первой подстановки) у `!*.ts` начала не находила и уводила
   * обход в `.git` и `node_modules` целиком. Уровень с `**` и шаблон, класс
   * которого может совпасть с `/`, — консервативно «может»: лишний обход не
   * меняет ответа по файлам, а пропущенный каталог спрятал бы файл контекста.
   */
  const mayReturnFrom = (dir: string): boolean => {
    const levels = dir.split('/');
    return rules.some((rule) => {
      if (!rule.exception) {
        return false;
      }
      if (rule.segments === null) {
        return true;
      }
      for (const [depth, level] of levels.entries()) {
        if (rule.globstarAt !== -1 && depth >= rule.globstarAt) {
          return true;
        }
        const segment = rule.segments[depth];
        if (segment === undefined || !segment.regex.test(level)) {
          return false;
        }
      }
      return rule.segments.length > levels.length;
    });
  };

  const files: string[] = [];
  const walk = (relativeDir: string, parent: boolean[] | null): void => {
    const entries: Dirent[] = readdirSync(join(root, relativeDir), {
      withFileTypes: true,
    });
    for (const entry of entries) {
      const path = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`;
      const { excluded, results } = matchUsingParent(path, parent);
      if (entry.isDirectory()) {
        if (!excluded || mayReturnFrom(path)) {
          walk(path, results);
        }
        continue;
      }
      if (!excluded) {
        files.push(path);
      }
    }
  };
  walk('', null);

  return files.sort();
}
