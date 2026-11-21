/** Каталог файла относительно корня; `''` — корень. */
export const dirOf = (file: string): string =>
  file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
