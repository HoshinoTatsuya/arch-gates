#!/usr/bin/env bash
# Матрица потребителей: собранный пакет (npm pack) ставится в одноразовые
# проекты с typescript 5.9, 6.0 и 7.0 (latest), CJS (nodenext) и ESM (nodenext,
# "type": "module"), везде strict + skipLibCheck: false (декларации пакета
# проверяет tsc потребителя). В каждом:
#  - tsc по коду, который пользуется корнем, `./rules` и `./internals`;
#  - движок разбора (`typescriptEngine()`): 5.9 и 6.0 — typescript проекта,
#    7.0 — @typescript/typescript6 (главный вход typescript 7 без JS API);
#  - находки правил с разбором TypeScript на одной фикстуре — ОДИНАКОВЫЕ у всех
#    версий (сравнение разобранного JSON с ответом первого случая);
#  - в CJS — правила настоящим jest 30.5.2 (спека на JS: ts-jest с TS 7 не
#    работает), все проверки зелёные и их число одинаковое.
#
# Запуск: scripts/consumer-matrix.sh (pnpm run test:consumers) — только под
# общей блокировкой прогонов. Каталоги — из mkdtemp, удаляются в конце.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/arch-gates-consumers-XXXXXX")"
cleanup() {
  case "${WORK}" in
    "${TMPDIR:-/tmp}"/arch-gates-consumers-*) rm -rf "${WORK}" ;;
  esac
}
trap cleanup EXIT

(cd "${ROOT}" && pnpm run build >/dev/null && npm pack --silent --pack-destination "${WORK}" >/dev/null)
TARBALL="$(ls "${WORK}"/hoshinotatsuya-arch-gates-*.tgz)"

CONSUMER_TS="import {
  evaluateOneDeclarationPerFile,
  findWallClockIntervals,
  typescriptEngine,
  type ArchConfig,
  type ParsedSource,
  type TypescriptEngine,
} from '@hoshinotatsuya/arch-gates';
import { rules } from '@hoshinotatsuya/arch-gates/rules';
import {
  createProgram,
  findHandBuiltErrors,
  parseSourceFile,
  parseTsconfig,
  type ParsedTsconfig,
  type TypeProgram,
} from '@hoshinotatsuya/arch-gates/internals';

// skipLibCheck прячет ошибки в декларациях пакета, а нерезолвящийся импорт в них
// молча становится any. Утверждение ниже не компилируется, если экспорт стал any.
type IsAny<T> = 0 extends 1 & T ? true : false;
type NotAny<T> = IsAny<T> extends true ? never : true;
export const typed: [
  NotAny<ParsedSource>, NotAny<TypeProgram>, NotAny<ParsedTsconfig>, NotAny<TypescriptEngine>,
  NotAny<ReturnType<typeof parseSourceFile>>, NotAny<ReturnType<typeof createProgram>>, NotAny<typeof rules>,
] = [true, true, true, true, true, true, true];

const config: ArchConfig = { root: 'fixture' };
export const engine: TypescriptEngine = typescriptEngine();
export const source: ParsedSource = parseSourceFile(config, 'src/one.ts');
export const intervals = findWallClockIntervals(source);
export const program: TypeProgram = createProgram(config, 'tsconfig.json');
export const errors = findHandBuiltErrors(program, config.root, program.getSourceFiles());
export const files: readonly string[] = parseTsconfig(config, 'tsconfig.json').fileNames;
export const verdict = evaluateOneDeclarationPerFile(config, {});
"

# Находки правил с разбором TypeScript на фикстуре — JSON для сравнения между версиями.
JUDGE_BODY="const config = { root: process.cwd() + '/fixture', ratchetFormatter: 'none' };
const findings = {
  oneDeclaration: g.evaluateOneDeclarationPerFile(config, {}),
  wallClock: g.evaluateWallClockInSpecs(config, {}),
  sessions: g.evaluateSessionSettings(config, {}),
  suppressions: g.evaluateTypeCheckSuppressions(config, ['tsconfig.json']),
  handBuilt: (({ actual, ...rest }) => ({ ...rest, actual: [...actual].map(([f, s]) => [f, [...s]]) }))(
    g.evaluateHandBuiltErrors(config, {}, { tsconfig: 'tsconfig.json' }),
  ),
};
process.stdout.write(JSON.stringify({ engine: g.typescriptEngine(), findings }));"

