import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { usePagedList } from '@/hooks/use-paged-list';
import { err, ok } from '@/lib/result';

function setup(total = 45) {
  return renderHook(() => usePagedList({ items: ['最初の表示'], total }, 20)).result;
}

describe('usePagedList', () => {
  it('指定したページの中身と番号に切り替わる', async () => {
    const list = setup();

    await act(() => list.current.load(2, async (p) => ok({ items: [`p${p}`], total: 45 })));

    expect(list.current).toMatchObject({ items: ['p2'], total: 45, page: 2 });
  });

  it('最後のページが無くなったら、残っている最後のページへ戻る', async () => {
    // 3ページ目にあった最後の1件を消した場合。空の一覧を出すと「記録がありません」になる。
    const list = setup(41);
    const fetchPage = vi.fn(async (p: number) => ok({ items: p <= 2 ? [`p${p}`] : [], total: 40 }));

    await act(() => list.current.load(3, fetchPage));

    expect(fetchPage.mock.calls.map(([p]) => p)).toEqual([3, 2]);
    expect(list.current).toMatchObject({ items: ['p2'], page: 2 });
  });

  it('0件になったら1ページ目の空の一覧を出す', async () => {
    const list = setup(1);

    await act(() => list.current.load(1, async () => ok({ items: [] as string[], total: 0 })));

    expect(list.current).toMatchObject({ items: [], total: 0, page: 1 });
  });

  it('失敗したら、番号だけ進めずに今の表示を保つ', async () => {
    const list = setup();

    await act(() => list.current.load(2, async () => err('取得できませんでした')));

    expect(list.current).toMatchObject({ items: ['最初の表示'], page: 1 });
  });

  it('遅れて届いた古い結果で、新しい結果を上書きしない', async () => {
    const list = setup();
    let finishSlow = () => {};
    const slow = new Promise<void>((resolve) => (finishSlow = resolve));

    await act(async () => {
      const first = list.current.load(2, async () => {
        await slow;
        return ok({ items: ['古い'], total: 45 });
      });
      await list.current.load(3, async () => ok({ items: ['新しい'], total: 45 }));
      finishSlow();
      await first;
    });

    expect(list.current).toMatchObject({ items: ['新しい'], page: 3 });
  });
});
