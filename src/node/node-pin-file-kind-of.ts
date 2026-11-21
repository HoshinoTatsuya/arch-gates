import type { NodePinFileKind } from '../types/node-pin-file-kind.type';

/**
 * Вид файла закрепления по ИМЕНИ, как его понимают сами инструменты, а не по
 * списку путей: гейт, читавший два файла по имени, пропускал второй Dockerfile,
 * compose рядом и `.node-version`.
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
  // Функции без образа: Serverless Framework, SAM/CloudFormation, Terraform.
  if (/^serverless(?:\.[\w-]+)?\.ya?ml$|^(?:[\w-]+\.)?template\.ya?ml$|\.tf$/.test(name)) {
    return 'serverless';
  }
  // Каталоги манифестов кластера и чартов: имя каталога — соглашение. Манифест
  // в любом другом месте узнаёт по содержимому (`apiVersion:` и `kind:`)
  // `readNodeVersionFloor`.
  if (/(?:^|\/)(?:charts|helm|k8s|kubernetes|manifests)\/(?:.+\/)?[^/]+\.(?:ya?ml|tpl)$/.test(path)) {
    return 'kubernetes';
  }
  return null;
}
