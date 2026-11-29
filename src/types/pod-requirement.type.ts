/**
 * A platform requirement for each pod of a release:
 *  - `seccomp`: `seccompProfile.type` RuntimeDefault|Localhost on the pod OR on
 *    each container (Pod Security Standards accept both places);
 *  - `runAsNonRoot`: on the pod or on each container, and none is `false`;
 *  - `noPrivilegeEscalation`: `allowPrivilegeEscalation: false` on each container;
 *  - `dropAll`: `capabilities.drop` with `ALL` on each container;
 *  - `resources`: `requests.cpu`, `requests.memory`, `limits.memory` on each container.
 */
export type PodRequirement = 'seccomp' | 'runAsNonRoot' | 'noPrivilegeEscalation' | 'dropAll' | 'resources';
