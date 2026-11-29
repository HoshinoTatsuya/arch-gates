/**
 * A file parsed by the package's compiler (`parseSourceFile`, the files of a
 * `createProgram` program). A type of its own, not `ts.SourceFile`: in TypeScript 7 the main entry
 * `typescript` does not contain the compiler types, and the package declarations would not
 * compile for a consumer. The rest of the node structure is up to the
 * compiler that parsed the file (`typescriptEngine()`); the package does not judge a node of another
 * compiler instance.
 */
export interface ParsedSource {
  readonly fileName: string;
  readonly text: string;
}
