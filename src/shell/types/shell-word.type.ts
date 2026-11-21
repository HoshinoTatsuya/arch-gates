import type { ShellWordPart } from './shell-word-part.type';

/** Слово оболочки: части по порядку и исходный текст слова (для сообщений). */
export interface ShellWord {
  readonly parts: readonly ShellWordPart[];
  readonly raw: string;
}
