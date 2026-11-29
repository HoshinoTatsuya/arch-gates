import type { ShellWordPart } from './shell-word-part.type';

/** A shell word: the parts in order and the source text of the word (for messages). */
export interface ShellWord {
  readonly parts: readonly ShellWordPart[];
  readonly raw: string;
}
