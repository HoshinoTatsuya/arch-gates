/**
 * Допущение по МЕСТАМ файла: причина на файл и число находок на каждое место
 * (`Класс.метод`). Новая находка в том же методе — тоже отказ.
 */
export type SiteAllowlist = Readonly<
  Record<string, { readonly reason: string; readonly sites: Readonly<Record<string, number>> }>
>;
