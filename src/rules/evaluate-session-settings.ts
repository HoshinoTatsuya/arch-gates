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
 * Session state that outlives the transaction in production code that
 * goes to the database through a pooler (the class is `SESSION_SQL_FORMS`): `SET`/`RESET` without
 * LOCAL, `set_config` without a proven `is_local = true`, temporary objects
 * without `ON COMMIT DROP`, a `WITH HOLD` cursor, `PREPARE`, `LISTEN`, session
 * advisory locks — the value moves to the neighbouring client of the connection. Judged are
 * TypeScript sources (literals, templates, concatenation) and `.sql` files under
 * the source directories; the sample is their count. What the gate did not parse is a
 * "not parsed" finding, not a skip. An allowance is `{file: {count, reason}}`
 * (for example, code that holds a dedicated connection bypassing the pooler).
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
          (site) =>
            `${file}:${site.line}: ${site.form}: "${site.text}" — under a pooler it moves to a neighbour`,
        ),
      minReasonLength,
    ),
    actual: Object.fromEntries([...found].map(([file, sites]) => [file, sites.length])),
  };
}
