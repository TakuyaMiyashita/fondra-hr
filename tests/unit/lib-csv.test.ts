import { describe, expect, it } from 'vitest';

import { escapeCsv } from '@/lib/csv';

describe('escapeCsv', () => {
  it.each([null, undefined, ''])('値が無ければ空にする（%s）', (value) => {
    expect(escapeCsv(value)).toBe('');
  });

  it.each(['山田 太一', 'EMP-001', 'yamada@fondra.example.com', '2024-11-08'])(
    '普通の値はそのまま出す（%s）',
    (value) => {
      expect(escapeCsv(value)).toBe(value);
    },
  );

  it.each([
    ['カンマ', '営業,企画', '"営業,企画"'],
    ['引用符', '通称"タイチ"', '"通称""タイチ"""'],
    ['改行', '1行目\n2行目', '"1行目\n2行目"'],
    ['復帰', '1行目\r2行目', '"1行目\r2行目"'],
  ])('%sを含む値は囲む', (_name, value, expected) => {
    expect(escapeCsv(value)).toBe(expected);
  });

  // 表計算ソフトが数式として評価する先頭文字。
  it.each(['=1+1', '+81', '-1', '@SUM(A1)', '＝1+1', '＋1', '－1', '＠A1', '\t=1+1'])(
    '数式として動く値を文字列にする（%j）',
    (value) => {
      expect(escapeCsv(value)).toBe(`'${value}`);
    },
  );

  it('無害化と引用符の囲みを両方かける', () => {
    expect(escapeCsv('=HYPERLINK("https://evil.example","開く")')).toBe(
      `"'=HYPERLINK(""https://evil.example"",""開く"")"`,
    );
    expect(escapeCsv('\r=1+1')).toBe(`"'\r=1+1"`);
  });
});
