import { fixtureProject } from '../testing/fixture-project';
import { evaluateOrphanSnapshots } from './evaluate-orphan-snapshots';

/** The lesson "the spec moved — the snapshot is orphaned, `jest --ci` fails with green tests". */
describe('evaluateOrphanSnapshots', () => {
  it('a snapshot without a spec next to it is a violation; with a spec it is not; node_modules and excludeDirs are not walked', () => {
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
          'src/b/__snapshots__/moved.spec.ts.snap: no spec src/b/moved.spec.ts — the snapshot is orphaned (move it together with the spec or delete it)',
        ],
      });
    } finally {
      project.cleanup();
    }
  });
});
