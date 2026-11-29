/**
 * The jest configuration property with the list of projects. jest does not read `maxWorkers` inside a project:
 * the workers are set by the global (root) configuration, and
 * `projectConfig` does not carry this field (jest-config, `readConfigs`). So
 * a value under `projects` does not count as a ceiling and is not added to the root one.
 */
export const JEST_PROJECTS_PROPERTY = 'projects' as const;
