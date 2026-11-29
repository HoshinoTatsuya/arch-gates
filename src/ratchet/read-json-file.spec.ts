import { fixtureProject } from '../testing/fixture-project';
import { readJsonFile } from './read-json-file';

/** Audit 15.11.2026: a broken allowlist JSON refused without a path — it was not visible which of the files was broken. */
describe('readJsonFile', () => {
  it('broken JSON is a refusal with the file path; a correct one is a value; no file is a refusal or the default value', () => {
    const project = fixtureProject({ 'allow/bad.json': '{"a": 1,}', 'allow/ok.json': '{"a": 1}' });
    try {
      const config = { root: project.root };
      expect(() => readJsonFile(config, 'allow/bad.json')).toThrow(/^allow\/bad\.json: JSON not parsed — /);
      expect(readJsonFile(config, 'allow/ok.json')).toEqual({ a: 1 });
      expect(() => readJsonFile(config, 'allow/none.json')).toThrow('no file allow/none.json');
      expect(readJsonFile(config, 'allow/none.json', {})).toEqual({});
    } finally {
      project.cleanup();
    }
  });
});
