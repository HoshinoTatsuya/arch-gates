import { findSuppressionLines } from './find-suppression-lines';

describe('findSuppressionLines', () => {
  // Директивы собраны из частей: иначе форматтер переписал бы их в исходнике спеки.
  const nocheck = ['@ts', 'nocheck'].join('-');
  const ignore = ['@ts', 'ignore'].join('-');
  const expectError = ['@ts', 'expect-error'].join('-');

  it('узнаёт директивы в любом регистре и форме комментария', () => {
    expect(findSuppressionLines(`// ${nocheck}\nexport const a = 1;`)).toEqual([1]);
    expect(findSuppressionLines(`/**/\n// ${nocheck.toUpperCase()}`)).toEqual([2]);
    expect(findSuppressionLines(`const a = 1;\n  //${ignore}: причина\n/* ${ignore} */`)).toEqual([2, 3]);
  });

  it('ts-expect-error — не подавление: он краснеет сам, если ошибки нет', () => {
    expect(findSuppressionLines(`// ${expectError} — тип отвергает значение`)).toEqual([]);
  });
});
