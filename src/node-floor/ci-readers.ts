import { posix } from 'node:path';
import { listShellCommandNames } from '../shell/list-shell-command-names';
import type { commonReaders } from './common-readers';
import type { dockerfileReaders } from './dockerfile-readers';
import type { Document } from './types/document.type';
import type { Pin } from './types/pin.type';
import type { Reading } from './types/reading.type';

/** Разбор закреплений Node: GitLab CI. Часть `nodeFloorReaders`. */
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
   * Переменные имени образа, которыми CI собирает образ из Dockerfile репозитория:
   * `-t "$IMAGE_NAME:$VERSION" … -f Dockerfile`.
   * Образ ВМ в compose — `${IMAGE_NAME}@${IMAGE_DIGEST}`: его Node — Node
   * стадий этого Dockerfile, которые гейт проверяет отдельно. Переменная, которой
   * CI ничего не собирает, по-прежнему отказ: её образ не определить.
   */
  const builtImageVariables = (ciText: string, dockerfiles: readonly string[]): string[] =>
    ciText
      .replace(/\\\n\s*/g, ' ')
      .split('\n')
      .flatMap((line) => {
        const tagged = /\s(?:-t|--tag)[\s=]+["']?\$\{?(\w+)\}?:/.exec(line)?.[1];
        const file = /\s(?:-f|--file)[\s=]+["']?([\w./-]+)/.exec(line)?.[1];
        // `-f ./Dockerfile`, `-f deploy//Dockerfile` — тот же файл, что `Dockerfile`
        // в перечне: путь сравнивается в нормальной форме.
        return tagged !== undefined && file !== undefined && dockerfiles.includes(posix.normalize(file))
          ? [tagged]
          : [];
      });

  /** Имя переменной, из которой задан образ (`${IMAGE_NAME}@…`, `$IMAGE_NAME:…`). */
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
        // Образ, собранный CI из разобранного Dockerfile.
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
      throw new Error(`${artifact}: ${at}: образ не разобран: ${JSON.stringify(value)}`);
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
        // Пакет nodejs дистрибутива судится по джобе (нужен порядок со строкой
        // nodesource во всём скрипте), здесь — только то, что запрещено всегда.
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
                `${artifact}: ${path}: PATH переопределён — какой node найдётся первым, не определить`,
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

  /** Слияние конфигураций GitLab: хэши — вглубь, остальное — побеждает второй. */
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
   * Пути local-include из значения `include` (строка, объект или список).
   * remote/template/project/component, URL и маски — отказ: их содержимое гейт
   * не прочтёт, а джобы оттуда исполняются так же, как свои.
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
          `${at}: include ${JSON.stringify(item)} — не local-файл репозитория: содержимое не прочитать`,
        );
        continue;
      }
      paths.push(posix.normalize(local.replace(/^\/+/, '')));
    }
    return { paths, problems };
  };

  /** Метка ссылки `!reference` после разбора: первый элемент списка-пути. */
  const GITLAB_REFERENCE = '__arch_gates_gitlab_reference__';

  /**
   * Тег GitLab `!reference [джоба, ключ, …]` — в простой список с меткой первым
   * элементом. Загрузчик YAML проекта (js-yaml `load`) тег не знает и бросает
   * «unknown tag»: вся конфигурация CI становилась одним нарушением «не
   * разобрано», и джобы в ней не судились вовсе. Тег узнаётся только как
   * отдельное слово перед `[`; меняется лишь начало записи, поэтому многострочный
   * список и кавычки внутри него не трогаются. Иная форма тега (не список)
   * остаётся как есть — и загрузчик откажет, как прежде.
   */
  const markGitlabReferences = (text: string): string =>
    text.replace(/(^|[\s,[])!reference(\s*)\[/gm, `$1$2[ ${GITLAB_REFERENCE},`);

  /**
   * Ссылки `!reference` слитой конфигурации — значениями, на которые они
   * указывают (как их подставит GitLab, после слияния include). Путь — ключи от
   * корня документа; вложенные ссылки разрешаются, глубже 10 уровней или по
   * кругу — нарушение (GitLab ограничивает вложенность 10). Ссылка, которой нет,
   * — нарушение, а не пустое место: скрипт по ней гейт не прочтёт (на её месте
   * остаётся пустой список, чтобы остальная джоба судилась).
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
          problems.push(`${artifact}: ${label} — путь не из имён`);
          return [];
        }
        if (chain.includes(label) || chain.length >= 10) {
          problems.push(`${artifact}: ${label} — ссылки по кругу или глубже 10 уровней`);
          return [];
        }
        let target: unknown = document;
        for (const key of path as string[]) {
          target = isDocument(target) && Object.hasOwn(target, key) ? target[key] : undefined;
        }
        if (target === undefined) {
          problems.push(`${artifact}: ${label} не найден — подставленное значение не прочитать`);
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

  /** Конфигурация CI с её local-include, слитая как у GitLab (свой файл — поверх). */
  const loadCi = (
    path: string,
    source: CiSource,
    visiting: readonly string[] = [],
  ): { document: Document; files: string[]; problems: string[] } => {
    if (visiting.includes(path)) {
      return { document: {}, files: [], problems: [`${path}: include по кругу`] };
    }
    const loaded = source.load(markGitlabReferences(source.readText(path)));
    if (!isDocument(loaded)) {
      return { document: {}, files: [path], problems: [`${path}: не отображение YAML`] };
    }
    const { include, ...own } = loaded;
    const includes = localIncludes(include, path);
    const problems = [...includes.problems];
    const files = [path];
    let document: Document = {};
    for (const child of includes.paths) {
      if (!source.inContext(child)) {
        problems.push(`${path}: include «${child}» не в контексте сборки — в образе CI гейт его не прочтёт`);
      }
      try {
        const nested = loadCi(child, source, [...visiting, path]);
        document = deepMerge(document, nested.document);
        files.push(...nested.files);
        problems.push(...nested.problems);
      } catch (error) {
        problems.push(`${path}: include «${child}»: ${describeError(error)}`);
      }
    }

    return { document: deepMerge(document, own), files, problems };
  };

  /** Ключи верхнего уровня GitLab CI, которые не джобы. */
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

  /** Джоба с разрешённым `extends` (хэши — вглубь, как у GitLab). */
  const resolveJob = (document: Document, name: string, chain: readonly string[] = []): Document => {
    const job = document[name];
    if (!isDocument(job)) {
      throw new Error(`extends: «${name}» не найден или не джоба`);
    }
    if (chain.includes(name) || chain.length > 11) {
      throw new Error(`extends: цикл или глубже 11 уровней (${[...chain, name].join(' → ')})`);
    }
    const parents = job.extends === undefined ? [] : Array.isArray(job.extends) ? job.extends : [job.extends];
    let resolved: Document = {};
    for (const parent of parents) {
      if (typeof parent !== 'string') {
        throw new Error(`extends: «${JSON.stringify(parent)}» — не имя`);
      }
      resolved = deepMerge(resolved, resolveJob(document, parent, [...chain, name]));
    }
    return deepMerge(resolved, job);
  };

  /** Строки скрипта (строка или вложенные списки строк); иное — отказ. */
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
    throw new Error(`${at}: скрипт не строка и не список: ${JSON.stringify(value)}`);
  };

  type CiReading = Reading & {
    seen: number;
    files: string[];
    jobs: string[];
    nodeJobs: string[];
  };

  /**
   * Джобы CI: подмены Node в скрипте джобы и определимость Node у джобы,
   * которая сама запускает node. Образ джобы — свой (с `extends`), иначе
   * `default.image` или глобальный `image`, если `inherit.default` его пускает.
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
      const at = `${artifact}: джоба ${name}`;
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
        // Продолжения `\` склеены, как их увидит shell: команда пакетного
        // менеджера не должна теряться на переносе строки.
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
              `${at}: запускает ${[...new Set(nodeCommands)].join(', ')} на образе ${
                typeof imageName === 'string' ? `«${imageName}»` : 'раннера по умолчанию'
              } — Node не определить (нужен образ node:N или строка nodesource в джобе)`,
            );
          }
        }

        const trigger = isDocument(job.trigger) ? job.trigger : undefined;
        if (trigger?.include !== undefined) {
          problems.push(
            `${at}: trigger.include — дочерний конвейер гейт не судит; джобы с Node держать в этом файле`,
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
