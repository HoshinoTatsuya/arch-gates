import type { commonReaders } from './common-readers';
import { DISTRO_NODEJS_RUNTIME_SUFFIX_PATTERN } from './distro-nodejs-runtime-suffix-pattern.constant';
import type { Instruction } from './types/instruction.type';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';
import type { Stage } from './types/stage.type';

/** Parsing of Node pins: Dockerfile. Part of `nodeFloorReaders`. */
export function dockerfileReaders(
  floor: number,
  { describeError, stageLabel }: Pick<ReturnType<typeof commonReaders>, 'describeError' | 'stageLabel'>,
) {
  /** A nodesource repository line (`node_24.x`, `setup_24.x`; deb and rpm). */
  const NODESOURCE = /(?:deb|rpm)\.nodesource\.com\/(?:node|setup)_([^\s/"'|]*)/g;

  /** `node:<tag>` in an arbitrary string (a job script, a variable, a command). */
  const NODE_IMAGE_IN_TEXT = /(?:^|[\s'"=])((?:[\w.-]+(?::\d+)?\/)*node:[^\s'"]+)/g;

  /**
   * A path to a node binary (`/usr/bin/node`, `/opt/node20/bin/node`,
   * `node_modules/.bin/node`): copying, a link, running by path — Node
   * is substituted bypassing the source of the stage or of the job image.
   */
  const NODE_BINARY_PATH = /(?:^|[\s'"=:,[(])([^\s'"=:,[(]*\/(?:node|nodejs|node\d+))(?=$|[\s'";&|),\]])/gm;

  /** A PATH assignment in a script: which node is found first cannot be determined. */
  const PATH_ASSIGNMENT = /(?:^|[\s;&|(])(?:export\s+)?PATH=/m;

  /**
   * The `nodejs` package of the distribution package manager (also with the tail
   * DISTRO_NODEJS_RUNTIME_SUFFIX_PATTERN: `nodejs-current`, `nodejs22`);
   * group 1 is the pinned version.
   */
  const DISTRO_NODEJS = new RegExp(
    String.raw`\b(?:apt-get|apt|aptitude|apk|yum|dnf|microdnf|zypper)\b[^\n;&|]*?\b(?:install|add)\b[^\n;&|]*?(?<![\w.-])nodejs${DISTRO_NODEJS_RUNTIME_SUFFIX_PATTERN}?([=@][^\s;&|]*)?(?![\w.-])`,
    'g',
  );

  /** Ways to install or switch Node bypassing nodesource and the `node:N` image. */
  const FOREIGN_NODE_SOURCES: readonly { form: string; pattern: RegExp }[] = [
    {
      form: 'version manager n',
      pattern:
        /(?:^|[\s;&|(`'"])n\s+(?:(?:install|use|run|exec|i)\s+)?(?:v?\d+(?:\.\d+){0,2}|lts|latest|current|stable|auto|engine)(?=$|[\s;&|)`'"])/m,
    },
    {
      form: 'Node version manager',
      pattern:
        /(?:^|[\s;&|(`'"])(?:nvm|fnm|nodenv|nvs|nodist|volta)\s+(?:install|use|alias|pin|add|global|local|default|setup|exec|run)\b/m,
    },
    {
      form: 'asdf/mise',
      pattern:
        /(?:^|[\s;&|(`'"])(?:asdf\s+(?:install|global|local|set|shell|plugin[\s-]add)\s+nodejs|(?:mise|rtx)\s+(?:use|install|exec|x|global|local)\b[^\n;&|]*?\bnode(?:js)?\b)/m,
    },
    {
      form: 'npm package node or n',
      pattern:
        /(?:^|[\s;&|(`'"])(?:npm|pnpm|yarn|bun|npx|pnpx)\s[^\n;&|]*?(?<![\w@/.-])(?:node|n)(?:@[^\s;&|]*)?(?=$|[\s;&|)`'"])/m,
    },
    {
      form: 'Node archive from nodejs.org',
      pattern:
        /nodejs\.org\/(?:dist|download)|unofficial-builds\.nodejs\.org|github\.com\/nodejs\/node\/releases/,
    },
  ];

  /** Commands that run on the machine's Node (jobs, stages). */
  const NODE_COMMANDS = new Set(['node', 'nodejs', 'npm', 'npx', 'pnpm', 'pnpx', 'yarn', 'corepack']);

  /**
   * The Node major of an image, or `undefined` if the image is not node. A node image without
   * a numeric major in the tag and an image whose name cannot be determined (a variable) are
   * a refusal. The name is the last path segment before `:`: in
   * `filebeat:${FILEBEAT_VERSION:-9.0.2}` the colon is inside the tag variable.
   */
  const nodeImageMajor = (image: string): number | undefined => {
    const withoutDigest = image.split('@')[0] ?? '';
    const segment = withoutDigest.slice(withoutDigest.lastIndexOf('/') + 1);
    const colon = segment.indexOf(':');
    const name = colon === -1 ? segment : segment.slice(0, colon);
    const tag = colon === -1 ? '' : segment.slice(colon + 1);

    if (name.includes('$')) {
      throw new Error(`"${image}": the image name is a variable, the Node major cannot be determined`);
    }
    // Images with Node under another name: the major is in the name (distroless
    // `nodejs22-debian12`) or in the tag (lambda, cimg, devcontainers). Previously they
    // were considered "not node", and a stage on them got "Node source not
    // determined" — a false finding on a correctly pinned image.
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
    // devcontainers: `<image version>-<Node major>-<distribution>` or `<major>-<distribution>`.
    const devcontainerMajor = devcontainer ? /^\d+(?:\.\d+)*-(\d+)-/.exec(tag)?.[1] : undefined;
    const major = devcontainerMajor ?? /^(\d+)(?:[.-]\S*)?$/.exec(tag)?.[1];
    if (major === undefined) {
      throw new Error(`"${image}": node image without a numeric major in the tag`);
    }

    return Number(major);
  };

  /** Majors of nodesource lines in a text; a major that is not a number is a refusal. */
  const nodesourceMajors = (text: string, at: string): number[] =>
    [...text.matchAll(NODESOURCE)].map((match) => {
      const major = /^(\d+)\.x$/.exec(match[1] ?? '')?.[1];
      if (major === undefined) {
        throw new Error(`${at}: nodesource "${match[0]}" — the major is not a number`);
      }
      return Number(major);
    });

  /**
   * Node substitutions in a text (a script, RUN, a compose command) that are always forbidden:
   * the FOREIGN_NODE_SOURCES forms, a path to a node binary, a PATH assignment.
   */
  const nodeSubstitutions = (text: string, at: string): string[] => {
    const problems: string[] = [];
    for (const { form, pattern } of FOREIGN_NODE_SOURCES) {
      const match = pattern.exec(text);
      if (match !== null) {
        problems.push(`${at}: ${form} ("${match[0].trim()}") — Node is installed bypassing the source`);
      }
    }
    for (const match of text.matchAll(NODE_BINARY_PATH)) {
      problems.push(`${at}: path to a node binary "${match[1]}" — Node is substituted bypassing the source`);
    }
    if (PATH_ASSIGNMENT.test(text)) {
      problems.push(`${at}: PATH is overridden — which node is found first cannot be determined`);
    }

    return problems;
  };

  /**
   * The `nodejs` package of the distribution package manager is allowed only after a
   * nodesource line (in the text itself or, for a stage, in an ancestor — `nodesourceBefore`) and
   * without a pinned version: otherwise it is the distribution's Node (Ubuntu 22.04 — 12.x,
   * Debian bookworm — 18.x) or a version rollback.
   */
  const distroNodejsProblems = (text: string, at: string, nodesourceBefore: boolean): string[] => {
    const problems: string[] = [];
    const firstNodesource = text.search(NODESOURCE);
    for (const match of text.matchAll(DISTRO_NODEJS)) {
      if (match[1] !== undefined) {
        problems.push(`${at}: the nodejs package version is pinned ("${match[0].trim()}")`);
      } else if (!nodesourceBefore && (firstNodesource === -1 || firstNodesource > (match.index ?? 0))) {
        problems.push(
          `${at}: distribution nodejs package without nodesource ("${match[0].trim()}") — the major cannot be determined`,
        );
      }
    }

    return problems;
  };

  /**
   * Dockerfile instructions: comment lines are dropped (docker drops them
   * inside continuations too), `\` continuations are joined with a space — the way the shell sees them.
   *
   * Here-documents (`RUN <<EOF` … `EOF`, BuildKit) are part of the instruction: the lines of
   * the body go into its arguments separated by line breaks. Previously each body line
   * was read as a separate instruction, the first word went into the "keyword", and
   * `nvm install 18` in the body turned into `install 18` — the gate did not see the Node
   * substitution. An unclosed here-document is a refusal.
   */
  const parseInstructions = (dockerfile: string): Instruction[] => {
    const instructions: Instruction[] = [];
    let pending: { text: string; line: number } | null = null;
    /** Delimiters of the here-documents of the current instruction whose body is still being read. */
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
      throw new Error(`here-document <<${heredocs[0]?.word ?? ''} is not closed`);
    }
    finish();

    return instructions;
  };

  /** Dockerfile stages in declaration order. */
  const parseStages = (dockerfile: string, path: string): Stage[] => {
    const stages: Stage[] = [];
    /**
     * `ARG` before the first FROM gives default values for substitution in FROM
     * (`FROM node:${NODE_VERSION}`), as docker does. Without a default value
     * or with a substitution that does not exist, FROM is "not parsed": which image
     * gets built is decided by `--build-arg`, not by the file.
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
          throw new Error(`${path}:${instruction.line}: FROM line not parsed: "FROM ${instruction.args}"`);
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

  /** Index of the ancestor stage (an alias in FROM) or -1. Docker stage names are case-insensitive. */
  const parentOf = (stages: Stage[], index: number): number =>
    stages.slice(0, index).findIndex((s) => s.name?.toLowerCase() === stages[index]?.image.toLowerCase());

  /** Whether the stage or its ancestors have a nodesource line. */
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
   * The Node major the stage runs on: its own nodesource line, otherwise
   * the parent stage (alias), otherwise the `node:N` image. Not determined — a refusal.
   */
  const stageNodeMajor = (stages: Stage[], index: number, path: string): number => {
    const stage = stages[index];
    if (stage === undefined) {
      throw new Error(`${path}: no stage #${index}`);
    }
    const label = `${path}: stage ${stageLabel(stage)}`;
    const own = [...new Set(nodesourceMajors(stageText(stage), label))];
    if (own.length > 1) {
      throw new Error(`${label}: several nodesource majors (${own.join(', ')})`);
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
        `${label}: Node source not determined — the image "${stage.image}" is not node, there is no nodesource line in it or its ancestors`,
      );
    }

    return fromImage;
  };

  /**
   * External images from which a stage takes files (`COPY/ADD --from=<image>`,
   * `RUN --mount=…,from=<image>`) — each is judged as a stage of that image:
   * `node:N` is a pin of major N, any other one is an undetermined Node source.
   * References to stages of the same Dockerfile (by name or number) are judged there.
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
        // `--from="node:24"`, `from='node:20'` — quotes are not part of the image name:
        // with them `node:20` was read as "an external image that is not node".
        const source = (reference[1] ?? '').replace(/^(["'])(.*)\1$/, '$2');
        if (/^\d+$/.test(source) || stageNames.has(source.toLowerCase())) {
          continue;
        }
        const at = `${path}: stage ${stage ? stageLabel(stage) : '?'}, ${instruction.keyword} from "${source}"`;
        try {
          const major = nodeImageMajor(source);
          if (major === undefined) {
            problems.push(
              `${at}: the external image is not node — the Node it may bring cannot be determined (declare a stage FROM … AS …)`,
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

    // The pins are the declarations themselves (nodesource lines, node:N images in FROM and
    // in external --from)...
    const pins: Pin[] = [];
    stages.forEach((stage, index) => {
      const label = `${path}: stage ${stageLabel(stage)}`;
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
      // ...Node substitutions in any instruction of the stage...
      const parent = parentOf(stages, index);
      problems.push(
        ...nodeSubstitutions(stageText(stage), label),
        ...distroNodejsProblems(stageText(stage), label, parent !== -1 && nodesourceInChain(stages, parent)),
      );
      if (stage.instructions.some((i) => i.keyword === 'ENV' && /(?:^|\s)PATH[=\s]/.test(i.args))) {
        problems.push(`${label}: ENV PATH — which node is found first cannot be determined`);
      }
    });
    // ...while each stage is judged by the Node it runs on.
    stages.forEach((stage, index) => {
      try {
        const major = stageNodeMajor(stages, index, path);
        if (major < floor) {
          problems.push(`${path}: stage ${stageLabel(stage)}: Node ${major}`);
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
   * A YAML walk (CI, compose): each `image`, each image of a `services` list
   * (CI), each string — `node:<tag>`, nodesource lines, Node substitution forms,
   * a path to a node binary, PATH; the `PATH` key in `variables`/`environment`. `seen` is
   * how many images were looked at (a sample control).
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
