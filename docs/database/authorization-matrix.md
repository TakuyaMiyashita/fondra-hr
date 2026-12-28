# 認可マトリクス

## ロール × リソース × CRUD

| リソース          | owner           | admin           | member          | viewer |
| ----------------- | --------------- | --------------- | --------------- | ------ |
| organizations     | RU              | RU              | R               | R      |
| memberships       | CRUD            | CRUD            | R               | R      |
| invitations       | CRUD            | CRUD            | -               | -      |
| departments       | CRUD            | CRUD            | R               | R      |
| employees         | CRUD            | CRUD            | R               | R      |
| skills            | CRUD            | CRUD            | CRU             | R      |
| employee_skills   | CRUD            | CRUD            | CRUD†           | R      |
| one_on_ones       | CRUD            | CRUD            | C\*R\*U\*       | R\*    |
| evaluation_cycles | CRUD            | CRUD            | R               | R      |
| evaluations       | CRUD            | CRUD            | C\*\*RU\*\*     | R      |
| audit_logs        | R (INSERT auto) | R (INSERT auto) | R (INSERT auto) | R      |

## 注記

- `audit_logs` の記録は Service Layer の `writeAuditLog()` に一本化されている。
  UPDATE / DELETE は DB レベルで禁止（追記専用）
- **`organizations` の作成と削除は、ロールの権限ではない**。作成はサインアップ時の
  `createOrganizationWithOwner()` が行い、`AuthContext` が無いためロール判定を通らない。
  削除は Service Layer に無く、DB 関数 `purge_organization()` を `service_role` で実行する
- **表のうち、通常の Service メソッドでは行わない操作がある**
  - `memberships` の C は、組織作成時の owner の登録（`createOrganizationWithOwner()`）と
    招待の受諾（`acceptInvitation()`）だけで行う
  - `invitations` の U は、受諾時に `accepted_at` を立てる処理だけで、
    招待された本人が行う
- **owner のロール変更と除外は、どのロールにもできない**（`changeRole` / `removeMember`）。
  招待でもロール変更でも `owner` は付与できず（`src/lib/validations/settings.ts`）、
  自分自身の除外もできない
- **削除は原則 admin 以上**。employees / skills / departments / evaluation_cycles /
  evaluations / one_on_ones のいずれも member は削除できない
  （`employee_skills` の割当解除のみ member 可）
- **`†` member のスキル割当の更新**: `assignSkill`（`src/services/skill.ts`）は
  `authorize(ctx, 'create', 'employee_skill')` で、既存の割当があればレベルを
  UPDATE する（監査ログは `employee_skill.update`）。member は割当の削除と
  再作成ができるので、**更新を許しても削除→再作成と実質同等**であり、
  できることは増えない。そのためマトリクスでも `CRUD` としている
- **従業員の削除は、評価・1on1 が紐づいていると拒否される。** 他人が書いた記録まで
  道連れで消えるため。退職者は `status = 'retired'` に倒し、個人情報を消す
  必要がある場合は**匿名化**（`anonymizeEmployee` / admin 以上）を使う。
  匿名化はレコードを残したまま氏名・カナ・メール・生年月日・アバター・社員番号・
  `user_id` を落とす（[ADR 0016](../adr/0016-employee-delete-is-blocked-anonymize-instead.md)）
- **`employees` の書き込みは admin 以上**。従業員レコードのメールアドレスは
  ログインユーザーとの紐付けキーであり、member が書き換えられると
  任意のレコードを「自分」に付け替えて本人限定の操作を奪えるため
  （下記「本人チェックの前提」を参照）

### `*` / `**` — 本人限定の制限

| 印   | 制限                                                                 | 状態   |
| ---- | -------------------------------------------------------------------- | ------ |
| `*`  | `employee_id` か `interviewer_id` が自分の 1on1 のみ作成・編集・閲覧 | 実装済 |
| `**` | member は `evaluator_id` が自分の評価のみ作成・編集                  | 実装済 |

編集時は**変更前と変更後の両方**で当事者であることを求める。変更後だけを見ると
他人同士の記録を自分の記録に見せかけて奪えるし、変更前だけを見ると
自分が入った記録を作ってから他人同士の記録に付け替えられる。

