import { fixtureProject } from '../testing/fixture-project';
import { evaluateTestsRunInGroups } from './evaluate-tests-run-in-groups';

/**
 * Формы вызова jest, которые разбор по словам судил неверно (аудит 15.11.2026:
 * зонд 24 форм и разбор `testsRunInGroups`). Каждая — со своим вердиктом;
 * рядом — разрешённые соседние формы той же грамматики, иначе снятие проверки
 * ничего бы не изменило. Конфигурация jest ограничена (`maxWorkers: 2`): каждая
 * находка ниже — про сам вызов.
 */
describe('testsRunInGroups: формы вызова и их вердикты', () => {
  const where = 'package.json › scripts.t';
  const full = `${where}: полный набор jest мимо jest-groups`;
  const wide = `${where}: jest без --maxWorkers≤2`;
  const projects: Array<{ cleanup(): void }> = [];
  afterAll(() => {
    for (const project of projects) {
      project.cleanup();
    }
  });
  const judge = (script: string) => {
    const project = fixtureProject({
      'package.json': JSON.stringify({ scripts: { t: script }, jest: { maxWorkers: 2 } }),
    });
    projects.push(project);
    const result = evaluateTestsRunInGroups({ root: project.root }, { hooks: [] });
    return { violations: result.violations, found: result.sampleSize, grouped: result.grouped };
  };

  it.each<[string, string, readonly string[], number, number]>([
    // Н2: слово jest-groups в аргументе — не вызов раннера.
    ['слово jest-groups в пути отчёта', 'jest --outputFile=reports/jest-groups', [full], 1, 0],
    ['слово jest-groups в имени теста', 'jest -t jest-groups', [full], 1, 0],
    // Обходы зонда: found был 0.
    ['sh -c в одинарных кавычках', "sh -c 'jest --maxWorkers=16'", [full, wide], 1, 0],
    ['bash -c в двойных кавычках', 'bash -c "jest"', [full], 1, 0],
    ['node <путь к bin/jest.js>', 'node node_modules/jest/bin/jest.js', [full], 1, 0],
    [
      'node с ключами перед скриптом',
      'node --experimental-vm-modules node_modules/jest/bin/jest.js',
      [full],
      1,
      0,
    ],
    ['node <.bin/jest>', 'node node_modules/.bin/jest', [full], 1, 0],
    ['подоболочка', '(cd . && jest)', [full], 1, 0],
    ['подстановка $(…)', 'echo $(jest)', [full], 1, 0],
    ['обратные кавычки', 'echo `jest`', [full], 1, 0],
    ['jest.cmd', 'jest.cmd', [full], 1, 0],
    ['группа { …; }', '{ jest; }', [full], 1, 0],
    ['bash <<EOF', "bash <<'EOF'\njest\nEOF\n", [full], 1, 0],
    ['eval', 'eval jest --ci', [full], 1, 0],
    ['concurrently', 'concurrently "jest" "tsc -w"', [full], 1, 0],
    ['xargs', 'git diff --name-only | xargs jest', [full], 1, 0],
    ['cross-env', 'cross-env CI=1 jest', [full], 1, 0],
    ['pnpm jest', 'pnpm jest', [full], 1, 0],
    ['yarn run jest', 'yarn run jest', [full], 1, 0],
    ['npm exec --', 'npm exec -- jest', [full], 1, 0],
    // Программа подстановкой — «не разобрано», а не «jest нет».
    [
      '$VAR на месте команды',
      'J=jest; $J',
      [`${where}: команда не разобрана — программа задана подстановкой $J («$J»)`],
      0,
      0,
    ],
    [
      'sh -c "$X"',
      'sh -c "$X"',
      [`${where}: команда не разобрана — sh -c: скрипт задан подстановкой "$X" («sh -c "$X"»)`],
      0,
      0,
    ],
    [
      'eval "$X"',
      'eval "$X"',
      [`${where}: команда не разобрана — eval: скрипт задан подстановкой («eval "$X"»)`],
      0,
      0,
    ],
    // P0: полный набор, засчитанный точечным.
    ['--bail 1: позиционное «1» ничего не называет', 'jest --bail 1', [full], 1, 0],
    ['--bail=1 — то же без путаницы', 'jest --bail=1', [full], 1, 0],
    ['--testPathPatterns ""', 'jest --testPathPatterns ""', [full], 1, 0],
    ['--testPathPatterns "$F"', 'jest --testPathPatterns "$F"', [full], 1, 0],
    ['--testPathPatterns .', 'jest --testPathPatterns .', [full], 1, 0],
    ['-t . грузит весь набор', 'jest -t .', [full], 1, 0],
    ['-t с путём рядом — точечный', 'jest -t name src/a.spec.ts', [], 1, 0],
    ['--env node — значение, а не путь', 'jest --env node', [full], 1, 0],
    ['--testMatch — значение', 'jest --testMatch "**/x.spec.ts"', [full], 1, 0],
    ['--projects a b — значения', 'jest --projects a b', [full], 1, 0],
    ['--changedSince main — значение', 'jest --changedSince main', [full], 1, 0],
    // Воркеры в любой записи.
    ['kebab-case --max-workers=16', 'jest src/a.spec.ts --max-workers=16', [wide], 1, 0],
    ['kebab-case --max-workers 16', 'jest src/a.spec.ts --max-workers 16', [wide], 1, 0],
    ['-w16', 'jest src/a.spec.ts -w16', [wide], 1, 0],
    ['-w=16', 'jest src/a.spec.ts -w=16', [wide], 1, 0],
    ['-w 2 — в пределе', 'jest src/a.spec.ts -w 2', [], 1, 0],
    ['--max-workers=2 — в пределе', 'jest src/a.spec.ts --max-workers=2', [], 1, 0],
    ['два --maxWorkers — наибольший', 'jest src/a.spec.ts --maxWorkers=2 --maxWorkers=8', [wide], 1, 0],
    ['--maxWorkers=$N', 'jest src/a.spec.ts --maxWorkers=$N', [wide], 1, 0],
    // Окружение раннера групп.
    [
      'JEST_GROUP_WORKERS=16 перед jest-groups',
      'JEST_GROUP_WORKERS=16 jest-groups -- jest',
      [`${where}: JEST_GROUP_WORKERS=16 перед jest-groups — не целое число ≤2`],
      1,
      1,
    ],
    ['JEST_GROUP_WORKERS=1 — в пределе', 'JEST_GROUP_WORKERS=1 jest-groups -- jest', [], 1, 1],
    [
      'export JEST_GROUP_WORKERS раньше в скрипте',
      'export JEST_GROUP_WORKERS=8; jest-groups -- jest',
      [`${where}: JEST_GROUP_WORKERS=8 перед jest-groups — не целое число ≤2`],
      1,
      1,
    ],
    [
      'env JEST_GROUP_MAX_TESTS=1000',
      'env JEST_GROUP_MAX_TESTS=1000 jest-groups -- jest',
      [`${where}: JEST_GROUP_MAX_TESTS=1000 перед jest-groups — не целое число ≤300`],
      1,
      1,
    ],
    [
      'JEST_GROUP_WORKERS=$N',
      'JEST_GROUP_WORKERS=$N jest-groups -- jest',
      [`${where}: JEST_GROUP_WORKERS=$N перед jest-groups — не целое число ≤2`],
      1,
      1,
    ],
    [
      'jest-groups -- jest --max-workers=16',
      'jest-groups --out r.json -- node_modules/.bin/jest --max-workers=16',
      [`${where}: jest-groups -- jest с воркерами выше 2`],
      1,
      1,
    ],
    // Ложные срабатывания прежнего поиска по словам — не вызов.
    ['rm -rf …/jest', 'rm -rf node_modules/jest', [], 0, 0],
    ['pnpm add -D jest', 'pnpm add -D jest', [], 0, 0],
    ['echo jest', 'echo jest && printf jest', [], 0, 0],
    ['docker run … jest — другая машина', 'docker run img jest', [], 0, 0],
    ['node -e — код, а не скрипт jest', 'node -e "require(\'jest\')"', [], 0, 0],
    // Неизвестный ключ — «не разобрано».
    [
      'неизвестный ключ со словом за ним',
      'jest --frobnicate src/a.spec.ts',
      [
        `${where}: ключ jest --frobnicate неизвестен, а слово за ним (src/a.spec.ts) — его значение или путь: не разобрано`,
        full,
      ],
      1,
      0,
    ],
    // Скрипт, который не разбирается, — нарушение, а не «jest нет».
    [
      'незакрытая кавычка',
      "jest 'src",
      [`${where}: скрипт не разобран — незакрытая одинарная кавычка (строка 1)`],
      0,
      0,
    ],
  ])('%s: %j', (_name, script, violations, found, grouped) => {
    expect(judge(script)).toEqual({ violations, found, grouped });
  });

  it('шаблон, которому отвечает каждый тест проекта, выборку не сужает; называющий часть — сужает', () => {
    const project = fixtureProject({
      'package.json': JSON.stringify({
        scripts: { all: 'jest spec', regex: "jest '\\.ts$'", one: 'jest users', dir: 'jest src/orders' },
        jest: { maxWorkers: 2 },
      }),
      'src/users/users.spec.ts': '',
      'src/orders/orders.spec.ts': '',
      'src/orders/lines.spec.ts': '',
      'node_modules/x/ignored.spec.ts': '',
    });
    projects.push(project);
    expect(evaluateTestsRunInGroups({ root: project.root }, { hooks: [] }).violations).toEqual([
      'package.json › scripts.all: полный набор jest мимо jest-groups',
      'package.json › scripts.regex: полный набор jest мимо jest-groups',
    ]);
  });

  it('шаблон, который не регулярка, — нарушение', () => {
    expect(judge('jest "src/(a"').violations).toEqual([
      `${where}: шаблон выборки jest «src/(a» — не регулярное выражение`,
      full,
    ]);
  });

  it('хук: строка команды, которая не разобрана, названа номером', () => {
    const project = fixtureProject({
      'package.json': JSON.stringify({ jest: { maxWorkers: 2 } }),
      // biome-ignore lint/suspicious/noTemplateCurlyInString: это текст скрипта оболочки, а не шаблон JS
      'check.sh': '#!/usr/bin/env bash\nset -e\n"${BIN}/jest-groups" -- "${BIN}/jest"\n"$RUNNER" --ci\n',
    });
    projects.push(project);
    expect(evaluateTestsRunInGroups({ root: project.root }, { hooks: ['check.sh'] }).violations).toEqual([
      'check.sh:4: команда не разобрана — программа задана подстановкой "$RUNNER" («"$RUNNER" --ci»)',
    ]);
  });
});
