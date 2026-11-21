import type { SiteAllowlist } from '../types/site-allowlist.type';

/**
 * Понижение допущений по местам: каждое место — до факта (только вниз), места с
 * нулём и файлы без мест уходят, причины сохраняются. Новых мест команда не вносит.
 */
export function lowerSiteAllowlist(
  allowlist: SiteAllowlist,
  actual: ReadonlyMap<string, ReadonlyMap<string, number>>,
): Record<string, { reason: string; sites: Record<string, number> }> {
  return Object.fromEntries(
    Object.entries(allowlist)
      .map(([file, { reason, sites }]) => {
        const lowered = Object.fromEntries(
          Object.entries(sites)
            .map(([site, limit]) => [site, Math.min(limit, actual.get(file)?.get(site) ?? 0)] as const)
            .filter(([, count]) => count > 0),
        );
        return [file, { reason, sites: lowered }] as const;
      })
      .filter(([, entry]) => Object.keys(entry.sites).length > 0),
  );
}
