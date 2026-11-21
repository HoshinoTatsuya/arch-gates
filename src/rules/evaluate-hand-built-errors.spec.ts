import { lowerSiteAllowlist } from '../ratchet/lower-site-allowlist';
import { fixtureProject } from '../testing/fixture-project';
import { checkHandBuiltErrorControl, HAND_BUILT_ERROR_CONTROL_SITES } from './check-hand-built-error-control';
import { evaluateHandBuiltErrors } from './evaluate-hand-built-errors';

/** Проект, в котором есть и допущенная ошибка, и недопущенная, и разрешённые конструкторы. */
describe('evaluateHandBuiltErrors: ошибки, построенные руками', () => {
  const project = fixtureProject({
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        strict: true,
        target: 'es2022',
        module: 'commonjs',
        lib: ['es2022', 'dom'],
        outDir: 'dist',
      },
      include: ['src'],
    }),
    'tsconfig.build.json': JSON.stringify({ extends: './tsconfig.json', exclude: ['src/**/*.spec.ts'] }),
    'src/worker.ts': [
      'export class Worker {',
      "  public tick(): never { throw new Error('фон'); }",
      "  public route(): never { throw new TypeError('маршрут'); }",
      '}',
      '',
    ].join('\n'),
    'src/clean.ts': 'export const made = (): unknown => [new Map(), new Date()];\n',
    // Свой класс с именем Error — не потомок Error из lib: имя ничего не решает.
    'src/shadow.ts': 'class Error {}\nexport const shadow = (): unknown => new Error();\n',
    'src/worker.spec.ts': "it('x', () => expect(() => { throw new Error('спека'); }).toThrow());\n",
    'src/testing/fake.ts': "export const fake = (): Error => new Error('обвязка');\n",
  });
  const config = { root: project.root };
  afterAll(() => project.cleanup());

  const reason = 'тик лидера в фоне: ошибка уходит в лог и метрику, не на провод';

  it('находит недопущенное место; спеки и testing/ не судятся', () => {
    const result = evaluateHandBuiltErrors(config, {
      'src/worker.ts': { reason, sites: { 'Worker.tick': 1 } },
    });
    expect(result.violations).toEqual(['src/worker.ts › Worker.route: 1, допущено 0']);
    expect(result.stale).toEqual([]);
    expect(result.unexplained).toEqual([]);
    expect(result.sampleSize).toBe(3);
    expect(result.outsideProgram).toEqual([]);
    expect(result.found).toBe(2);
  });

  it('устаревшее и необъяснённое допущение — отдельные ответы', () => {
    const result = evaluateHandBuiltErrors(config, {
      'src/worker.ts': { reason: 'фон', sites: { 'Worker.tick': 2, 'Worker.route': 1 } },
    });
    expect(result.violations).toEqual([]);
    expect(result.stale).toEqual(['src/worker.ts › Worker.tick: допущено 2, фактически 1']);
    expect(result.unexplained).toEqual(['src/worker.ts']);
  });

  it('запись допущения не той формы — необъяснённая, а не TypeError посреди сверки', () => {
    const result = evaluateHandBuiltErrors(config, {
      'src/worker.ts': null,
      'src/other.ts': { reason },
      'src/third.ts': { reason, sites: { 'X.y': 'два' } },
    } as unknown as Parameters<typeof evaluateHandBuiltErrors>[1]);
    expect([...result.unexplained].sort()).toEqual(['src/other.ts', 'src/third.ts', 'src/worker.ts']);
    // Запись без мест ничего не допускает: нарушения видны как без неё.
    expect(result.violations).toContain('src/worker.ts › Worker.route: 1, допущено 0');
  });

  it('файл, который судится, но не виден сборке, — «не проверен», а не «чист»', () => {
    const result = evaluateHandBuiltErrors(config, {}, { include: (file) => !file.includes('/testing/') });
    expect(result.outsideProgram).toEqual(['src/worker.spec.ts']);
  });

  it('понижение по местам: только вниз, нули и пустые файлы уходят, причина сохраняется', () => {
    const { actual } = evaluateHandBuiltErrors(config, {});
    expect(
      lowerSiteAllowlist(
        {
          'src/worker.ts': { reason, sites: { 'Worker.tick': 3, 'Worker.gone': 1 } },
          'src/clean.ts': { reason, sites: { made: 1 } },
        },
        actual,
      ),
    ).toEqual({ 'src/worker.ts': { reason, sites: { 'Worker.tick': 1 } } });
  });

  it('контрольный пример находит каждую форму той же сборкой', () => {
    const control = checkHandBuiltErrorControl(config, 'src/arch-gates-control/hand-built-errors.ts');
    expect(control.diagnostics).toEqual([]);
    expect(control.sites).toEqual(HAND_BUILT_ERROR_CONTROL_SITES);
  });

  it.each([
    ['../outside/hand-built-errors.ts'],
    ['/abs/hand-built-errors.ts'],
    ['C:\\abs\\x.ts'],
    ['src/../x.ts'],
  ])(
    'путь контрольного примера вне корня (%s) — понятный отказ, а не «не попал в программу»',
    (controlPath) => {
      expect(() => checkHandBuiltErrorControl(config, controlPath)).toThrow(
        /относительным от корня проекта без «\.\.»/,
      );
    },
  );

  it('путь контрольного примера с обратными косыми под корнем — принимается', () => {
    expect(checkHandBuiltErrorControl(config, 'src\\arch-gates-control\\x.ts').sites).toEqual(
      HAND_BUILT_ERROR_CONTROL_SITES,
    );
  });

  it('сборка без стандартной библиотеки: контроль красный, а не «нарушений нет»', () => {
    const bare = fixtureProject({
      'tsconfig.build.json': JSON.stringify({
        compilerOptions: { noLib: true, types: [] },
        include: ['src'],
      }),
      'src/a.ts': 'export const a = 1;\n',
    });
    try {
      const control = checkHandBuiltErrorControl(
        { root: bare.root },
        'src/arch-gates-control/hand-built-errors.ts',
      );
      expect(control.diagnostics.length).toBeGreaterThan(0);
      expect(control.sites).not.toEqual(HAND_BUILT_ERROR_CONTROL_SITES);
    } finally {
      bare.cleanup();
    }
  });
});

