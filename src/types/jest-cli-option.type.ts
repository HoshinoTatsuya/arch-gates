/**
 * A jest command-line flag: how yargs reads its value. `boolean` takes
 * no value (the next word is a path unless it is `true`/`false`),
 * `string`/`number` take one word, `array` takes all words up to the next flag.
 */
export interface JestCliOption {
  readonly type: 'boolean' | 'string' | 'number' | 'array';
  readonly alias?: string;
}
