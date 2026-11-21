// src/architecture/arch.config.ts — the project layout every rule reads.
import { resolve } from 'node:path';
import type { ArchConfig } from '@hoshinotatsuya/arch-gates';

export const ARCH: ArchConfig = {
  // Explicit repository root: a path computed from node_modules would point inside the package.
  root: resolve(__dirname, '..', '..'),
  sourceRoots: ['src'],
  // Vendored code with its own rules is skipped by path, not by name.
  excludeDirs: ['src/vendor'],
  // How ARCH_UPDATE=1 formats the ratchet files it rewrites: 'biome' (default), 'prettier' or 'none'.
  ratchetFormatter: 'none',
};
