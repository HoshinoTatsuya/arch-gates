import { parseSourceFile } from '../ast/parse-source-file';
import { envNamesOfArtifact } from '../delivery/env-names-of-artifact';
import { requiredEnvOf } from '../delivery/required-env-of';
import { failureText } from '../errors/failure-text';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * A required environment variable is set in EACH delivery artifact
 * (compose, Helm, manifests, `.env.example`, Dockerfile). A new required
 * variable is a startup refusal in production, and an edit in the code does not notify
 * the artifacts about it: the container honestly fails, and the operator has nowhere
 * to set the variable. The list is read from the validator (`requiredEnvOf`), not
 * repeated here.
 */
export function evaluateEnvInArtifacts(
  config: ArchConfig,
  options: {
    readonly validator: { readonly file: string; readonly symbol: string };
    readonly artifacts: ReadonlyArray<string | { readonly path: string; readonly service?: string }>;
    readonly loadYaml: (text: string) => unknown;
  },
): {
  readonly required: readonly string[];
  readonly artifacts: number;
  readonly violations: readonly string[];
} {
  const violations: string[] = [];
  let required: readonly string[] = [];
  try {
    required = requiredEnvOf(parseSourceFile(config, options.validator.file), options.validator.symbol);
  } catch (error) {
    violations.push(
      `${options.validator.file}#${options.validator.symbol}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (required.length === 0 && violations.length === 0) {
    violations.push(
      `${options.validator.file}#${options.validator.symbol}: zero required variables — the sample degenerated`,
    );
  }
  for (const raw of options.artifacts) {
    const artifact = typeof raw === 'string' ? { path: raw } : raw;
    let names: Set<string>;
    try {
      names = envNamesOfArtifact(config.root, artifact, options.loadYaml);
    } catch (error) {
      violations.push(`${artifact.path}: not read — ${failureText(error)}`);
      continue;
    }
    const label = artifact.service === undefined ? artifact.path : `${artifact.path} › ${artifact.service}`;
    for (const name of required) {
      if (!names.has(name)) {
        violations.push(
          `${label}: no ${name} — required by the validator ${options.validator.file}#${options.validator.symbol}`,
        );
      }
    }
  }
  return { required, artifacts: options.artifacts.length, violations };
}
