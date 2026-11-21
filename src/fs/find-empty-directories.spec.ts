import { mkdirSync, mkdtempSync, type PathLike, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { findEmptyDirectories } from './find-empty-directories';

/**
 * Обход, на котором стоит гейт «в src нет пустых каталогов». Его дефект
 * молчаливый: пропущенный каталог просто не проверяется, и гейт остаётся
 * зелёным на дереве с рудиментом.
 *
 * Дерево-фикстура лежит во временном каталоге, а не в src: пустой каталог,
 * созданный внутри src во время прогона, уронил бы сам гейт и гейты соседних
 * агентов.
 */
describe('поиск пустых каталогов', () => {
  describe('дерево-фикстура', () => {
    let root: string;
    let paths: string[];

    beforeAll(() => {
      root = mkdtempSync(join(tmpdir(), 'arch-empty-'));

      const dir = (relativePath: string): string => {
        const path = join(root, relativePath);
        mkdirSync(path, { recursive: true });
        return path;
      };
      const file = (relativePath: string): void => {
        const path = join(root, relativePath);
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, 'export const value = 1;\n');
      };

      // Живая раскладка контекста и её ПУСТАЯ копия рядом — ровно тот случай,
      // ради которого гейт написан.
      file('modules/analysis/presentation/dto.ts');
      dir('modules/analysis/controllers/dtos');
      dir('modules/analysis/controllers/presenters');

      // Пустой лист рядом с живым каталогом.
      const domain = dir('modules/host/domain');
      file('modules/host/domain/entity.ts');
      dir('modules/host/presentation');

      // Внутри node_modules пустой каталог — не наша находка, а сам
      // node_modules делает родителя непустым.
      dir('vendor/node_modules/.pnpm');

      // Мусор ОС и маркер «держать каталог» содержимым не считаются; рядом —
      // каталог с настоящим файлом (контроль: правило не глотает всё).
      dir('modules/legacy/mappers');
      writeFileSync(join(root, 'modules/legacy/mappers/.DS_Store'), '');
      dir('modules/legacy/kept');
      writeFileSync(join(root, 'modules/legacy/kept/.gitkeep'), '');
      file('modules/legacy/live/index.ts');

      // Ссылка на каталог — содержимое родителя, а не повод войти внутрь.
      dir('links');
      symlinkSync(domain, join(root, 'links', 'to-domain'));

      paths = findEmptyDirectories(root).violations.map((violation) => violation.path);
    });

    afterAll(() => {
      rmSync(root, { recursive: true, force: true });
    });

    it('пустой лист назван', () => {
      expect(paths).toContain('modules/host/presentation');
    });

    it('каталог из одних пустых каталогов назван САМ, а его листья — нет', () => {
      expect(paths).toContain('modules/analysis/controllers');
      expect(paths).not.toContain('modules/analysis/controllers/dtos');
    });

    it('node_modules не судится, но родителя наполняет', () => {
      expect(paths).not.toContain('vendor');
      expect(paths.filter((path) => path.includes('node_modules'))).toEqual([]);
    });

    it('символическая ссылка на каталог — содержимое родителя', () => {
      expect(paths).not.toContain('links');
    });

    it('других находок нет', () => {
      // Утверждение «есть нужное» зелено и на выводе, где к нужному
      // приписано лишнее, — поэтому список сверяется целиком.
      expect([...paths].sort()).toEqual([
        'modules/analysis/controllers',
        'modules/host/presentation',
        'modules/legacy/kept',
        'modules/legacy/mappers',
      ]);
    });

    it('счётчик пройденных каталогов не выродился', () => {
      // На нём стоит проверка «выборка не выродилась» в самом гейте: если
      // счётчик врёт, врёт и она.
      expect(findEmptyDirectories(root).visited).toBe(16);
    });
  });

  it('пустой корень обхода назван сам: в цикле по детям его назвать некому', () => {
    const root = mkdtempSync(join(tmpdir(), 'arch-empty-'));

    try {
      expect(findEmptyDirectories(root).violations).toEqual([
        { path: '.', reason: 'пустой каталог: в поддереве нет ни одного файла' },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  describe('каталог не читается', () => {
    it('несуществующий корень — НАРУШЕНИЕ, а не пустой список находок', () => {
      const { violations } = findEmptyDirectories(join(tmpdir(), 'arch-empty-no-such-dir'));

      expect(violations).toHaveLength(1);
      expect(violations[0]?.reason).toMatch(/^каталог не читается: /);
    });

    it('нечитаемый каталог назван сам, а его родитель пустым НЕ назван', () => {
      // Отказ чтения подделан спаем: chmod 000 ничего не запрещает root'у,
      // а тесты в CI идут именно им — то есть на живом chmod проверка была бы
      // зелёной по причине «мутация не применилась».
      const root = mkdtempSync(join(tmpdir(), 'arch-empty-'));
      const blocked = join(root, 'parent', 'blocked');
      mkdirSync(blocked, { recursive: true });

      // Настоящую реализацию берём ДО подмены: именованный импорт readdirSync
      // в самом обходе компилируется в обращение к этому же свойству модуля,
      // то есть вызов из подмены ушёл бы в бесконечную рекурсию.
      // Подменяется НАСТОЯЩИЙ объект модуля: `import * as fs` компилируется в
      // копию с неконфигурируемыми свойствами, и spyOn на ней падает
      // «Cannot redefine property» — то есть проверка не проверяла бы ничего.
      const nodeFs = jest.requireActual<typeof import('node:fs')>('node:fs');
      const original = nodeFs.readdirSync;
      // Приведение к типу самой функции: у readdirSync восемь перегрузок, и
      // spyOn выбирает одну — подмена пишется под весь набор, а не под неё.
      const fake = ((path: PathLike, options: { withFileTypes: true }) => {
        if (String(path) === blocked) {
          throw new Error(`EACCES: permission denied, scandir '${String(path)}'`);
        }
        return original(path as string, options);
      }) as typeof nodeFs.readdirSync;
      const spy = jest.spyOn(nodeFs, 'readdirSync').mockImplementation(fake);

      try {
        const paths = findEmptyDirectories(root).violations.map((v) => v.path);

        // Родитель содержит ТОЛЬКО нечитаемый каталог: назвать его пустым
        // значит выдать вторую, ложную находку и утопить настоящую причину.
        expect(paths).toEqual(['parent/blocked']);
      } finally {
        spy.mockRestore();
        rmSync(root, { recursive: true, force: true });
      }
    });
  });
});
