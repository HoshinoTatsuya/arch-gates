/**
 * The project layout for the gates. The root is EXPLICIT: one computed through
 * `resolve(__dirname, '..', '..', '..')` from node_modules would point inside the
 * package, not into the project.
 */
export interface ArchConfig {
  /** Absolute path of the repository root. */
  readonly root: string;
  /** Source directories relative to the root. `['src']` by default. */
  readonly sourceRoots?: readonly string[];
  /**
   * Directories that the layout gates do not judge — relative to the repository
   * ROOT (`src/package` is a vendored client with its own rules).
   * The exclusion is by PATH, not by name: by name, any
   * `src/modules/<ctx>/package` would become a blind spot.
   */
  readonly excludeDirs?: readonly string[];
  /**
   * How to format a ratchet file on `ARCH_UPDATE=1`: `biome` or
   * `prettier` is the project binary `node_modules/.bin/<name>` (on Windows
   * `<name>.cmd`) with the project config, `none` is JSON with indent 2. Without a
   * formatter lint went red on a file written by the gate itself. `biome` by default.
   */
  readonly ratchetFormatter?: 'biome' | 'prettier' | 'none';
  /**
   * Where the source sample of the AST gates comes from: `filesystem` (the default) walks
   * directories, `git` takes git files (in the index and not ignored); those absent from
   * disk are absent from the sample too. With `git` generated and built output (`dist`,
   * codegen in `.gitignore`) is not judged. Outside a git work tree it is a refusal, not
   * a silent directory walk.
   */
  readonly selection?: 'filesystem' | 'git';
}
