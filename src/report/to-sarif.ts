import type { GateRun } from '../types/gate-run.type';
import { violationLocation } from './violation-location';

/**
 * The gate report in SARIF 2.1.0 — the format that MR interfaces show
 * (GitLab Code Quality through a converter, GitHub code scanning): each
 * violation is a `result` with the rule and the place (`violationLocation`). A rule without
 * violations is in `rules` without results: it is visible that it ran.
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
