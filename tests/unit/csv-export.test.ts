import { expect, it } from 'vitest';
import { encodeCsv } from '../../src/server/services/csv';

it('encodes UTF-8 BOM and CRLF and quotes commas, quotes, and line breaks', () => {
  expect(
    encodeCsv([
      ['見出し', '学年'],
      ['架空, "選手"', 3],
      ['行\nの続き', null],
    ]),
  ).toBe('\uFEFF見出し,学年\r\n"架空, ""選手""",3\r\n"行\nの続き",\r\n');
});

it('protects cells with format-sensitive leading characters', () => {
  expect(
    encodeCsv([['=項目', '+項目', '-項目', '@項目', '\t項目', '\r項目']]),
  ).toBe("\uFEFF'=項目,'+項目,'-項目,'@項目,'\t項目,\"'\r項目\"\r\n");
});
