import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/**
 * Среда исполнения Node у функций без образа: `serverless.yml` (`runtime:
 * nodejs18.x`), шаблоны SAM/CloudFormation (`Runtime: nodejs18.x`), Terraform
 * (`runtime = "nodejs18.x"`), Yandex Cloud Functions (`runtime: nodejs18`).
 * Читается текстом, а не как YAML: у CloudFormation свои теги (`!Ref`), у
 * Terraform — HCL. Среда `nodejs` без мажора и подстановка (`${var.runtime}`,
 * `${self:custom.runtime}`) — нарушение: какой Node поедет, из файла не видно.
 * До 0.10 этих видов у гейта не было вовсе: функция на Node 18 проходила
 * «закрепления не ниже пола».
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
          problems.push(`${path}: среда «${value}» без мажора — версию Node не определить`);
        } else {
          pins.push({ at: `${path}: runtime ${value}`, major: Number(node[1]) });
        }
      } else if (/[$]|\{\{/.test(value)) {
        problems.push(`${path}: среда задана подстановкой «${value}» — версию Node не определить`);
      }
    }
  }
  return { pins, problems };
}
