import { deepFreeze } from '../deep-freeze';
import type { ProgramWrapper } from './types/program-wrapper.type';

/**
 * Обёртки, запускающие команду из своих аргументов на ЭТОЙ машине. Без обёртки
 * в списке её имя считалось бы программой, и `nice -n 10 jest` судился бы как
 * вызов `nice`. Менеджеры пакетов (`npx`, `pnpm exec`), `node <скрипт>`,
 * оболочки (`sh -c`) и `eval`/`concurrently` разбираются отдельно — у них
 * своя грамматика (`findProgramCalls`).
 *
 * Не обёртки — намеренно: `docker run … cmd`, `ssh host cmd` (исполняют на
 * другой машине), `make`, `turbo`, `npm-run-all` (запускают цели и скрипты по
 * имени — их тела судятся там, где объявлены).
 */
export const PROGRAM_WRAPPERS: Readonly<Record<string, ProgramWrapper>> = {
  env: {
    valued: ['-u', '--unset', '-C', '--chdir'],
    scriptFlags: ['-S', '--split-string'],
    assignments: true,
  },
  'cross-env': { valued: [], assignments: true },
  'cross-env-shell': { valued: [], assignments: true, joinsScript: true },
  dotenv: { valued: ['-e', '-c', '-v', '-p'] },
  exec: { valued: ['-a'] },
  command: { valued: [] },
  builtin: { valued: [] },
  nohup: { valued: [] },
  setsid: { valued: [] },
  time: { valued: ['-f', '-o', '--format', '--output'] },
  nice: { valued: ['-n', '--adjustment'] },
  ionice: { valued: ['-c', '-n', '-p', '-P', '-u', '--class', '--classdata'] },
  stdbuf: { valued: ['-i', '-o', '-e'] },
  timeout: { valued: ['-s', '-k', '--signal', '--kill-after'], operands: 1 },
  taskset: { valued: [], operands: 1 },
  chrt: { valued: ['-T', '-P', '-D', '--sched-runtime', '--sched-period', '--sched-deadline'], operands: 1 },
  sudo: { valued: ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U'] },
  doas: { valued: ['-u', '-C'] },
  tini: { valued: ['-s', '-p', '-e', '-l'] },
  'dumb-init': { valued: ['-r', '--rewrite'] },
  gosu: { valued: [], operands: 1 },
  'su-exec': { valued: [], operands: 1 },
  flock: {
    valued: ['-w', '-E', '--timeout', '--conflict-exit-code'],
    scriptFlags: ['-c', '--command'],
    operands: 1,
  },
  xargs: {
    valued: [
      '-I',
      '-n',
      '-P',
      '-L',
      '-d',
      '-E',
      '-s',
      '-a',
      '--max-args',
      '--max-procs',
      '--delimiter',
      '--arg-file',
    ],
    appendsArgs: true,
  },
  watch: { valued: ['-n', '--interval', '-d'], joinsScript: true },
};

deepFreeze(PROGRAM_WRAPPERS);
