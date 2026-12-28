# 認証・認可モデルの設計

## 認証（Authentication）

Supabase Auth を使用。メール + パスワードによる認証を基本とする。

### Custom Access Token Hook

JWT 発行時に PL/pgSQL 関数 `public.custom_access_token_hook` が呼ばれ、`app_metadata` にテナント情報を埋め込む。

```mermaid
sequenceDiagram
    participant User
    participant Auth as Supabase Auth
    participant Hook as custom_access_token_hook
    participant DB as memberships table

    User->>Auth: signInWithPassword()
    Auth->>Hook: event (user_id, claims)
    Hook->>DB: SELECT org_id, role WHERE user_id = ?
    DB-->>Hook: membership record
    Hook-->>Auth: claims + { app_metadata: { org_id, role } }
    Auth-->>User: JWT (org_id, role embedded)
```

### Hook のロジック

1. JWT の `app_metadata.org_id` を確認
2. 値がある場合 → `memberships` でその組織のメンバーシップが存在するか検証
3. 値が無い、またはメンバーシップが無効（削除済み等）なら → 最も古いメンバーシップにフォールバック
4. メンバーシップが一切ない → `org_id` と `role` を null に設定

### JWT の role は認可に使わない

claim はトークンを発行した時点の値で、メンバーの削除や降格があっても期限（1時間）まで
変わらない。そのため `getAuthContext()`（`src/lib/auth.ts`）は毎リクエスト `memberships` を
引き、`role` は DB の値を使う。所属が消えていれば `/auth/signout` へ送る。
claim の `org_id` は「どの組織を見ているか」の指定にだけ使う
（[ADR 0018](../adr/0018-role-authority-is-the-database.md)）。

### 組織切替フロー

```mermaid
sequenceDiagram
    participant User
    participant App as Next.js App
    participant Service as Service Layer
    participant Auth as Supabase Auth

    User->>App: 組織スイッチャーで組織Bを選択
    App->>Service: switchOrganization(userId, orgBId)
    Note over Service: memberships を引いて所属を検証。<br/>無ければここで打ち切り（app_metadata は書かない）
    Service-->>App: ok({ orgId, role })
    App->>Auth: admin.updateUserById(userId, { app_metadata: { org_id: orgBId, role } })
    Auth-->>App: OK
    App->>Auth: refreshSession()
    Note over Auth: Hook が再実行され JWT に org B の情報が入る
    Auth-->>App: 新しい JWT (org_id = orgB)
    App-->>User: 画面が組織Bのデータに切り替わる
```

#### app_metadata の書き込みに service_role が要る理由

Hook が読むのは `app_metadata` だが、この領域はクライアント（anon キー）からは
書き換えられない。ユーザーが自分で `org_id` を書けたら、所属していない組織の
JWT を自分で発行できてしまうためで、これは意図的な設計。したがって組織切替は
service_role の Auth Admin API（`auth.admin.updateUserById`）を通す。

`supabase.auth.updateUser({ data })` が書くのは `user_metadata` であり、
Hook はこれを読まない。ここに `org_id` を書いても組織は切り替わらない。

service_role は RLS を丸ごとバイパスするため、**Server Action 側で
`switchOrganization()` によるメンバーシップ検証を通してから**呼ぶ。
検証を挟まないとクライアント指定の `orgId` がそのままクレームになり、
権限昇格になる。JWT Hook 側の再検証（上記ロジックの 2〜3）は最後の安全網であって、
アプリ側の検証を省略してよい理由にはならない。

### メール確認と保留サインアップ

メール確認（`enable_confirmations`）を有効にすると `signUp()` はセッションを
返さない。その状態で組織・メンバーシップを作ると、確認されなかった登録の
ぶんだけ**誰も入れない組織**が残り、招待経路では `accepted_at` だけが立って
**招待が消費される**。そのため作成内容を `user_metadata` に預け、確認後に消化する。

