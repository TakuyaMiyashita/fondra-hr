import { type Table, getTableName } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

import { createChainMock, createSequentialSelect } from './db-mock';

type DbMock = Record<
  'select' | 'insert' | 'update' | 'delete' | 'transaction',
  ReturnType<typeof vi.fn>
>;

export type AuditedMutation = {
  /** テスト名に出す関数名（分岐があれば補足も）。 */
  name: string;
  /** `db.select()` が返す結果を、呼ばれる順に並べたもの。 */
  selects: unknown[];
  run: () => Promise<unknown>;
  /** 本体の書き込み。`insert departments` のように「操作 テーブル名」で書く。 */
  write: string;
  /** 監査ログの action。 */
  action: string;
};

/**
 * `db` とは**別の** `tx` を `db.transaction()` に渡す。
 *
 * 各テストの既定のモックは `tx` に `db` 自身を渡すため、`writeAuditLog()` に
 * `tx` を渡し忘れても（= 監査ログが別の接続で書かれても）気づけない。
 * 分けておけば、渡し忘れた書き込みは `db.insert` 側に現れる。
 */
function separateTransaction(db: DbMock, auditError?: Error) {
  const log = { writes: [] as string[], audits: [] as unknown[], readsInside: 0 };

  const write = (op: 'insert' | 'update' | 'delete') =>
    vi.fn((table: Table) => {
      const tableName = getTableName(table);
      const isAudit = tableName === 'audit_logs';
      const chain = createChainMock([{ id: 'new-id', token: 'new-token' }]);

      log.writes.push(`${op} ${tableName}`);

      if (isAudit) {
        chain.values.mockImplementation((values: unknown) => {
          log.audits.push(values);
          return chain;
        });
      }
      if (isAudit && auditError) {
        chain.then.mockImplementation((onFulfilled, onRejected) =>
          Promise.reject(auditError).then(onFulfilled, onRejected),
        );
      }

      return chain;
    });

  const tx = { insert: write('insert'), update: write('update'), delete: write('delete') };

  db.transaction.mockImplementationOnce(async (cb: (tx: unknown) => unknown) => {
    const readsBefore = db.select.mock.calls.length;
    try {
      return await cb(tx);
    } finally {
      log.readsInside = db.select.mock.calls.length - readsBefore;
    }
  });

  return log;
}

/**
 * 変更系が「本体と監査ログを同じトランザクションで書く」ことを確かめる共通テスト。
 *
 * 変更系を足したら、その Service のテストで `cases` に1行足す。
 */
export function describeAuditedMutations(getDb: () => Promise<DbMock>, cases: AuditedMutation[]) {
  describe('本体と監査ログを同じトランザクションで書く', () => {
    it.each(cases)('$name', async ({ selects, run, write, action }) => {
      const db = await getDb();
      db.select = createSequentialSelect(selects);
      const log = separateTransaction(db);

      await expect(run()).resolves.toMatchObject({ success: true });

      expect(db.transaction).toHaveBeenCalledTimes(1);
      expect(log.writes).toEqual([write, 'insert audit_logs']);
      expect(log.audits).toEqual([expect.objectContaining({ action })]);

      // トランザクションの外（グローバルの db）には何も書かない。
      expect(db.insert).not.toHaveBeenCalled();
      expect(db.update).not.toHaveBeenCalled();
      expect(db.delete).not.toHaveBeenCalled();

      // 中でグローバルの db を読むと、接続をもう1本使い、分離の外の値を見る。
      expect(log.readsInside).toBe(0);
    });

    it.each(cases)('$name — 監査ログが書けなければ全体が失敗する', async ({ selects, run }) => {
      const db = await getDb();
      db.select = createSequentialSelect(selects);
      const auditError = new Error('audit insert failed');
      separateTransaction(db, auditError);

      await expect(run()).rejects.toBe(auditError);

      // トランザクションの外で投げ直しているのではなく、トランザクション自体が
      // reject している（= ROLLBACK される）こと。
      await expect(db.transaction.mock.results[0].value).rejects.toBe(auditError);
    });
  });
}
