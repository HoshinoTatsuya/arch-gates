/**
 * The tail of a distribution package name that installs Node ITSELF, not tooling around it
 * (`nodejs-doc`, `nodejs-dev` are not Node): `nodejs-current` (Alpine — the current
 * major), `nodejs-lts`, `nodejs-legacy`, `nodejs20`/`nodejs22` (openSUSE,
 * RHEL streams). As a regular expression without groups. Previously the pattern required
 * `nodejs` as a whole word, and Node of another major from such a package went unnoticed.
 */
export const DISTRO_NODEJS_RUNTIME_SUFFIX_PATTERN = String.raw`(?:-current|-lts|-legacy|[0-9]+)`;
