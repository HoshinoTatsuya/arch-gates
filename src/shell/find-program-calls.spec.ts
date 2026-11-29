import { findProgramCalls } from './find-program-calls';
import { staticWordText } from './static-word-text';

/** `program[wrappers] arg…` of each found call and the "not determined" reasons. */
const calls = (script: string): { calls: string[]; unresolved: string[] } => {
  const found = findProgramCalls(script, ['jest', 'jest-groups']);
  if (!found.ok) {
    return { calls: [`REFUSAL: ${found.reason}`], unresolved: [] };
  }
  return {
    calls: found.calls.map(
      (call) =>
        `${call.program}[${call.via.join(',')}]${call.args.map((word) => ` ${staticWordText(word) ?? `?${word.raw}`}`).join('')}`,
    ),
    unresolved: found.unresolved.map((item) => item.reason),
  };
};

describe('findProgramCalls: a program in command position, not in any word', () => {
  it.each([
    ['jest --outputFile=reports/jest-groups', ['jest[] --outputFile=reports/jest-groups']],
    ['rm -rf node_modules/jest && pnpm add -D jest && echo jest && which jest', []],
    ['command -v jest; command jest', ['jest[command]']],
    ['CI=1 npx --yes jest', ['jest[npx]']],
    ['pnpm --filter app exec jest -i', ['jest[pnpm exec] -i']],
    ['pnpm jest; yarn jest; bun jest; npm jest', ['jest[pnpm]', 'jest[yarn]', 'jest[bun]']],
    ['npm run jest; pnpm run jest; npm test', []],
    ['npm exec -- jest; npm x jest', ['jest[npm exec]', 'jest[npm x]']],
    ['node --require ts-node/register node_modules/jest/bin/jest.js --ci', ['jest[node] --ci']],
    ['node scripts/x.js jest', []],
    ['time -p nice -n 5 timeout 60 env -u X A=1 jest', ['jest[time,nice,timeout,env]']],
    ['flock /tmp/l jest; flock -c "jest -i" /tmp/l', ['jest[flock]', 'jest[flock] -i']],
    ['sh -ec "jest --ci" && bash -c \'npx jest\'', ['jest[sh -c] --ci', 'jest[bash -c,npx]']],
    ['bash -o pipefail -c "jest"', ['jest[bash -c]']],
    ['bash scripts/test.sh jest', []],
    ['bash <<<"jest -i"', ['jest[bash <<<] -i']],
    ['eval "jest" --ci', ['jest[eval] --ci']],
    ['npx -c "jest -i"; pnpm exec --shell-mode jest -i', ['jest[npx] -i', 'jest[pnpm exec] -i']],
    ['concurrently -n a,b "jest" "tsc"', ['jest[concurrently]']],
    ['watch -n 5 jest -i', ['jest[watch] -i']],
    ['"${BIN}/jest-groups" --out x -- "${BIN}/jest"', ['jest-groups[] --out x -- ?"${BIN}/jest"']],
    ['f() { jest "$@"; }', ['jest[] ?"$@"']],
  ])('%j', (script, expected) => {
    expect(calls(script)).toEqual({ calls: expected, unresolved: [] });
  });

  it.each([
    ['$J --ci', 'program set by a substitution $J'],
    ['"$@"', 'program set by a substitution "$@"'],
    ['$(which jest) --ci', 'program set by a substitution $(which jest)'],
    ['${X}-groups', 'program set by a substitution ${X}-groups'],
    ['sh -c "$CMD"', 'sh -c: script set by a substitution "$CMD"'],
    ['eval "$CMD"', 'eval: script set by a substitution'],
    ['node "$SCRIPT"', 'node: script set by a substitution "$SCRIPT"'],
    ["sh -c 'jest \"'", 'nested script not parsed: unclosed double quote (line 1)'],
    ['pnpm $SUB jest', 'pnpm: subcommand set by a substitution'],
  ])('not determined is a separate answer: %j', (script, reason) => {
    expect(calls(script)).toEqual({ calls: [], unresolved: [reason] });
  });

  it('the call environment: assignments, wrappers, export earlier in the script; a nested export does not leak out', () => {
    const found = findProgramCalls('export A=1\nB=2 cross-env C=3 jest\nsh -c "export D=4"; jest-groups', [
      'jest',
      'jest-groups',
    ]);
    expect(
      found.ok &&
        found.calls.map((call) =>
          Object.entries(call.env)
            .map(([name, word]) => `${name}=${staticWordText(word) ?? '?'}`)
            .join(' '),
        ),
    ).toEqual(['A=1 B=2 C=3', 'A=1']);
  });

  it('xargs appends arguments at execution — this is visible in the call', () => {
    const found = findProgramCalls('git ls-files | xargs -n 10 jest', ['jest']);
    expect(found.ok && found.calls.map((call) => call.appendedArgs)).toEqual([true]);
  });

  it('a script that is not parsed is a refusal, not "no calls"', () => {
    expect(findProgramCalls("jest 'x", ['jest'])).toEqual({
      ok: false,
      reason: 'unclosed single quote (line 1)',
    });
  });
});
