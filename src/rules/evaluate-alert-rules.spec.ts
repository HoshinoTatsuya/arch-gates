import { createRequire } from 'node:module';

import { fixtureProject } from '../testing/fixture-project';
import { evaluateAlertRules } from './evaluate-alert-rules';

const { load } = createRequire(__filename)('js-yaml') as { load: (text: string) => unknown };

/**
 * Урок «файл правил Prometheus отвергается целиком»: покрытие и синтаксис —
 * разные утверждения. promtool здесь — подделка с тем же контрактом (код 0 —
 * правила разобраны, иначе текст ошибки): настоящий promtool в окружении
 * сборки пакета не стоит, и на нём гейт НЕ проверен.
 */
describe('evaluateAlertRules', () => {
  const project = fixtureProject({
    'src/metrics.ts': [
      "import { Counter, Histogram } from 'prom-client';",
      "export const failed = new Counter({ name: 'jobs_failed_total', help: 'x' });",
      "export const latency = new Histogram({ name: 'job_latency_seconds', help: 'x' });",
      "export const seen = meter.createCounter('queue.task.seen');",
      "export const quiet = new Counter({ name: 'debug_events_total', help: 'x' });",
      // Префикс чужой метрики (`jobs_failed_total`), а не она сама с суффиксом: не покрыта.
      "export const jobs = new Counter({ name: 'jobs', help: 'x' });",
      "export const dynamic = new Counter({ name: PREFIX + 'x', help: 'x' });",
      'declare const meter: { createCounter(name: string): unknown };',
      'declare const PREFIX: string;',
    ].join('\n'),
    'deploy/rules.yml': [
      'groups:',
      '  - name: jobs',
      '    rules:',
      '      - alert: JobsFailing',
      '        expr: rate(jobs_failed_total[5m]) > 0',
      '      - record: job:latency:p99',
      '        expr: histogram_quantile(0.99, rate(job_latency_seconds_bucket[5m]))',
    ].join('\n'),
    'deploy/broken.yml': 'groups:\n  - name: x\n    rules:\n      - alert: Broken\n        expr: BROKEN(\n',
    'fake-promtool.cjs': [
      "const fs = require('node:fs');",
      'const files = process.argv.slice(4);',
      "const bad = files.filter((file) => fs.readFileSync(file, 'utf8').includes('BROKEN('));",
      "if (bad.length > 0) { console.error(`FAILED: ${bad.join(', ')}: parse error`); process.exit(1); }",
      "console.log('SUCCESS');",
    ].join('\n'),
  });
  afterAll(() => project.cleanup());
  const fake = [process.execPath, 'fake-promtool.cjs'];

  it('метрика без правила — непокрытая; «только наблюдение» с причиной её снимает; имя не литералом — проблема', () => {
    const result = evaluateAlertRules(
      { root: project.root },
      {
        rulesFiles: ['deploy/rules.yml'],
        loadYaml: load,
        promtool: fake,
        observeOnly: { debug_events_total: 'отладочный счётчик, решения по нему не принимаются' },
      },
    );
    expect(result.metrics).toEqual([
      'debug_events_total',
      'job_latency_seconds',
      'jobs',
      'jobs_failed_total',
      'queue_task_seen',
    ]);
    expect(result.rules).toBe(2);
    expect(result.uncovered).toEqual(['jobs', 'queue_task_seen']);
    expect(result.problems).toEqual([
      'src/metrics.ts:7: имя метрики не литералом — покрытие правилами не проверить',
    ]);
    expect({ stale: result.stale, unexplained: result.unexplained, syntax: result.syntax }).toEqual({
      stale: [],
      unexplained: [],
      syntax: 'ok',
    });
  });

  it('устаревшая и короткая запись «только наблюдение» — отдельные ответы', () => {
    const result = evaluateAlertRules(
      { root: project.root },
      {
        rulesFiles: ['deploy/rules.yml'],
        loadYaml: load,
        promtool: fake,
        observeOnly: {
          jobs_failed_total: 'покрыта правилом — запись лишняя и устарела',
          gone_total: 'коротко',
        },
      },
    );
    expect({ stale: result.stale, unexplained: result.unexplained }).toEqual({
      stale: ['jobs_failed_total', 'gone_total'],
      unexplained: ['gone_total'],
    });
  });

  it('синтаксис: ошибка promtool — failed с текстом; promtool не найден — unchecked, а не ok', () => {
    const failed = evaluateAlertRules(
      { root: project.root },
      {
        rulesFiles: ['deploy/rules.yml', 'deploy/broken.yml'],
        loadYaml: () => ({ groups: [] }),
        promtool: fake,
      },
    );
    expect({ syntax: failed.syntax, output: failed.syntaxOutput }).toEqual({
      syntax: 'failed',
      output: 'FAILED: deploy/broken.yml: parse error',
    });
    const missing = evaluateAlertRules(
      { root: project.root },
      { rulesFiles: ['deploy/rules.yml'], loadYaml: load, promtool: ['promtool-которого-нет'] },
    );
    expect({ syntax: missing.syntax, output: missing.syntaxOutput }).toEqual({
      syntax: 'unchecked',
      output: 'promtool-которого-нет не найден — синтаксис правил НЕ проверен',
    });
  });
});
