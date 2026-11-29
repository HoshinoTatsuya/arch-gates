import { statSync } from 'node:fs';
import { join } from 'node:path';

import type TS from 'typescript';
import { parseTsconfig } from '../typecheck/parse-tsconfig';
import type { ArchConfig } from '../types/arch-config.type';
import type { TypeProgram } from '../types/type-program.type';
import { ts } from './typescript-api';

/**
 * A path in the form in which the compiler names files on ANY OS: with `/`.
 * On Windows `join` gives `C:\repo\src\x.ts`, while the compiler host asks for
 * `C:/repo/src/x.ts`: the key of a virtual file in the OS form was not found, and
 * the control example "did not get into the program".
 */
const toPosixPath = (path: string): string => path.replace(/\\/g, '/');

/**
 * How many programs the process cache holds: a program is the whole type graph
 * of the project, ~0.9 GB for a NestJS service. The former 4 gave up to 3.6 GB in one
 * jest worker; one is the memory ceiling of the type-based gates per process (a second
 * configuration evicts the first instead of lying next to it).
 */
const CACHE_LIMIT = 1;

type CachedProgram = {
  readonly program: TS.Program;
  /** Options and root files the program was built from. */
  readonly inputs: string;
  /** Stamps (`mtime:size`) of every program file, including lib and types. */
  readonly stamps: ReadonlyMap<string, string>;
};

/** Programs by `root + tsconfig`; fresh ones are not stored first: Map order = recency of use. */
const programs = new Map<string, CachedProgram>();

const stampOf = (fileName: string): string => {
  try {
    const stat = statSync(fileName);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return 'no file';
  }
};

/** The cached program, if neither the options, nor the root files, nor any program file changed. */
const freshCached = (key: string, inputs: string): TS.Program | undefined => {
  const cached = programs.get(key);
  if (cached === undefined) {
    return undefined;
  }
  const fresh =
    cached.inputs === inputs && [...cached.stamps].every(([fileName, stamp]) => stampOf(fileName) === stamp);
  programs.delete(key);
  if (!fresh) {
    return undefined;
  }
  programs.set(key, cached);
  return cached.program;
};

const remember = (key: string, inputs: string, program: TS.Program): void => {
  programs.set(key, {
    program,
    inputs,
    stamps: new Map(
      program.getSourceFiles().map((sourceFile) => [sourceFile.fileName, stampOf(sourceFile.fileName)]),
    ),
  });
  for (const stale of [...programs.keys()].slice(0, Math.max(0, programs.size - CACHE_LIMIT))) {
    programs.delete(stale);
  }
};

/**
 * A TypeScript program with the project's build options (by default
 * `tsconfig.build.json`, which `nest build` reads). Gates on TYPES need
 * a program, not text parsing: "is it a descendant of Error", "what ends up in
 * design:paramtypes" is decided by type checking, and text parsing errs in every
 * form it did not enumerate.
 *
 * Options are read from the file, not repeated. Only output options change.
 * `virtualFiles` (path from the root → text) are control examples through THE SAME
 * build as the tree. Paths are in the compiler form (with `/`) on any OS.
 *
 * Process cache (0.5.0): the tree program is built once per `root +
 * tsconfig`, as long as neither the options, nor the list of root files, nor the stamp
 * (`mtime:size`) of any program file changed, including lib and dependency types.
 * A changed file gives a new program, not a stale answer. A program with
 * virtual files is not cached, but takes the already parsed files (lib, types)
 * from a fresh tree program: the control example used to parse lib again.
 * The cache is limited to `CACHE_LIMIT` programs; older ones are evicted.
 */
export function createProgram(
  config: ArchConfig,
  tsconfig = 'tsconfig.build.json',
  virtualFiles?: ReadonlyMap<string, string>,
): TypeProgram {
  const parsed = parseTsconfig(config, tsconfig);
  const options: TS.CompilerOptions = {
    ...(parsed.options as TS.CompilerOptions),
    incremental: false,
    sourceMap: false,
    noEmit: false,
  };
  delete options.tsBuildInfoFile;
  const key = `${toPosixPath(config.root)}\0${tsconfig}`;
  const inputs = JSON.stringify([options, parsed.fileNames.map(toPosixPath)]);
  const tree = freshCached(key, inputs);
  if (virtualFiles === undefined) {
    if (tree !== undefined) {
      return tree;
    }
    const program = ts.createProgram([...parsed.fileNames], options);
    remember(key, inputs, program);
    return program;
  }
  // The output root is the repository root: otherwise the compiler requires rootDir for
  // a program from one directory.
  options.rootDir = config.root;
  const absolute = new Map(
    [...virtualFiles].map(([path, text]) => [toPosixPath(join(config.root, toPosixPath(path))), text]),
  );
  const host = ts.createCompilerHost(options, true);
  const { fileExists, readFile, getSourceFile, directoryExists } = host;
  // The compiler asks for files and directories already in the `/` form (normalizePath): the keys
  // were converted to it above, the questions themselves need no conversion.
  host.fileExists = (fileName) => absolute.has(fileName) || fileExists(fileName);
  // The resolver asks for the directory first: without this, `./neighbour` from an in-memory
  // file is not found.
  host.directoryExists = (directory) =>
    [...absolute.keys()].some((fileName) => fileName.startsWith(`${directory}/`)) ||
    (directoryExists?.(directory) ?? true);
  host.readFile = (fileName) => absolute.get(fileName) ?? readFile(fileName);
  host.getSourceFile = (fileName, languageVersionOrOptions, onError, shouldCreate) => {
    const text = absolute.get(fileName);
    if (text !== undefined) {
      return ts.createSourceFile(fileName, text, languageVersionOrOptions, true);
    }
    const requested =
      typeof languageVersionOrOptions === 'object'
        ? languageVersionOrOptions
        : { languageVersion: languageVersionOrOptions, impliedNodeFormat: undefined };
    const reused = tree?.getSourceFile(fileName);
    return reused !== undefined &&
      reused.languageVersion === requested.languageVersion &&
      reused.impliedNodeFormat === requested.impliedNodeFormat
      ? reused
      : getSourceFile(fileName, languageVersionOrOptions, onError, shouldCreate);
  };
  return ts.createProgram([...absolute.keys()], options, host);
}
