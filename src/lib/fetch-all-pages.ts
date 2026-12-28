import { type Result, ok } from '@/lib/result';

export interface Page<T> {
  items: T[];
  total: number;
}

/**
 * ページ分けされた一覧を最後まで取りきる。
 *
 * **1ページでも失敗したら全体を失敗にする。** 途中までの結果を返すと、
 * 欠けていることに誰も気づけない。
 */
export async function fetchAllPages<T>(
  fetchPage: (page: number) => Promise<Result<Page<T>>>,
): Promise<Result<T[]>> {
  const items: T[] = [];

  for (let page = 1; ; page++) {
    const result = await fetchPage(page);
    if (!result.success) return result;

    items.push(...result.data.items);

    // 取得中に行が減ると total に届かないまま空のページが続くので、空でも止める。
    if (items.length >= result.data.total || result.data.items.length === 0) {
      return ok(items);
    }
  }
}