1on1 は**閲覧も同じ範囲に絞る**（`getOneOnOneScope()` / `src/services/self.ts`）。
作成・編集だけ当事者に絞っても、閲覧が開いていれば member が他人の面談メモを
全件読めてしまい制限の意味が無い。一覧・詳細・従業員詳細の 1on1 タブの
3経路すべてに同じ条件を掛ける。詳細取得で当事者でなかった場合は
「見つかりません」で返す（存在の有無を伝えると、誰と誰が 1on1 をしたかが
ID の総当たりで分かる）。

評価は閲覧を絞らない。評価の**存在**（誰が誰を評価するか）は人事運用上
オープンでよく、機微なのは中身なので、そちらは下記のフィールド単位の制御で落とす。

**いずれも「ログインユーザーと従業員レコードの紐付け」が前提**。
`employees.user_id` はメールアドレスで自動的に設定される（実装済み）。

- 従業員の作成・更新時 → 同一組織のメンバーからメール一致で解決
- 招待受諾時 → 同一組織の未紐付け従業員にメール一致で設定

実務では「入社手続きで従業員レコードを登録 → 後からアカウントを発行」の
順になるため、両方向で紐付けないと漏れる。

メール未登録・不一致の従業員は紐付かず、その場合「自分に紐づくデータが無い」
＝本人限定操作ができない、という安全側に倒れる。

### 個人情報のフィールド制御

従業員・評価サイクルの read は全ロールに開いているため、行単位の認可では
個人情報を守れない。`src/services/field-visibility.ts` で列単位に落とす。

| フィールド             | 返す相手                                     | 実装箇所                              |
| ---------------------- | -------------------------------------------- | ------------------------------------- |
| `employees.birth_date` | admin 以上 / 本人                            | `getEmployee`                         |
| `evaluations.comment`  | admin 以上 / 評価者 / 被評価者（確定後のみ） | `getCycle` / `getEmployeeEvaluations` |
| `evaluations.ratings`  | admin 以上 / 評価者 / 被評価者（確定後のみ） | `getCycle`                            |

- **「本人」の判定は `employees.user_id`**。未紐付け（null）のレコードは
  誰の本人でもない扱いにする。ここを緩めると、マスタ登録直後で user_id が
  空の全従業員が member に開く
- **評点（`ratings`）はコメントと同じ条件で落とす**（`canReadEvaluationDetail`）。
  「何点を付けられたか」は「何と書かれたか」と同じだけ機微で、
  コメントだけ伏せて評点が素通しでは隠す意味が無い
- **評価コメントの被評価者への開示は確定（`confirmed`）後のみ**。
  下書き・入力中・提出・差戻しの段階では本人に返さない。書き手が推敲できない
  まま評価が伝わるのを避けるため。評価者自身は状態に関わらず読める
- **確定への遷移と、確定済み評価の編集は admin 以上に限定**（`updateEvaluation`）。
  確定は開示のスイッチそのものなので、評価者が自分で倒せると開示の
  タイミングを評価者が握ることになる。確定後の書き換えを塞ぐのは、
  本人が読んだ内容を後から差し替えられると確定の意味が無くなるため
- **マスクは値を null に潰す**。「未設定」と見分けが付かなくなるが、
  「マスクされている」事実自体を伝えない方が安全で、既存の型（いずれも
  nullable）と UI（null は「—」表示）をそのまま使える
- `listEmployees` は `birth_date` を SELECT していない。一覧に
  個人情報を載せない方針を維持すること
- **監査ログにも値を残さない**。`audit_logs` は全ロールが読めるため、
  変更内容を素通しで記録すると、viewer が監査ログ画面を開くだけで
  ここでの制御が丸ごと打ち消される。`writeAuditLog`
  （`src/services/audit-log.ts`）が `birthDate` / `notes` / `comment` /
  `aiSummary` / `ratings` と、氏名・カナ・メール・社員番号の値を伏せる。
  フィールド名と変更があった事実は残す。
  **機微なフィールドを増やしたら、この伏せ字リストにも足すこと**

