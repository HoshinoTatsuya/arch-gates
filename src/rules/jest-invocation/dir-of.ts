/** The directory of a file relative to the root; `''` is the root. */
export const dirOf = (file: string): string =>
  file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : '';
