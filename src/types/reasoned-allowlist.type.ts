/** Допущение с причиной: сколько находок в файле разрешено и почему. */
export type ReasonedAllowlist = Readonly<Record<string, { readonly count: number; readonly reason: string }>>;
