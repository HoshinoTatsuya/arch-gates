/** The kind of a file in which the Node version is pinned. */
export type NodePinFileKind =
  | 'dockerfile'
  | 'compose'
  | 'gitlab-ci'
  | 'version-file'
  | 'manifest'
  | 'workspace'
  | 'github-actions'
  | 'mise'
  | 'kubernetes'
  | 'serverless'
  | 'circleci'
  | 'jenkins'
  | 'devcontainer';