SPEC_JS="const { resolve } = require('node:path');
const { rules } = require('@hoshinotatsuya/arch-gates/rules');
const ARCH = { root: resolve(__dirname, 'fixture') };
rules.oneDeclarationPerFile(ARCH, { allowlist: 'one-declaration.json', minSample: 2 });
rules.specsDoNotTimeWithWallClock(ARCH, { allowlist: 'wall-clock.json', minSample: 0 });
rules.sessionSettingsUnderPooler(ARCH, { allowlist: 'sessions.json', minSample: 2 });
rules.handBuiltErrorsOffWire(ARCH, { allowlist: 'hand-built.json', minSample: 1, tsconfig: 'tsconfig.json' });
rules.typeCheckNotSuppressed(ARCH, { tsconfigs: { 'tsconfig.json': 3 } });
"

write_fixture() {
  local dir="$1/fixture"
  mkdir -p "${dir}/src"
  cat >"${dir}/tsconfig.json" <<'JSON'
{ "compilerOptions": { "strict": true, "target": "es2022", "module": "commonjs", "lib": ["es2022", "dom"], "types": [], "outDir": "dist" }, "include": ["src"] }
JSON
  printf '%s\n' "export const a = 1;" "export function fail(): Error { return new Error('x'); }" >"${dir}/src/one.ts"
  printf '%s\n' "export const b = 2;" >"${dir}/src/two.ts"
  printf '%s\n' "export const reset = 'RESET app.tenant';" "export const local = 'SET LOCAL app.tenant = 1';" >"${dir}/src/session.ts"
  printf '%s\n' "const at = Date.now();" "export const took = Date.now() - at;" >"${dir}/src/timing.spec.ts"
  local reason='консьюмер-матрица: допущение фикстуры с длинной честной причиной'
  printf '{"src/one.ts":{"count":2,"reason":"%s: константа и функция ошибки"},"src/session.ts":{"count":2,"reason":"%s: два оператора SQL рядом"}}\n' "${reason}" "${reason}" >"${dir}/one-declaration.json"
  printf '{"src/timing.spec.ts":{"count":1,"reason":"%s"}}\n' "${reason}" >"${dir}/wall-clock.json"
  printf '{"src/session.ts":{"count":1,"reason":"%s"}}\n' "${reason}" >"${dir}/sessions.json"
  printf '{"src/one.ts":{"reason":"%s","sites":{"fail":1}}}\n' "${reason}" >"${dir}/hand-built.json"
}

