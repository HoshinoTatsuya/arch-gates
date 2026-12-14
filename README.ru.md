# @hoshinotatsuya/arch-gates

[![npm](https://img.shields.io/npm/v/@hoshinotatsuya/arch-gates.svg)](https://www.npmjs.com/package/@hoshinotatsuya/arch-gates)
[![CI](https://github.com/HoshinoTatsuya/arch-gates/actions/workflows/ci.yml/badge.svg)](https://github.com/HoshinoTatsuya/arch-gates/actions/workflows/ci.yml)

[English version](README.md) · [Changelog](CHANGELOG.md)

Архитектурные правила TypeScript-проекта как обычные спеки jest. Правило, которое живёт только в
чек-листе ревью, не держит никто; правило-спека роняет сборку. Каждая фабрика регистрирует
`describe` в вашей спеке и проверяет всё дерево: одна сущность в файле, спеки без стенных часов,
нет `ts-ignore`, Node не ниже пола во всех закреплениях, jest только группами, разрушающий и
блокирующий DDL в миграциях drizzle только с записанной причиной, нет сессионного состояния под
пулером в режиме транзакций, нет осиротевших снимков jest, соотношения констант, покрытие метрик
правилами алертинга, обязательные переменные окружения в артефактах поставки, требования
Kubernetes к подам.

Общие принципы встроены в каждое правило — каждый из них закрывает способ, которым гейт молча
перестаёт проверять:

- **Выборка не выродилась.** Рядом с «нарушений нет» стоит «проверено больше N»: пустая выборка
  иначе неотличима от чистого дерева.
- **Храповик только вниз.** Исключения — в JSON-allowlist; `ARCH_UPDATE=1` понижает записанные
  числа до факта и никогда не вносит нового нарушителя (это ручная правка, видимая в диффе).
- **У исключения есть причина.** Устаревшая запись, причина короче порога, заглушка («TODO»,
  «temporary», «legacy»…) и одна фраза у нескольких записей — отказ.
- **«Не смог разобрать» — отказ, а не пропуск.** Нет каталога исходников, allowlist или
  tsconfig, не разобран скрипт оболочки или оператор SQL — нарушение.
- **Корень проекта — явный.** Вычисленный изнутри `node_modules` путь указал бы в пакет.
- **Правила проверяют себя.** Каждая фабрика (кроме гейтов миграций и пола Node) сначала судит
  той же функцией встроенную контрольную фикстуру: запрещённое обязано найтись, разрешённое — нет.

## Установка

```sh
pnpm add -D @hoshinotatsuya/arch-gates @jest/globals typescript
```

| Peer | Диапазон | Зачем |
|---|---|---|
| `typescript` | `>=5.9 <8` | правила с разбором исходников (на TypeScript 7 — встроенный `@typescript/typescript6`) |
| `@jest/globals` | `>=29` (необязательный) | вход `/rules`: фабрики регистрируют `describe`/`it` |

Отдельно — под конкретное правило: `drizzle-orm` (гейты миграций, разрешается от проекта),
`js-yaml` (правила, читающие YAML, принимают ваш `load`), `promtool` (синтаксис в `alertRules`).

## Быстрый старт

1. Один раз описать раскладку проекта:

<!-- example: examples/arch.config.ts -->
```ts
// src/architecture/arch.config.ts — the project layout every rule reads.
import { resolve } from 'node:path';
import type { ArchConfig } from '@hoshinotatsuya/arch-gates';

export const ARCH: ArchConfig = {
  // Explicit repository root: a path computed from node_modules would point inside the package.
  root: resolve(__dirname, '..', '..'),
  sourceRoots: ['src'],
  // Vendored code with its own rules is skipped by path, not by name.
  excludeDirs: ['src/vendor'],
  // How ARCH_UPDATE=1 formats the ratchet files it rewrites: 'biome' (default), 'prettier' or 'none'.
  ratchetFormatter: 'none',
};
```

2. Создать упомянутые allowlist'ы (начать с `{}`) и спеку:

<!-- example: examples/architecture.spec.ts -->
```ts
// src/architecture/architecture.spec.ts — each factory registers its own describe/it blocks.
import { load } from 'js-yaml';
import { rules } from '@hoshinotatsuya/arch-gates/rules';
import { ARCH } from './arch.config';

// One file — one top-level declaration. Exceptions live in a JSON ratchet with a reason each:
// { "src/legacy/helpers.ts": { "count": 3, "reason": "three parsers of one wire format, split when the format is versioned" } }
rules.oneDeclarationPerFile(ARCH, {
  allowlist: 'src/architecture/one-declaration.allowlist.json',
  minSample: 50, // the rule must see MORE than 50 files, otherwise "no violations" proves nothing
});

// Specs do not measure durations with Date.now(), performance.now(), hrtime, Temporal…
rules.specsDoNotTimeWithWallClock(ARCH, {
  allowlist: 'src/architecture/wall-clock.allowlist.json',
  minSample: 10,
});

rules.noEmptyDirectories(ARCH, { minVisited: 5 });

// No ts-nocheck / ts-ignore in any file of any tsc run, and every source file is covered by a tsconfig.
rules.typeCheckNotSuppressed(ARCH, { tsconfigs: { 'tsconfig.json': 50 } });

// Every jest call in package.json scripts and hooks goes through jest-groups or is a targeted run.
rules.testsRunInGroups(ARCH, {
  hooks: ['.husky/pre-commit'],
  minCalls: 0,
});

// Node >= 24 in Dockerfiles, CI, compose, .nvmrc, engines, @types/node and the lockfile.
rules.nodeVersionFloor(ARCH, {
  loadYaml: load,
  minPins: 2,
  floor: 24,
});
```

3. Запускать как любую спеку: `npx jest src/architecture --maxWorkers=2`. Первый прогон
   `oneDeclarationPerFile` и `specsDoNotTimeWithWallClock` перечислит всех нарушителей: имеющихся —
   записать в allowlist с причиной, остальных — исправить. Когда нарушитель исправлен,
   `ARCH_UPDATE=1 npx jest src/architecture` понизит записанное число.

## Правила (`@hoshinotatsuya/arch-gates/rules`)

Все пороги (`minSample`, `minVisited`, `minPins`…) — строгие нижние границы: правило красное, если
увидело не **больше** порога. Пути — от `ArchConfig.root`.

| Фабрика | Что проверяет | Опции (обязательные — жирным) | Allowlist |
|---|---|---|---|
| `oneDeclarationPerFile` | в рабочем коде (не спеках) одна сущность верхнего уровня; `export default <выражение>` считается, перегрузки — одна | **`allowlist`**, **`minSample`**, `legacyBaseline`, `minReasonLength` (30), `include` | `{файл: {count, reason}}`; голое `{файл: число}` — только из замороженной `legacyBaseline` |
| `specsDoNotTimeWithWallClock` | спеки не меряют длительность `Date.now`, `new Date`, `performance.*`, `process.hrtime`, `Temporal.Now`, `console.time*`, в том числе под псевдонимом | как выше | `{файл: {count, reason}}` |
| `noEmptyDirectories` | под исходниками нет пустых каталогов (`.DS_Store`, `.gitkeep` — не содержимое) | **`minVisited`**, `respectExcludeDirs` (false) | — (исключений нет намеренно) |
| `typeCheckNotSuppressed` | нет `ts-nocheck`/`ts-ignore` в файлах каждого прогона tsc; каждый исходник берёт хоть один tsconfig | **`tsconfigs`** `{tsconfig: минимум файлов}`, `mustInclude`, `exclude`, `allowUnchecked` `{путь: причина}`, `minReasonLength` (30) | `allowUnchecked` |
| `handBuiltErrorsOffWire` | `Error` и потомки, построенные руками в рабочем коде (по типам компилятора: подклассы, псевдонимы, вызов без `new`, `Reflect.construct`), — только по допущению на место | **`allowlist`**, **`minSample`**, `tsconfig`, `minReasonLength` (30), `controlPath`, `include` | `{файл: {reason, sites: {"Класс.метод": число}}}` |
| `nodeVersionFloor` | Node ≥ `floor` во всех закреплениях: каждая стадия Dockerfile, GitLab CI (local `include`, `extends`, `!reference`), GitHub Actions, CircleCI, Jenkins, compose, манифесты Kubernetes/Helm, serverless, dev containers, mise, `.nvmrc`/`.node-version`/`.tool-versions`, `engines.node`, `devEngines.runtime`, `volta.node`, `@types/node` в манифесте и lock-файле, `engineStrict` | **`loadYaml`**, **`minPins`**, `floor` (24), `nodeFreeDockerfiles` `{путь: причина}`, `contextSource` (`'docker-context'` \| `'repository'`), `exemptCiBuiltImages` (false), `requiredPinKinds` | — |
| `testsRunInGroups` | каждый вызов jest в `package.json › scripts` и хуках — через `jest-groups` или точечный с `--maxWorkers ≤ 2`; конфигурация jest задаёт `maxWorkers ≤ 2`; `JEST_GROUP_WORKERS`/`JEST_GROUP_MAX_TESTS` в пределах. Оболочка разбирается в дерево; неразобранный скрипт и программа подстановкой (`$J`) — нарушение | **`hooks`**, **`minCalls`**, `manifests` (корневой `package.json`), `maxWorkers` (2), `maxGroupTests` (300), `allowFullRun` `{"package.json › scripts.x": причина}` | `allowFullRun` |
| `destructiveMigrations` | DDL, который удаляет, сужает, переименовывает или молча меняет то, чем пользуется прежняя версия приложения (`REVIEWED_MIGRATION_OPERATIONS`), — только с записью и причиной | **`migrationsFolder`**, **`allowlist`**, **`minMigrations`**, **`minStatements`**, `minFindings`, `drizzleFrom`, `minReasonLength` (60) | `[{migration, operation, objects, reason}]` |
| `blockingMigrations` | DDL под долгой блокировкой (`CREATE INDEX` без `CONCURRENTLY`, волатильный `DEFAULT`, `GENERATED … STORED`, FK/CHECK без `NOT VALID`, `SET NOT NULL`, смена типа, `VACUUM FULL`… — `BLOCKING_MIGRATION_OPERATIONS`) — только с записью и причиной | как выше, без `minFindings` | то же |
| `sessionSettingsUnderPooler` | в рабочем TypeScript и `.sql` под исходниками нет состояния, переживающего транзакцию: `SET`/`RESET` без `LOCAL`, `set_config` без доказанного `is_local = true`, временные объекты без `ON COMMIT DROP`, курсоры `WITH HOLD`, `PREPARE`, `LISTEN`, сессионные advisory-локи, `DISCARD`… | как у `oneDeclarationPerFile` | `{файл: {count, reason}}` |
| `orphanSnapshots` | у каждого `__snapshots__/*.snap` есть спека рядом | **`minSnapshots`** | — |
| `noForbiddenScripts` | ни одного символа запрещённых письменностей Unicode (`scripts`, `['Cyrillic']`) в текстовых файлах репозитория (git: в индексе и неотслеживаемые неигнорируемые) вне `allowFiles` и `excludeDirs`; одно нарушение на строку `путь:строка:колонка`; двоичные файлы пропускаются и считаются отдельно; вне рабочего дерева git, с пустой или неизвестной письменностью, с допуском несуществующего файла — отказ | **`scripts`**, **`minFiles`**, `allowFiles` (точные пути, например `['README.ru.md']`) | `allowFiles` — объявленные переводы, без причины |
| `constantRelations` | `greater > lesser` и, с `maxRatio`, `greater ≤ lesser × maxRatio`; значения читаются из исходников | **`relations`**: `[{name, greater: {file, name}, lesser: {file, name}, maxRatio?}]` | — |
| `alertRules` | каждая метрика кода покрыта правилом алертинга или записана «только наблюдение»; `promtool check rules` проходит (нет promtool — красное «NOT checked») | **`rulesFiles`**, **`loadYaml`**, **`minMetrics`**, **`minRules`**, `promtool` (argv), `observeOnly` `{метрика: причина}`, `include`, `minReasonLength` (30) | `observeOnly` |
| `envInArtifacts` | каждая обязательная переменная валидатора (читается из исходника: `{file, symbol}`) есть в каждом артефакте поставки (`.env.example`, сервис compose…) | **`validator`**, **`artifacts`**, **`loadYaml`** | — |
| `podRequirements` | `seccomp`, `runAsNonRoot`, `noPrivilegeEscalation`, `dropAll`, `resources` у каждого пода отрендеренных манифестов, включая хуки, Job, CronJob, init-контейнеры и сайдкары | **`manifests`**, **`loadYaml`**, **`minPods`**, `require` (все пять) | — |

### Allowlist'ы и причины

- `ARCH_UPDATE=1` переписывает allowlist'ы `oneDeclarationPerFile`, `specsDoNotTimeWithWallClock`,
  `sessionSettingsUnderPooler` и `handBuiltErrorsOffWire`, понижая числа до факта (файл форматирует
  `ratchetFormatter`). Allowlist'ы миграций не переписываются: устаревшую запись убирают руками
  вместе с причиной.
- Причину везде судит одна функция: короче `minReasonLength` после снятия слов-заглушек и имени
  самой записи или одна и та же (без учёта регистра, пробелов, пунктуации и имени записи) у
  нескольких записей — необъяснённая. Набор заглушек закрытый: `TODO`, `FIXME`, `TBD`, `WIP`,
  `XXX`, `legacy` и английские обороты («temporary», «later», «on the next edit of the file»…);
  обороты на других языках **не** узнаются — ловятся только совпадением у нескольких
  записей. Честная общая причина помечается явной группой `[group <имя>] …` у каждой записи;
  метка снимает только вердикт «та же причина».
- Отсутствующий или битый allowlist роняет весь блок с путём файла.

### Гейты миграций

`evaluateDestructiveMigrations(options)` и `evaluateBlockingMigrations(options)` читают миграции
тем же `readMigrationFiles` из `drizzle-orm`, что и мигратор проекта (разрешается от
`migrationsFolder` или `drizzleFrom`; загрузка ленивая — проект без drizzle импортирует пакет и не
падает). Читаются обе раскладки drizzle-kit: 0.45 (`meta/_journal.json` и `NNNN_name.sql`, тег — тег журнала) и
1.0 (по `<14-значная метка времени>_<имя>/migration.sql` на миграцию, тег — имя папки). drizzle-orm 1.0 — только
ESM: там, где Jest отказывается его `require` (без `--experimental-vm-modules`), мигратор запускается в дочернем
процессе Node. Fail-closed: обе
раскладки в одном каталоге, запись каталога 1.0, которая не такая папка (лишний файл `.sql`, папка без
`migration.sql` или с другим именем: мигратор 1.0 молча их пропускает или датирует неверно), нечитаемый
`migration.sql` или пустой каталог — это `readFailure`. Операторы делятся по `;` верхнего уровня вне литералов и комментариев; таблицы, созданные
раньше в той же миграции, — аддитивны; DO-блок называется позицией (`#1`).

Опции: `migrationsFolder`, `allowlist` (разобранный JSON), `allowlistPath` (для сообщений),
`minReasonLength` (60), `drizzleFrom`. В отчёте по полю на утверждение: `readFailure`,
`migrations`, `statementCount`, `findings`, `allowed`, `unclassified` (allowlist его не покрывает
намеренно), `missing`, `stale`, `repeated`, `invalid`. Пустой журнал — нули без отказа: пороги
выборки держит ваша спека:

<!-- example: examples/migrations.spec.ts -->
```ts
// src/architecture/destructive-migrations.spec.ts — the evaluation function, asserted field by field.
import { resolve } from 'node:path';
import { evaluateDestructiveMigrations } from '@hoshinotatsuya/arch-gates';
import allowlist from './allowlists/destructive-migrations.json';

describe('destructive DDL in migrations only with a reason', () => {
  const report = evaluateDestructiveMigrations({
    migrationsFolder: resolve(__dirname, '..', 'db', 'migrations'),
    allowlist,
    allowlistPath: 'src/architecture/allowlists/destructive-migrations.json',
  });

  it('migrations were read by the drizzle migrator and the sample did not degenerate', () => {
    expect(report.readFailure).toBeNull();
    // Measured on this project: keep thresholds just below the real numbers.
    expect(report.migrations.length).toBeGreaterThanOrEqual(3);
    expect(report.statementCount).toBeGreaterThanOrEqual(20);
  });

  it('every statement is classified', () => {
    expect(report.unclassified).toEqual([]);
  });

  it('every operation that needs a reason has an allowlist entry', () => {
    expect(report.missing).toEqual([]);
  });

  it('no stale, repeated or malformed entries', () => {
    expect({ stale: report.stale, repeated: report.repeated, invalid: report.invalid }).toEqual({
      stale: [],
      repeated: [],
      invalid: [],
    });
  });
});
```

Безымянные ограничения — по виду и цели: `t.unique(a,b)`, `t.foreign_key(a)`,
`t.check(<выражение без литералов>)`, `t.primary_key`. Новой форме классификатор учат не записью
allowlist (`unclassified` она не покрывает), а случаем в спеке классификатора — вместе с ближайшей
ОПАСНОЙ соседней формой.

## Чистые функции (корневой вход)

Всё, что делает фабрика, доступно без jest — для скриптов и отчётов CI:

| Экспорт | Назначение |
|---|---|
| `evaluateOneDeclarationPerFile(config, allowlist, include?, minReasonLength = 30)`, `evaluateWallClockInSpecs`, `evaluateSessionSettings` | `GateResult` (`sampleSize`, `violations`, `stale`, `unexplained`) и `actual` |
| `evaluateHandBuiltErrors(config, allowlist, {include?, tsconfig?, minReasonLength?})` | то же по местам |
| `evaluateTypeCheckSuppressions(config, tsconfigs, exclude?, {allowUnchecked?, minReasonLength?})` | нарушения, непокрытые исходники, выборка по tsconfig |
| `evaluateTestsRunInGroups(config, options)` | `GateResult`, `grouped` и `jestCli` (`'project'` — ключи из jest-cli проекта, `'snapshot'` — встроенная таблица jest 30.5) |
| `readNodeVersionFloor(config, options)` | `NodeVersionFloorReport`: закрепления по видам и `violations` по видам |
| `evaluateEmptyDirectories`, `evaluateOrphanSnapshots`, `evaluateForbiddenScripts`, `evaluateConstantRelations`, `evaluateAlertRules`, `evaluateEnvInArtifacts`, `evaluatePodRequirements` | отчёты за одноимёнными фабриками |
| `evaluateDestructiveMigrations`, `evaluateBlockingMigrations`, `readJournaledMigrations` | гейты миграций (выше) |
| `listSourceFiles`, `listSqlSourceFiles`, `listRepositoryFiles`, `listDockerContextFiles`, `isInsideGitWorkTree`, `isSpecFile`, `isProductionFile` | выборки правил (`.ts`, `.tsx`, `.mts`, `.cts` без файлов объявлений; контекст docker по `.dockerignore` с семантикой moby) |
| `findWallClockIntervals(parsedSource)` | показания часов одного разобранного файла |
| `satisfiesNodeRange`, `minimumNodeVersion`, `nodePinFileKindOf` | помощники диапазонов Node (разборщик — из `@hoshinotatsuya/node-guard`) |
| `isUpdateRequested(env?)`, `lowerRatchet`, `lowerReasonedAllowlist`, `lowerSiteAllowlist`, `writeRatchetFile(config, path, value)` | примитивы храповика |
| `toSarif(runs, tool?)`, `toJUnit(runs)`, `violationLocation(violation)` | отчёты для code scanning и вкладки тестов CI |
| `changedFiles(root, base)`, `onlyChanged(runs, files)` | режим хука «только изменённое ветвью» |
| `GATE_CONTROLS`, `checkGateControl(control, judge)`, `gateControlVerdict(name, judge)` | контрольные фикстуры для своих правил |
| `typescriptEngine()` | `{module, version}` компилятора разбора |
| `REVIEWED_MIGRATION_OPERATIONS`, `BLOCKING_MIGRATION_OPERATIONS`, `DESTRUCTIVE_MIGRATION_DEFAULTS` | замороженные словари |

<!-- example: examples/report.ts -->
```ts
// scripts/arch-report.ts — the same evaluations without jest, as SARIF for code scanning.
import { writeFileSync } from 'node:fs';
import {
  changedFiles,
  evaluateOneDeclarationPerFile,
  evaluateWallClockInSpecs,
  type GateRun,
  onlyChanged,
  toSarif,
} from '@hoshinotatsuya/arch-gates';
import { ARCH } from './arch.config';

const runs: GateRun[] = [
  { rule: 'oneDeclarationPerFile', violations: evaluateOneDeclarationPerFile(ARCH, {}).violations },
  { rule: 'specsDoNotTimeWithWallClock', violations: evaluateWallClockInSpecs(ARCH, {}).violations },
];

// Pre-commit mode: report only what the branch touched relative to origin/main.
const touched = onlyChanged(runs, changedFiles(ARCH.root, 'origin/main'));
writeFileSync('arch-gates.sarif', JSON.stringify(toSarif(touched), null, 2));
```

Вход `@hoshinotatsuya/arch-gates/internals` — разборщики (SQL, shell, Dockerfile, AST) и их
словари **без обещания стабильности**; `dist/*` вне карты `exports` не импортируется.

## Движок TypeScript

Разбор идёт `typescript` проекта, если у него есть JS API (`createSourceFile`, `createProgram`:
5.9, 6.x). У TypeScript 7 в главном входе JS API нет, поэтому берётся зависимость
`@typescript/typescript6` (~24 МБ); находки одинаковы при любом движке (спека сравнивает их на
всём пакете и контрольных проектах). `typescriptEngine()` говорит, какой взят. Правила без разбора
(миграции, пол Node, пустые каталоги, снимки, поды) работают без компилятора.

## Гарантии и пределы

- Правила читают исходник, а не поведение во время выполнения. Команда SQL, собранная из
  литералов-слов (`['SET', name].join(' ')`), `sessionSettingsUnderPooler` не видна; строчная
  проза, совпавшая с синтаксисом команды (`'reset password'`), — находка.
- Поиск часов не разбирает затенение имён (ошибается в сторону лишней находки); записи
  `PerformanceObserver` не отслеживаются.
- `testsRunInGroups` не видит команд, которые обёртки собирают из аргументов (`xargs`,
  `find -exec`, `make`); каталог позиционным аргументом (`jest src/x`) — точечный прогон.
- `nodeVersionFloor` не считает пакеты Debian `node-<модуль>` следом Node; на TypeScript 7 исходник
  разбирает компилятор 6.x (синтаксиса только 7.x в 7.0 нет).
- `alertRules` проверен подделкой promtool с тем же контрактом, `podRequirements` — на
  отрендеренных фикстурах, строки запуска на Windows — моделью cmd.exe/MSVCRT, а не на настоящих
  системах.
- Замер ниже: правила по AST линейны (25 000 файлов — меньше секунды); `handBuiltErrorsOffWire`
  строит программу с проверкой типов и стоит ~0.9 ГБ и 3–4 с на сервисе NestJS из 1.8 тыс. файлов —
  держите его отдельной спекой.
- **Тексты нарушений и названия тестов — на английском.** Каждое нарушение начинается с пути и строки,
  так что разбирается машиной (`violationLocation`).

## Поведение при отказе

Fail-closed везде: нечитаемый allowlist, tsconfig, манифест или журнал миграций, неразобранный
скрипт оболочки или оператор SQL, отсутствующий каталог исходников, бросающий загрузчик YAML (даже
значением без прототипа или с бросающим `toString`) — нарушение или красный `it` с причиной, а не
тихий пропуск и не стек вместо строки нарушения.

## Совместимость

- Node.js ≥ 24 (`engines`), пакет CommonJS, подключается и из ESM.
- TypeScript 5.9, 6.0 и 7.0 (потребители CJS и ESM, `skipLibCheck: false`) — проверено матрицей
  потребителей на собранном тарболе.
- jest 29+ для `/rules` (проверено на 30.5.2); каталоги миграций drizzle-kit 0.45 (`meta/_journal.json`) и 1.0
  (`<timestamp>_<name>/migration.sql`, проверено на каталоге, записанном drizzle-kit 1.0.0-rc.6 и прочитанном
  drizzle-orm 1.0.0-rc.6).
- Синтаксис Postgres для правил SQL (операторы Postgres 15+).

## Предел

`pnpm build && node bench/capacity.cjs [корень проекта …]`, Node 24 на ноутбуке:

| проект | файлов | `oneDeclarationPerFile` | `specsDoNotTimeWithWallClock` | `typeCheckNotSuppressed` | `handBuiltErrorsOffWire` |
|---|---|---|---|---|---|
| синтетика | 1 250 | 0.07 с | 0.02 с | 0.04 с | 0.32 с, 245 МБ |
| синтетика | 25 000 | 0.72 с | 0.25 с | 0.58 с | 1.97 с, 825 МБ |
| сервис на NestJS + drizzle | 1 797 | 0.33 с | 0.44 с | 0.10 с | 3.63 с, 864 МБ |

## Разработка и тесты

```sh
pnpm install
pnpm run typecheck        # tsc, examples/*.ts против настоящего API, цитаты README равны examples
pnpm run lint             # biome
pnpm test                 # сборка + все спеки через jest-groups: группы ≤300 тестов, ≤2 воркера
pnpm run test:consumers   # собранный тарбол в одноразовых CJS/ESM-проектах с TypeScript 5.9/6.0/7.0
```

Нужны Node 24+, pnpm (версия из `packageManager`) и `git`; матрице потребителей нужна сеть для
установки версий TypeScript. Docker и базы данных не нужны.

## Безопасность

Об уязвимостях сообщайте закрыто, как описано в [SECURITY.md](./SECURITY.md); пожалуйста, не открывайте для этого публичный issue.

## Лицензия

[MIT](LICENSE) © 2026 Hoshino Tatsuya
