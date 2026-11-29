import { findSuppressionLines } from './find-suppression-lines';

describe('findSuppressionLines', () => {
  // The directives are assembled from parts: otherwise the formatter would rewrite them in the spec source.
  const nocheck = ['@ts', 'nocheck'].join('-');
  const ignore = ['@ts', 'ignore'].join('-');
  const expectError = ['@ts', 'expect-error'].join('-');

  it('recognises the directives in any case and comment form', () => {
    expect(findSuppressionLines(`// ${nocheck}\nexport const a = 1;`)).toEqual([1]);
    expect(findSuppressionLines(`/**/\n// ${nocheck.toUpperCase()}`)).toEqual([2]);
    expect(findSuppressionLines(`const a = 1;\n  //${ignore}: a reason\n/* ${ignore} */`)).toEqual([2, 3]);
  });

  it('ts-expect-error is not a suppression: it goes red by itself if there is no error', () => {
    expect(findSuppressionLines(`// ${expectError} — the type rejects the value`)).toEqual([]);
  });
});
