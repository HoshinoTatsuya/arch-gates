import { deepFreeze } from '../deep-freeze';

/**
 * Слова, после которых запрос, исполняемый при создании объекта (`CREATE TABLE
 * … AS`, `CREATE MATERIALIZED VIEW … AS`), перестаёт быть только чтением.
 * Оператор с любым из них — незнакомая форма, а не «аддитивно»: создание
 * таблицы не должно проносить запись в живые строки (CTE с UPDATE, DELETE).
 * Совпадение и в имени в кавычках (`"update"`) — ошибка в сторону отказа.
 */
export const DATA_MODIFYING_KEYWORDS = ['INSERT', 'UPDATE', 'DELETE', 'MERGE', 'TRUNCATE'] as const;

deepFreeze(DATA_MODIFYING_KEYWORDS);
