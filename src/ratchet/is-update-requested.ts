/** An explicit command to lower the ratchets to the actual state: `ARCH_UPDATE=1`. */
export function isUpdateRequested(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ARCH_UPDATE === '1';
}
