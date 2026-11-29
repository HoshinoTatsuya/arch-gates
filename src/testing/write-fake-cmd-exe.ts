import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { tsSourcePreamble } from './ts-source-preamble';

/**
 * A fake `cmd.exe` for checking the Windows branch on POSIX: it receives
 * `/d /s /c "<line>"`, parses it with the `emulateCmdExe` model (stricter than
 * the real cmd.exe) and launches the parsed program with the parsed argv.
 * Each parse is appended as a JSON line to a log next to it (`calls()`): the path
 * is baked into the script, because the environment of the jest process does not reach the child.
 * A line that cmd.exe would cut or expand gives code 9009 % 256 and
 * the reason in stderr.
 */
export const writeFakeCmdExe = (
  dir: string,
): {
  readonly path: string;
  calls(): { readonly program: string; readonly argv: readonly string[] }[];
} => {
  const path = join(dir, 'fake-cmd.exe');
  const journal = join(dir, 'fake-cmd.calls.jsonl');
  writeFileSync(
    path,
    `#!${process.execPath}
${tsSourcePreamble()}
const { emulateCmdExe } = require(${JSON.stringify(join(__dirname, 'emulate-cmd-exe.ts'))});
let decoded;
try {
  decoded = emulateCmdExe(process.argv.slice(2));
} catch (error) {
  process.stderr.write('fake cmd.exe: ' + error.message + '\\n');
  process.exit(9009 % 256);
}
require('node:fs').appendFileSync(${JSON.stringify(journal)}, JSON.stringify(decoded) + '\\n');
const run = require('node:child_process').spawnSync(decoded.program, decoded.argv, { stdio: 'inherit' });
process.exit(run.status === null ? 1 : run.status);
`,
  );
  chmodSync(path, 0o755);
  return {
    path,
    calls: () =>
      existsSync(journal)
        ? readFileSync(journal, 'utf8')
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => JSON.parse(line) as { program: string; argv: string[] })
        : [],
  };
};
