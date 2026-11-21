/**
 * Ключ командной строки jest: как yargs читает его значение. `boolean` —
 * значения не берёт (следующее слово — путь, если это не `true`/`false`),
 * `string`/`number` — берёт одно слово, `array` — все слова до следующего ключа.
 */
export interface JestCliOption {
  readonly type: 'boolean' | 'string' | 'number' | 'array';
  readonly alias?: string;
}
