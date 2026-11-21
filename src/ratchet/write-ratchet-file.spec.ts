import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';
import { tsSourcePreamble } from '../testing/ts-source-preamble';
import { writeFakeCmdExe } from '../testing/write-fake-cmd-exe';
import { writeRatchetFile } from './write-ratchet-file';

/**
 * Форматтер храповика — бинарь проекта. Вместо настоящих biome и prettier в
 * `node_modules/.bin` лежат скрипты, которые печатают имя, под которым их
 * запустили, и свои аргументы, а затем вход: так видно, КАКОЙ бинарь позван и
 * с чем. Windows изображается подменой `process.platform` (выбор `.cmd` и
 * строки запуска зависят только от неё) и поддельным `cmd.exe` в `comspec`:
 * он разбирает строку моделью cmd.exe + MSVCRT и запускает обёртку с
 * разобранным argv, — `.cmd` здесь тот же скрипт POSIX.
 */
describe('writeRatchetFile: форматтер проекта', () => {
  const fake = '#!/bin/sh\nprintf \'// %s %s\\n\' "$(basename "$0")" "$*"\ncat\n';
  const project = fixtureProject({
    'node_modules/.bin/biome': fake,
    'node_modules/.bin/prettier': fake,
    'node_modules/.bin/biome.cmd': fake,
    'node_modules/.bin/prettier.cmd': fake,
    'only-posix/node_modules/.bin/biome': fake,
    'failing/node_modules/.bin/biome': '#!/bin/sh\necho сломан >&2\nexit 3\n',
    'failing/allowlists/.keep': '',
    'allowlists/.keep': '',
    'only-posix/allowlists/.keep': '',
  });
  for (const name of ['biome', 'prettier', 'biome.cmd', 'prettier.cmd']) {
    chmodSync(join(project.root, 'node_modules', '.bin', name), 0o755);
  }
  chmodSync(join(project.root, 'only-posix', 'node_modules', '.bin', 'biome'), 0o755);
  chmodSync(join(project.root, 'failing', 'node_modules', '.bin', 'biome'), 0o755);
  const fakeCmd = writeFakeCmdExe(project.root);
  afterAll(() => project.cleanup());

  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const asWindows = (run: () => void): void => {
    const comspec = process.env.comspec;
    Object.defineProperty(process, 'platform', { value: 'win32' });
    process.env.comspec = fakeCmd.path;
    try {
      run();
    } finally {
      if (platform !== undefined) {
        Object.defineProperty(process, 'platform', platform);
      }
      if (comspec === undefined) {
        delete process.env.comspec;
      } else {
        process.env.comspec = comspec;
      }
    }
  };
  const written = (root: string, path: string): string => readFileSync(join(root, path), 'utf8');

  it('biome по умолчанию: format --stdin-file-path', () => {
    writeRatchetFile({ root: project.root }, 'allowlists/a.json', { a: 1 });
    expect(written(project.root, 'allowlists/a.json')).toBe(
      '// biome format --stdin-file-path=allowlists/a.json\n{\n  "a": 1\n}\n',
    );
  });

  it('prettier: бинарь проекта с --stdin-filepath', () => {
    writeRatchetFile({ root: project.root, ratchetFormatter: 'prettier' }, 'allowlists/b.json', { b: 2 });
    expect(written(project.root, 'allowlists/b.json')).toBe(
      '// prettier --stdin-filepath=allowlists/b.json\n{\n  "b": 2\n}\n',
    );
  });

  it('Windows: обёртки .cmd — и у biome, и у prettier', () => {
    asWindows(() => {
      writeRatchetFile({ root: project.root }, 'allowlists/c.json', { c: 3 });
      writeRatchetFile({ root: project.root, ratchetFormatter: 'prettier' }, 'allowlists/d.json', { d: 4 });
    });
    expect(written(project.root, 'allowlists/c.json')).toBe(
      '// biome.cmd format --stdin-file-path=allowlists/c.json\n{\n  "c": 3\n}\n',
    );
    expect(written(project.root, 'allowlists/d.json')).toBe(
      '// prettier.cmd --stdin-filepath=allowlists/d.json\n{\n  "d": 4\n}\n',
    );
  });

  it('Windows без .cmd — «не найден», а не запуск файла без расширения', () => {
    const root = join(project.root, 'only-posix');
    expect(() => asWindows(() => writeRatchetFile({ root }, 'allowlists/e.json', {}))).toThrow(/biome\.cmd/);
    // Контроль: вне Windows тот же проект форматируется.
    writeRatchetFile({ root }, 'allowlists/e.json', {});
    expect(written(root, 'allowlists/e.json')).toContain('// biome format');
  });

  it('Windows: %, ^, !, &, пробелы и кавычка в пути доходят до форматтера буквально (до 0.12.1 — отказ)', () => {
    const path = 'allowlists/a b&c %PATH% ^!(x) "q".json';
    asWindows(() => writeRatchetFile({ root: project.root }, path, { g: 7 }));
    expect(fakeCmd.calls().at(-1)).toEqual({
      program: join(project.root, 'node_modules', '.bin', 'biome.cmd'),
      argv: ['format', `--stdin-file-path=${path}`],
    });
    expect(written(project.root, path)).toBe(
      `// biome.cmd format --stdin-file-path=${path}\n{\n  "g": 7\n}\n`,
    );
  });

  it('Windows: перевод строки в пути — отказ до запуска форматтера', () => {
    const before = fakeCmd.calls().length;
    expect(() =>
      asWindows(() => writeRatchetFile({ root: project.root }, 'allowlists/a\nb.json', {})),
    ).toThrow(/перевод/);
    expect(fakeCmd.calls()).toHaveLength(before);
  });

  /**
   * DEP0190 Node печатает ОДИН раз на процесс, а процесс jest общий для многих
   * спек, — поэтому запуск в отдельном процессе node, где `process.platform`
   * подменён целиком (и для самого Node): при `shell: true` Node собрал бы
   * строку сам и отдал бы её тому же поддельному cmd.exe.
   */
  const runAsWindowsProcess = (
    root: string,
    path: string,
  ): { readonly status: number | null; readonly warnings: string[]; readonly error: string | null } => {
    const script = `${tsSourcePreamble()}
const { writeRatchetFile } = require(${JSON.stringify(join(__dirname, 'write-ratchet-file.ts'))});
const warnings = [];
process.on('warning', (warning) => warnings.push(warning.code || warning.name));
Object.defineProperty(process, 'platform', { value: 'win32' });
process.env.comspec = ${JSON.stringify(fakeCmd.path)};
let error = null;
try {
  writeRatchetFile({ root: ${JSON.stringify(root)} }, ${JSON.stringify(path)}, { h: 8 });
} catch (caught) {
  error = String(caught.message);
}
setImmediate(() => process.stdout.write(JSON.stringify({ warnings, error })));
`;
    const run = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 30_000 });
    const parsed = JSON.parse(run.stdout || '{"warnings":[],"error":"нет вывода"}') as {
      warnings: string[];
      error: string | null;
    };
    return { status: run.status, ...parsed };
  };

  it('Windows (отдельный процесс): ни одного предупреждения Node, в т. ч. DEP0190, — аргументы доходят', () => {
    const path = 'allowlists/with space.json';
    expect(runAsWindowsProcess(project.root, path)).toEqual({ status: 0, warnings: [], error: null });
    expect(fakeCmd.calls().at(-1)?.argv).toEqual(['format', `--stdin-file-path=${path}`]);
    expect(written(project.root, path)).toBe(
      `// biome.cmd format --stdin-file-path=${path}\n{\n  "h": 8\n}\n`,
    );
  });

  it('Windows (отдельный процесс): корень проекта с %, ^, &, ! и пробелом — без предупреждений, путь буквально', () => {
    const root = join(project.root, 'we ird&(1) %USERNAME% ^!');
    const bin = join(root, 'node_modules', '.bin');
    mkdirSync(join(root, 'allowlists'), { recursive: true });
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'biome.cmd'), fake);
    chmodSync(join(bin, 'biome.cmd'), 0o755);
    const path = 'allowlists/%PATH% ^x.json';
    expect(runAsWindowsProcess(root, path)).toEqual({ status: 0, warnings: [], error: null });
    expect(fakeCmd.calls().at(-1)).toEqual({
      program: join(root, 'node_modules', '.bin', 'biome.cmd'),
      argv: ['format', `--stdin-file-path=${path}`],
    });
  });

  it('форматтер упал — исключение с его кодом и stderr, файл не записан', () => {
    const root = join(project.root, 'failing');
    expect(() => writeRatchetFile({ root }, 'allowlists/x.json', {})).toThrow(
      'форматтер храповика biome завершился с кодом 3: сломан',
    );
    expect(() => readFileSync(join(root, 'allowlists/x.json'))).toThrow(/ENOENT/);
  });

  it('none: JSON с отступом 2 без форматтера', () => {
    writeRatchetFile({ root: project.root, ratchetFormatter: 'none' }, 'allowlists/f.json', { f: [1] });
    expect(written(project.root, 'allowlists/f.json')).toBe('{\n  "f": [\n    1\n  ]\n}\n');
  });
});
