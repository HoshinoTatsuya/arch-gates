import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { failureText } from '../errors/failure-text';

/**
 * The script of the child process: requires `drizzle-orm/migrator` the way Node resolves it from `from`, calls
 * `readMigrationFiles` and prints one JSON answer. Handled failures are answers too, so the parent can tell
 * "no such function" from a crash.
 */
const CHILD = `
const { createRequire } = require('node:module');
const { join } = require('node:path');
const [from, migrationsFolder] = process.argv.slice(1);
let answer;
try {
  const migrator = createRequire(join(from, 'package.json'))('drizzle-orm/migrator');
  answer = typeof migrator?.readMigrationFiles === 'function'
    ? { kind: 'files', files: migrator.readMigrationFiles({ migrationsFolder }) }
    : { kind: 'no-function' };
} catch (error) {
  let message;
  try {
    message = error instanceof Error && typeof error.message === 'string' ? error.message : String(error);
  } catch {
    message = Object.prototype.toString.call(error);
  }
  answer = { kind: 'error', message };
}
process.stdout.write(JSON.stringify(answer));
`;

/** The ceiling of the JSON answer: the SQL of every migration of the project travels through it. */
const MAX_ANSWER_BYTES = 1024 * 1024 * 1024;

/**
 * The answer of `readMigrationFiles` of the drizzle-orm that resolves from `from`, computed in a CHILD Node
 * process: drizzle-orm 1.0 is ESM-only, and inside Jest (where the gates run) the module registry refuses
 * `require` of an ES module without `--experimental-vm-modules`, also through `createRequire`, which Jest
 * replaces. Plain Node 24 loads it with require(esm), as the project's migrator does.
 */
export const readMigrationFilesInChild = (from: string, migrationsFolder: string): unknown => {
  let output: string;
  try {
    output = execFileSync(process.execPath, ['-e', CHILD, resolve(from), migrationsFolder], {
      encoding: 'utf8',
      maxBuffer: MAX_ANSWER_BYTES,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    throw new Error(`drizzle-orm/migrator from ${from}: the reading process failed: ${failureText(error)}`);
  }
  let answer: unknown;
  try {
    answer = JSON.parse(output);
  } catch {
    throw new Error(`drizzle-orm/migrator from ${from}: the reading process printed no answer`);
  }
  const kind = typeof answer === 'object' && answer !== null && 'kind' in answer ? answer.kind : undefined;
  if (kind === 'files' && typeof answer === 'object' && answer !== null && 'files' in answer) {
    return answer.files;
  }
  if (kind === 'no-function') {
    throw new Error(`drizzle-orm/migrator from ${from}: no readMigrationFiles function`);
  }
  const message =
    kind === 'error' && typeof answer === 'object' && answer !== null && 'message' in answer
      ? String(answer.message)
      : 'an answer of an unknown shape';
  throw new Error(`drizzle-orm/migrator from ${from}: ${message}`);
};
