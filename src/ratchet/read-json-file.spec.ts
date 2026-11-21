import { fixtureProject } from '../testing/fixture-project';
import { readJsonFile } from './read-json-file';

/** Аудит 15.11.2026: битый JSON allowlist отказывал без пути — не видно, какой из файлов сломан. */
describe('readJsonFile', () => {
  it('битый JSON — отказ с путём файла; верный — значение; нет файла — отказ или значение по умолчанию', () => {
    const project = fixtureProject({ 'allow/bad.json': '{"a": 1,}', 'allow/ok.json': '{"a": 1}' });
    try {
      const config = { root: project.root };
      expect(() => readJsonFile(config, 'allow/bad.json')).toThrow(/^allow\/bad\.json: JSON не разобран — /);
      expect(readJsonFile(config, 'allow/ok.json')).toEqual({ a: 1 });
      expect(() => readJsonFile(config, 'allow/none.json')).toThrow('нет файла allow/none.json');
      expect(readJsonFile(config, 'allow/none.json', {})).toEqual({});
    } finally {
      project.cleanup();
    }
  });
});
