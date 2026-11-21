import { posix, win32 } from 'node:path';
import { asTsProgram } from '../ast/as-ts-program';
import { createProgram } from '../ast/create-program';
import { findHandBuiltErrors } from '../ast/find-hand-built-errors';
import { ts } from '../ast/typescript-api';
import { deepFreeze } from '../deep-freeze';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Контрольный пример: КАЖДАЯ форма, которую гейт обязан узнать, и ни одна
 * разрешённая. Прогоняется через ту же сборку (опции и lib проекта), что и
 * дерево: lib без `Error` или иная резолюция типов дали бы ноль находок на
 * дереве — и «нарушений нет» читалось бы как исправность.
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
  // 0.5.0: Reflect.construct и члены объектного литерала модуля.
  "export const reflected = (): unknown => Reflect.construct(Error, ['x']);",
  'export const handlers = {',
  "  run(): Error { return new Error('x'); },",
  "  nested: { deep: (): Error => new RangeError('x') },",
  '};',
  "export default { get failure(): Error { return new EvalError('x'); } };",
  '',
].join('\n');

/** Места, которые контрольный пример обязан дать: по одному на форму. */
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
 * Прогнать контрольный пример под `controlPath` (от корня; файла на диске нет,
 * он живёт в памяти). Возвращает диагностики компилятора по нему (обязаны быть
 * пусты: пример, который не собирается, ничего не доказывает) и найденные места.
 */
export function checkHandBuiltErrorControl(
  config: ArchConfig,
  controlPath: string,
  tsconfig?: string,
): { readonly diagnostics: readonly string[]; readonly sites: Readonly<Record<string, number>> } {
  // Путь контрольного примера — в форме компилятора (`/`): на Windows вызывающий
  // мог собрать его `join`'ом с обратными косыми.
  const control = controlPath.replace(/\\/g, '/');
  // Файл кладётся под корень (`join(root, путь)`), а ищется в программе по
  // хвосту пути. Абсолютный путь или `..` дали бы другой файл, чем искомый, и
  // отказ «не попал в программу» указывал бы не туда.
  if (
    control === '' ||
    posix.isAbsolute(control) ||
    win32.isAbsolute(controlPath) ||
    control.split('/').includes('..')
  ) {
    throw new Error(
      `контрольный пример ${controlPath}: путь обязан быть относительным от корня проекта без «..»`,
    );
  }
  const program = asTsProgram(createProgram(config, tsconfig, new Map([[control, CONTROL_SOURCE]])));
  const files = program.getSourceFiles().filter((sourceFile) => sourceFile.fileName.endsWith(`/${control}`));
  if (files.length !== 1) {
    throw new Error(`контрольный пример ${controlPath} не попал в программу (${files.length} файлов)`);
  }
  const diagnostics = ts
    .getPreEmitDiagnostics(program, files[0])
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '));
  const found = findHandBuiltErrors(program, config.root, files);
  return { diagnostics, sites: Object.fromEntries(found.get(control) ?? []) };
}

deepFreeze(HAND_BUILT_ERROR_CONTROL_SITES);
