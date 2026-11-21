/**
 * Поды документа Kubernetes: `Pod`, шаблоны контроллеров (`Deployment`,
 * `StatefulSet`, `DaemonSet`, `ReplicaSet`, `ReplicationController`, `Job`) и
 * `CronJob` (`jobTemplate`). Хук Helm — это обычный Job/Pod с аннотацией
 * `helm.sh/hook`: он под тем же admission, что и главный под, и находка,
 * назвавшая только главный, его пропускала. Метка — `Kind/имя` (с пометкой
 * хука).
 */
export function podSpecsOf(
  document: unknown,
): Array<{ readonly label: string; readonly spec: Record<string, unknown> }> {
  if (typeof document !== 'object' || document === null) {
    return [];
  }
  const record = document as {
    kind?: unknown;
    metadata?: { name?: unknown; annotations?: Record<string, unknown> };
    spec?: Record<string, unknown>;
    items?: unknown;
  };
  if (record.kind === 'List' && Array.isArray(record.items)) {
    return record.items.flatMap(podSpecsOf);
  }
  const hook = record.metadata?.annotations?.['helm.sh/hook'];
  const label = `${String(record.kind)}/${String(record.metadata?.name ?? '?')}${hook === undefined ? '' : ` (хук ${String(hook)})`}`;
  const at = (...path: string[]): Record<string, unknown> | undefined => {
    let node: unknown = record.spec;
    for (const key of path) {
      node = typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined;
    }
    return typeof node === 'object' && node !== null ? (node as Record<string, unknown>) : undefined;
  };
  const spec =
    record.kind === 'Pod'
      ? record.spec
      : record.kind === 'CronJob'
        ? at('jobTemplate', 'spec', 'template', 'spec')
        : ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'ReplicationController', 'Job'].includes(
              String(record.kind),
            )
          ? at('template', 'spec')
          : undefined;
  return spec === undefined ? [] : [{ label, spec }];
}
