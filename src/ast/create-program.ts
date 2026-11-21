import { statSync } from 'node:fs';
import { join } from 'node:path';

import type TS from 'typescript';
import { parseTsconfig } from '../typecheck/parse-tsconfig';
import type { ArchConfig } from '../types/arch-config.type';
import type { TypeProgram } from '../types/type-program.type';
import { ts } from './typescript-api';

/**
 * Путь в форме, которой компилятор называет файлы на ЛЮБОЙ ОС: через `/`.
 * На Windows `join` даёт `C:\repo\src\x.ts`, а хост компилятора спрашивает
 * `C:/repo/src/x.ts` — ключ виртуального файла в форме ОС не находился, и
 * контрольный пример «не попадал в программу».
 */
const toPosixPath = (path: string): string => path.replace(/\\/g, '/');

/**
 * Сколько программ держит кэш процесса: программа — это весь граф типов
 * проекта, у сервиса на NestJS ~0.9 ГБ. Прежние 4 давали до 3.6 ГБ в одном
 * воркере jest; одна — потолок памяти гейтов по типам на процесс (вторая
 * конфигурация вытесняет первую, а не ложится рядом).
 */
const CACHE_LIMIT = 1;

type CachedProgram = {
  readonly program: TS.Program;
  /** Опции и корневые файлы, из которых программа построена. */
  readonly inputs: string;
  /** Отметки (`mtime:size`) каждого файла программы, включая lib и типы. */
  readonly stamps: ReadonlyMap<string, string>;
};

/** Программы по `корень + tsconfig`, свежие первыми не храним — порядок Map = давность использования. */
const programs = new Map<string, CachedProgram>();

const stampOf = (fileName: string): string => {
  try {
    const stat = statSync(fileName);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return 'нет файла';
  }
};

/** Кэшированная программа, если ни опции, ни корневые файлы, ни один файл программы не менялись. */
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
 * Программа TypeScript с опциями сборки проекта (по умолчанию
 * `tsconfig.build.json` — его читает `nest build`). Гейтам по ТИПАМ нужна
 * программа, а не разбор текста: «потомок ли Error», «что попадёт в
 * design:paramtypes» решает проверка типов, и разбор текста ошибается в каждой
 * форме, которую не перечислил.
 *
 * Опции читаются из файла, а не повторяются. Меняются только опции вывода.
 * `virtualFiles` (путь от корня → текст) — контрольные примеры через ТУ ЖЕ
 * сборку, что и дерево. Пути — в форме компилятора (через `/`) на любой ОС.
 *
 * Кэш процесса (0.5.0): программа дерева строится один раз на `корень +
 * tsconfig`, пока не изменились опции, список корневых файлов и отметка
 * (`mtime:size`) ни одного файла программы — включая lib и типы зависимостей.
 * Изменённый файл — новая программа, а не устаревший ответ. Программа с
 * виртуальными файлами не кэшируется, но берёт у свежей программы дерева уже
 * разобранные файлы (lib, типы): контрольный пример прежде разбирал lib заново.
 * Кэш ограничен `CACHE_LIMIT` программами — давние вытесняются.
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
  // Корень вывода — корень репозитория: иначе компилятор требует rootDir для
  // программы из одного каталога.
  options.rootDir = config.root;
  const absolute = new Map(
    [...virtualFiles].map(([path, text]) => [toPosixPath(join(config.root, toPosixPath(path))), text]),
  );
  const host = ts.createCompilerHost(options, true);
  const { fileExists, readFile, getSourceFile, directoryExists } = host;
  // Компилятор спрашивает файлы и каталоги уже в форме с `/` (normalizePath) — ключи
  // приведены к ней выше, сами вопросы приводить не к чему.
  host.fileExists = (fileName) => absolute.has(fileName) || fileExists(fileName);
  // Резолвер сперва спрашивает каталог: без этого `./соседний` из файла в
  // памяти не находится.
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
