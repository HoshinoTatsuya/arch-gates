import type { GateRun } from '../types/gate-run.type';
import { violationLocation } from './violation-location';

/**
 * Отчёт гейтов в SARIF 2.1.0 — формат, который показывают интерфейсы MR
 * (GitLab Code Quality через конвертер, GitHub code scanning): каждое
 * нарушение — `result` с правилом и местом (`violationLocation`). Правило без
 * нарушений — в `rules` без результатов: видно, что оно гонялось.
 */
export function toSarif(
  runs: readonly GateRun[],
  tool = '@hoshinotatsuya/arch-gates',
): Record<string, unknown> {
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: { driver: { name: tool, rules: runs.map((run) => ({ id: run.rule, name: run.rule })) } },
        results: runs.flatMap((run) =>
          run.violations.map((violation) => {
            const location = violationLocation(violation);
            return {
              ruleId: run.rule,
              level: 'error',
              message: { text: location.message },
              ...(location.file === null
                ? {}
                : {
                    locations: [
                      {
                        physicalLocation: {
                          artifactLocation: { uri: location.file },
                          ...(location.line === null ? {} : { region: { startLine: location.line } }),
                        },
                      },
                    ],
                  }),
            };
          }),
        ),
      },
    ],
  };
}
