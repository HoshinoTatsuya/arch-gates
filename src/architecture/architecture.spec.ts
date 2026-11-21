import { resolve } from 'node:path';

import { rules } from '../rules/rules';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Гейты, которые пакеты семейства проверяют у потребителей, — на самом пакете.
 * Допущения «один файл — одна сущность» — храповик: `ARCH_UPDATE=1` только
 * понижает их до факта, новый нарушитель вносится правкой файла руками.
 */
const ARCH: ArchConfig = { root: resolve(__dirname, '..', '..') };

rules.oneDeclarationPerFile(ARCH, {
  allowlist: 'src/architecture/one-declaration-per-file.allowlist.json',
  minSample: 64,
});

rules.specsDoNotTimeWithWallClock(ARCH, {
  allowlist: 'src/architecture/wall-clock-in-specs.allowlist.json',
  minSample: 20,
});

rules.noEmptyDirectories(ARCH, { minVisited: 10 });

rules.typeCheckNotSuppressed(ARCH, { tsconfigs: { 'tsconfig.json': 84 } });
