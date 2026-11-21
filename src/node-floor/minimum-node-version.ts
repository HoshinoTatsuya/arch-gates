import { normalizeNodeRange, satisfiesNodeRange } from '@hoshinotatsuya/node-guard';

/**
 * Наименьшая версия node (`X.Y.Z`), которую пускает диапазон `engines.node`,
 * или `undefined`, если диапазон не пускает ни одной.
 *
 * Считается, а не пробуется на списке версий: проба «22.12.0 не входит» зелена
 * на `>=24.0.0 || <1.0.0`. Каждый набор диапазона — пересечение полупрямых, то
 * есть отрезок, и его нижний конец — либо 0.0.0 (в наборе нет нижней границы),
 * либо одна из границ диапазона (`>=`, `^`, `=`), либо следующая за ней версия
 * (`>`). Значит минимум объединения наборов — наименьший из этих кандидатов,
 * который диапазон пускает.
 *
 * Синтаксис — тот же, что у satisfiesNodeRange (один разборщик на все гейты):
 * запись вне подмножества — отказ (бросает), а не «минимума нет». Границы
 * берутся из РАСКРЫТОЙ записи (normalizeNodeRange): частичная `>=24` или `24.x`
 * своих чисел X.Y.Z не содержит, и поиск по исходному тексту ответил бы «не
 * пускает ни одной версии» на исправной записи.
 */
export function minimumNodeVersion(range: string): string | undefined {
  const bounds = [...normalizeNodeRange(range).matchAll(/(\d+)\.(\d+)\.(\d+)/g)].map((match) => [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ]);
  const candidates = [
    [0, 0, 0],
    ...bounds,
    ...bounds.map(([major = 0, minor = 0, patch = 0]) => [major, minor, patch + 1]),
  ].sort((a, b) => (a[0] ?? 0) - (b[0] ?? 0) || (a[1] ?? 0) - (b[1] ?? 0) || (a[2] ?? 0) - (b[2] ?? 0));

  return candidates.map((version) => version.join('.')).find((version) => satisfiesNodeRange(version, range));
}
