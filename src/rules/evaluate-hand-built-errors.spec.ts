import { lowerSiteAllowlist } from '../ratchet/lower-site-allowlist';
import { fixtureProject } from '../testing/fixture-project';
import { checkHandBuiltErrorControl, HAND_BUILT_ERROR_CONTROL_SITES } from './check-hand-built-error-control';
import { evaluateHandBuiltErrors } from './evaluate-hand-built-errors';

/** A project that has an allowed error, a disallowed one, and allowed constructors. */
describe('evaluateHandBuiltErrors: errors built by hand', () => {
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
      "  public tick(): never { throw new Error('background'); }",
      "  public route(): never { throw new TypeError('route'); }",
      '}',
      '',
    ].join('\n'),
    'src/clean.ts': 'export const made = (): unknown => [new Map(), new Date()];\n',
    // An own class named Error is not a descendant of Error from lib: the name decides nothing.
    'src/shadow.ts': 'class Error {}\nexport const shadow = (): unknown => new Error();\n',
    'src/worker.spec.ts': "it('x', () => expect(() => { throw new Error('spec'); }).toThrow());\n",
    'src/testing/fake.ts': "export const fake = (): Error => new Error('harness');\n",
  });
  const config = { root: project.root };
  afterAll(() => project.cleanup());

  const reason = 'a leader tick in the background: the error goes to the log and a metric, not to the wire';

  it('finds a disallowed site; specs and testing/ are not judged', () => {
    const result = evaluateHandBuiltErrors(config, {
      'src/worker.ts': { reason, sites: { 'Worker.tick': 1 } },
    });
    expect(result.violations).toEqual(['src/worker.ts › Worker.route: 1, allowed 0']);
    expect(result.stale).toEqual([]);
    expect(result.unexplained).toEqual([]);
    expect(result.sampleSize).toBe(3);
    expect(result.outsideProgram).toEqual([]);
    expect(result.found).toBe(2);
  });

  it('a stale and an unexplained allowance are separate answers', () => {
    const result = evaluateHandBuiltErrors(config, {
      'src/worker.ts': { reason: 'background', sites: { 'Worker.tick': 2, 'Worker.route': 1 } },
    });
    expect(result.violations).toEqual([]);
    expect(result.stale).toEqual(['src/worker.ts › Worker.tick: allowed 2, actually 1']);
    expect(result.unexplained).toEqual(['src/worker.ts']);
  });

  it('an allowance entry of the wrong shape is unexplained, not a TypeError in the middle of the comparison', () => {
    const result = evaluateHandBuiltErrors(config, {
      'src/worker.ts': null,
      'src/other.ts': { reason },
      'src/third.ts': { reason, sites: { 'X.y': 'two' } },
    } as unknown as Parameters<typeof evaluateHandBuiltErrors>[1]);
    expect([...result.unexplained].sort()).toEqual(['src/other.ts', 'src/third.ts', 'src/worker.ts']);
    // An entry without sites allows nothing: the violations are visible as without it.
    expect(result.violations).toContain('src/worker.ts › Worker.route: 1, allowed 0');
  });

  it('a file that is judged but not visible to the build is "not checked", not "clean"', () => {
    const result = evaluateHandBuiltErrors(config, {}, { include: (file) => !file.includes('/testing/') });
    expect(result.outsideProgram).toEqual(['src/worker.spec.ts']);
  });

  it('lowering by sites: only down, zeros and empty files go away, the reason is kept', () => {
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

  it('the control example finds each form with the same build', () => {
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
    'a control example path outside the root (%s) is a clear refusal, not "did not get into the program"',
    (controlPath) => {
      expect(() => checkHandBuiltErrorControl(config, controlPath)).toThrow(
        /relative to the project root without "\.\."/,
      );
    },
  );

  it('a control example path with backslashes under the root is accepted', () => {
    expect(checkHandBuiltErrorControl(config, 'src\\arch-gates-control\\x.ts').sites).toEqual(
      HAND_BUILT_ERROR_CONTROL_SITES,
    );
  });

  it('a build without the standard library: the control is red, not "no violations"', () => {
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
 * 0.5.0: a member of a module object literal is named by a path, not `(module)`;
 * `Reflect.construct` is the same hand-built error. Next to them in the fixture are forms whose name
 * does NOT change (a literal inside a function and a class method, a literal in
 * an argument of a call assigned to a constant), and non-errors.
 */
describe('evaluateHandBuiltErrors: sites in object literals and Reflect.construct', () => {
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
    // An own Reflect namespace: the declaration is a namespace, but not from lib.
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

  it('a literal member — by the path from a constant, default or <literal>; inside a function and a class — the previous name', () => {
    const { actual } = evaluateHandBuiltErrors({ root: project.root }, {});
    expect(Object.fromEntries(actual.get('src/literals.ts') ?? [])).toEqual({
      'handlers.run': 1,
      'handlers.nested.deep': 1,
      'handlers.lazy': 1,
      inside: 1,
      'Holder.make': 1,
      '<literal>.run': 1,
      made: 1,
      'outer.run': 1,
      reflected: 1,
      reflectedSub: 1,
    });
    expect(Object.fromEntries(actual.get('src/default-export.ts') ?? [])).toEqual({ 'default.run': 1 });
  });

  it('an own object named Reflect is not the standard Reflect.construct', () => {
    const { actual } = evaluateHandBuiltErrors({ root: project.root }, {});
    expect(actual.has('src/shadow-reflect.ts')).toBe(false);
    expect(actual.has('src/own-namespace.ts')).toBe(false);
  });
});
