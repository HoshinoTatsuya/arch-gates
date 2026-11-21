import type { ArchConfig } from '../types/arch-config.type';
import { listFilesUnderSourceRoots } from './list-files-under-source-roots';

/** Исходник TypeScript: `.ts`, `.tsx`, `.mts`, `.cts`. */
const SOURCE = /\.(?:ts|tsx|mts|cts)$/;

/**
 * Файл объявлений: `.d.ts`, `.d.mts`, `.d.cts` и `.d.<расш>.ts`
 * (allowArbitraryExtensions, `styles.d.css.ts`) — кода в нём нет.
 */
const DECLARATION = /\.d\.(?:[mc]?ts|[^/.]+\.ts)$/;

/**
 * Пути (относительно корня, через `/`) всех исходников TypeScript (`.ts`,
 * `.tsx`, `.mts`, `.cts`) под каталогами исходников, кроме файлов объявлений
 * (`.d.ts`, `.d.mts`, `.d.cts`, `.d.<расш>.ts`), `node_modules` на любой
 * глубине и каталогов `excludeDirs`. Отсортированы: порядок находок не зависит
 * от файловой системы.
 *
 * До 0.5.0 бралось только `.ts`: компонент `.tsx` и модуль `.mts` выпадали из
 * выборки ВСЕХ гейтов молча — «нарушений нет» про файлы, которых не смотрели.
 *
 * Каталог исходников, которого нет, — отказ, а не пустая выборка: опечатка в
 * конфиге иначе выключила бы все гейты разом, а «нарушений ноль» на пустой
 * выборке неотличимо от исправного дерева.
 */
export function listSourceFiles(config: ArchConfig): string[] {
  return listFilesUnderSourceRoots(config, (file) => SOURCE.test(file) && !DECLARATION.test(file));
}
