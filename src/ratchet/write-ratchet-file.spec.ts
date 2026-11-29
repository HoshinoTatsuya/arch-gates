import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { fixtureProject } from '../testing/fixture-project';
import { tsSourcePreamble } from '../testing/ts-source-preamble';
import { writeFakeCmdExe } from '../testing/write-fake-cmd-exe';
import { writeRatchetFile } from './write-ratchet-file';

/**
 * The ratchet formatter is a binary of the project. Instead of the real biome and prettier,
 * `node_modules/.bin` holds scripts that print the name under which they were
 * launched and their arguments, and then the input: this shows WHICH binary was called and
 * with what. Windows is imitated by substituting `process.platform` (the choice of `.cmd` and
 * the launch line depend only on it) and by a fake `cmd.exe` in `comspec`:
 * it parses the line with the cmd.exe + MSVCRT model and launches the wrapper with the
 * parsed argv — the `.cmd` here is the same POSIX script.
 */
describe('writeRatchetFile: the project formatter', () => {
  const fake = '#!/bin/sh\nprintf \'// %s %s\\n\' "$(basename "$0")" "$*"\ncat\n';
  const project = fixtureProject({
    'node_modules/.bin/biome': fake,
    'node_modules/.bin/prettier': fake,
    'node_modules/.bin/biome.cmd': fake,
    'node_modules/.bin/prettier.cmd': fake,
    'only-posix/node_modules/.bin/biome': fake,
    'failing/node_modules/.bin/biome': '#!/bin/sh\necho broken >&2\nexit 3\n',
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

  it('biome by default: format --stdin-file-path', () => {
    writeRatchetFile({ root: project.root }, 'allowlists/a.json', { a: 1 });
    expect(written(project.root, 'allowlists/a.json')).toBe(
      '// biome format --stdin-file-path=allowlists/a.json\n{\n  "a": 1\n}\n',
    );
  });

  it('prettier: the project binary with --stdin-filepath', () => {
    writeRatchetFile({ root: project.root, ratchetFormatter: 'prettier' }, 'allowlists/b.json', { b: 2 });
    expect(written(project.root, 'allowlists/b.json')).toBe(
      '// prettier --stdin-filepath=allowlists/b.json\n{\n  "b": 2\n}\n',
    );
  });

  it('Windows: .cmd wrappers for both biome and prettier', () => {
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

  it('Windows without .cmd is "not found", not a launch of a file without an extension', () => {
    const root = join(project.root, 'only-posix');
    expect(() => asWindows(() => writeRatchetFile({ root }, 'allowlists/e.json', {}))).toThrow(/biome\.cmd/);
    // Control: outside Windows the same project is formatted.
    writeRatchetFile({ root }, 'allowlists/e.json', {});
    expect(written(root, 'allowlists/e.json')).toContain('// biome format');
  });

  it('Windows: %, ^, !, &, spaces and a quote in the path reach the formatter literally (a refusal before 0.12.1)', () => {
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

  it('Windows: a line break in the path is a refusal before the formatter runs', () => {
    const before = fakeCmd.calls().length;
    expect(() =>
      asWindows(() => writeRatchetFile({ root: project.root }, 'allowlists/a\nb.json', {})),
    ).toThrow(/line break/);
    expect(fakeCmd.calls()).toHaveLength(before);
  });

  /**
   * Node prints DEP0190 ONCE per process, and the jest process is shared by many
   * specs — so the launch is in a separate node process, where `process.platform`
   * is substituted entirely (for Node itself too): with `shell: true` Node would build the
   * line itself and hand it to the same fake cmd.exe.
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
    const parsed = JSON.parse(run.stdout || '{"warnings":[],"error":"no output"}') as {
      warnings: string[];
      error: string | null;
    };
    return { status: run.status, ...parsed };
  };

  it('Windows (separate process): not a single Node warning, DEP0190 included — the arguments arrive', () => {
    const path = 'allowlists/with space.json';
    expect(runAsWindowsProcess(project.root, path)).toEqual({ status: 0, warnings: [], error: null });
    expect(fakeCmd.calls().at(-1)?.argv).toEqual(['format', `--stdin-file-path=${path}`]);
    expect(written(project.root, path)).toBe(
      `// biome.cmd format --stdin-file-path=${path}\n{\n  "h": 8\n}\n`,
    );
  });

  it('Windows (separate process): a project root with %, ^, &, ! and a space — no warnings, the path literally', () => {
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

  it('the formatter failed — an exception with its code and stderr, the file is not written', () => {
    const root = join(project.root, 'failing');
    expect(() => writeRatchetFile({ root }, 'allowlists/x.json', {})).toThrow(
      'ratchet formatter biome exited with code 3: broken',
    );
    expect(() => readFileSync(join(root, 'allowlists/x.json'))).toThrow(/ENOENT/);
  });

  it('none: JSON with indent 2 without a formatter', () => {
    writeRatchetFile({ root: project.root, ratchetFormatter: 'none' }, 'allowlists/f.json', { f: [1] });
    expect(written(project.root, 'allowlists/f.json')).toBe('{\n  "f": [\n    1\n  ]\n}\n');
  });
});
