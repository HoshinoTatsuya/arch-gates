import { posix, win32 } from 'node:path';
import { asTsProgram } from '../ast/as-ts-program';
import { createProgram } from '../ast/create-program';
import { findHandBuiltErrors } from '../ast/find-hand-built-errors';
import { ts } from '../ast/typescript-api';
import { deepFreeze } from '../deep-freeze';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * The control example: EACH form the gate must recognise, and none of the
 * allowed ones. It runs through the same build (the project's options and lib) as the
 * tree: a lib without `Error` or another type resolution would give zero findings on the
 * tree — and "no violations" would read as correctness.
 */
const CONTROL_SOURCE = [
  'export class Local extends RangeError {}',
  'const Alias = Error;',
  'export class Forms {',
  "  public direct(): Error { return new Error('x'); }",
  "  public called(): Error { return Error('x'); }",
  "  public typed(): Error { return new TypeError('x'); }",
  "  public subclass(): Error { return new Local('x'); }",
  "  public aliased(): Error { return new Alias('x'); }",
  '  public nested(): () => Error { return () => new Error(); }',
  "  public allowed(): unknown { return [new Map(), new URL('http://a'), new Date(), new Promise(() => undefined)]; }",
  '}',
  "export function free(): Error { return new SyntaxError('x'); }",
  // 0.5.0: Reflect.construct and members of a module object literal.
  "export const reflected = (): unknown => Reflect.construct(Error, ['x']);",
  'export const handlers = {',
  "  run(): Error { return new Error('x'); },",
  "  nested: { deep: (): Error => new RangeError('x') },",
  '};',
  "export default { get failure(): Error { return new EvalError('x'); } };",
  '',
].join('\n');

/** The places the control example must give: one per form. */
export const HAND_BUILT_ERROR_CONTROL_SITES: Readonly<Record<string, number>> = {
  'Forms.direct': 1,
  'Forms.called': 1,
  'Forms.typed': 1,
  'Forms.subclass': 1,
  'Forms.aliased': 1,
  'Forms.nested': 1,
  free: 1,
  reflected: 1,
  'handlers.run': 1,
  'handlers.nested.deep': 1,
  'default.failure': 1,
};

/**
 * Run the control example under `controlPath` (from the root; there is no file on disk,
 * it lives in memory). Returns the compiler diagnostics for it (they must be
 * empty: an example that does not compile proves nothing) and the found places.
 */
export function checkHandBuiltErrorControl(
  config: ArchConfig,
  controlPath: string,
  tsconfig?: string,
): { readonly diagnostics: readonly string[]; readonly sites: Readonly<Record<string, number>> } {
  // The control example path in the compiler's form (`/`): on Windows the caller
  // could have built it with `join` and backslashes.
  const control = controlPath.replace(/\\/g, '/');
  // The file is put under the root (`join(root, path)`), and is looked up in the program by
  // the path tail. An absolute path or `..` would give a different file than the sought one, and
  // the refusal "did not get into the program" would point to the wrong place.
  if (
    control === '' ||
    posix.isAbsolute(control) ||
    win32.isAbsolute(controlPath) ||
    control.split('/').includes('..')
  ) {
    throw new Error(
      `control example ${controlPath}: the path must be relative to the project root without ".."`,
    );
  }
  const program = asTsProgram(createProgram(config, tsconfig, new Map([[control, CONTROL_SOURCE]])));
  const files = program.getSourceFiles().filter((sourceFile) => sourceFile.fileName.endsWith(`/${control}`));
  if (files.length !== 1) {
    throw new Error(`control example ${controlPath} did not get into the program (${files.length} files)`);
  }
  const diagnostics = ts
    .getPreEmitDiagnostics(program, files[0])
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '));
  const found = findHandBuiltErrors(program, config.root, files);
  return { diagnostics, sites: Object.fromEntries(found.get(control) ?? []) };
}

deepFreeze(HAND_BUILT_ERROR_CONTROL_SITES);
