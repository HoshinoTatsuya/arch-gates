import { posix } from 'node:path';
import { listShellCommandNames } from '../shell/list-shell-command-names';
import type { commonReaders } from './common-readers';
import type { dockerfileReaders } from './dockerfile-readers';
import type { Document } from './types/document.type';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/** Parsing of Node pins: GitLab CI. Part of `nodeFloorReaders`. */
export function ciReaders({
  NODE_COMMANDS,
  NODE_IMAGE_IN_TEXT,
  describeError,
  distroNodejsProblems,
  isDocument,
  nodeImageMajor,
  nodeSubstitutions,
  nodesourceMajors,
}: Pick<
  ReturnType<typeof dockerfileReaders>,
  | 'NODE_COMMANDS'
  | 'NODE_IMAGE_IN_TEXT'
  | 'distroNodejsProblems'
  | 'nodeImageMajor'
  | 'nodeSubstitutions'
  | 'nodesourceMajors'
> &
  Pick<ReturnType<typeof commonReaders>, 'describeError' | 'isDocument'>) {
  /**
   * Image name variables with which CI builds an image from the repository's Dockerfile:
   * `-t "$IMAGE_NAME:$VERSION" … -f Dockerfile`.
   * A VM image in compose is `${IMAGE_NAME}@${IMAGE_DIGEST}`: its Node is the Node of the
   * stages of this Dockerfile, which the gate checks separately. A variable with which
   * CI builds nothing is still a refusal: its image cannot be determined.
   */
  const builtImageVariables = (ciText: string, dockerfiles: readonly string[]): string[] =>
    ciText
      .replace(/\\\n\s*/g, ' ')
      .split('\n')
      .flatMap((line) => {
        const tagged = /\s(?:-t|--tag)[\s=]+["']?\$\{?(\w+)\}?:/.exec(line)?.[1];
        const file = /\s(?:-f|--file)[\s=]+["']?([\w./-]+)/.exec(line)?.[1];
        // `-f ./Dockerfile`, `-f deploy//Dockerfile` are the same file as `Dockerfile`
        // in the list: the path is compared in normal form.
        return tagged !== undefined && file !== undefined && dockerfiles.includes(posix.normalize(file))
          ? [tagged]
          : [];
      });

  /** Name of the variable the image is set from (`${IMAGE_NAME}@…`, `$IMAGE_NAME:…`). */
  const imageNameVariable = (image: string): string | undefined =>
    /^\$\{?(\w+)\}?(?:[:@]|$)/.exec(image)?.[1];

  const walkYaml = (
    document: unknown,
    artifact: string,
    builtVariables: readonly string[] = [],
  ): Reading & { seen: number } => {
    const pins: Pin[] = [];
    const problems: string[] = [];
    let seen = 0;

    const judgeImage = (image: string, at: string): void => {
      seen += 1;
      const variable = imageNameVariable(image);
      if (variable !== undefined && builtVariables.includes(variable)) {
        // An image built by CI from a parsed Dockerfile.
        return;
      }
      try {
        const major = nodeImageMajor(image);
        if (major !== undefined) {
          pins.push({ at: `${artifact}: ${at}: ${image}`, major });
        }
      } catch (error) {
        problems.push(`${artifact}: ${at}: ${describeError(error)}`);
      }
    };
    const imageNameOf = (value: unknown, at: string): string => {
      if (typeof value === 'string') {
        return value;
      }
      if (isDocument(value) && typeof value.name === 'string') {
        return value.name;
      }
      throw new Error(`${artifact}: ${at}: image not parsed: ${JSON.stringify(value)}`);
    };

    const walk = (node: unknown, at: string): void => {
      if (typeof node === 'string') {
        for (const match of node.matchAll(NODE_IMAGE_IN_TEXT)) {
          judgeImage(match[1] ?? '', at);
        }
        try {
          for (const major of nodesourceMajors(node, `${artifact}: ${at}`)) {
            pins.push({ at: `${artifact}: ${at}: nodesource`, major });
          }
        } catch (error) {
          problems.push(describeError(error));
        }
        // The distribution nodejs package is judged per job (the order relative to the
        // nodesource line across the whole script is needed); here only what is always forbidden.
        problems.push(...nodeSubstitutions(node, `${artifact}: ${at}`));
        return;
      }
      if (Array.isArray(node)) {
        node.forEach((item, index) => {
          walk(item, `${at}[${index}]`);
        });
        return;
      }
      if (!isDocument(node)) {
        return;
      }
      for (const [key, value] of Object.entries(node)) {
        const path = at === '' ? key : `${at}.${key}`;
        try {
          if (key === 'image') {
            judgeImage(imageNameOf(value, path), path);
          } else if (key === 'services' && Array.isArray(value)) {
            value.forEach((service, index) => {
              judgeImage(imageNameOf(service, `${path}[${index}]`), `${path}[${index}]`);
            });
          } else {
            if (key === 'PATH' && /(?:^|\.)(?:variables|environment)$/.test(at)) {
              problems.push(
                `${artifact}: ${path}: PATH is overridden — which node is found first cannot be determined`,
              );
            }
            walk(value, path);
          }
        } catch (error) {
          problems.push(describeError(error));
        }
      }
    };
    walk(document, '');

    return { pins, problems, seen };
  };

  /** Merging of GitLab configurations: hashes deeply, otherwise the second one wins. */
  const deepMerge = (base: Document, override: Document): Document => {
    const merged: Document = { ...base };
    for (const [key, value] of Object.entries(override)) {
      const current = merged[key];
      merged[key] = isDocument(current) && isDocument(value) ? deepMerge(current, value) : value;
    }
    return merged;
  };

  type CiSource = {
    load: (text: string) => unknown;
    readText: (path: string) => string;
    inContext: (path: string) => boolean;
  };

  /**
   * Paths of local includes from the `include` value (a string, an object or a list).
   * remote/template/project/component, URLs and masks are a refusal: the gate cannot read their
   * content, while jobs from there run the same way as the file's own.
   */
  const localIncludes = (value: unknown, at: string): { paths: string[]; problems: string[] } => {
    const paths: string[] = [];
    const problems: string[] = [];
    const items = value === undefined ? [] : Array.isArray(value) ? value : [value];
    for (const item of items) {
      const local = typeof item === 'string' ? item : isDocument(item) ? item.local : undefined;
      if (
        typeof local !== 'string' ||
        /^https?:\/\//.test(local) ||
        /[*?[]/.test(local) ||
        (isDocument(item) && Object.keys(item).some((key) => !['local', 'rules'].includes(key)))
      ) {
        problems.push(
          `${at}: include ${JSON.stringify(item)} is not a local file of the repository: its content cannot be read`,
        );
        continue;
      }
      paths.push(posix.normalize(local.replace(/^\/+/, '')));
    }
    return { paths, problems };
  };

  /** Label of a `!reference` link after parsing: the first element of the path list. */
  const GITLAB_REFERENCE = '__arch_gates_gitlab_reference__';

  /**
   * The GitLab tag `!reference [job, key, …]` becomes a plain list with the label as its first
   * element. The project's YAML loader (js-yaml `load`) does not know the tag and throws
   * "unknown tag": the whole CI configuration became one "not
   * parsed" violation, and the jobs in it were not judged at all. The tag is recognised only as
   * a separate word before `[`; only the start of the entry changes, so a multi-line
   * list and quotes inside it are not touched. Another form of the tag (not a list)
   * stays as is — and the loader refuses, as before.
   */
  const markGitlabReferences = (text: string): string =>
    text.replace(/(^|[\s,[])!reference(\s*)\[/gm, `$1$2[ ${GITLAB_REFERENCE},`);

  /**
   * `!reference` links of the merged configuration become the values they
   * point to (as GitLab substitutes them, after merging includes). The path is keys from
   * the document root; nested links are resolved, deeper than 10 levels or in a
   * cycle is a violation (GitLab limits nesting to 10). A link that does not exist
   * is a violation, not an empty place: the gate cannot read a script through it (an
   * empty list stays in its place so that the rest of the job is judged).
   */
  const resolveGitlabReferences = (
    document: Document,
    artifact: string,
  ): { document: Document; problems: string[] } => {
    const problems: string[] = [];
    const resolve = (node: unknown, chain: readonly string[]): unknown => {
      if (Array.isArray(node)) {
        if (node[0] !== GITLAB_REFERENCE) {
          return node.map((item) => resolve(item, chain));
        }
        const path = node.slice(1);
        const label = `!reference [${path.join(', ')}]`;
        if (path.length === 0 || !path.every((key) => typeof key === 'string')) {
          problems.push(`${artifact}: ${label} — the path is not made of names`);
          return [];
        }
        if (chain.includes(label) || chain.length >= 10) {
          problems.push(`${artifact}: ${label} — links in a cycle or deeper than 10 levels`);
          return [];
        }
        let target: unknown = document;
        for (const key of path as string[]) {
          target = isDocument(target) && Object.hasOwn(target, key) ? target[key] : undefined;
        }
        if (target === undefined) {
          problems.push(`${artifact}: ${label} not found — the substituted value cannot be read`);
          return [];
        }
        return resolve(target, [...chain, label]);
      }
      if (isDocument(node)) {
        return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, resolve(value, chain)]));
      }
      return node;
    };
    const resolved = resolve(document, []);
    return { document: isDocument(resolved) ? resolved : {}, problems };
  };

  /** A CI configuration with its local includes, merged as GitLab does (the own file on top). */
  const loadCi = (
    path: string,
    source: CiSource,
    visiting: readonly string[] = [],
  ): { document: Document; files: string[]; problems: string[] } => {
    if (visiting.includes(path)) {
      return { document: {}, files: [], problems: [`${path}: include cycle`] };
    }
    const loaded = source.load(markGitlabReferences(source.readText(path)));
    if (!isDocument(loaded)) {
      return { document: {}, files: [path], problems: [`${path}: not a YAML mapping`] };
    }
    const { include, ...own } = loaded;
    const includes = localIncludes(include, path);
    const problems = [...includes.problems];
    const files = [path];
    let document: Document = {};
    for (const child of includes.paths) {
      if (!source.inContext(child)) {
        problems.push(
          `${path}: include "${child}" is not in the build context — the gate cannot read it in the CI image`,
        );
      }
      try {
        const nested = loadCi(child, source, [...visiting, path]);
        document = deepMerge(document, nested.document);
        files.push(...nested.files);
        problems.push(...nested.problems);
      } catch (error) {
        problems.push(`${path}: include "${child}": ${describeError(error)}`);
      }
    }

    return { document: deepMerge(document, own), files, problems };
  };

  /** Top-level GitLab CI keys that are not jobs. */
  const CI_GLOBAL_KEYS = new Set([
    'default',
    'include',
    'stages',
    'variables',
    'workflow',
    'spec',
    'image',
    'services',
    'cache',
    'before_script',
    'after_script',
    'types',
  ]);

  /** A job with `extends` resolved (hashes deeply, as GitLab does). */
  const resolveJob = (document: Document, name: string, chain: readonly string[] = []): Document => {
    const job = document[name];
    if (!isDocument(job)) {
      throw new Error(`extends: "${name}" not found or not a job`);
    }
    if (chain.includes(name) || chain.length > 11) {
      throw new Error(`extends: a cycle or deeper than 11 levels (${[...chain, name].join(' → ')})`);
    }
    const parents = job.extends === undefined ? [] : Array.isArray(job.extends) ? job.extends : [job.extends];
    let resolved: Document = {};
    for (const parent of parents) {
      if (typeof parent !== 'string') {
        throw new Error(`extends: "${JSON.stringify(parent)}" is not a name`);
      }
      resolved = deepMerge(resolved, resolveJob(document, parent, [...chain, name]));
    }
    return deepMerge(resolved, job);
  };

  /** Script lines (a string or nested lists of strings); anything else is a refusal. */
  const scriptLines = (value: unknown, at: string): string[] => {
    if (value === undefined) {
      return [];
    }
    if (typeof value === 'string') {
      return [value];
    }
    if (Array.isArray(value)) {
      return value.flatMap((item, index) => scriptLines(item, `${at}[${index}]`));
    }
    throw new Error(`${at}: script is neither a string nor a list: ${JSON.stringify(value)}`);
  };

  type CiReading = Reading & {
    seen: number;
    files: string[];
    jobs: string[];
    nodeJobs: string[];
  };

  /**
   * CI jobs: Node substitutions in the job script and determinability of Node for a job
   * that runs node itself. The job image is its own (with `extends`), otherwise
   * `default.image` or the global `image`, if `inherit.default` lets it through.
   */
  const readCiJobs = (document: Document, artifact: string): Omit<CiReading, 'seen' | 'files'> => {
    const pins: Pin[] = [];
    const problems: string[] = [];
    const jobs: string[] = [];
    const nodeJobs: string[] = [];
    const defaults = isDocument(document.default) ? document.default : {};

    for (const name of Object.keys(document)) {
      if (CI_GLOBAL_KEYS.has(name) || name.startsWith('.') || !isDocument(document[name])) {
        continue;
      }
      jobs.push(name);
      const at = `${artifact}: job ${name}`;
      try {
        const job = resolveJob(document, name);
        const inherit = isDocument(job.inherit) ? job.inherit.default : undefined;
        const inherits = (key: string): boolean =>
          inherit === undefined || inherit === true || (Array.isArray(inherit) && inherit.includes(key));
        const inherited = (key: string): unknown =>
          job[key] ?? (inherits(key) ? (defaults[key] ?? document[key]) : undefined);

        const lines = [
          ...scriptLines(inherited('before_script'), `${at}.before_script`),
          ...scriptLines(job.script, `${at}.script`),
          ...scriptLines(inherited('after_script'), `${at}.after_script`),
        ];
        // `\` continuations are joined the way the shell sees them: a package
        // manager command must not get lost at a line break.
        const text = lines.join('\n').replace(/\\\r?\n/g, ' ');
        const ownNodesource = nodesourceMajors(text, at);
        problems.push(...distroNodejsProblems(text, at, false));

        const nodeCommands = lines.flatMap((line) =>
          listShellCommandNames(line).filter((command) => NODE_COMMANDS.has(command)),
        );
        if (nodeCommands.length > 0) {
          nodeJobs.push(name);
          const image = inherited('image');
          const imageName = typeof image === 'string' ? image : isDocument(image) ? image.name : undefined;
          const major = typeof imageName === 'string' ? nodeImageMajor(imageName) : undefined;
          if (major === undefined && ownNodesource.length === 0) {
            problems.push(
              `${at}: runs ${[...new Set(nodeCommands)].join(', ')} on the image ${
                typeof imageName === 'string' ? `"${imageName}"` : 'of the default runner'
              } — Node cannot be determined (a node:N image or a nodesource line in the job is needed)`,
            );
          }
        }

        const trigger = isDocument(job.trigger) ? job.trigger : undefined;
        if (trigger?.include !== undefined) {
          problems.push(
            `${at}: trigger.include — the gate does not judge a child pipeline; keep jobs with Node in this file`,
          );
        }
      } catch (error) {
        problems.push(`${at}: ${describeError(error)}`);
      }
    }

    return { pins, problems, jobs, nodeJobs };
  };

  const readCiConfig = (path: string, source: CiSource): CiReading => {
    const loaded = loadCi(path, source);
    const references = resolveGitlabReferences(loaded.document, path);
    const walked = walkYaml(references.document, path);
    const jobs = readCiJobs(references.document, path);

    return {
      pins: [...walked.pins, ...jobs.pins],
      problems: [
        ...new Set([...loaded.problems, ...references.problems, ...walked.problems, ...jobs.problems]),
      ],
      seen: walked.seen,
      files: loaded.files,
      jobs: jobs.jobs,
      nodeJobs: jobs.nodeJobs,
    };
  };

  return {
    builtImageVariables,
    imageNameVariable,
    walkYaml,
    deepMerge,
    localIncludes,
    GITLAB_REFERENCE,
    markGitlabReferences,
    resolveGitlabReferences,
    loadCi,
    CI_GLOBAL_KEYS,
    resolveJob,
    scriptLines,
    readCiJobs,
    readCiConfig,
  };
}
