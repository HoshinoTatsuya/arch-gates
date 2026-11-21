import type { ProgramCall } from './program-call.type';
import type { UnresolvedCall } from './unresolved-call.type';

/** Вызовы искомых программ в скрипте. Скрипт не разобран — `ok: false` с причиной. */
export type ProgramCalls =
  | {
      readonly ok: true;
      readonly calls: readonly ProgramCall[];
      readonly unresolved: readonly UnresolvedCall[];
    }
  | { readonly ok: false; readonly reason: string };
