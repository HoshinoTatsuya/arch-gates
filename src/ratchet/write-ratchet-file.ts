import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildCmdInvocation } from '../process/build-cmd-invocation';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Rewriting a ratchet file — only on an explicit command (`ARCH_UPDATE=1`) and
 * only with an already LOWERED value (`lowerRatchet`).
 *
 * The text goes through the repository's formatter, not through a layout of its own: `JSON.stringify`
 * writes an array one element per line, biome and prettier fold a short
 * array into one line, and lint went red on a file written by the gate itself. The formatter is
 * the PROJECT binary (`node_modules/.bin/biome` or `prettier`) with its config:
 * `biome format --stdin-file-path=…`, `prettier --stdin-filepath …`. A formatter that is
 * not found or did not complete is an exception: a ratchet in a shape that lint
 * will reject is not a write but a deferred refusal.
 *
 * On Windows the package manager puts the wrappers `biome.cmd` and
 * `prettier.cmd` into `.bin`: there is no file without an extension there at all, and the previous search
 * refused "formatter not found" for any developer on Windows. A `.cmd`
 * is launched through cmd.exe with a line built by `buildCmdInvocation`
 * (not `shell: true`: with an array of arguments that is DEP0190 and joining without
 * escaping); `%`, `!`, `^`, `&`, spaces and quotes in the path reach the
 * formatter literally, a line break is a refusal.
 */
export function writeRatchetFile(config: ArchConfig, relativePath: string, value: unknown): void {
  const raw = `${JSON.stringify(value, null, 2)}\n`;
  const formatter = config.ratchetFormatter ?? 'biome';
  if (formatter === 'none') {
    writeFileSync(join(config.root, relativePath), raw);
    return;
  }
  const windows = process.platform === 'win32';
  const binary = join(config.root, 'node_modules', '.bin', windows ? `${formatter}.cmd` : formatter);
  if (!existsSync(binary)) {
    throw new Error(`ratchet formatter ${formatter} not found: ${binary} (or ratchetFormatter: 'none')`);
  }
  const args =
    formatter === 'biome'
      ? ['format', `--stdin-file-path=${relativePath}`]
      : [`--stdin-filepath=${relativePath}`];
  const invocation = windows ? buildCmdInvocation(binary, args) : { command: binary, args };
  const run = spawnSync(invocation.command, [...invocation.args], {
    cwd: config.root,
    input: raw,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsVerbatimArguments: windows,
  });
  if (run.error !== undefined) {
    throw new Error(`ratchet formatter ${formatter} did not start: ${run.error.message}`);
  }
  if (run.status !== 0) {
    throw new Error(
      `ratchet formatter ${formatter} exited ${run.status === null ? `with signal ${String(run.signal)}` : `with code ${run.status}`}: ${run.stderr.trim()}`,
    );
  }
  const formatted = run.stdout;
  writeFileSync(join(config.root, relativePath), formatted);
}