admin 以上は無条件に見えるため、紐付けの解決クエリ（`getOwnEmployeeId`）は
member / viewer のときだけ発行する。

## 認可の実装場所

| レイヤー             | 責務                                                                          |
| -------------------- | ----------------------------------------------------------------------------- |
| **Service Layer**    | ロール別 CRUD 制御 + 個人情報のフィールド単位の制御                           |
| **UI**               | ロールに応じたナビ項目・ボタンの表示/非表示                                   |
| **RLS（テーブル）**  | テナント分離のみ（`org_id = current_org_id()`）。アプリの経路では評価されない |
| **Storage ポリシー** | テナント分離 + **書き込みのロール制御**（下記の例外を参照）                   |

**Storage だけはポリシーにロール制御を持たせている。** アバターは
ブラウザから Supabase Storage API を直接叩けるため Service Layer が経路上に無く、
ポリシーが唯一の実行地点になる。参照は全ロールに開き、書き込み（作成・更新・削除）は
admin 以上に限定する（`supabase/migrations/20260829000001_avatar_policies_use_memberships.sql`）。
アップロードは Service Layer の外で起きるため、Server Action 側でも
`assertCanUpdateAvatar()` を**アップロードより先に**通すこと。

**`role` の権威は DB。** JWT の `app_metadata.role` はトークン発行時の値で、
既定で1時間有効（`jwt_expiry = 3600`）。claim を信じると、管理者がメンバーを
削除・降格しても**最大1時間は元の権限で通る**。`getAuthContext()` は毎リクエスト
`memberships` を1件引き、行が無ければサインアウトへ逃がす
（[ADR 0018](../adr/0018-role-authority-is-the-database.md)）。
claim は「どの組織を見ているか」の指定のために残す。Storage ポリシーも
claim ではなく `memberships` を引くため、降格・除名は Storage にも即時に効く。

認可チェックは Service Layer と UI の二重で行う。Service Layer が主、UI は UX 目的。

**UI の出し分けはロール階層を1箇所から引く**（`roleAtLeast()` / `src/lib/roles.ts`）。
サーバー側の `hasMinRole()` も同じ定義を使う。分けて持つと、片方だけ直したときに
「押せるのにボタンが無い」「ボタンはあるが必ず失敗する」がすぐ生まれる。

出し分けは `tests/e2e/role-gated-buttons.spec.ts` が、owner / member / viewer の
3ロールで検査する。対象は一覧画面の追加・招待ボタン、一覧の行ごとの操作、
従業員詳細の操作ボタン。
**許可されているロールでボタンが出ることも併せて見る** —
「出ないこと」だけを検証すると、ボタンを消してしまっても気付けない。

**デモ組織には、この表の上にもう一段「書き込み禁止」が乗る。**
`DEMO_READONLY_ORG_ID` に指定した組織では、ロールに関係なく
create / update / delete を拒否する（[ADR 0012](../adr/0012-demo-org-is-read-only.md)）。
読み取りはこの表のとおりに動く。環境変数が未設定なら何も起きない。
公開デモは終了したが、仕組みは再公開に備えて残してある
（[ADR 0021](../adr/0021-public-demo-is-retired.md)）。

Storage（アバター）は Service Layer を通らないため、同じ禁止を
`organizations.is_demo` を見るポリシーで持っている（`20260829000001`、
[RLS ポリシー設計](./rls-policy.md)）。**デモ組織を変えるときは
`DEMO_READONLY_ORG_ID` と `is_demo` の両方を揃えること。**
`supabase/seed.sql` の組織は `is_demo = true` なので、ローカルでは環境変数が
未設定でもアバターの書き込みだけは拒否される。

**テーブルに対するこの表のロール制御を持っているのは Service Layer だけ**である。RLS は
`org_id` しか見ないため、Service Layer を通らない経路が開いていると
この表は丸ごと迂回される。実際 Data API（PostgREST）が開いていた間は、
`viewer` が自分のロールを `owner` に書き換えられた。
経路は閉じてあるが（[ADR 0011](../adr/0011-data-api-is-closed.md)）、
**DB への新しい到達経路を足すときは、この表をどう守るかを必ず設計に含めること。**
