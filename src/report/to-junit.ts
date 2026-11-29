import type { GateRun } from '../types/gate-run.type';

/**
 * The gate report in JUnit XML (the MR test report in GitLab/Jenkins): a rule is a
 * `testsuite`, a violation is a `testcase` with a `failure`; a rule without violations is
 * one passing `testcase`, so that the run is visible rather than absent.
 */
export function toJUnit(runs: readonly GateRun[]): string {
  const escapeXml = (text: string): string =>
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const suites = runs.map((run) => {
    const cases =
      run.violations.length === 0
        ? [`    <testcase classname="${escapeXml(run.rule)}" name="no violations"/>`]
        : run.violations.map(
            (violation) =>
              `    <testcase classname="${escapeXml(run.rule)}" name="${escapeXml(violation)}"><failure message="${escapeXml(violation)}"/></testcase>`,
          );
    return `  <testsuite name="${escapeXml(run.rule)}" tests="${Math.max(1, run.violations.length)}" failures="${run.violations.length}">\n${cases.join('\n')}\n  </testsuite>`;
  });
  const failures = runs.reduce((sum, run) => sum + run.violations.length, 0);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="arch-gates" failures="${failures}">\n${suites.join('\n')}\n</testsuites>\n`;
}
