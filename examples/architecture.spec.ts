// src/architecture/architecture.spec.ts — each factory registers its own describe/it blocks.
import { load } from 'js-yaml';
import { rules } from '@hoshinotatsuya/arch-gates/rules';
import { ARCH } from './arch.config';

// One file — one top-level declaration. Exceptions live in a JSON ratchet with a reason each:
// { "src/legacy/helpers.ts": { "count": 3, "reason": "three parsers of one wire format, split when the format is versioned" } }
rules.oneDeclarationPerFile(ARCH, {
  allowlist: 'src/architecture/one-declaration.allowlist.json',
  minSample: 50, // the rule must see MORE than 50 files, otherwise "no violations" proves nothing
});

// Specs do not measure durations with Date.now(), performance.now(), hrtime, Temporal…
rules.specsDoNotTimeWithWallClock(ARCH, {
  allowlist: 'src/architecture/wall-clock.allowlist.json',
  minSample: 10,
});

rules.noEmptyDirectories(ARCH, { minVisited: 5 });

// No ts-nocheck / ts-ignore in any file of any tsc run, and every source file is covered by a tsconfig.
rules.typeCheckNotSuppressed(ARCH, { tsconfigs: { 'tsconfig.json': 50 } });

// Every jest call in package.json scripts and hooks goes through jest-groups or is a targeted run.
rules.testsRunInGroups(ARCH, {
  hooks: ['.husky/pre-commit'],
  minCalls: 0,
});

// Node >= 24 in Dockerfiles, CI, compose, .nvmrc, engines, @types/node and the lockfile.
rules.nodeVersionFloor(ARCH, {
  loadYaml: load,
  minPins: 2,
  floor: 24,
});
