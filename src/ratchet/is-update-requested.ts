/** Явная команда понизить храповики до факта: `ARCH_UPDATE=1`. */
export function isUpdateRequested(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ARCH_UPDATE === '1';
}
