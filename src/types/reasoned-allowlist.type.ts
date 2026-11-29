/** An allowance with a reason: how many findings in a file are allowed and why. */
export type ReasonedAllowlist = Readonly<Record<string, { readonly count: number; readonly reason: string }>>;