```mermaid
sequenceDiagram
    participant User
    participant App as Next.js App
    participant Auth as Supabase Auth
    participant Service as Service Layer

    User->>App: サインアップ（組織名を入力）
    App->>Auth: signUp({ options: { data: { pending_org_name } } })
    alt メール確認が有効
        Auth-->>App: user のみ（session なし）
        Note over App: 組織は作らずログイン画面へ
        User->>Auth: 確認メールのリンクを開く
        Auth-->>App: /auth/callback?code=...
        App->>Auth: exchangeCodeForSession(code)
        App->>Service: completePendingSignUp(userId, email, user_metadata)
        Note over Service: 招待はトークンで引き直し、<br/>確認済みメールとの一致と未所属を検証
        Service-->>App: created = true
        App->>Auth: refreshSession()
        Note over Auth: Hook が再実行され claim が入る
    else メール確認が無効
        Auth-->>App: user + session
        App->>Service: createOrganizationWithOwner()
        App->>Auth: refreshSession()
    end
    App-->>User: アプリへ
```

どちらの設定でも動く。`refreshSession()` を省くと、メンバーシップ作成前の
JWT（`app_metadata.org_id` が null）のまま画面に入り、リダイレクトループになる。

**確認メールのリンク先は redirect 許可リストに載せる必要がある。**
許可リストに無い `redirect_to` は**エラーにならず `site_url` に差し替えられる**
ため、載せ忘れると `/auth/callback` を通らず保留分が消化されない。

## 認可（Authorization）

### ロール定義

| ロール   | 説明                                                               |
| -------- | ------------------------------------------------------------------ |
| `owner`  | 組織の作成者。全権限。owner 自身のロール変更と除名は誰にもできない |
| `admin`  | 管理者。アプリでできることは owner と同じ                          |
| `member` | 一般メンバー。参照 + 自分に紐づくデータとスキルの編集              |
| `viewer` | 閲覧のみ                                                           |

組織そのものの削除はどのロールにも開いていない。`service_role` で
`purge_organization()` を実行する（[テナント分離設計](./multi-tenancy.md#例外-組織のパージ)）。

### RLS と Service Layer の役割分担

```
リクエスト
  ↓
[Service Layer] authorize(ctx, action, resource) → ロール別の権限チェック
  ↓
[Service Layer] WHERE org_id = ctx.orgId → テナント外を除外
  ↓
データアクセス
```

- **Service Layer（唯一の防御）**: ロール × リソース × 操作の認可マトリクスと
  テナント分離の両方を TypeScript で実装する
- **RLS**: ポリシーは全テーブルに定義してあるが、**アプリ経路では評価されない**。
  Drizzle がテーブル所有者として接続するため。効くのは Data API 経由だけで、
  そちらは権限を剥がして閉じてある。経緯は [ADR 0011](../adr/0011-data-api-is-closed.md)
- **Storage のポリシー**: アバター画像はブラウザから Supabase Storage API を直接叩けて
  Service Layer を通らないため、例外的にポリシーが所属とロールを確かめる
  （[RLS ポリシー](../database/rls-policy.md)）

### Service Layer 内部の3段階

ロール × リソースの表だけでは表現できない制御が2種類あり、Service Layer は
authorize() の後にさらに2段階の絞り込みを行う。

**本人限定（行単位）** — member は自分が当事者の 1on1・自分が評価者の評価だけを
作成・編集でき、1on1 は閲覧も同じ範囲に絞る。判定はログインユーザーと従業員
レコードの紐付け（`employees.user_id`）で行う。未紐付けは「何も見えない・
何もできない」に倒す。

**フィールド単位（列単位）** — 従業員・評価サイクルの read は全ロールに
開いているため、行単位では機微な列を守れない。生年月日・評価コメント・評点は
読み取り時に null へ潰す。

```
[Service Layer] authorize()   → ロール × リソース × 操作
  ↓
[Service Layer] 本人限定       → 当事者でない「行」を除外
  ↓
[Service Layer] フィールド制御 → 権限の無い「列」を null に潰す
```

実装は `src/services/self.ts` と `src/services/field-visibility.ts`。
詳細は [`docs/api/service-layer.md`](../api/service-layer.md)。

### 認可マトリクス

詳細は [`docs/database/authorization-matrix.md`](../database/authorization-matrix.md) を参照。

## セッション管理

- JWT 有効期限: 1時間（`config.toml` の `jwt_expiry = 3600`）
- リフレッシュトークンローテーション有効
- `src/proxy.ts` で、静的ファイルを除く全リクエスト時にセッション更新（Next.js 16 で `middleware.ts` から改名）
- 未認証ユーザーは `/login` にリダイレクト。例外は `/` と、`src/lib/supabase/middleware.ts` の
  `PUBLIC_PATHS`（ログイン・サインアップ・招待・パスワード再設定・`/auth/callback`・`/api/health`）
