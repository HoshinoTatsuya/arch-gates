import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { listDockerContextFiles } from './list-docker-context-files';

/**
 * Перечисление контекста сборки, на котором стоит гейт «в контекст едут только
 * файлы из индекса git». Его дефект молчаливый: файл, который docker пускает, а
 * разбор нет, не проверяется, и гейт зелёный на утечке.
 *
 * Ожидания ниже — не пересказ документации, а ответы настоящего docker
 * (BuildKit, `COPY . /ctx` + `find`) на ту же форму правил. Самое неочевидное —
 * третий случай: исключение после `**\/dist` возвращает файл из глубины `dist`,
 * хотя `**\/dist` совпадает с его родителем.
 */
describe('перечисление файлов контекста docker', () => {
  let root: string;

  const file = (path: string): void => {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, 'x');
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'docker-context-'));
    for (const path of [
      'package.json',
      'secret.env',
      'src/app.ts',
      'src/nested/app.ts',
      'src/dist/bundle.js',
      'src/dist/lib/tsconfig.json',
      'src/nested/node_modules/dep/index.js',
      'scripts/verify-boot.sh',
      'scripts/run.sh',
      'node_modules/dep/index.js',
      'docs/readme.md',
      'docs/dist/lib/tsconfig.json',
    ]) {
      file(path);
    }
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('запрет по умолчанию, разрешения каталогов и повторные запреты', () => {
    const files = listDockerContextFiles(
      root,
      ['# комментарий', '*', '', '!package.json', '!/src', '!scripts', '**/node_modules', '**/dist'].join(
        '\n',
      ),
    );

    expect(files).toEqual([
      'package.json',
      'scripts/run.sh',
      'scripts/verify-boot.sh',
      'src/app.ts',
      'src/nested/app.ts',
    ]);
  });

  it('выигрывает последнее совпадение: запрет выше разрешения не действует', () => {
    const files = listDockerContextFiles(root, ['*', '**/node_modules', '!src'].join('\n'));

    expect(files).toContain('src/nested/node_modules/dep/index.js');
    expect(files).not.toContain('node_modules/dep/index.js');
  });

  it('исключение после запрета каталога возвращает файл из его глубины', () => {
    const files = listDockerContextFiles(root, ['*', '!src', '**/dist', '!**/tsconfig*.json'].join('\n'));

    expect(files).toContain('src/dist/lib/tsconfig.json');
    expect(files).not.toContain('src/dist/bundle.js');
  });

  it('`?` и `*` не переходят через `/`, `**` — через любое число уровней', () => {
    const files = listDockerContextFiles(
      root,
      ['*', '!scripts/verify-?oot.sh', '!s*/app.ts', '!**/index.js'].join('\n'),
    );

    expect(files).toEqual([
      'node_modules/dep/index.js',
      'scripts/verify-boot.sh',
      'src/app.ts',
      'src/nested/node_modules/dep/index.js',
    ]);
  });

  it('запрет, пропущенный на уже исключённом каталоге, не действует на его глубину', () => {
    // Наивное «последнее совпадение с путём или родителем» исключило бы оба
    // файла: `**/dist` стоит последним и совпадает с их родителем. BuildKit
    // не проверяет `**/dist` на каталоге, который уже исключён `*`, и
    // записывает ему «не совпало» — дальше правило судит только сам путь.
    const files = listDockerContextFiles(root, ['*', '!**/tsconfig*.json', '**/dist'].join('\n'));

    expect(files).toEqual(['docs/dist/lib/tsconfig.json', 'src/dist/lib/tsconfig.json']);
  });

  /**
   * Классы символов — по moby/patternmatcher: `[` и `]` уходят в RE2 как есть,
   * синтаксис проверяет `filepath.Match`. В фикстуре и совпадающие, и
   * несовпадающие имена: снятие разбора (класс как литерал или отказ) краснеет.
   */
  it('класс символов: диапазон, перечисление, отрицание через ^', () => {
    for (const path of ['src/a1.ts', 'src/b2.ts', 'src/c3.ts', 'src/!x.ts', 'src/yx.ts']) {
      file(path);
    }
    expect(listDockerContextFiles(root, ['*', '!src/[ab][0-9].ts'].join('\n'))).toEqual([
      'src/a1.ts',
      'src/b2.ts',
    ]);
    expect(listDockerContextFiles(root, ['*', '!src/[^ab]?.ts'].join('\n'))).toEqual([
      'src/!x.ts',
      'src/c3.ts',
      'src/yx.ts',
    ]);
  });

  it('`[!…]` у docker — не отрицание, а класс с `!`; экран внутри класса — символ', () => {
    for (const path of ['src/!x.ts', 'src/ax.ts', 'src/yx.ts', 'src/]x.ts', 'src/-x.ts']) {
      file(path);
    }
    expect(listDockerContextFiles(root, ['*', '!src/[!a]x.ts'].join('\n'))).toEqual([
      'src/!x.ts',
      'src/ax.ts',
    ]);
    expect(listDockerContextFiles(root, ['*', '!src/[\\]\\-]x.ts'].join('\n'))).toEqual([
      'src/-x.ts',
      'src/]x.ts',
    ]);
  });

  it('отрицание класса совпадает и с `/` — как в RE2, которым судит docker', () => {
    file('src/x.ts');
    expect(listDockerContextFiles(root, ['*', '!src[^a]x.ts'].join('\n'))).toEqual(['src/x.ts']);
  });

  it.each([
    ['пустой класс', '!src/[]x.ts'],
    // `filepath.Match` не пускает `]` и `-` на место символа; RE2 их принял бы.
    ['ведущая `]` в классе', '!src/[]a]x.ts'],
    ['ведущий минус в классе', '!src/[-a]x.ts'],
    ['незакрытый класс', '!src/[ab'],
    ['минус на месте символа', '!src/[a-]x.ts'],
    ['перевёрнутый диапазон', '!src/[z-a]x.ts'],
    ['звёздочка внутри класса', '!src/[*]x.ts'],
    ['класс POSIX', '!src/[[:alpha:]]x.ts'],
    ['буквенный экран в классе', '!src/[\\d]x.ts'],
    ['буквенный экран вне класса', '!src/\\dx.ts'],
  ])('%s — отказ разбора, а не молчаливый литерал', (_case, rule) => {
    expect(() => listDockerContextFiles(root, ['*', rule].join('\n'))).toThrow('.dockerignore');
  });

  /**
   * Корневое `!*.ts` не может вернуть ничего из глубины каталога: `*` не
   * переходит через `/`. Прежняя проверка (по литеральному началу шаблона)
   * уводила обход в `.git` и `node_modules`. Обход там виден по отказу чтения:
   * каталог без прав на чтение роняет перечисление, если в него зашли.
   */
  it('корневое `!*.ts` не уводит обход в исключённые `.git` и `node_modules`', () => {
    file('root.ts');
    file('.git/objects/pack/x.ts');
    file('node_modules/dep/deep/y.ts');
    const locked = [join(root, '.git', 'objects'), join(root, 'node_modules', 'dep', 'deep')];
    for (const dir of locked) {
      chmodSync(dir, 0o000);
    }
    try {
      expect(listDockerContextFiles(root, ['*', '!*.ts', 'node_modules'].join('\n'))).toEqual(['root.ts']);
      // Контроль: исключение, которое МОЖЕТ вернуть файл из глубины, туда идёт.
      expect(() => listDockerContextFiles(root, ['*', '!**/*.ts'].join('\n'))).toThrow(/EACCES|permission/i);
    } finally {
      for (const dir of locked) {
        chmodSync(dir, 0o755);
      }
    }
    expect(listDockerContextFiles(root, ['*', '!**/*.ts'].join('\n'))).toEqual(
      expect.arrayContaining(['.git/objects/pack/x.ts', 'node_modules/dep/deep/y.ts', 'root.ts']),
    );
  });

  it('исключение с уровнями: обход идёт только в каталоги на его пути', () => {
    file('vendor/keep/a.ts');
    file('vendor/other/b.ts');
    const other = join(root, 'vendor', 'other');
    chmodSync(other, 0o000);
    try {
      expect(listDockerContextFiles(root, ['*', '!vendor/k*/a.ts'].join('\n'))).toEqual(['vendor/keep/a.ts']);
    } finally {
      chmodSync(other, 0o755);
    }
  });
});
