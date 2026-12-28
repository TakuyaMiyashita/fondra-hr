import { describe, expect, it } from 'vitest';

import { formatDateOnly, formatRelativeTime } from '@/lib/format-date';

const NOW = new Date('2026-12-28T03:00:00.000Z');
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function ago(ms: number): string {
  return formatRelativeTime(new Date(NOW.getTime() - ms), NOW);
}

describe('formatDateOnly', () => {
  it.each([
    // UTC ではまだ 27 日。toISOString() から切り出すと前日になっていた時間帯。
    ['2026-12-27T15:00:00.000Z', '2026-12-28'],
    ['2026-12-27T23:59:59.999Z', '2026-12-28'],
    ['2026-12-28T14:59:59.999Z', '2026-12-28'],
    ['2026-12-28T15:00:00.000Z', '2026-12-29'],
    // 1桁の月日も2桁にそろえる。<input type="date"> はこの形しか受け付けない。
    ['2027-01-04T15:00:00.000Z', '2027-01-05'],
  ])('%s を日本時間の %s にする', (iso, expected) => {
    expect(formatDateOnly(new Date(iso))).toBe(expected);
  });
});

describe('formatRelativeTime', () => {
  it.each([
    [0, 'たった今'],
    [MINUTE - 1, 'たった今'],
    [MINUTE, '1分前'],
    [HOUR - 1, '59分前'],
    [HOUR, '1時間前'],
    [DAY - 1, '23時間前'],
    [DAY, '1日前'],
    [7 * DAY - 1, '6日前'],
    [7 * DAY, '2026/12/21'],
  ])('%i ミリ秒前は %s', (ms, expected) => {
    expect(ago(ms)).toBe(expected);
  });

  it('時計のずれで未来の時刻が来ても「たった今」にする', () => {
    expect(ago(-5 * SECOND)).toBe('たった今');
  });

  it('日付は実行環境のタイムゾーンによらず日本時間で出す', () => {
    // UTC では 12/01、日本時間では 12/02。
    expect(formatRelativeTime(new Date('2026-12-01T15:30:00.000Z'), NOW)).toBe('2026/12/2');
  });
});
