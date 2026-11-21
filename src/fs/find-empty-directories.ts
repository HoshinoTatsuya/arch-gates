import { type Dirent, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { normalizeDir } from '../files/normalize-dir';

/**
 * Каталоги под `root`, в поддереве которых НЕТ НИ ОДНОГО ФАЙЛА, и каталоги,
 * которые не удалось прочитать. Пути — относительно `root`, через `/`.
 *
 * Почему «нет файлов в поддереве», а не «нет записей» (`find -type d -empty`):
 * каталог, содержащий только другие пустые каталоги, пуст по сути, и именно
 * такой рудимент был самым дорогим — `analysis/controllers/{dtos,presenters,
 * schemas}` была ПУСТОЙ копией раскладки живого `analysis/presentation/`.
 * `find -type d -empty` назвал бы три листа и промолчал бы про `controllers`,
 * то есть после удаления листьев рудимент остался бы — и с ним двусмысленность
 * «какая из двух раскладок настоящая».
 *
 * Называется САМЫЙ ВЕРХНИЙ пустой каталог, а не все уровни: это ровно тот
 * путь, который надо удалить, и одно удаление закрывает всё поддерево.
 * Внутренние уровни в сообщении были бы не отдельными находками, а копиями
 * одной.
 *
 * «Не смог прочитать» — НАРУШЕНИЕ, а не пропуск: непрочитанный каталог не
 * равен проверенному. При этом для РОДИТЕЛЯ такое поддерево считается
 * непустым — иначе один отказ чтения породил бы вторую, ложную находку
 * («родитель пуст»), и настоящая причина утонула бы.
 *
 * Из обхода исключён `node_modules` на любой глубине: его содержимое
 * создаёт пакетный менеджер, оно не в репозитории и чинить там нечего. По
 * умолчанию остальное под src судится, включая vendored `src/package`: git не
 * умеет хранить пустой каталог вовсе, значит любой такой каталог в рабочем
 * дереве — это локальный осадок, а не чья-то поставка. `skipDirs` (0.5.0)
 * исключает каталоги по ПУТИ — для раскладки, где каталог живёт по своим
 * правилам (сгенерированный клиент, подмодуль).
 *
 * Символические ссылки на каталоги НЕ раскрываются (`isDirectory()` у Dirent
 * для них ложь): они считаются содержимым родителя. Иначе обход мог бы уйти
 * в цикл, а ссылка на пустой каталог вне дерева стала бы находкой не про нас.
 */
/** Файлы, которые содержимым каталога не считаются. */
const NOT_CONTENT: ReadonlySet<string> = new Set(['.DS_Store', '.gitkeep', '.keep', 'Thumbs.db']);

export function findEmptyDirectories(
  root: string,
  options: {
    /**
     * Каталоги (относительно `root`, через `/`), которые не судятся: не
     * обходятся и, как `node_modules`, наполняют родителя. По умолчанию пусто.
     */
    readonly skipDirs?: readonly string[];
  } = {},
): {
  violations: { path: string; reason: string }[];
  visited: number;
} {
  const skipped = new Set((options.skipDirs ?? []).map(normalizeDir));
  const violations: { path: string; reason: string }[] = [];
  let visited = 0;

  const pathFromRoot = (dir: string): string => relative(root, dir).split(sep).join('/');

  /**
   * Возвращает, есть ли в поддереве хоть один файл, и находки поддерева.
   * Забирает их РОДИТЕЛЬ, и только если сам этот каталог непустой: иначе
   * родитель называет его целиком, а внутренние уровни отбрасывает.
   */
  const walk = (dir: string): { hasFiles: boolean; nested: typeof violations } => {
    visited += 1;

    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      violations.push({
        path: pathFromRoot(dir),
        reason: `каталог не читается: ${error instanceof Error ? error.message : String(error)}`,
      });
      return { hasFiles: true, nested: [] };
    }

    let hasFiles = false;
    const nested: typeof violations = [];

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        // Мусор ОС и маркеры «держать каталог» содержимым не считаются: каталог
        // с одним `.DS_Store` (Finder macOS) или `.gitkeep` — тот же пустой
        // рудимент, а прежде он прятался от гейта (внешний аудит 13.11.2026).
        if (!NOT_CONTENT.has(entry.name)) {
          hasFiles = true;
        }
        continue;
      }

      if (entry.name === 'node_modules' || skipped.has(pathFromRoot(join(dir, entry.name)))) {
        // Пропущенное поддерево не судим, но родителя оно наполняет:
        // каталог с node_modules (или исключённым каталогом) внутри пустым не
        // назовёшь — иначе исключение породило бы ложную находку у родителя.
        hasFiles = true;
        continue;
      }

      const child = walk(join(dir, entry.name));
      if (child.hasFiles) {
        hasFiles = true;
        nested.push(...child.nested);
      } else {
        // Находки ИЗНУТРИ пустого каталога сюда не переносятся намеренно:
        // их поглощает он сам, и в отчёт идёт один верхний путь.
        nested.push({
          path: pathFromRoot(join(dir, entry.name)),
          reason: 'пустой каталог: в поддереве нет ни одного файла',
        });
      }
    }

    return { hasFiles, nested };
  };

  const top = walk(root);
  violations.push(...top.nested);

  // Сам корень обхода тоже может оказаться пустым, и назвать его некому:
  // в цикле выше он не участвует.
  if (!top.hasFiles) {
    violations.push({
      path: '.',
      reason: 'пустой каталог: в поддереве нет ни одного файла',
    });
  }

  return { violations, visited };
}
