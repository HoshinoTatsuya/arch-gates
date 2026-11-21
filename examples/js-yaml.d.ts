// Stand-in for @types/js-yaml so the examples type-check without it; a project installs js-yaml and @types/js-yaml.
declare module 'js-yaml' {
  export function load(text: string): unknown;
}
