import { describe, expect, it, vi } from 'vitest';

import { fetchAllPages } from '@/lib/fetch-all-pages';
import { err, ok } from '@/lib/result';

/** `total` 件を `perPage` 件ずつ返す取得関数。 */
function pagesOf(total: number, perPage: number) {
  const all = Array.from({ length: total }, (_, i) => i + 1);
  return vi.fn(async (page: number) =>
    ok({ items: all.slice((page - 1) * perPage, page * perPage), total }),
  );
}

describe('fetchAllPages', () => {
  it('1ページに収まらない分も取りきる', async () => {
    const fetchPage = pagesOf(250, 100);

    const result = await fetchAllPages(fetchPage);

    expect(result.success && result.data).toHaveLength(250);
    expect(result.success && result.data.at(-1)).toBe(250);
    expect(fetchPage.mock.calls.map(([page]) => page)).toEqual([1, 2, 3]);
  });

  it('ちょうど1ページ分なら2ページ目を取りに行かない', async () => {
    const fetchPage = pagesOf(100, 100);

    await fetchAllPages(fetchPage);

    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('0件なら空の配列を返す', async () => {
    expect(await fetchAllPages(pagesOf(0, 100))).toEqual(ok([]));
  });

  it('途中のページで失敗したら、それまでの分を返さず失敗にする', async () => {
    // 欠けた一覧を成功として返すと、CSV から一部の人が消えても気づけない。
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(ok({ items: [1, 2], total: 4 }))
      .mockResolvedValueOnce(err('権限がありません'));

    expect(await fetchAllPages(fetchPage)).toEqual(err('権限がありません'));
  });

  it('取得中に行が減って total に届かなくても終わる', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce(ok({ items: [1, 2], total: 4 }))
      .mockResolvedValue(ok({ items: [], total: 4 }));

    expect(await fetchAllPages(fetchPage)).toEqual(ok([1, 2]));
    expect(fetchPage).toHaveBeenCalledTimes(2);
  });
});
