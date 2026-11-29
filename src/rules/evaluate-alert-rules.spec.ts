import { createRequire } from 'node:module';

import { fixtureProject } from '../testing/fixture-project';
import { evaluateAlertRules } from './evaluate-alert-rules';

const { load } = createRequire(__filename)('js-yaml') as { load: (text: string) => unknown };

/**
 * The lesson "a Prometheus rules file is rejected as a whole": coverage and syntax are
 * different assertions. promtool here is a fake with the same contract (code 0 —
 * the rules are parsed, otherwise the error text): the real promtool is not installed in the
 * package build environment, and the gate is NOT checked against it.
 */
describe('evaluateAlertRules', () => {
  const project = fixtureProject({
    'src/metrics.ts': [
      "import { Counter, Histogram } from 'prom-client';",
      "export const failed = new Counter({ name: 'jobs_failed_total', help: 'x' });",
      "export const latency = new Histogram({ name: 'job_latency_seconds', help: 'x' });",
      "export const seen = meter.createCounter('queue.task.seen');",
      "export const quiet = new Counter({ name: 'debug_events_total', help: 'x' });",
      // A prefix of another metric (`jobs_failed_total`), not that metric itself with a suffix: not covered.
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

  it('a metric without a rule is uncovered; "observe only" with a reason lifts it; a name that is not a literal is a problem', () => {
    const result = evaluateAlertRules(
      { root: project.root },
      {
        rulesFiles: ['deploy/rules.yml'],
        loadYaml: load,
        promtool: fake,
        observeOnly: { debug_events_total: 'a debug counter, no decisions are made from it' },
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
      'src/metrics.ts:7: the metric name is not a literal — rule coverage cannot be checked',
    ]);
    expect({ stale: result.stale, unexplained: result.unexplained, syntax: result.syntax }).toEqual({
      stale: [],
      unexplained: [],
      syntax: 'ok',
    });
  });

  it('a stale and a short "observe only" entry are separate answers', () => {
    const result = evaluateAlertRules(
      { root: project.root },
      {
        rulesFiles: ['deploy/rules.yml'],
        loadYaml: load,
        promtool: fake,
        observeOnly: {
          jobs_failed_total: 'covered by a rule — the entry is extra and stale',
          gone_total: 'short',
        },
      },
    );
    expect({ stale: result.stale, unexplained: result.unexplained }).toEqual({
      stale: ['jobs_failed_total', 'gone_total'],
      unexplained: ['gone_total'],
    });
  });

  it('syntax: a promtool error is failed with the text; promtool not found is unchecked, not ok', () => {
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
      { rulesFiles: ['deploy/rules.yml'], loadYaml: load, promtool: ['promtool-that-does-not-exist'] },
    );
    expect({ syntax: missing.syntax, output: missing.syntaxOutput }).toEqual({
      syntax: 'unchecked',
      output: 'promtool-that-does-not-exist not found — the rule syntax is NOT checked',
    });
  });
});
