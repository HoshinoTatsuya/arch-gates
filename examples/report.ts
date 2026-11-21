// scripts/arch-report.ts — the same evaluations without jest, as SARIF for code scanning.
import { writeFileSync } from 'node:fs';
import {
  changedFiles,
  evaluateOneDeclarationPerFile,
  evaluateWallClockInSpecs,
  type GateRun,
  onlyChanged,
  toSarif,
} from '@hoshinotatsuya/arch-gates';
import { ARCH } from './arch.config';

const runs: GateRun[] = [
  { rule: 'oneDeclarationPerFile', violations: evaluateOneDeclarationPerFile(ARCH, {}).violations },
  { rule: 'specsDoNotTimeWithWallClock', violations: evaluateWallClockInSpecs(ARCH, {}).violations },
];

// Pre-commit mode: report only what the branch touched relative to origin/main.
const touched = onlyChanged(runs, changedFiles(ARCH.root, 'origin/main'));
writeFileSync('arch-gates.sarif', JSON.stringify(toSarif(touched), null, 2));
