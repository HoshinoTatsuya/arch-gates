/**
 * An allowance by SITES of a file: a reason per file and a number of findings per site
 * (`Class.method`). A new finding in the same method is a refusal too.
 */
export type SiteAllowlist = Readonly<
  Record<string, { readonly reason: string; readonly sites: Readonly<Record<string, number>> }>
>;
