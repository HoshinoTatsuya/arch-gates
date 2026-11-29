import { resolve } from 'node:path';

import { rules } from '../rules/rules';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * The gates that the family's packages check in consumers, applied to the package itself.
 * Allowances for "one file, one entity" are a ratchet: `ARCH_UPDATE=1` only
 * lowers them to the fact; a new offender is added by editing the file by hand.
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

// The repository is in English; README.ru.md is the only declared translation.
rules.noForbiddenScripts(ARCH, { scripts: ['Cyrillic'], allowFiles: ['README.ru.md'], minFiles: 200 });
