import type { commonReaders } from './common-readers';
import { DISTRO_NODEJS_RUNTIME_SUFFIX_PATTERN } from './distro-nodejs-runtime-suffix-pattern.constant';
import type { Instruction } from './types/instruction.type';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';
import type { Stage } from './types/stage.type';

/** Разбор закреплений Node: Dockerfile. Часть `nodeFloorReaders`. */
export function dockerfileReaders(
  floor: number,
  { describeError, stageLabel }: Pick<ReturnType<typeof commonReaders>, 'describeError' | 'stageLabel'>,
) {
  /** Строка репозитория nodesource (`node_24.x`, `setup_24.x`; deb и rpm). */
  const NODESOURCE = /(?:deb|rpm)\.nodesource\.com\/(?:node|setup)_([^\s/"'|]*)/g;

  /** `node:<тег>` в произвольной строке (скрипт джобы, переменная, команда). */
  const NODE_IMAGE_IN_TEXT = /(?:^|[\s'"=])((?:[\w.-]+(?::\d+)?\/)*node:[^\s'"]+)/g;

  /**
   * Путь к бинарю node (`/usr/bin/node`, `/opt/node20/bin/node`,
   * `node_modules/.bin/node`): копирование, ссылка, запуск по пути — Node
   * подменяется мимо источника стадии или образа джобы.
   */
  const NODE_BINARY_PATH = /(?:^|[\s'"=:,[(])([^\s'"=:,[(]*\/(?:node|nodejs|node\d+))(?=$|[\s'";&|),\]])/gm;

  /** Присваивание PATH в скрипте: какой node найдётся первым, не определить. */
  const PATH_ASSIGNMENT = /(?:^|[\s;&|(])(?:export\s+)?PATH=/m;

  /**
   * Пакет `nodejs` пакетного менеджера дистрибутива (и с хвостом
   * DISTRO_NODEJS_RUNTIME_SUFFIX_PATTERN: `nodejs-current`, `nodejs22`);
   * группа 1 — закреплённая версия.
   */
  const DISTRO_NODEJS = new RegExp(
    String.raw`\b(?:apt-get|apt|aptitude|apk|yum|dnf|microdnf|zypper)\b[^\n;&|]*?\b(?:install|add)\b[^\n;&|]*?(?<![\w.-])nodejs${DISTRO_NODEJS_RUNTIME_SUFFIX_PATTERN}?([=@][^\s;&|]*)?(?![\w.-])`,
    'g',
  );

  /** Способы поставить или переключить Node мимо nodesource и образа `node:N`. */
  const FOREIGN_NODE_SOURCES: readonly { form: string; pattern: RegExp }[] = [
    {
      form: 'менеджер версий n',
      pattern:
        /(?:^|[\s;&|(`'"])n\s+(?:(?:install|use|run|exec|i)\s+)?(?:v?\d+(?:\.\d+){0,2}|lts|latest|current|stable|auto|engine)(?=$|[\s;&|)`'"])/m,
    },
    {
      form: 'менеджер версий Node',
      pattern:
        /(?:^|[\s;&|(`'"])(?:nvm|fnm|nodenv|nvs|nodist|volta)\s+(?:install|use|alias|pin|add|global|local|default|setup|exec|run)\b/m,
    },
    {
      form: 'asdf/mise',
      pattern:
        /(?:^|[\s;&|(`'"])(?:asdf\s+(?:install|global|local|set|shell|plugin[\s-]add)\s+nodejs|(?:mise|rtx)\s+(?:use|install|exec|x|global|local)\b[^\n;&|]*?\bnode(?:js)?\b)/m,
    },
    {
      form: 'пакет npm node или n',
      pattern:
        /(?:^|[\s;&|(`'"])(?:npm|pnpm|yarn|bun|npx|pnpx)\s[^\n;&|]*?(?<![\w@/.-])(?:node|n)(?:@[^\s;&|]*)?(?=$|[\s;&|)`'"])/m,
    },
    {
      form: 'архив Node с nodejs.org',
      pattern:
        /nodejs\.org\/(?:dist|download)|unofficial-builds\.nodejs\.org|github\.com\/nodejs\/node\/releases/,
    },
  ];

  /** Команды, которые исполняются на Node машины (джобы, стадии). */
  const NODE_COMMANDS = new Set(['node', 'nodejs', 'npm', 'npx', 'pnpm', 'pnpx', 'yarn', 'corepack']);

  /**
   * Мажор Node образа или `undefined`, если образ не node. Образ node без
   * числового мажора в теге и образ, чьё имя не определить (переменная), —
   * отказ. Имя — последний сегмент пути до `:`: у
   * `filebeat:${FILEBEAT_VERSION:-9.0.2}` двоеточие внутри переменной тега.
   */
  const nodeImageMajor = (image: string): number | undefined => {
    const withoutDigest = image.split('@')[0] ?? '';
    const segment = withoutDigest.slice(withoutDigest.lastIndexOf('/') + 1);
    const colon = segment.indexOf(':');
    const name = colon === -1 ? segment : segment.slice(0, colon);
    const tag = colon === -1 ? '' : segment.slice(colon + 1);

    if (name.includes('$')) {
      throw new Error(`«${image}»: имя образа — переменная, мажор Node не определить`);
    }
    // Образы с Node под другим именем: мажор — в имени (distroless
    // `nodejs22-debian12`) или в теге (lambda, cimg, devcontainers). Прежде они
    // считались «не node», и стадия на них получала «источник Node не
    // определён» — ложная находка на правильно закреплённом образе.
    const inName = /^nodejs(\d+)(?:-[\w.]+)?$/.exec(name)?.[1];
    if (inName !== undefined && /(?:^|\/)distroless\/[^/]+$/.test(withoutDigest.split(':')[0] ?? '')) {
      return Number(inName);
    }
    const repository = withoutDigest.slice(0, withoutDigest.length - segment.length) + name;
    const devcontainer = /(?:^|\/)devcontainers\/(?:javascript|typescript)-node$/.test(repository);
    const tagged =
      name === 'node' ||
      devcontainer ||
      /(?:^|\/)lambda\/nodejs$/.test(repository) ||
      /(?:^|\/)aws-lambda-nodejs$/.test(repository) ||
      /(?:^|\/)cimg\/node$/.test(repository);
    if (!tagged) {
      return undefined;
    }
    // devcontainers: `<версия образа>-<мажор Node>-<дистрибутив>` или `<мажор>-<дистрибутив>`.
    const devcontainerMajor = devcontainer ? /^\d+(?:\.\d+)*-(\d+)-/.exec(tag)?.[1] : undefined;
    const major = devcontainerMajor ?? /^(\d+)(?:[.-]\S*)?$/.exec(tag)?.[1];
    if (major === undefined) {
      throw new Error(`«${image}»: образ node без числового мажора в теге`);
    }

    return Number(major);
  };

  /** Мажоры строк nodesource в тексте; мажор не числом — отказ. */
  const nodesourceMajors = (text: string, at: string): number[] =>
    [...text.matchAll(NODESOURCE)].map((match) => {
      const major = /^(\d+)\.x$/.exec(match[1] ?? '')?.[1];
      if (major === undefined) {
        throw new Error(`${at}: nodesource «${match[0]}» — мажор не число`);
      }
      return Number(major);
    });

  /**
   * Подмены Node в тексте (скрипт, RUN, команда compose), запрещённые всегда:
   * формы FOREIGN_NODE_SOURCES, путь к бинарю node, присваивание PATH.
   */
  const nodeSubstitutions = (text: string, at: string): string[] => {
    const problems: string[] = [];
    for (const { form, pattern } of FOREIGN_NODE_SOURCES) {
      const match = pattern.exec(text);
      if (match !== null) {
        problems.push(`${at}: ${form} («${match[0].trim()}») — Node ставится мимо источника`);
      }
    }
    for (const match of text.matchAll(NODE_BINARY_PATH)) {
      problems.push(`${at}: путь к бинарю node «${match[1]}» — Node подменяется мимо источника`);
    }
    if (PATH_ASSIGNMENT.test(text)) {
      problems.push(`${at}: PATH переопределён — какой node найдётся первым, не определить`);
    }

    return problems;
  };

  /**
   * Пакет `nodejs` пакетного менеджера дистрибутива допустим только после строки
   * nodesource (в самом тексте или, для стадии, у предка — `nodesourceBefore`) и
   * без закреплённой версии: иначе это Node дистрибутива (Ubuntu 22.04 — 12.x,
   * Debian bookworm — 18.x) или откат версии.
   */
  const distroNodejsProblems = (text: string, at: string, nodesourceBefore: boolean): string[] => {
    const problems: string[] = [];
    const firstNodesource = text.search(NODESOURCE);
    for (const match of text.matchAll(DISTRO_NODEJS)) {
      if (match[1] !== undefined) {
        problems.push(`${at}: версия пакета nodejs закреплена («${match[0].trim()}»)`);
      } else if (!nodesourceBefore && (firstNodesource === -1 || firstNodesource > (match.index ?? 0))) {
        problems.push(
          `${at}: пакет nodejs дистрибутива без nodesource («${match[0].trim()}») — мажор не определить`,
        );
      }
    }

    return problems;
  };

  /**
   * Инструкции Dockerfile: строки-комментарии выброшены (docker выбрасывает их
   * и внутри продолжений), продолжения `\` склеены пробелом — как их увидит shell.
   *
   * Here-документы (`RUN <<EOF` … `EOF`, BuildKit) — часть инструкции: строки
   * тела идут в её аргументы через перевод строки. Прежде каждая строка тела
   * читалась отдельной инструкцией, первое слово уходило в «ключевое слово», и
   * `nvm install 18` в теле превращалось в `install 18` — подмену Node гейт не
   * видел. Незакрытый here-документ — отказ.
   */
  const parseInstructions = (dockerfile: string): Instruction[] => {
    const instructions: Instruction[] = [];
    let pending: { text: string; line: number } | null = null;
    /** Разделители here-документов текущей инструкции, тело которых ещё читается. */
    let heredocs: Array<{ word: string; stripTabs: boolean }> = [];
    const finish = (): void => {
      if (pending !== null) {
        const match = /^\s*(\S+)\s*([\s\S]*)$/.exec(pending.text);
        instructions.push({
          keyword: (match?.[1] ?? '').toUpperCase(),
          args: match?.[2] ?? '',
          line: pending.line,
        });
        pending = null;
      }
    };

    dockerfile.split('\n').forEach((raw, index) => {
      const line = raw.replace(/\r$/, '');
      const [heredoc] = heredocs;
      if (pending !== null && heredoc !== undefined) {
        pending.text += `\n${line}`;
        if ((heredoc.stripTabs ? line.replace(/^\t+/, '') : line) === heredoc.word) {
          heredocs = heredocs.slice(1);
          if (heredocs.length === 0) {
            finish();
          }
        }
        return;
      }
      if (/^\s*#/.test(line) || (pending === null && line.trim() === '')) {
        return;
      }
      pending ??= { text: '', line: index + 1 };
      if (/\\\s*$/.test(line)) {
        pending.text += `${line.replace(/\\\s*$/, '')} `;
        return;
      }
      pending.text += line;
      heredocs = [...line.matchAll(/(?<!<)<<(?!<)(-?)\s*(["']?)([A-Za-z_][\w.-]*)\2/g)].map((match) => ({
        word: match[3] ?? '',
        stripTabs: match[1] === '-',
      }));
      if (heredocs.length === 0) {
        finish();
      }
    });
    if (heredocs.length > 0) {
      throw new Error(`here-документ <<${heredocs[0]?.word ?? ''} не закрыт`);
    }
    finish();

    return instructions;
  };

  /** Стадии Dockerfile в порядке объявления. */
  const parseStages = (dockerfile: string, path: string): Stage[] => {
    const stages: Stage[] = [];
    /**
     * `ARG` до первого FROM — значения по умолчанию для подстановки в FROM
     * (`FROM node:${NODE_VERSION}`), как у docker. Без значения по умолчанию
     * или с подстановкой, которой нет, — FROM «не разобран»: какой образ
     * соберётся, решает `--build-arg`, а не файл.
     */
    const globalArgs = new Map<string, string>();
    const substitute = (text: string): string =>
      text.replace(
        /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::?-([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
        (whole, braced: string | undefined, fallback: string | undefined, bare: string | undefined) =>
          globalArgs.get(braced ?? bare ?? '') ?? fallback ?? whole,
      );
    for (const instruction of parseInstructions(dockerfile)) {
      if (instruction.keyword === 'ARG' && stages.length === 0) {
        for (const declaration of instruction.args.split(/\s+/).filter(Boolean)) {
          const [name, ...value] = declaration.split('=');
          if (name !== undefined && value.length > 0) {
            globalArgs.set(name, value.join('=').replace(/^(["'])(.*)\1$/, '$2'));
          }
        }
      }
      if (instruction.keyword === 'FROM') {
        const match = /^(?:--platform=\S+\s+)?([^\s$]+)(?:\s+AS\s+(\S+))?\s*$/i.exec(
          substitute(instruction.args),
        );
        if (match?.[1] === undefined) {
          throw new Error(
            `${path}:${instruction.line}: строка FROM не разобрана: «FROM ${instruction.args}»`,
          );
        }
        stages.push({
          image: match[1],
          name: match[2] ?? null,
          line: instruction.line,
          instructions: [],
        });
      } else {
        stages.at(-1)?.instructions.push(instruction);
      }
    }

    return stages;
  };

  const stageText = (stage: Stage): string =>
    stage.instructions.map((instruction) => instruction.args).join('\n');

  /** Индекс стадии-предка (алиас в FROM) или -1. Имена стадий docker — без регистра. */
  const parentOf = (stages: Stage[], index: number): number =>
    stages.slice(0, index).findIndex((s) => s.name?.toLowerCase() === stages[index]?.image.toLowerCase());

  /** Есть ли строка nodesource у стадии или её предков. */
  const nodesourceInChain = (stages: Stage[], index: number): boolean => {
    const stage = stages[index];
    if (stage === undefined) {
      return false;
    }
    if (stageText(stage).search(NODESOURCE) !== -1) {
      return true;
    }
    const parent = parentOf(stages, index);
    return parent !== -1 && nodesourceInChain(stages, parent);
  };

  /**
   * Мажор Node, на котором исполняется стадия: своя строка nodesource, иначе
   * родительская стадия (алиас), иначе образ `node:N`. Не определился — отказ.
   */
  const stageNodeMajor = (stages: Stage[], index: number, path: string): number => {
    const stage = stages[index];
    if (stage === undefined) {
      throw new Error(`${path}: стадии #${index} нет`);
    }
    const label = `${path}: стадия ${stageLabel(stage)}`;
    const own = [...new Set(nodesourceMajors(stageText(stage), label))];
    if (own.length > 1) {
      throw new Error(`${label}: несколько мажоров nodesource (${own.join(', ')})`);
    }
    if (own[0] !== undefined) {
      return own[0];
    }
    const parent = parentOf(stages, index);
    if (parent !== -1) {
      return stageNodeMajor(stages, parent, path);
    }
    let fromImage: number | undefined;
    try {
      fromImage = nodeImageMajor(stage.image);
    } catch (error) {
      throw new Error(`${label}: ${describeError(error)}`);
    }
    if (fromImage === undefined) {
      throw new Error(
        `${label}: источник Node не определён — образ «${stage.image}» не node, строки nodesource нет ни в ней, ни в предках`,
      );
    }

    return fromImage;
  };

  /**
   * Внешние образы, из которых стадия берёт файлы (`COPY/ADD --from=<образ>`,
   * `RUN --mount=…,from=<образ>`), — каждый судится как стадия этого образа:
   * `node:N` — закрепление мажора N, любой другой — источник Node не определён.
   * Ссылки на стадии этого же Dockerfile (по имени или номеру) судятся там.
   */
  const externalSources = (stages: Stage[], index: number, path: string): Reading => {
    const stage = stages[index];
    const pins: Pin[] = [];
    const problems: string[] = [];
    const stageNames = new Set(stages.map((s) => s.name?.toLowerCase()));
    for (const instruction of stage?.instructions ?? []) {
      const references =
        instruction.keyword === 'COPY' || instruction.keyword === 'ADD'
          ? [...instruction.args.matchAll(/(?:^|\s)--from=(\S+)/g)]
          : instruction.keyword === 'RUN'
            ? [...instruction.args.matchAll(/--mount=\S*?\bfrom=([^,\s]+)/g)]
            : [];
      for (const reference of references) {
        // `--from="node:24"`, `from='node:20'` — кавычки не часть имени образа:
        // с ними `node:20` читался «внешним образом не node».
        const source = (reference[1] ?? '').replace(/^(["'])(.*)\1$/, '$2');
        if (/^\d+$/.test(source) || stageNames.has(source.toLowerCase())) {
          continue;
        }
        const at = `${path}: стадия ${stage ? stageLabel(stage) : '?'}, ${instruction.keyword} из «${source}»`;
        try {
          const major = nodeImageMajor(source);
          if (major === undefined) {
            problems.push(
              `${at}: внешний образ не node — Node, который он может принести, не определить (объявите стадию FROM … AS …)`,
            );
          } else {
            pins.push({ at, major });
          }
        } catch (error) {
          problems.push(`${at}: ${describeError(error)}`);
        }
      }
    }

    return { pins, problems };
  };

  const readDockerfile = (dockerfile: string, path = 'Dockerfile'): Reading & { stages: string[] } => {
    const problems: string[] = [];
    let stages: Stage[] = [];
    try {
      stages = parseStages(dockerfile, path);
    } catch (error) {
      problems.push(describeError(error));
    }

    // Закрепления — сами объявления (строки nodesource, образы node:N в FROM и
    // во внешних --from)...
    const pins: Pin[] = [];
    stages.forEach((stage, index) => {
      const label = `${path}: стадия ${stageLabel(stage)}`;
      try {
        for (const major of nodesourceMajors(stageText(stage), label)) {
          pins.push({ at: `${label}, nodesource`, major });
        }
        const fromImage = nodeImageMajor(stage.image);
        if (fromImage !== undefined) {
          pins.push({ at: `${path}: FROM ${stage.image}`, major: fromImage });
        }
      } catch (error) {
        problems.push(
          error instanceof Error && error.message.startsWith(path)
            ? error.message
            : `${label}: ${describeError(error)}`,
        );
      }
      const external = externalSources(stages, index, path);
      pins.push(...external.pins);
      problems.push(...external.problems);
      // ...подмены Node в любой инструкции стадии...
      const parent = parentOf(stages, index);
      problems.push(
        ...nodeSubstitutions(stageText(stage), label),
        ...distroNodejsProblems(stageText(stage), label, parent !== -1 && nodesourceInChain(stages, parent)),
      );
      if (stage.instructions.some((i) => i.keyword === 'ENV' && /(?:^|\s)PATH[=\s]/.test(i.args))) {
        problems.push(`${label}: ENV PATH — какой node найдётся первым, не определить`);
      }
    });
    // ...а судится каждая стадия по тому Node, на котором она исполняется.
    stages.forEach((stage, index) => {
      try {
        const major = stageNodeMajor(stages, index, path);
        if (major < floor) {
          problems.push(`${path}: стадия ${stageLabel(stage)}: Node ${major}`);
        }
      } catch (error) {
        problems.push(describeError(error));
      }
    });

    return {
      pins,
      problems: [...new Set(problems)],
      stages: stages.map(stageLabel),
    };
  };

  /**
   * Обход YAML (CI, compose): каждый `image`, каждый образ `services`-списка
   * (CI), каждая строка — `node:<тег>`, строки nodesource, формы подмены Node,
   * путь к бинарю node, PATH; ключ `PATH` в `variables`/`environment`. `seen` —
   * сколько образов рассмотрено (контроль выборки).
   */

  return {
    NODESOURCE,
    NODE_IMAGE_IN_TEXT,
    NODE_BINARY_PATH,
    PATH_ASSIGNMENT,
    DISTRO_NODEJS,
    FOREIGN_NODE_SOURCES,
    NODE_COMMANDS,
    nodeImageMajor,
    nodesourceMajors,
    nodeSubstitutions,
    distroNodejsProblems,
    parseInstructions,
    parseStages,
    stageText,
    parentOf,
    nodesourceInChain,
    stageNodeMajor,
    externalSources,
    readDockerfile,
  };
}
