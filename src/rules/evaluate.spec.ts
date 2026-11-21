import { execFileSync } from 'node:child_process';

import { listSourceFiles } from '../files/list-source-files';
import { normalizeAllowlist } from '../ratchet/normalize-allowlist';
import { fixtureProject } from '../testing/fixture-project';
import { evaluateEmptyDirectories } from './evaluate-empty-directories';
import { evaluateOneDeclarationPerFile } from './evaluate-one-declaration-per-file';
import { evaluateTypeCheckSuppressions } from './evaluate-type-check-suppressions';
import { evaluateWallClockInSpecs } from './evaluate-wall-clock-in-specs';
import { isProductionFile, isSpecFile } from './is-production-file';

/**
 * Каждая фикстура несёт И разрешённый, И запрещённый случай: гейт, которому
 * показали только чистое дерево, зелен при любой реализации.
 */
describe('evaluate*: правила на проекте-фикстуре', () => {
  const project = fixtureProject({
    'src/one.ts': 'export class One {}\n',
    'src/two.ts': 'export class A {}\nexport const b = 1;\n',
    'src/three.ts': 'const x = 1;\nexport default { x };\n',
    'src/reexport.ts': "import { One } from './one';\nexport default One;\n",
    'src/package/vendored.ts': 'export const a = 1;\nexport const b = 2;\n',
    'src/deep/package/kept.ts': 'export const a = 1;\nexport const b = 2;\n',
    'src/node_modules/dep/index.ts': 'export const a = 1;\nexport const b = 2;\n',
    'src/types.d.ts': 'declare const a: 1;\ndeclare const b: 2;\n',
    'src/timing.spec.ts':
      "const started = Date.now();\nit('x', () => expect(Date.now() - started).toBeLessThan(5));\n",
    'src/clean.spec.ts': "it('x', () => expect(new Date(0).getTime()).toBe(0));\n",
    'src/fixture-time.spec.ts':
      "const row = { createdAt: new Date() };\nit('x', () => expect(row).toBeDefined());\n",
    'src/empty/nested': null,
    'src/full/file.ts': 'export const only = 1;\n',
    // Директива собрана из частей: целиком она была бы находкой гейта в самой этой спеке.
    'src/suppressed.ts': `// @ts-${'ignore'}\nexport const s: number = "x" as never;\n`,
    'src/allowed.ts': '// @ts-expect-error — тип отвергает значение\nexport const t: number = "x";\n',
    'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true }, include: ['src'] }),
  });
  const config = { root: project.root, excludeDirs: ['src/package'] };
  afterAll(() => project.cleanup());

  it('выборка: .ts без .d.ts и node_modules; исключение — по ПУТИ, а не по имени каталога', () => {
    const files = listSourceFiles(config);
    expect(files).toContain('src/deep/package/kept.ts');
    expect(files).not.toContain('src/package/vendored.ts');
    expect(files).not.toContain('src/node_modules/dep/index.ts');
    expect(files).not.toContain('src/types.d.ts');
  });

  /** Аудит 15.11.2026: `./src/package/` исключался в обходе пустых каталогов и судился в выборке. */
  it('excludeDirs в любой записи (`./`, `/` в конце) — тот же каталог, что и без них', () => {
    expect(listSourceFiles({ ...config, excludeDirs: ['./src/package/'] })).toEqual(listSourceFiles(config));
    expect(listSourceFiles({ ...config, excludeDirs: [] })).toContain('src/package/vendored.ts');
  });

  /** Аудит 15.11.2026: выборка по ФС судила кодоген и `dist`, которых нет в git. */
  it('selection git: игнорируемое не судится, неотслеживаемое — судится; вне git — отказ', () => {
    const layout = fixtureProject({
      '.gitignore': 'src/generated/\n',
      'src/a.ts': 'export const a = 1;\n',
      'src/new.ts': 'export const n = 1;\n',
      'src/generated/client.ts': 'export const g = 1;\n',
    });
    try {
      expect(() => listSourceFiles({ root: layout.root, selection: 'git' })).toThrow(
        /рабочего дерева git нет/,
      );
      execFileSync('git', ['init', '-q'], { cwd: layout.root });
      execFileSync('git', ['add', 'src/a.ts', '.gitignore'], { cwd: layout.root });
      expect(listSourceFiles({ root: layout.root, selection: 'git' })).toEqual(['src/a.ts', 'src/new.ts']);
      expect(listSourceFiles({ root: layout.root })).toEqual([
        'src/a.ts',
        'src/generated/client.ts',
        'src/new.ts',
      ]);
    } finally {
      layout.cleanup();
    }
  });

  it('каталог исходников, которого нет, — отказ, а не пустая выборка', () => {
    expect(() => listSourceFiles({ ...config, sourceRoots: ['scr'] })).toThrow('scr');
  });

  it('спеки и рабочий код различаются по суффиксу', () => {
    expect(['a.spec.ts', 'a.db-spec.ts', 'a.redis.spec.ts', 'a.e2e-spec.ts'].every(isSpecFile)).toBe(true);
    expect(['a.ts', 'spec-helper.ts', 'a.specs.ts'].every(isProductionFile)).toBe(true);
  });

  describe('один файл — одна сущность', () => {
    it('находит две сущности и export default выражения; реэкспорт имени — не сущность', () => {
      const result = evaluateOneDeclarationPerFile(config, {});
      expect(result.violations).toEqual([
        'src/deep/package/kept.ts: const:a, const:b',
        'src/three.ts: const:x, default:ObjectLiteralExpression',
        'src/two.ts: class:A, const:b',
      ]);
      expect(result.sampleSize).toBeGreaterThan(5);
    });

    it('допущение покрывает файл; устаревшее и необъяснённое — названы', () => {
      const result = evaluateOneDeclarationPerFile(
        config,
        normalizeAllowlist(
          {
            'src/two.ts': 2,
            'src/three.ts': { count: 2, reason: 'клиент из выражения: объект экспорта по умолчанию' },
            'src/deep/package/kept.ts': { count: 2, reason: ' ' },
            'src/one.ts': 2,
          },
          { 'src/two.ts': 2, 'src/one.ts': 2 },
        ),
      );
      expect(result.violations).toEqual([]);
      expect(result.stale).toEqual(['src/one.ts: допущено 2, найдено 0']);
      expect(result.unexplained).toEqual(['src/deep/package/kept.ts']);
    });

    it('допущено меньше, чем найдено, — нарушение', () => {
      const result = evaluateOneDeclarationPerFile(config, normalizeAllowlist({ 'src/two.ts': 1 }));
      expect(result.violations).toContain('src/two.ts: class:A, const:b');
    });
  });

  describe('спеки без стенных часов', () => {
    it('замер найден, фикстура с моментом — нет; рабочий код не судится', () => {
      const result = evaluateWallClockInSpecs(config, {});
      expect(result.violations).toEqual(['src/timing.spec.ts:2: Date.now() - started']);
      expect(result.sampleSize).toBe(3);
    });

    it('допущение с причиной покрывает замер', () => {
      const result = evaluateWallClockInSpecs(config, {
        'src/timing.spec.ts': { count: 1, reason: 'событие от другого процесса: замер его задержки' },
      });
      expect(result.violations).toEqual([]);
      expect(result.stale).toEqual([]);
    });
  });

  it('пустой каталог назван ВЕРХНИМ путём, один раз', () => {
    const { violations, visited } = evaluateEmptyDirectories(config);
    expect(violations).toEqual(['src/empty — пустой каталог: в поддереве нет ни одного файла']);
    expect(visited).toBeGreaterThan(3);
  });

  /**
   * 0.5.0: `respectExcludeDirs` — исключённый каталог не обходится и здесь, и
   * наполняет родителя (как node_modules). В фикстуре пустой каталог и внутри
   * исключённого `src/package`, и вне его: снятие пропуска красит первый,
   * снятие опции — второй никогда.
   */
  it('respectExcludeDirs: пустое внутри excludeDirs не судится, вне — судится; по умолчанию — прежний ответ', () => {
    const layout = fixtureProject({
      'src/a.ts': 'export const a = 1;\n',
      'src/package/client/empty': null,
      'src/vendor-only/package': null,
      'src/lone/empty': null,
      'lib/gen/empty': null,
      'lib/b.ts': 'export const b = 1;\n',
    });
    try {
      const base = {
        root: layout.root,
        sourceRoots: ['src', 'lib'],
        excludeDirs: ['src/package', './src/vendor-only/package/', 'lib/gen', 'other/x'],
      };
      expect(evaluateEmptyDirectories(base).violations).toEqual([
        'src/lone — пустой каталог: в поддереве нет ни одного файла',
        'src/package — пустой каталог: в поддереве нет ни одного файла',
        'src/vendor-only — пустой каталог: в поддереве нет ни одного файла',
        'lib/gen — пустой каталог: в поддереве нет ни одного файла',
      ]);
      expect(evaluateEmptyDirectories(base, { respectExcludeDirs: true }).violations).toEqual([
        'src/lone — пустой каталог: в поддереве нет ни одного файла',
      ]);
    } finally {
      layout.cleanup();
    }
  });

  it('подавление проверки типов: ts-ignore найден, ts-expect-error разрешён', () => {
    const { violations, filesByConfig } = evaluateTypeCheckSuppressions(config, ['tsconfig.json']);
    expect(violations).toEqual(['src/suppressed.ts:1']);
    expect(filesByConfig['tsconfig.json']).toContain('src/allowed.ts');
  });

  /**
   * Внешний аудит 14.11.2026: файл, который конфигурация называет, а прочитать
   * нельзя, ронял гейт стеком (ENOENT). Теперь — нарушение по файлу; читаемый
   * файл той же конфигурации судится как прежде.
   */
  it('файл конфигурации, который не прочитан, — нарушение «не прочитан», а не исключение', () => {
    const named = fixtureProject({
      'tsconfig.json': JSON.stringify({ files: ['src/gone.ts', 'src/kept.ts'] }),
      'src/kept.ts': `// ${['@ts', 'nocheck'].join('-')}\nexport const k = 1;\n`,
    });
    try {
      const { violations } = evaluateTypeCheckSuppressions({ root: named.root }, ['tsconfig.json']);
      expect(violations).toEqual(['src/gone.ts: файл проверки типов не прочитан (ENOENT)', 'src/kept.ts:1']);
    } finally {
      named.cleanup();
    }
  });

  it('нечитаемая конфигурация tsconfig — отказ, а не пустая выборка', () => {
    expect(() => evaluateTypeCheckSuppressions(config, ['missing.json'])).toThrow();
  });

  /**
   * Аудит 15.11.2026: `exclude` в tsconfig — подавление проверки на каталог,
   * и гейт его не видел. Исходник вне всех конфигураций — находка; допущение с
   * причиной её снимает; устаревшее и короткое — отдельные ответы.
   */
  it('исходник вне всех tsconfig — непроверяемый; допущение с причиной, устаревшее и необъяснённое', () => {
    const layout = fixtureProject({
      'tsconfig.json': JSON.stringify({ include: ['src'], exclude: ['src/legacy', 'src/**/*.spec.ts'] }),
      'tsconfig.spec.json': JSON.stringify({ include: ['src/**/*.spec.ts'] }),
      'src/a.ts': 'export const a = 1;\n',
      'src/a.spec.ts': 'export const s = 1;\n',
      'src/legacy/old.ts': 'export const o = 1;\n',
      'src/legacy/older.ts': 'export const p = 1;\n',
      'src/gen/x.ts': 'export const x = 1;\n',
    });
    try {
      const root = { root: layout.root };
      expect(evaluateTypeCheckSuppressions(root, ['tsconfig.json']).uncovered).toEqual([
        'src/a.spec.ts',
        'src/legacy/old.ts',
        'src/legacy/older.ts',
      ]);
      expect(evaluateTypeCheckSuppressions(root, ['tsconfig.json', 'tsconfig.spec.json']).uncovered).toEqual([
        'src/legacy/old.ts',
        'src/legacy/older.ts',
      ]);
      const allowed = evaluateTypeCheckSuppressions(
        root,
        ['tsconfig.json', 'tsconfig.spec.json'],
        undefined,
        {
          allowUnchecked: {
            'src/legacy/': 'выведен из сборки до удаления, код не исполняется нигде',
            'src/gone': 'каталог удалён — записи нечего прятать, она устарела',
            'src/a.ts': 'коротко',
          },
        },
      );
      expect({
        uncovered: allowed.uncovered,
        stale: allowed.stale,
        unexplained: allowed.unexplained,
      }).toEqual({
        uncovered: [],
        stale: ['src/gone', 'src/a.ts'],
        unexplained: ['src/a.ts'],
      });
    } finally {
      layout.cleanup();
    }
  });

  it('tsconfig с ошибкой разбора — отказ и для выборки проверки типов (как у программы гейтов)', () => {
    const broken = fixtureProject({
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: 'да' }, include: ['src'] }),
      'src/a.ts': 'export const a = 1;\n',
    });
    try {
      expect(() => evaluateTypeCheckSuppressions({ root: broken.root }, ['tsconfig.json'])).toThrow(
        /tsconfig\.json разобран с ошибками/,
      );
    } finally {
      broken.cleanup();
    }
  });
});
