/**
 * Команда, программу которой из текста не определить: имя — подстановка
 * (`$J`, `"$@"`, `$(which jest)`), скрипт `sh -c "$X"`, `eval "$X"`. Это не
 * «программы нет»: правило судит такую команду как «не разобрано».
 */
export interface UnresolvedCall {
  readonly reason: string;
  readonly line: number;
  readonly text: string;
}
