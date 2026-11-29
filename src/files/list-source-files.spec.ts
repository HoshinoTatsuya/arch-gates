import { evaluateOneDeclarationPerFile } from '../rules/evaluate-one-declaration-per-file';
import { evaluateTestsRunInGroups } from '../rules/evaluate-tests-run-in-groups';
import { evaluateWallClockInSpecs } from '../rules/evaluate-wall-clock-in-specs';
import { isProductionFile, isSpecFile } from '../rules/is-production-file';
import { fixtureProject } from '../testing/fixture-project';
import { listSourceFiles } from './list-source-files';

/**
 * Source extensions (0.5.0): `.tsx`, `.mts`, `.cts` used to drop out of
 * the sample of all gates silently. The fixture holds next to them what does NOT belong to the sample
 * (declaration files of all kinds, `.js`), otherwise removing the filter would not go red.
 */
describe('TypeScript sources of all extensions', () => {
  const project = fixtureProject({
    'src/a.ts': 'export const a = 1;\n',
    'src/view.tsx': 'export const A = (): unknown => <div>{1}</div>;\nexport const B = 2;\n',
    'src/esm.mts': 'export const c = 1;\n',
    'src/cjs.cts': 'export const d = 1;\n',
    'src/types.d.ts': 'export declare const e: number;\n',
    'src/types.d.mts': 'export declare const f: number;\n',
    'src/types.d.cts': 'export declare const g: number;\n',
    'src/styles.d.css.ts': 'declare const h: string;\nexport default h;\n',
    'src/legacy.js': 'module.exports = 1;\n',
    'src/button.spec.tsx': 'const t = Date.now();\nexpect(Date.now() - t).toBeLessThan(5);\n',
    'src/esm.test.mts': 'it("x", () => undefined);\n',
  });
  afterAll(() => project.cleanup());
  const config = { root: project.root };

  it('sample: .ts, .tsx, .mts, .cts; without declaration files and .js', () => {
    expect(listSourceFiles(config)).toEqual([
      'src/a.ts',
      'src/button.spec.tsx',
      'src/cjs.cts',
      'src/esm.mts',
      'src/esm.test.mts',
      'src/view.tsx',
    ]);
  });

  it('a spec of any extension is a spec, not production code', () => {
    for (const file of ['src/button.spec.tsx', 'src/esm.test.mts', 'src/x.e2e-spec.cts', 'src/y.spec.ts']) {
      expect({ file, spec: isSpecFile(file), production: isProductionFile(file) }).toEqual({
        file,
        spec: true,
        production: false,
      });
    }
    expect(isSpecFile('src/view.tsx')).toBe(false);
    expect(isSpecFile('src/spec.tsx.bak')).toBe(false);
  });

  it('.tsx is parsed as TSX: the gates see its entities and specs', () => {
    const declarations = evaluateOneDeclarationPerFile(config, {});
    expect(declarations.actual).toEqual({ 'src/view.tsx': 2 });
    const clock = evaluateWallClockInSpecs(config, {});
    expect(clock.sampleSize).toBe(2);
    expect(clock.actual).toEqual({ 'src/button.spec.tsx': 1 });
  });

  it.each(['jest.config.mts', 'jest.config.cts'])(
    'jest configuration %s is judged by the worker ceiling',
    (name) => {
      const jest = fixtureProject({
        'package.json': JSON.stringify({ scripts: { test: 'jest-groups -- jest' } }),
        [name]: "export default { maxWorkers: '100%' };\n",
      });
      try {
        expect(evaluateTestsRunInGroups({ root: jest.root }, { hooks: [] }).violations).toEqual([
          `${name}: maxWorkers is not set to a number ≤2 (${"'100%'"})`,
        ]);
      } finally {
        jest.cleanup();
      }
    },
  );
});