/**
 * 0.5.0: член объектного литерала модуля называется путём, а не `(модуль)`;
 * `Reflect.construct` — та же ручная ошибка. В фикстуре рядом формы, имя
 * которых НЕ меняется (литерал внутри функции и метода класса, литерал в
 * аргументе вызова, присвоенного константе), и не-ошибки.
 */
describe('evaluateHandBuiltErrors: места в объектных литералах и Reflect.construct', () => {
  const project = fixtureProject({
    'tsconfig.build.json': JSON.stringify({
      compilerOptions: {
        strict: true,
        target: 'es2022',
        module: 'commonjs',
        lib: ['es2022'],
        outDir: 'dist',
      },
      include: ['src'],
    }),
    'src/literals.ts': [
      'declare function register(o: object): void;',
      'declare function factory(o: object): object;',
      'export const handlers = {',
      "  run(): never { throw new Error('a'); },",
      "  nested: { deep: (): Error => new TypeError('b') },",
      "  get lazy(): Error { return new Error('c'); },",
      '};',
      "export function inside(): unknown { return { run(): never { throw new Error('d'); } }; }",
      "export class Holder { public make(): unknown { return { run: (): Error => new Error('e') }; } }",
      "register({ run(): never { throw new Error('f'); } });",
      "export const made = factory({ run(): never { throw new Error('g'); } });",
      "export const outer = { run(): unknown { const inner = { x: new Error('h') }; return inner; } };",
      "export const reflected: unknown = Reflect.construct(Error, ['i']);",
      'export const reflectedSub = (): unknown => Reflect.construct(Object, [], TypeError);',
      'export const notError: unknown = Reflect.construct(Map, []);',
      '',
    ].join('\n'),
    'src/default-export.ts': "export default { run(): never { throw new Error('x'); } };\n",
    // Своё пространство имён Reflect: объявление — пространство имён, но не из lib.
    'src/own-namespace.ts': [
      'declare namespace Reflect { function construct(target: unknown, args: unknown[]): unknown; }',
      'export const own = Reflect.construct(Error, []);',
      '',
    ].join('\n'),
    'src/shadow-reflect.ts': [
      'const Reflect = { construct: (_target: unknown, _args: unknown[]): unknown => undefined };',
      'export const own = Reflect.construct(Error, []);',
      '',
    ].join('\n'),
  });
  afterAll(() => project.cleanup());

  it('член литерала — путём от константы, default или <литерал>; внутри функции и класса — прежнее имя', () => {
    const { actual } = evaluateHandBuiltErrors({ root: project.root }, {});
    expect(Object.fromEntries(actual.get('src/literals.ts') ?? [])).toEqual({
      'handlers.run': 1,
      'handlers.nested.deep': 1,
      'handlers.lazy': 1,
      inside: 1,
      'Holder.make': 1,
      '<литерал>.run': 1,
      made: 1,
      'outer.run': 1,
      reflected: 1,
      reflectedSub: 1,
    });
    expect(Object.fromEntries(actual.get('src/default-export.ts') ?? [])).toEqual({ 'default.run': 1 });
  });

  it('свой объект с именем Reflect — не стандартный Reflect.construct', () => {
    const { actual } = evaluateHandBuiltErrors({ root: project.root }, {});
    expect(actual.has('src/shadow-reflect.ts')).toBe(false);
    expect(actual.has('src/own-namespace.ts')).toBe(false);
  });
});
