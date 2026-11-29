import type * as Index from '../index';
import { initControlWorkTree } from '../self-check/init-control-work-tree';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * The evaluation functions with which the rule factories judge the control projects
 * (`GATE_CONTROLS`), taken from the passed package entry: the TypeScript engines spec
 * runs them on the package loaded anew with another compiler, and the list of
 * judges is one for both specs (a second list would drift from the first).
 */
export const gateControlJudges = (
  api: typeof Index,
  loadYaml: (text: string) => unknown,
): Readonly<Record<string, (config: ArchConfig) => readonly string[]>> => ({
  testsRunInGroups: (config) => api.evaluateTestsRunInGroups(config, { hooks: [] }).violations,
  oneDeclarationPerFile: (config) => api.evaluateOneDeclarationPerFile(config, {}).violations,
  specsDoNotTimeWithWallClock: (config) => api.evaluateWallClockInSpecs(config, {}).violations,
  noEmptyDirectories: (config) => api.evaluateEmptyDirectories(config).violations,
  typeCheckNotSuppressed: (config) => {
    const result = api.evaluateTypeCheckSuppressions(config, ['tsconfig.json']);
    return [...result.violations, ...result.uncovered];
  },
  sessionSettingsUnderPooler: (config) => api.evaluateSessionSettings(config, {}).violations,
  orphanSnapshots: (config) => api.evaluateOrphanSnapshots(config).violations,
  noForbiddenScripts: (config) => {
    initControlWorkTree(config.root);
    return api.evaluateForbiddenScripts(config, { scripts: ['Cyrillic'], allowFiles: ['README.ru.md'] })
      .violations;
  },
  podRequirements: (config) =>
    api.evaluatePodRequirements(config, { manifests: ['rendered.yaml'], loadYaml }).violations,
  envInArtifacts: (config) =>
    api.evaluateEnvInArtifacts(config, {
      validator: { file: 'src/env.ts', symbol: 'REQUIRED' },
      artifacts: ['.env.example'],
      loadYaml,
    }).violations,
  constantRelations: (config) =>
    api.evaluateConstantRelations(config, [
      {
        name: 'control',
        greater: { file: 'src/lock.ts', name: 'LOCK_MS' },
        lesser: { file: 'src/task.ts', name: 'TASK_MS' },
        maxRatio: 2,
      },
    ]).violations,
  alertRules: (config) => {
    const verdict = api.evaluateAlertRules(config, {
      rulesFiles: ['rules.yml'],
      loadYaml,
      promtool: [process.execPath, '-e', ''],
    });
    return [...verdict.uncovered, ...verdict.problems];
  },
});
