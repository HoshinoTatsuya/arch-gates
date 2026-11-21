/**
 * Хвост имени пакета дистрибутива, который ставит САМ Node, а не обвязку
 * (`nodejs-doc`, `nodejs-dev` — не Node): `nodejs-current` (Alpine — текущий
 * мажор), `nodejs-lts`, `nodejs-legacy`, `nodejs20`/`nodejs22` (openSUSE,
 * потоки RHEL). Регулярным выражением без групп. Прежде шаблон требовал
 * `nodejs` целым словом, и Node иного мажора из такого пакета не замечался.
 */
export const DISTRO_NODEJS_RUNTIME_SUFFIX_PATTERN = String.raw`(?:-current|-lts|-legacy|[0-9]+)`;
