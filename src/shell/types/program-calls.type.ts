import type { ProgramCall } from './program-call.type';
import type { UnresolvedCall } from './unresolved-call.type';

/** Calls of the sought programs in a script. A script that is not parsed gives `ok: false` with a reason. */
export type ProgramCalls =
  | {
      readonly ok: true;
      readonly calls: readonly ProgramCall[];
      readonly unresolved: readonly UnresolvedCall[];
    }
  | { readonly ok: false; readonly reason: string };
