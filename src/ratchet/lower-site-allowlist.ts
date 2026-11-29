import type { SiteAllowlist } from '../types/site-allowlist.type';

/**
 * Lowering of allowances per site: each site goes down to the actual value (only down), sites with
 * zero and files without sites go away, reasons are kept. The command does not add new sites.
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
