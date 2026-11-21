import { loadTypescript } from './load-typescript';

/**
 * Компилятор, загруженный один раз на процесс (`loadTypescript`): узлы
 * разбора и константы `SyntaxKind` обязаны быть одного компилятора — номера
 * видов узлов у версий различаются. Загрузка ленивая: проект, которому нужны
 * только правила без разбора TypeScript (миграции, пол Node, пустые каталоги),
 * импортирует пакет и без компилятора. Отказ не запоминается: поставивший
 * компилятор получит его при следующем вызове.
 */
export const loadedTypescript = (() => {
  let engine: ReturnType<typeof loadTypescript> | undefined;
  return (): ReturnType<typeof loadTypescript> => {
    engine ??= loadTypescript((id) => require(id));
    return engine;
  };
})();
