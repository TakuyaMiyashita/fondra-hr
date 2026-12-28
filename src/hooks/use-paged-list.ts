import { useCallback, useRef, useState } from 'react';

import type { Page } from '@/lib/fetch-all-pages';
import type { Result } from '@/lib/result';

/**
 * Server Action で1ページずつ取得する一覧の状態。
 *
 * ページ番号は取得できてから進める。先に進めると、失敗したときに
 * 番号と中身がずれる。
 */
export function usePagedList<T>(initial: Page<T>, perPage: number) {
  const [state, setState] = useState({ ...initial, page: 1 });
  const latestRequest = useRef(0);

  const load = useCallback(
    async (page: number, fetchPage: (page: number) => Promise<Result<Page<T>>>) => {
      const request = ++latestRequest.current;

      let current = page;
      let result = await fetchPage(current);

      // 最後のページの最後の1件を消すと、そのページ自体が無くなる。
      // 空の一覧（「記録がありません」）を出さず、残っている最後のページへ戻る。
      if (result.success) {
        const lastPage = Math.max(1, Math.ceil(result.data.total / perPage));
        if (current > lastPage) {
          current = lastPage;
          result = await fetchPage(current);
        }
      }

      // 後から始めた取得があれば、遅れて届いた古い結果で上書きしない。
      if (!result.success || request !== latestRequest.current) return;

      setState({ ...result.data, page: current });
    },
    [perPage],
  );

  return { ...state, load };
}
