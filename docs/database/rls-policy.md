# RLSポリシー設計

## 設計方針

- 全テーブルで RLS を有効化
- テーブルのポリシーは **テナント分離（org_id チェック）のみ**
- ロール別の細かな制御は Service Layer で実装
- 例外は Storage。ポリシーがロールも見る（後述）

> **RLS はアプリの経路では評価されない。**
> Drizzle は `postgres`（テーブル所有者）として接続しており、所有者に RLS は
> 適用されない。RLS が効くのは Data API（PostgREST / GraphQL）経由だけだが、
> そちらは GRANT を剥がして閉じてある。
> したがってここに書くポリシーは「将来 Data API を開けたときのための保険」で
> あって、稼働中の安全網ではない。経緯は
> [ADR 0011](../adr/0011-data-api-is-closed.md) を参照。

## テナント判定方式

JWT のカスタムクレーム `app_metadata.org_id` から現在のテナントを判定する。ヘルパー関数でラップ：

```sql
create or replace function public.current_org_id()
returns uuid
language sql
stable
as $$
  select (auth.jwt() -> 'app_metadata' ->> 'org_id')::uuid;
$$;
```

Custom Access Token Hook が `memberships` テーブルを参照し、ユーザーの現在の `org_id` と `role` を JWT に埋め込む。

## ポリシー一覧

### organizations

| 操作   | ポリシー               | 条件                    |
| ------ | ---------------------- | ----------------------- |
| SELECT | `organizations_select` | `id = current_org_id()` |
| UPDATE | `organizations_update` | `id = current_org_id()` |
| INSERT | なし                   | —                       |
| DELETE | なし                   | —                       |

組織の作成は Service Layer の `createOrganizationWithOwner()` が Drizzle で行うため、RLS の対象にならない。削除は DB 関数 `purge_organization()` を `service_role` で実行する。サインアップ時の JWT にはまだ `org_id` が無く `current_org_id()` では判定できないため、`authenticated` 向けの INSERT ポリシーは置いていない。

### memberships

| 操作   | ポリシー             | 条件                        |
| ------ | -------------------- | --------------------------- |
| SELECT | `memberships_select` | `org_id = current_org_id()` |
| INSERT | `memberships_insert` | `org_id = current_org_id()` |
| UPDATE | `memberships_update` | `org_id = current_org_id()` |
| DELETE | `memberships_delete` | `org_id = current_org_id()` |

### invitations

| 操作   | ポリシー             | 条件                        |
| ------ | -------------------- | --------------------------- |
| SELECT | `invitations_select` | `org_id = current_org_id()` |
| INSERT | `invitations_insert` | `org_id = current_org_id()` |
| UPDATE | `invitations_update` | `org_id = current_org_id()` |
| DELETE | `invitations_delete` | `org_id = current_org_id()` |

### departments / employees / skills / employee_skills / one_on_ones / evaluation_cycles / evaluations

全テーブル共通パターン:

| 操作   | 条件                        |
| ------ | --------------------------- |
| SELECT | `org_id = current_org_id()` |
| INSERT | `org_id = current_org_id()` |
| UPDATE | `org_id = current_org_id()` |
| DELETE | `org_id = current_org_id()` |

### audit_logs

| 操作   | ポリシー                     | 条件                        |
| ------ | ---------------------------- | --------------------------- |
| SELECT | `audit_logs_select`          | `org_id = current_org_id()` |
| INSERT | `audit_logs_insert`          | `org_id = current_org_id()` |
| UPDATE | なし + BEFORE トリガーで例外 | —                           |
| DELETE | なし + BEFORE トリガーで例外 | —                           |

トリガーが DELETE を通すのは `purge_organization()` の実行中だけ。UPDATE は常に拒否する。

## API アクセス権限

`anon` / `authenticated` には、`public` のどのテーブル・ビューの権限も与えていない。
初期のマイグレーションで `authenticated` に付けたテーブル・ビューの GRANT は、
`20260822000001` ですべて剥がした。最終的な権限は次のとおり。

| ロール                | テーブル・ビューの権限                             |
| --------------------- | -------------------------------------------------- |
| `anon`                | なし                                               |
| `authenticated`       | なし                                               |
| `service_role`        | 全テーブルに ALL、`employee_risk_scores` に SELECT |
| `supabase_auth_admin` | `memberships` に SELECT（JWT のフックが読むため）  |

新しいテーブルにも `anon` / `authenticated` への GRANT を書かない。
`pnpm check:conventions` の `data-api-grant` が検査する。

## Storage（avatars バケット）

テーブルと違い、Storage はブラウザから Supabase Storage API を直接叩けるため
Service Layer が経路上に無い。ポリシーが唯一の実行地点なので、ロールと
デモ組織の判定もポリシーに持たせる（`20260829000001`）。

| 操作                 | 条件（パスの1階層目 = 対象組織）                                          |
| -------------------- | ------------------------------------------------------------------------- |
| SELECT               | 呼び出したユーザーが対象組織のメンバーである                              |
| INSERT/UPDATE/DELETE | 対象組織で owner / admin である **かつ** `organizations.is_demo` が false |

- ロールは JWT の claim ではなく `public.memberships` から引く
  （`private.avatar_org_role()`、security definer・`search_path` 固定）。
  claim は最大1時間古くなるため（ADR 0018 と同じ理由）。降格・除名は即時に効く
- デモ組織の判定は `private.is_demo_org()`。アプリ側の
  `DEMO_READONLY_ORG_ID`（ADR 0012）と同じ組織に `is_demo = true` を立てておくこと
- ヘルパ関数は `private` スキーマに置き、Data API の RPC として公開しない。
  EXECUTE は `authenticated` のみ

## テスト

- `tests/rls/storage-avatars.test.ts` — avatars バケットのポリシー（ロール・降格の即時反映・デモ組織）
- `tests/rls/tenant-isolation.test.ts` — テナント基盤テーブル
- `tests/rls/domain-tables.test.ts` — 業務ドメインテーブル
- `tests/rls/data-api-closed.test.ts` — Data API の閉鎖

テーブルの GRANT は剥がしてあるため、ポリシーの検証ではトランザクションの中でだけ
GRANT を与え、終わったら ROLLBACK する（`tests/rls/rls-client.ts`）。

検証内容:

- 2つの異なるテナントのユーザーが、相互のデータにアクセスできないこと
- テナント分離が機能すること（SELECT は全テーブル、INSERT / UPDATE / DELETE は一部のテーブル）
- Custom Access Token Hook が JWT に正しく `org_id` / `role` を埋め込むこと
- `audit_logs` の UPDATE / DELETE が DB レベルで拒否されること
- `employee_risk_scores` ビューのテナント分離と、スコアが値域に収まること
- Data API が `anon` / `authenticated` から閉じていること（組織内のロール昇格を含む）