failures=0
fail() {
  echo "$1"
  failures=$((failures + 1))
}
REFERENCE=""
run_case() {
  local label="$1" type="$2" typescript="$3" expected_engine="$4"
  local dir="${WORK}/${label}"
  mkdir -p "${dir}/src"
  cat >"${dir}/package.json" <<JSON
{
  "name": "consumer-${label}",
  "private": true,
  "type": "${type}",
  "dependencies": { "@hoshinotatsuya/arch-gates": "file:${TARBALL}" },
  "devDependencies": {
    "@jest/globals": "30.5.2",
    "@types/node": "26.6.6",
    "jest": "30.5.2",
    "typescript": "${typescript}"
  }
}
JSON
  cat >"${dir}/pnpm-workspace.yaml" <<'YAML'
packages:
  - '.'
allowBuilds:
  '@parcel/watcher': false
YAML
  cat >"${dir}/tsconfig.json" <<'JSON'
{
  "compilerOptions": {
    "module": "nodenext",
    "moduleResolution": "nodenext",
    "target": "es2024",
    "strict": true,
    "exactOptionalPropertyTypes": true,
    "skipLibCheck": false,
    "types": ["node"],
    "noEmit": true
  },
  "include": ["src"]
}
JSON
  printf '%s' "${CONSUMER_TS}" >"${dir}/src/consumer.ts"
  write_fixture "${dir}"
  (cd "${dir}" && pnpm install --prefer-offline --silent >"${dir}/install.log" 2>&1) || {
    fail "${label}: установка не прошла"; tail -5 "${dir}/install.log"; return
  }
  # Ошибки ЧУЖИХ деклараций — не про пакет: красное — только декларации пакета и код потребителя.
  local status=0
  (cd "${dir}" && node_modules/.bin/tsc -p tsconfig.json >"${dir}/tsc.log" 2>&1) || status=$?
  local ours foreign
  ours="$(grep -E 'error TS[0-9]+' "${dir}/tsc.log" | grep -E '(@hoshinotatsuya/arch-gates/|(^|/)src/consumer\.ts\()' || true)"
  foreign="$(grep -cE 'error TS[0-9]+' "${dir}/tsc.log" || true)"
  if [[ -n "${ours}" ]]; then
    fail "${label}: tsc — КРАСНЫЙ в декларациях пакета или коде потребителя"; printf '%s\n' "${ours}" | head -8
  elif [[ "${status}" -ne 0 && "${foreign}" -eq 0 ]]; then
    fail "${label}: tsc — код ${status} без разобранных ошибок"; head -8 "${dir}/tsc.log"
  else
    echo "${label}: tsc ${typescript} (skipLibCheck: false) — пакет и код зелёные; ошибок чужих деклараций: ${foreign}"
  fi
  # Находки тем условием загрузки, которое выбирает проект (require или import).
  local load="const g = require('@hoshinotatsuya/arch-gates');" input=commonjs
  if [[ "${type}" == "module" ]]; then
    load="const g = await import('@hoshinotatsuya/arch-gates');"
    input=module
  fi
  if ! (cd "${dir}" && node --input-type="${input}" -e "${load}
${JUDGE_BODY}" >"${dir}/judge.json" 2>"${dir}/judge.log"); then
    fail "${label}: оценка правил упала"; head -5 "${dir}/judge.log"; return
  fi
  local engine
  engine="$(node -e "const r=JSON.parse(require('node:fs').readFileSync(process.argv[1],'utf8')); process.stdout.write(r.engine.module+' '+r.engine.version)" "${dir}/judge.json")"
  if [[ "${engine}" == "${expected_engine}" ]]; then
    echo "${label}: движок — ${engine}"
  else
    fail "${label}: движок — «${engine}», ожидался «${expected_engine}»"
  fi
  if [[ -z "${REFERENCE}" ]]; then
    REFERENCE="${dir}/judge.json"
    # Эталон не выродился: находки есть у каждого правила.
    if node -e "
      const f = JSON.parse(require('node:fs').readFileSync(process.argv[1], 'utf8')).findings;
      const ok = f.oneDeclaration.violations.length === 2 && f.wallClock.violations.length === 1 &&
        f.sessions.violations.length === 1 && f.handBuilt.found === 1 && f.suppressions.violations.length === 0;
      process.exit(ok ? 0 : 1);
    " "${REFERENCE}"; then
      echo "${label}: эталон находок — у каждого правила ровно ожидаемое"
    else
      fail "${label}: эталон находок НЕ ТАКОЙ: $(head -c 600 "${REFERENCE}")"
    fi
  elif node -e "
    const read = (p) => JSON.parse(require('node:fs').readFileSync(p, 'utf8')).findings;
    process.exit(require('node:util').isDeepStrictEqual(read(process.argv[1]), read(process.argv[2])) ? 0 : 1);
  " "${REFERENCE}" "${dir}/judge.json"; then
    echo "${label}: находки — как у эталона"
  else
    fail "${label}: находки ОТЛИЧАЮТСЯ от эталона: $(head -c 600 "${dir}/judge.json")"
  fi
  if [[ "${type}" == "commonjs" ]]; then
    printf '%s' "${SPEC_JS}" >"${dir}/rules.spec.js"
    printf '%s\n' "module.exports = { testEnvironment: 'node', roots: ['<rootDir>'], testMatch: ['<rootDir>/rules.spec.js'], transform: {}, maxWorkers: 2 };" >"${dir}/jest.config.js"
    (cd "${dir}" && node_modules/.bin/jest --maxWorkers=2 --json --outputFile=jest.json >"${dir}/jest.log" 2>&1) || true
    local summary
    summary="$(node -e "const r=require('${dir}/jest.json'); console.log(r.numPassedTests+' '+r.numFailedTests+' '+r.numPendingTests)" 2>/dev/null || echo 'нет отчёта')"
    if [[ "${summary}" == "${JEST_EXPECTED:-}" || ( -z "${JEST_EXPECTED:-}" && "${summary}" =~ ^[1-9][0-9]*\ 0\ 0$ ) ]]; then
      JEST_EXPECTED="${summary}"
      echo "${label}: правила под jest 30.5.2 — зелёные (пройдено ${summary%% *})"
    else
      fail "${label}: правила под jest — НЕ ТАК: «${summary}», ожидалось «${JEST_EXPECTED:-N 0 0}»"
      grep -E -A6 '●' "${dir}/jest.log" | head -40
    fi
  fi
}

run_case cjs-ts5.9 commonjs 5.9.3 'typescript 5.9.3'
run_case esm-ts5.9 module 5.9.3 'typescript 5.9.3'
run_case cjs-ts6.0 commonjs 6.0.3 'typescript 6.0.3'
run_case esm-ts6.0 module 6.0.3 'typescript 6.0.3'
run_case cjs-ts7.0 commonjs 7.0.2 '@typescript/typescript6 6.0.3'
run_case esm-ts7.0 module 7.0.2 '@typescript/typescript6 6.0.3'

if [[ "${failures}" -gt 0 ]]; then
  echo "матрица потребителей: красных ${failures}"
  exit 1
fi
echo "матрица потребителей: все зелёные"
