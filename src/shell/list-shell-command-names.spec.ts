import { listShellCommandNames } from './list-shell-command-names';

describe('listShellCommandNames: что shell исполнит на этой машине', () => {
  it('разделители команд, продолжения, присваивания, ключевые слова и обёртки', () => {
    expect(listShellCommandNames('a && b || c; d | e & f\ng')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
    expect(listShellCommandNames('docker build \\\n  -t x .')).toEqual(['docker']);
    expect(listShellCommandNames('A=1 B="x y" node x.js')).toEqual(['node']);
    // `fi`, `for … in …`, `done` — не команды (до внешнего аудита 14.11.2026
    // они попадали в список имён).
    expect(listShellCommandNames('if [ -n "$X" ]; then git fetch; fi; for f in a; do npm ci; done')).toEqual([
      '[',
      'git',
      'npm',
    ]);
    expect(listShellCommandNames('sudo -u root env -u X A=1 timeout 60 /usr/bin/node x.js')).toEqual([
      'node',
    ]);
    expect(listShellCommandNames('command -v node && command -p node x')).toEqual(['command', 'node']);
    expect(listShellCommandNames('# node в комментарии\necho x # node')).toEqual(['echo']);
  });

  it.each([
    ['ionice -c2 -n 7 node x.js'],
    ['taskset -c 0-3 node x.js'],
    ['taskset 0x3 node x.js'],
    ['doas -u app node x.js'],
    ['setsid -f node x.js'],
    ['chrt -f 10 node x.js'],
    ['nohup node x.js'],
    ['time -p node x.js'],
    ['/usr/bin/time -f %e -o t.txt node x.js'],
    ['env -i FOO=1 BAR=2 node x.js'],
    ["env -S 'node --max-old-space-size=512' x.js"],
    ['exec -a worker node x.js'],
    ['tini -s -- node x.js'],
    ['dumb-init node x.js'],
    ['gosu app node x.js'],
    ['su-exec app:app node x.js'],
    ['nice -n 5 ionice -c3 timeout 60 node x.js'],
  ])('обёртка видна насквозь: %s', (script) => {
    expect(listShellCommandNames(script)).toEqual(['node']);
  });

  it('подстановки исполняются здесь; одинарные кавычки — литерал', () => {
    expect(listShellCommandNames('echo $(yc iam create-token) | docker login')).toEqual([
      'yc',
      'echo',
      'docker',
    ]);
    expect(listShellCommandNames('X="$(getent hosts "$H" | awk \'{print $1}\')"')).toEqual(['getent', 'awk']);
    expect(listShellCommandNames('echo "`node -v`"')).toEqual(['node', 'echo']);
    expect(listShellCommandNames("echo '$(node -v)'")).toEqual(['echo']);
    // Вывод подстановки на месте имени — неизвестная команда, а не пропуск.
    expect(listShellCommandNames('$(which node) x.js')).toEqual(['which', '\u0000']);
  });

  it('sh -c и eval исполняются здесь; аргументы docker и ssh — нет', () => {
    expect(listShellCommandNames("bash -ec 'echo; npx tsx y.ts'")).toEqual(['bash', 'echo', 'npx']);
    expect(listShellCommandNames('eval "node x"')).toEqual(['eval', 'node']);
    expect(listShellCommandNames("docker run --rm img \\\n  sh -c 'node x && pnpm exec jest'")).toEqual([
      'docker',
    ]);
    expect(listShellCommandNames('ssh host "cd /app && node x"')).toEqual(['ssh']);
  });

  it('тело here-документа — данные', () => {
    expect(listShellCommandNames('cat <<EOF > f\nnode x\nEOF\necho after')).toEqual(['cat', 'echo']);
    expect(listShellCommandNames("cat <<-'END'\n\tnode x\n\tEND\npnpm i")).toEqual(['cat', 'pnpm']);
  });

  it('несколько here-документов в строке — тела всех данные, команда после них — команда', () => {
    expect(listShellCommandNames('cat <<A <<-B\nnode a\nA\nnode b\n\tB\necho done')).toEqual(['cat', 'echo']);
    expect(listShellCommandNames('cat <<A\nnode a\nA\nnode b')).toEqual(['cat', 'node']);
  });

  /**
   * Внешний аудит 14.11.2026: `fi`, `done`, `esac`, заголовки `for`/`select`/
   * `case` и `function f` давали «имена команд»; переменная цикла `node` не
   * должна стать запуском node, а команда в теле — должна.
   */
  it('составные команды: закрывающие слова и заголовки — не команды, тело — команды', () => {
    expect(
      listShellCommandNames(
        'for node in a b; do npm x; done\nif true; then pnpm i; fi\ncase "$x" in a) yarn ;; esac\nfunction f { node x; }\nselect n in a; do echo; done',
      ),
    ).toEqual(['npm', 'true', 'pnpm', 'yarn', 'node', 'echo']);
    expect(listShellCommandNames('for f in $(node -p 1); do :; done')).toEqual(['node', ':']);
  });

  it('незакрытая кавычка или подстановка — отказ, а не пропуск', () => {
    expect(() => listShellCommandNames("echo 'x")).toThrow(/незакрытая одинарная/);
    expect(() => listShellCommandNames('echo "x')).toThrow(/незакрытая двойная/);
    expect(() => listShellCommandNames('echo $(node')).toThrow(/незакрытая подстановка/);
  });
});
