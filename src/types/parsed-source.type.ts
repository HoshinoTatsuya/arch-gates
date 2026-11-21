/**
 * Файл, разобранный компилятором пакета (`parseSourceFile`, файлы программы
 * `createProgram`). Свой тип, а не `ts.SourceFile`: в TypeScript 7 главный вход
 * `typescript` типов компилятора не содержит, и декларации пакета не
 * компилировались бы у потребителя. Остальное устройство узла — дело
 * компилятора, которым файл разобран (`typescriptEngine()`); узел другого
 * экземпляра компилятора пакет не судит.
 */
export interface ParsedSource {
  readonly fileName: string;
  readonly text: string;
}
