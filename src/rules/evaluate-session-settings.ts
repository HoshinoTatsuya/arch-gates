import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseSourceFile } from '../ast/parse-source-file';
import { listSourceFiles } from '../files/list-source-files';
import { listSqlSourceFiles } from '../files/list-sql-source-files';
import { compareAllowlist } from '../ratchet/compare-allowlist';
import { findSessionFormsInSql } from '../sql-session/find-session-forms-in-sql';
import { findSessionSettings } from '../sql-session/find-session-settings';
import type { ArchConfig } from '../types/arch-config.type';
import type { GateResult } from '../types/gate-result.type';
import type { ReasonedAllowlist } from '../types/reasoned-allowlist.type';
import { isProductionFile } from './is-production-file';

/**
 * Сессионное состояние, переживающее транзакцию, в рабочем коде, который
 * ходит в базу через пулер (класс — `SESSION_SQL_FORMS`): `SET`/`RESET` без
 * LOCAL, `set_config` без доказанного `is_local = true`, временные объекты
 * без `ON COMMIT DROP`, курсор `WITH HOLD`, `PREPARE`, `LISTEN`, сессионные
 * advisory-локи — значение уезжает соседнему клиенту соединения. Судятся
 * исходники TypeScript (литералы, шаблоны, конкатенация) и файлы `.sql` под
 * каталогами исходников; выборка — их число. Что гейт не разобрал — находка
 * «не разобрано», а не пропуск. Допущение — `{файл: {count, reason}}`
 * (например, код, который держит выделенное соединение мимо пулера).
 */
export function evaluateSessionSettings(
  config: ArchConfig,
  allowlist: ReasonedAllowlist,
  include: (file: string) => boolean = isProductionFile,
  minReasonLength = 30,
): GateResult & { readonly actual: Readonly<Record<string, number>> } {
  const files = [...listSourceFiles(config), ...listSqlSourceFiles(config)].filter(include).sort();
  const sitesOf = (file: string): Array<{ line: number; form: string; text: string }> => {
    if (!/\.sql$/i.test(file)) {
      return findSessionSettings(parseSourceFile(config, file));
    }
    const sql = readFileSync(join(config.root, file), 'utf8');
    return findSessionFormsInSql(sql).map((finding) => ({
      line: sql.slice(0, finding.offset).split('\n').length,
      form: finding.form,
      text: finding.text.length > 80 ? `${finding.text.slice(0, 77)}…` : finding.text,
    }));
  };
  const found = new Map(
    files.map((file) => [file, sitesOf(file)] as const).filter(([, sites]) => sites.length > 0),
  );
  return {
    sampleSize: files.length,
    ...compareAllowlist(
      found,
      allowlist,
      (file, sites) =>
        sites.map(
          (site) => `${file}:${site.line}: ${site.form}: «${site.text}» — под пулером уезжает соседу`,
        ),
      minReasonLength,
    ),
    actual: Object.fromEntries([...found].map(([file, sites]) => [file, sites.length])),
  };
}
