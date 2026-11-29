import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/**
 * The Node runtime of functions without an image: `serverless.yml` (`runtime:
 * nodejs18.x`), SAM/CloudFormation templates (`Runtime: nodejs18.x`), Terraform
 * (`runtime = "nodejs18.x"`), Yandex Cloud Functions (`runtime: nodejs18`).
 * It is read as text, not as YAML: CloudFormation has its own tags (`!Ref`),
 * Terraform is HCL. A `nodejs` runtime without a major and a substitution (`${var.runtime}`,
 * `${self:custom.runtime}`) are a violation: which Node ships is not visible from the file.
 * Before 0.10 the gate did not have these kinds at all: a function on Node 18 passed as
 * "pins not below the floor".
 */
export function readServerlessRuntimes(paths: readonly string[], read: (path: string) => string): Reading {
  const pins: Pin[] = [];
  const problems: string[] = [];
  const RUNTIME =
    /(?:^|[\s{,;-])["']?(?:runtime|Runtime)["']?\s*[:=]\s*["']?(\$\{[^}]*\}|\{\{[^}]*\}\}|[^\s"'#,}]+)/gm;
  for (const path of paths) {
    for (const match of read(path).matchAll(RUNTIME)) {
      const value = match[1] ?? '';
      const node = /^nodejs(\d+)?(?:\.x)?$/i.exec(value);
      if (node !== null) {
        if (node[1] === undefined) {
          problems.push(
            `${path}: runtime "${value}" without a major — the Node version cannot be determined`,
          );
        } else {
          pins.push({ at: `${path}: runtime ${value}`, major: Number(node[1]) });
        }
      } else if (/[$]|\{\{/.test(value)) {
        problems.push(
          `${path}: runtime set by a substitution "${value}" — the Node version cannot be determined`,
        );
      }
    }
  }
  return { pins, problems };
}
