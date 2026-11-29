/**
 * Pods of a Kubernetes document: `Pod`, controller templates (`Deployment`,
 * `StatefulSet`, `DaemonSet`, `ReplicaSet`, `ReplicationController`, `Job`) and
 * `CronJob` (`jobTemplate`). A Helm hook is an ordinary Job/Pod with the
 * `helm.sh/hook` annotation: it is under the same admission as the main pod, and a finding
 * that named only the main pod missed it. The label is `Kind/name` (with a hook
 * mark).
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
  const label = `${String(record.kind)}/${String(record.metadata?.name ?? '?')}${hook === undefined ? '' : ` (hook ${String(hook)})`}`;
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
