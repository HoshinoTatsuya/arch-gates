/**
 * A new ratchet bar on an explicit command (`ARCH_UPDATE=1`): only DOWN.
 *
 * Each key of the written bar is lowered to the actual value if the actual value is smaller, and
 * stays as it was if it is larger; keys that were not in the bar are not added by the
 * command. Previously the command rewrote the file with the actual state as a whole — and with the same
 * motion with which it lowered the bar, it raised it: a new file in `src/config`
 * gave red checks, `ARCH_UPDATE=1` wrote it into the bar, and
 * the next run was green. There is no job that
 * would compare the bar with the target branch, so nobody saw growth through the command
 * at all.
 *
 * Raising the bar is still possible — by EDITING the file by hand: it is visible in the diff
 * of the MR and requires an explanation, and the gate is green after it. The command is
 * deliberately unfit for this.
 */
export function lowerRatchet(
  recorded: Readonly<Record<string, number>>,
  actual: Readonly<Record<string, number>>,
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(recorded).map(([key, limit]) => [key, Math.min(limit, actual[key] ?? 0)]),
  );
}
