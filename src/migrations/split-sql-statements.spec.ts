import { splitSqlStatements } from './split-sql-statements';

describe('splitSqlStatements: splitting migration SQL into statements', () => {
  it('splits by top-level ; and cuts out comments of both kinds', () => {
    const statements = splitSqlStatements(
      '-- header; with a semicolon\nCREATE TABLE "a" ("x" int);/* block; /* nested; */ */\nDROP TABLE "b";',
    );

    expect(statements.map((statement) => statement.masked)).toEqual([
      'CREATE TABLE "a" ("x" int)',
      'DROP TABLE "b"',
    ]);
  });

  it('a semicolon and DROP inside a string, an E-string and a $$ body do not count as a statement', () => {
    const statements = splitSqlStatements(
      [
        "COMMENT ON COLUMN public.t.c IS 'not DROP; but ''text''';",
        "COMMENT ON COLUMN public.t.d IS E'backslash \\' and DROP TABLE x;';",
        "DO $guard$ BEGIN RAISE EXCEPTION 'DROP TABLE y; %', 1; END $guard$;",
      ].join('\n'),
    );

    expect(statements.map((statement) => statement.masked)).toEqual([
      "COMMENT ON COLUMN public.t.c IS ''",
      "COMMENT ON COLUMN public.t.d IS ''",
      'DO $body$',
    ]);
    expect(statements[0]?.text).toContain("''text''");
  });

  it('an unclosed string, identifier, body and comment are a refusal, not "no statements"', () => {
    expect(() => splitSqlStatements("COMMENT ON COLUMN t.c IS 'x")).toThrow('unclosed');
    expect(() => splitSqlStatements('DROP TABLE "x')).toThrow('unclosed');
    expect(() => splitSqlStatements('DO $$ BEGIN')).toThrow('unclosed body');
    expect(() => splitSqlStatements('/* /* */')).toThrow('unclosed comment');
  });

  it('the parameter $1 does not count as a dollar-quoted body', () => {
    expect(splitSqlStatements('SELECT $1, $2')).toEqual([
      { text: 'SELECT $1, $2', masked: 'SELECT $1, $2', literals: [], bodies: [], offset: 0 },
    ]);
  });

  it('taken-out strings and bodies in order, with doubling expanded; offset is after comments', () => {
    const sql = "SELECT 1;\n-- header\n/* block */ SELECT 'a''b', E'c\\'d\\\\', $t$ x; y $t$, $$z$$";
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

  it('a chunk of only comments and spaces has zero statements', () => {
    expect(splitSqlStatements('-- only a header\n  /* and a block */ ;\n')).toEqual([]);
  });
});
