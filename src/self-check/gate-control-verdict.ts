import type { ArchConfig } from '../types/arch-config.type';
import { checkGateControl } from './check-gate-control';
import { GATE_CONTROLS } from './gate-controls.constant';

/**
 * Вердикт самопроверки правила, который утверждает фабрика: оценка не упала,
 * на запрещённой фикстуре нарушение найдено, на разрешённой — ни одного.
 * Исправное правило даёт `{ errors: [], redFound: true, green: [] }`.
 */
export function gateControlVerdict(
  control: keyof typeof GATE_CONTROLS,
  judge: (config: ArchConfig) => readonly string[],
): { readonly errors: readonly string[]; readonly redFound: boolean; readonly green: readonly string[] } {
  const fixture = GATE_CONTROLS[control];
  if (fixture === undefined) {
    return { errors: [`контрольной фикстуры ${control} нет`], redFound: false, green: [] };
  }
  const result = checkGateControl(fixture, judge);
  return { errors: result.errors, redFound: result.red.length > 0, green: result.green };
}
