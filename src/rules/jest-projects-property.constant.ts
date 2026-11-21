/**
 * Свойство конфигурации jest со списком проектов. `maxWorkers` внутри проекта
 * jest не читает: воркеров задаёт глобальная конфигурация (корневая), а
 * `projectConfig` этого поля не несёт (jest-config, `readConfigs`). Поэтому
 * значение под `projects` потолком не считается и с корневым не складывается.
 */
export const JEST_PROJECTS_PROPERTY = 'projects' as const;
