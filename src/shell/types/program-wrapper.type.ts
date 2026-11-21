/**
 * Как программа-обёртка запускает команду из своих аргументов.
 *  - `valued` — ключи, за которыми идёт отдельное значение (`timeout -s KILL`);
 *  - `scriptFlags` — ключи, значение которых — скрипт оболочки (`env -S`, `npx -c`);
 *  - `operands` — сколько позиционных аргументов стоит перед командой
 *    (`timeout 10 cmd`, `gosu user cmd`, `flock file cmd`);
 *  - `assignments` — перед командой допустимы `ИМЯ=значение` (`env`, `cross-env`);
 *  - `appendsArgs` — обёртка дописывает аргументы при исполнении (`xargs`);
 *  - `joinsScript` — аргументы после ключей склеиваются в скрипт оболочки
 *    (`watch`, `cross-env-shell`).
 */
export interface ProgramWrapper {
  readonly valued: readonly string[];
  readonly scriptFlags?: readonly string[];
  readonly operands?: number;
  readonly assignments?: boolean;
  readonly appendsArgs?: boolean;
  readonly joinsScript?: boolean;
}
