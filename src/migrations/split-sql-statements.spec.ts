import { splitSqlStatements } from './split-sql-statements';

describe('splitSqlStatements: разбор SQL миграции на операторы', () => {
  it('делит по ; верхнего уровня и вырезает комментарии обоих видов', () => {
    const statements = splitSqlStatements(
      '-- шапка; с точкой с запятой\nCREATE TABLE "a" ("x" int);/* блок; /* вложенный; */ */\nDROP TABLE "b";',
    );

    expect(statements.map((statement) => statement.masked)).toEqual([
      'CREATE TABLE "a" ("x" int)',
      'DROP TABLE "b"',
    ]);
  });

  it('точка с запятой и DROP внутри строки, E-строки и тела $$ оператором не считаются', () => {
    const statements = splitSqlStatements(
      [
        "COMMENT ON COLUMN public.t.c IS 'не DROP; а ''текст''';",
        "COMMENT ON COLUMN public.t.d IS E'косая \\' и DROP TABLE x;';",
        "DO $guard$ BEGIN RAISE EXCEPTION 'DROP TABLE y; %', 1; END $guard$;",
      ].join('\n'),
    );

    expect(statements.map((statement) => statement.masked)).toEqual([
      "COMMENT ON COLUMN public.t.c IS ''",
      "COMMENT ON COLUMN public.t.d IS ''",
      'DO $body$',
    ]);
    expect(statements[0]?.text).toContain("''текст''");
  });

  it('незакрытые строка, идентификатор, тело и комментарий — отказ, а не «операторов нет»', () => {
    expect(() => splitSqlStatements("COMMENT ON COLUMN t.c IS 'x")).toThrow('незакрытый');
    expect(() => splitSqlStatements('DROP TABLE "x')).toThrow('незакрытый');
    expect(() => splitSqlStatements('DO $$ BEGIN')).toThrow('незакрытое тело');
    expect(() => splitSqlStatements('/* /* */')).toThrow('незакрытый комментарий');
  });

  it('параметр $1 телом в долларовых кавычках не считается', () => {
    expect(splitSqlStatements('SELECT $1, $2')).toEqual([
      { text: 'SELECT $1, $2', masked: 'SELECT $1, $2', literals: [], bodies: [], offset: 0 },
    ]);
  });

  it('вынутые строки и тела — по порядку, с раскрытым удвоением; offset — после комментариев', () => {
    const sql = "SELECT 1;\n-- шапка\n/* блок */ SELECT 'a''b', E'c\\'d\\\\', $t$ x; y $t$, $$z$$";
    const [first, second] = splitSqlStatements(sql);

    expect(first?.offset).toBe(0);
    expect(second).toEqual({
      text: "SELECT 'a''b', E'c\\'d\\\\', $t$ x; y $t$, $$z$$",
      masked: "SELECT '', '', $body$, $body$",
      literals: ["a'b", "c'd\\"],
      bodies: [' x; y ', 'z'],
      offset: sql.indexOf("SELECT 'a"),
    });
  });

  it('кусок из одних комментариев и пробелов — ноль операторов', () => {
    expect(splitSqlStatements('-- только шапка\n  /* и блок */ ;\n')).toEqual([]);
  });
});
