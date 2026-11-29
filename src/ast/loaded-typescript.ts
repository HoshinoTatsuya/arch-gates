import { loadTypescript } from './load-typescript';

/**
 * The compiler loaded once per process (`loadTypescript`): parse nodes
 * and `SyntaxKind` constants must belong to one compiler, since node kind
 * numbers differ between versions. Loading is lazy: a project that needs
 * only the rules without TypeScript parsing (migrations, Node floor, empty directories)
 * imports the package even without a compiler. A refusal is not remembered: whoever installs
 * the compiler gets it on the next call.
 */
export const loadedTypescript = (() => {
  let engine: ReturnType<typeof loadTypescript> | undefined;
  return (): ReturnType<typeof loadTypescript> => {
    engine ??= loadTypescript((id) => require(id));
    return engine;
  };
})();
