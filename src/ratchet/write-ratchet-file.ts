import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { buildCmdInvocation } from '../process/build-cmd-invocation';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Перезапись файла храповика — только по явной команде (`ARCH_UPDATE=1`) и
 * только уже ПОНИЖЕННЫМ значением (`lowerRatchet`).
 *
 * Текст — через форматтер репозитория, а не своей раскладкой: `JSON.stringify`
 * пишет массив по элементу на строку, biome и prettier сворачивают короткий
 * массив в одну, и lint краснел на файле, записанном самим гейтом. Форматтер —
 * бинарь ПРОЕКТА (`node_modules/.bin/biome` или `prettier`) с его конфигом:
 * `biome format --stdin-file-path=…`, `prettier --stdin-filepath …`. Форматтер
 * не найден или не отработал — исключение: храповик в форме, которую lint
 * отвергнет, — не запись, а отложенный отказ.
 *
 * На Windows пакетный менеджер кладёт в `.bin` обёртки `biome.cmd` и
 * `prettier.cmd`: файла без расширения там нет вовсе, и прежний поиск
 * отказывал «форматтер не найден» у любого разработчика на Windows. `.cmd`
 * запускается через cmd.exe строкой, которую собирает `buildCmdInvocation`
 * (не `shell: true`: с массивом аргументов это DEP0190 и склейка без
 * экранирования); `%`, `!`, `^`, `&`, пробелы и кавычки в пути доходят до
 * форматтера буквально, перевод строки — отказ.
 */
export function writeRatchetFile(config: ArchConfig, relativePath: string, value: unknown): void {
  const raw = `${JSON.stringify(value, null, 2)}\n`;
  const formatter = config.ratchetFormatter ?? 'biome';
  if (formatter === 'none') {
    writeFileSync(join(config.root, relativePath), raw);
    return;
  }
  const windows = process.platform === 'win32';
  const binary = join(config.root, 'node_modules', '.bin', windows ? `${formatter}.cmd` : formatter);
  if (!existsSync(binary)) {
    throw new Error(`форматтер храповика ${formatter} не найден: ${binary} (или ratchetFormatter: 'none')`);
  }
  const args =
    formatter === 'biome'
      ? ['format', `--stdin-file-path=${relativePath}`]
      : [`--stdin-filepath=${relativePath}`];
  const invocation = windows ? buildCmdInvocation(binary, args) : { command: binary, args };
  const run = spawnSync(invocation.command, [...invocation.args], {
    cwd: config.root,
    input: raw,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsVerbatimArguments: windows,
  });
  if (run.error !== undefined) {
    throw new Error(`форматтер храповика ${formatter} не запустился: ${run.error.message}`);
  }
  if (run.status !== 0) {
    throw new Error(
      `форматтер храповика ${formatter} завершился ${run.status === null ? `сигналом ${String(run.signal)}` : `с кодом ${run.status}`}: ${run.stderr.trim()}`,
    );
  }
  const formatted = run.stdout;
  writeFileSync(join(config.root, relativePath), formatted);
}
