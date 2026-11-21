import type * as Index from '../index';
import type { ArchConfig } from '../types/arch-config.type';

/**
 * Функции оценки, которыми фабрики правил судят контрольные проекты
 * (`GATE_CONTROLS`), — от переданного входа пакета: спека движков TypeScript
 * гоняет их на пакете, загруженном заново с другим компилятором, и список
 * судей один на обе спеки (второй список разошёлся бы с первым).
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
        name: 'контроль',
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
