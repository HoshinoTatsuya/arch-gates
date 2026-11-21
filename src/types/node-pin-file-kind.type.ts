/** Вид файла, в котором закрепляют версию Node. */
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
