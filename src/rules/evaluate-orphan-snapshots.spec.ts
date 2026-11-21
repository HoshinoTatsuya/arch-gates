import { fixtureProject } from '../testing/fixture-project';
import { evaluateOrphanSnapshots } from './evaluate-orphan-snapshots';

/** Урок «спека уехала — снимок осиротел, `jest --ci` падает при зелёных тестах». */
describe('evaluateOrphanSnapshots', () => {
  it('снимок без спеки рядом — нарушение; со спекой — нет; node_modules и excludeDirs не обходятся', () => {
    const project = fixtureProject({
      'src/a/__snapshots__/a.spec.ts.snap': '',
      'src/a/a.spec.ts': '',
      'src/b/__snapshots__/moved.spec.ts.snap': '',
      'src/b/__snapshots__/notes.md': '',
      'src/node_modules/x/__snapshots__/x.spec.ts.snap': '',
      'src/vendor/__snapshots__/v.spec.ts.snap': '',
    });
    try {
      expect(evaluateOrphanSnapshots({ root: project.root, excludeDirs: ['src/vendor'] })).toEqual({
        snapshots: 2,
        violations: [
          'src/b/__snapshots__/moved.spec.ts.snap: спеки src/b/moved.spec.ts нет — снимок осиротел (перенесите его вместе со спекой или удалите)',
        ],
      });
    } finally {
      project.cleanup();
    }
  });
});
