import type { NodePinFileKind } from '../types/node-pin-file-kind.type';

/**
 * The kind of a pin file by NAME, the way the tools themselves understand it, not by a
 * list of paths: a gate that read two files by name missed a second Dockerfile,
 * a compose file next to it and `.node-version`.
 */
export function nodePinFileKindOf(path: string): NodePinFileKind | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (
    !name.endsWith('.dockerignore') &&
    /^(?:Dockerfile|Containerfile)(?:\..+)?$|.\.(?:Dockerfile|dockerfile|Containerfile)$/.test(name)
  ) {
    return 'dockerfile';
  }
  if (/^(?:docker-)?compose(?:[.-].+)?\.ya?ml$/.test(name)) {
    return 'compose';
  }
  if (name === '.gitlab-ci.yml' || /\.gitlab-ci\.ya?ml$/.test(name)) {
    return 'gitlab-ci';
  }
  if (name === '.nvmrc' || name === '.node-version' || name === '.tool-versions') {
    return 'version-file';
  }
  if (name === 'package.json') {
    return 'manifest';
  }
  if (name === 'pnpm-workspace.yaml') {
    return 'workspace';
  }
  if (/(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(path)) {
    return 'github-actions';
  }
  if (/^\.?mise(?:\.[\w-]+)?\.toml$/.test(name)) {
    return 'mise';
  }
  if (/(?:^|\/)\.circleci\/config\.ya?ml$/.test(path)) {
    return 'circleci';
  }
  if (/^Jenkinsfile(?:\..+)?$|.\.Jenkinsfile$/.test(name)) {
    return 'jenkins';
  }
  if (name === '.devcontainer.json' || /(?:^|\/)\.devcontainer\/(?:[^/]+\/)?devcontainer\.json$/.test(path)) {
    return 'devcontainer';
  }
  // Functions without an image: Serverless Framework, SAM/CloudFormation, Terraform.
  if (/^serverless(?:\.[\w-]+)?\.ya?ml$|^(?:[\w-]+\.)?template\.ya?ml$|\.tf$/.test(name)) {
    return 'serverless';
  }
  // Directories of cluster manifests and charts: the directory name is a convention. A manifest
  // anywhere else is recognised by its content (`apiVersion:` and `kind:`)
  // `readNodeVersionFloor`.
  if (/(?:^|\/)(?:charts|helm|k8s|kubernetes|manifests)\/(?:.+\/)?[^/]+\.(?:ya?ml|tpl)$/.test(path)) {
    return 'kubernetes';
  }
  return null;
}
