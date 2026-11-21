/**
 * Требование платформы к каждому поду релиза:
 *  - `seccomp` — `seccompProfile.type` RuntimeDefault|Localhost у пода ИЛИ у
 *    каждого контейнера (Pod Security Standards засчитывают оба места);
 *  - `runAsNonRoot` — у пода или у каждого контейнера, и ни один не `false`;
 *  - `noPrivilegeEscalation` — `allowPrivilegeEscalation: false` у каждого контейнера;
 *  - `dropAll` — `capabilities.drop` с `ALL` у каждого контейнера;
 *  - `resources` — `requests.cpu`, `requests.memory`, `limits.memory` у каждого контейнера.
 */
export type PodRequirement = 'seccomp' | 'runAsNonRoot' | 'noPrivilegeEscalation' | 'dropAll' | 'resources';
