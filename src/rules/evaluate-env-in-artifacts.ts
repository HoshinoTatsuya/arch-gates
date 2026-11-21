import { parseSourceFile } from '../ast/parse-source-file';
import { envNamesOfArtifact } from '../delivery/env-names-of-artifact';
import { requiredEnvOf } from '../delivery/required-env-of';
import { failureText } from '../errors/failure-text';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Обязательная переменная окружения задана в КАЖДОМ артефакте поставки
 * (compose, Helm, манифесты, `.env.example`, Dockerfile). Новая обязательная
 * переменная — это отказ старта в production, и правка в коде о ней
 * артефакты не уведомляет: контейнер честно падает, а задать переменную
 * оператору негде. Список читается из валидатора (`requiredEnvOf`), а не
 * повторяется здесь.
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
      `${options.validator.file}#${options.validator.symbol}: обязательных переменных ноль — выборка выродилась`,
    );
  }
  for (const raw of options.artifacts) {
    const artifact = typeof raw === 'string' ? { path: raw } : raw;
    let names: Set<string>;
    try {
      names = envNamesOfArtifact(config.root, artifact, options.loadYaml);
    } catch (error) {
      violations.push(`${artifact.path}: не прочитан — ${failureText(error)}`);
      continue;
    }
    const label = artifact.service === undefined ? artifact.path : `${artifact.path} › ${artifact.service}`;
    for (const name of required) {
      if (!names.has(name)) {
        violations.push(
          `${label}: нет ${name} — обязательна валидатором ${options.validator.file}#${options.validator.symbol}`,
        );
      }
    }
  }
  return { required, artifacts: options.artifacts.length, violations };
}
