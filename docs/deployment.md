# デプロイ手順（検証環境）

Vercel（アプリ）+ Supabase Cloud（DB / Auth / Storage）構成でのデプロイ手順。

> **いま動いている環境は無い。** 公開デモは終了しており、検証環境の Vercel プロジェクトは一時停止し、
> GitHub との連携も解除してある。Supabase 側も無料枠の自動停止で止まっている
> （[ADR 0021](./adr/0021-public-demo-is-retired.md)）。
> 以下は、もう一度環境を作るときの手順。「検証環境では」という説明も、これから作る環境を指す。

## この手順が対象とする環境

**構築するのは検証環境ひとつだけで、本番環境は用意しない。**
実ユーザーを持たないプロジェクトであり、環境を分けても運用コストが増えるだけで
得るものが無いため。検証環境は以下の位置づけで扱う。

- 実データは入れない。壊れたら作り直してよい
- デモデータは自由に投入・削除してよい（組織のデータは `purge_organization()` で監査ログごと消せる）
- 本番相当のドメインやカスタムドメインは設定しない

そのうえで、**本番として運用するなら何を変えるべきか**は各手順に併記する。
将来必要になった時点で、この手順書をそのまま本番構築に使えるようにしておくため。

## 前提

- Supabase Cloud のアカウント
- Vercel のアカウント
- ローカルで `pnpm build` が成功すること

## 1. Supabase Cloud プロジェクトの作成

[app.supabase.com](https://app.supabase.com) で新規プロジェクトを作成する。
リージョンは利用者に近い場所（日本向けなら Northeast Asia (Tokyo)）を選ぶ。

プロジェクト名には役割を含める（例 `fondra-hr-staging`）。
名前だけが「これは検証環境である」と示す唯一の手がかりになるため、
`fondra-hr` のような中立な名前は避ける。後から rename しても
**Project Ref は変わらない**ので、URL やキーの差し替えは不要。

作成後、以下を控えておく。

| 値               | 取得場所                          |
| ---------------- | --------------------------------- |
| Project URL      | 画面上部の Connect                |
| anon key         | Settings → API Keys               |
| service_role key | Settings → API Keys               |
| DB パスワード    | プロジェクト作成時に設定したもの  |
| Project Ref      | Settings → General → Reference ID |

新しいプロジェクトに `anon` / `service_role` のキーが無いときは、代わりに
publishable key（`sb_publishable_…`）を anon key、secret key（`sb_secret_…`）を
service_role key として使う。古い2つのキーは2027年初めに非推奨になる
（[Supabase: API keys](https://supabase.com/docs/guides/api/api-keys)）。
このリポジトリを新しいキーで動かしたことはまだ無い。

CLI からも作成できる。パスワードを端末の履歴やログに残したくない場合はこの形が扱いやすい。

```bash
# <org-id> は `npx supabase orgs list` で確認
PW=$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 32)
npx supabase projects create fondra-hr-staging \
  --org-id <org-id> --region ap-northeast-1 --db-password "$PW"
```

生成したパスワードは `.env.production.local` など `.gitignore` 済みのファイルに
保存しておく（`.gitignore` の `.env*` に含まれる）。DB パスワードは後で
`DATABASE_URL` の組み立てに必要になり、**紛失時は再設定するしかない**。

API キーは作成後に CLI からも取得できる。

```bash
npx supabase projects api-keys --project-ref <project-ref>
```

## 2. マイグレーションの適用

```bash
# CLI をクラウドアカウントに接続（ブラウザが開く）
npx supabase login

# ローカルプロジェクトをクラウドプロジェクトに紐付け
npx supabase link --project-ref <project-ref>

# マイグレーションを適用
npx supabase db push --remote
```

> **`--remote` を省かないこと。** Supabase CLI は v3 から、`db push` の既定の対象が
> ローカルの DB になった。省くと、ローカルの Supabase が動いていれば成功と表示され、
> リモートは空のまま残る。リモートを変えるコマンドは確認を求め、既定は No なので、
> Enter だけでは中止になる
> （[移行ガイド](https://supabase.com/docs/guides/local-development/cli/migrating-to-v3)）。
> v2 に `--remote` は無く、代わりに `--linked` を付ける。

> ブラウザを開けない環境では、[personal access token](https://supabase.com/dashboard/account/tokens)
> を発行して `SUPABASE_ACCESS_TOKEN` に設定すれば `login` を省略できる。
> 発行したトークンは全プロジェクトを操作できるため、共有端末やログに残さないこと。

> リモートに適用済みの最後のものより日付が古く、まだ適用していないマイグレーションがあると、
> `db push` はエラーで止まる。それも適用するときは `npx supabase db push --include-all --remote` を使う。
> 新規プロジェクトは適用済みの履歴が無いので、付けなくてよい。

> **注意**: `supabase db push` が適用するのは `supabase/migrations/` のみ。
> `supabase/seed.sql` は適用されない（デモデータはリモートに入らない）。これは意図した挙動。

## 3. Auth 設定の反映 ← 忘れやすい

**`supabase db push` は `config.toml` の内容を反映しない。** 別コマンドが必要。

```bash
npx supabase config push
```

本プロジェクトは JWT に `org_id` / `role` を埋め込む Custom Access Token Hook に
依存している（`supabase/config.toml`）。

```toml
[auth.hook.custom_access_token]
enabled = true
uri = "pg-functions://postgres/public/custom_access_token_hook"
```

このフックが有効でないと、JWT に `app_metadata.org_id` が入らない。
組織を読めない `getAuthContext()`（`src/lib/auth.ts`）は `/login` へ戻し、認証済みと見た
`src/proxy.ts` は `/dashboard` へ送り返すため、**リダイレクトがループして画面に入れなくなる**。
ログイン直後にこの症状が出たら、まずここを疑う。

ダッシュボードから設定する場合は Authentication → Hooks → Customize Access Token (JWT) Claims で
`public.custom_access_token_hook` を指定する。

### config push は Site URL をローカルの値で上書きする

`config.toml` の `[auth]` はローカル開発用の値が入っている。

```toml
site_url = "http://127.0.0.1:3000"
additional_redirect_urls = [
  "https://127.0.0.1:3000",
  "http://127.0.0.1:3000/**",
  "http://localhost:3000/**",
]
```

`supabase config push` はこれを**そのままリモートへ書き込む**。つまりフックを
有効にするために push した結果、リモートの Site URL が `http://127.0.0.1:3000` になる。
パスワードリセットや確認メールのリンクが localhost を指すようになり、
リダイレクト許可リストからもデプロイ先のドメインが外れる。

そのため順序が重要になる。

1. `npx supabase config push`（フックを有効にする）
2. **その後で** Authentication → URL Configuration を開き、
   Site URL をデプロイ先のドメイン（例 `https://<プロジェクト名>.vercel.app`）に設定し直す
3. Redirect URLs に `https://<デプロイ先>/**` を追加する（戻り先の `/auth/callback` を含めるため）

初回はドメインが「4. Vercel へのデプロイ」で決まるので、2 と 3 はデプロイ後に行う。
Vercel の `NEXT_PUBLIC_APP_URL` もこのドメインに直し、再デプロイする
（`NEXT_PUBLIC_` の値はビルド時に埋め込まれる）。

**2 と 3 は `config push` を実行するたびに必要になる。** 省くと Site URL は localhost のままになり、
エラーも出ない。

検証環境では実害は小さい（パスワードリセットのメールリンクが localhost を指す程度）。
ただし**本番として運用する場合はここが致命傷になる**。パスワードリセットが機能せず、
かつ「メールが届くのにリンクを踏むと繋がらない」という形で表面化するため、
原因に辿り着くまでに時間を要する。

> `config.toml` の値を `env(SUPABASE_AUTH_SITE_URL)` のような環境変数参照に
> 置き換える方法もあるが、変数が未設定のままローカルで `supabase start` すると
> Site URL が空になる。ローカル開発の既定値を壊さないことを優先し、
> 現状はダッシュボードで直す運用にしている。

## 4. Vercel へのデプロイ

Vercel で GitHub リポジトリをインポートし、以下の環境変数を設定する。

| 変数                            | 値                                                        | 必須 |
| ------------------------------- | --------------------------------------------------------- | ---- |
| `NEXT_PUBLIC_SUPABASE_URL`      | Supabase の Project URL                                   | 必須 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key                                                  | 必須 |
| `SUPABASE_SERVICE_ROLE_KEY`     | service_role key                                          | 必須 |
| `DATABASE_URL`                  | 下記参照                                                  | 必須 |
| `NEXT_PUBLIC_APP_URL`           | デプロイ先URL（例 `https://<プロジェクト名>.vercel.app`） | 必須 |
| `ANTHROPIC_API_KEY`             | Anthropic の API キー                                     | 任意 |
| `DEMO_READONLY_ORG_ID`          | デモ組織の UUID（下記参照）                               | 任意 |

`ANTHROPIC_API_KEY` を設定しない場合、AI アシスタントはデモモードの固定応答を返す
（`src/app/api/chat/route.ts`）。機能自体は壊れない。

### DEMO_READONLY_ORG_ID — 公開デモを荒らされないようにする

デモデータを入れた環境を、再び公開する場合の設定。

`seed.sql` には owner を含む4ロールの資格情報が書かれており、リポジトリは公開されている。
seed を入れた環境を公開すると、何もしなければ**誰でも
従業員を全削除でき、組織名も書き換えられる**。この変数にデモ組織の UUID を
設定すると、その組織への create / update / delete を Service Layer が拒否する
（[ADR 0012](./adr/0012-demo-org-is-read-only.md)）。

```
DEMO_READONLY_ORG_ID=f0d3a000-0000-4000-8000-000000000001
```

- 読み取りは止めない。ロール別の見え方はそのまま確認できる
- 対象は指定した組織だけ。サインアップして自分の組織を作った人はそちらに書ける
- **未設定なら何も起きない**。ローカル開発と CI では設定しない

UUID は `supabase/seed.sql` が作るデモ組織のもの。seed を作り直しても
ID は固定なので、変数を差し替える必要はない。

**Storage（アバター）は環境変数ではなく `organizations.is_demo` で止める。**
Storage はブラウザから直接叩けて Service Layer を通らないため、ポリシーが
DB の列を見る（`supabase/migrations/20260829000001_avatar_policies_use_memberships.sql`）。このマイグレーションと `seed.sql` が
上の UUID の組織に `is_demo = true` を立てる。別の組織をデモにする場合は、
環境変数と `is_demo` の両方を揃えること。

### デモデータの投入

`supabase db push` はマイグレーションだけを適用し、`supabase/seed.sql` は流さない。
デモ組織（と4つのデモアカウント）を検証環境に入れるには、seed を手で流す。
README がローカル用に案内している4アカウントは、これを流して初めて検証環境に存在する。

**インターネットから届く環境に、seed をそのまま入れないこと。** パスワードが公開リポジトリに
載っている。公開するなら、先に `seed.sql` のパスワードを書き換える（書き換えた版はコミットしない。
[ADR 0021](./adr/0021-public-demo-is-retired.md)）。

**接続先は Session pooler（ポート 5432）を使う。**
プロジェクト画面上部の Connect → **Session pooler** から取得する。

```
postgresql://postgres.<project-ref>:<db-password>@aws-<n>-<region>.pooler.supabase.com:5432/postgres
```

`<n>` はリージョンからは決まらないので、ホスト名は Connect に表示されたものを使う。

ユーザー名が `postgres` ではなく **`postgres.<project-ref>`** になる点に注意。
プーラーはこのドット以降でテナントを振り分ける。

```bash
psql "postgresql://postgres.<project-ref>:<db-password>@aws-<n>-<region>.pooler.supabase.com:5432/postgres" \
  -v ON_ERROR_STOP=1 -f supabase/seed.sql
```

`-v ON_ERROR_STOP=1` を付けること。psql は既定でエラーがあっても続行するため、
これが無いと途中で失敗しても `commit` まで走り、中途半端な状態が残りうる。
付けておけば異常時にトランザクションごと巻き戻る。

### なぜ Direct connection ではないのか

手順としては Direct connection（`db.<project-ref>.supabase.co:5432`）が素直だが、
**このホスト名は AAAA レコードしか返さない**。IPv4 しか出口が無い環境
（多くの CI、Docker のデフォルトネットワーク、IPv6 未対応の回線）からは
`Network is unreachable` で繋がらない。

```
$ dig +short db.<project-ref>.supabase.co A      # 空
$ dig +short db.<project-ref>.supabase.co AAAA   # 2406:da14:...
```

Session pooler は IPv4 で解決でき、かつセッションを保持するので
seed のような1本の長いトランザクションも問題なく通る。

**アプリ用の `DATABASE_URL` は流用しない。** あちらは Transaction Pooler（6543）で、
プリペアドステートメントがセッションを跨げないなど前提が違う（後述）。

### 何度流してもよい

seed は冒頭で `purge_organization()` を呼び、`%@fondra.example.com` のユーザーを
消してから作り直す。**何度流しても同じ状態になる**ので、デモデータを作り直したい
ときも同じコマンドでよい。

裏を返すと、**デモ組織の中に手で作ったデータがあれば消える**。
ファイル全体が単一トランザクションなので、失敗したときは何も変わらない。

> `auth.users` に直接 INSERT するため、`postgres` ロールで接続する必要がある。
> anon / authenticated では通らない。

> ローカルに `psql` が無い場合は、起動中の Supabase コンテナのものを使える。
>
> ```bash
> docker exec -i -e PGPASSWORD='<db-password>' supabase_db_fondra-hr \
>   psql -h aws-<n>-<region>.pooler.supabase.com -p 5432 \
>        -U postgres.<project-ref> -d postgres \
>        -v ON_ERROR_STOP=1 -f - < supabase/seed.sql
> ```

### 本番として運用する場合に変更が要る設定

検証環境では既定のままでよいが、実ユーザーを受け入れるなら以下は見直しが要る。

| 設定                              | 検証環境             | 本番で必要な変更                                     |
| --------------------------------- | -------------------- | ---------------------------------------------------- |
| `auth.email.enable_confirmations` | `false`（既定）      | `true`。無効の間は他人のメールアドレスでも登録できる |
| `site_url`                        | デプロイ先のドメイン | 独自ドメイン                                         |
| `auth.rate_limit`                 | CLI の既定値のまま   | サインイン・OTP の上限を絞る                         |
| DB バックアップ                   | 不要                 | 有料プランの PITR を検討                             |
| `minimum_password_length`         | `8`                  | 不要（アプリの Zod と同じ 8 に揃えてある）           |
| `secure_password_change`          | `true`               | 不要（パスワード変更に再認証を求める）               |

`enable_confirmations` は `supabase/config.toml` の `[auth.email]` にあり、
ローカル開発の利便性のため `false` にしてある。`config push` するとこの値が
そのまま反映される点に注意する。

#### enable_confirmations の有効化手順

**現状は有効化しない判断になっている**
（[ADR 0007](./adr/0007-keep-email-confirmation-disabled.md)）。
実装は有効・無効のどちらでも動くので、以下はその判断を覆すときの手順。

**メール送信の上限が先に問題になる。** 組み込みのメール送信は **2通/時**で、
サインアップ・招待・マジックリンク・パスワードリセットで共有する。
サインアップと招待を一度ずつ試すだけで上限に達するため、実質カスタム SMTP が
前提になる（カスタム SMTP なら 30通/時から、ダッシュボードで引き上げ可）。

カスタム SMTP を入れる場合、Resend のテスト用ドメインは**自分のアカウントの
アドレス宛にしか送れない**。任意の宛先に送るには独自ドメインの検証が要り、
`vercel.app` は DNS が管理下に無いため使えない。詳細と却下した案は ADR 0007。

トグル自体は、ホスティング先の Supabase プロジェクトで
Authentication → Providers → Email → Confirm email を有効にすれば足りる。
**`config push` では行わないこと** —— `supabase/config.toml` はローカル開発と
e2e のため `false` である必要があり、push すると `site_url` と
リダイレクト許可リストも同時にローカルの値へ戻る。

**ただし先に redirect の許可リストを確認すること。**
確認メールのリンクの戻り先 `<ドメイン>/auth/callback` が
`site_url` または `additional_redirect_urls` に載っている必要がある。

許可リストに無い `redirect_to` は **エラーにならず site_url に差し替えられる**。
その結果リンクが `/` に飛び、`/auth/callback` を通らないため保留中の
組織作成・招待受諾（`completePendingSignUp`）が消化されず、
**「確認済みだが組織が無い」ユーザー**が生まれる。これを防ぐため、
許可リストの確認は有効化より先に済ませる。

確認方法（ローカル / 該当プロジェクトの URL とキーに読み替える）:

```bash
curl -s -X POST "$SUPABASE_URL/auth/v1/admin/generate_link" \
  -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H "apikey: $SERVICE_ROLE_KEY" \
  -H "Content-Type: application/json" \
  -d '{"type":"signup","email":"probe@example.com","password":"password123",
       "redirect_to":"http://localhost:3000/auth/callback"}'
```

返ってくる `action_link` の `redirect_to` が指定どおりなら許可されている。
site_url に化けていれば許可リストへの追加が要る。

`supabase/config.toml` は `false` のままにしてある。ローカル開発と e2e は
サインアップから画面表示までを一続きで通すため、確認メールを挟むと
テストが成立しない。

##### なぜ実装の変更が要ったか

`signUp` と招待受諾は、以前は Auth ユーザーを作った直後に組織・メンバーシップを
作っていた。メール確認を有効にすると `signUp()` はセッションを返さない
（未確認のため）が、組織の作成はそのまま走るので次の状態が生まれていた。

- 確認されなかった登録のぶんだけ、**誰も入れない組織が DB に残り続ける**
- 招待経路はさらに悪く、`acceptInvitation` が `accepted_at` を立てるため
  **確認しないまま招待だけが消費される**。本人はログインできず、
  管理者は再招待が必要になる

##### 現在の流れ

作成内容を `user_metadata` に預け、確認後に消化する。

1. `signUp()` の `options.data` に `pending_org_name`（招待経路は
   `pending_invitation_token`）を入れ、`emailRedirectTo` を
   `/auth/callback` に向ける
2. セッションが返らなければ（＝確認待ち）**何も作らず**
   `/login?registered=true` へ送る
3. 確認リンクから `/auth/callback` に戻ったところで
   `completePendingSignUp()`（`src/services/auth.ts`）が組織作成 / 招待受諾を
   実行し、預けた metadata を消してセッションをリフレッシュする

確認が無効な場合は `signUp()` がセッションを返すため、従来どおりその場で
作成する。どちらの設定でも動く。

`user_metadata` は**クライアントから書き換えられる**領域である点に注意する。
`completePendingSignUp()` は預かった値を信用せず、招待をトークンで引き直し、
**確認済みメールとの一致**と**未所属であること**を改めて検証する。ここを
省くと、トークンを入手した第三者が別アドレスのアカウントで組織に参加できる。

なお、確認が無効な現状で `signUp()` が返すセッションは**組織を作る前**に
発行されるため、JWT の `app_metadata.org_id` が null になる。これを持ったまま
画面に入るとリダイレクトループになるため、組織作成後に `refreshSession()` を
挟んでいる。この経路を触るときは同じ順序を壊さないこと。

### SUPABASE_SERVICE_ROLE_KEY に NEXT_PUBLIC_ を付けない

組織切替は JWT フックが読む `app_metadata` を書き換える必要があり、これは
service_role の Auth Admin API でしか行えない（`src/lib/supabase/admin.ts`）。
未設定だと組織スイッチャーがエラーになる。

**このキーは RLS を丸ごとバイパスする。** `NEXT_PUBLIC_` を付けるとクライアント
バンドルに埋め込まれ、全テナントのデータが誰からでも読み書きできる状態になる。
Vercel の環境変数では Production / Preview の両方に設定し、変数名は必ず
`SUPABASE_SERVICE_ROLE_KEY`（プレフィックス無し）にすること。

### DATABASE_URL はトランザクションプーラーを使う

Vercel はサーバーレス実行のため、リクエストごとにインスタンスが増減する。
直接接続（ポート 5432）を使うと接続数を使い切るため、
**Transaction Pooler（ポート 6543）** の接続文字列を使う。

Supabase のプロジェクト画面上部の Connect → **Transaction pooler** から取得する。

```
postgresql://postgres.<project-ref>:<password>@aws-<n>-<region>.pooler.supabase.com:6543/postgres
```

`src/db/index.ts` は `prepare: false` を指定済みで、これはトランザクションプーラー利用時に必須
（プリペアドステートメントがセッションを跨げないため）。

> サーバーレスで接続数が逼迫する場合は、`postgres()` の `max` を小さく（1〜2）することを検討する。
> 現状は既定値のままなので、負荷をかけた際に接続エラーが出たらここを調整する。

## 5. デプロイ後の確認

### まず死活確認を叩く

```bash
curl -s https://<デプロイ先>/api/health
# {"status":"ok","database":"ok"}      → DB まで到達できている
# {"status":"error","database":"error"} → DB に到達できていない（HTTP 503）
```

認証を要求しないので、画面が全滅している状況でも答えが返る。

### 死活確認を手で走らせる

`.github/workflows/health-check.yml` が同じエンドポイントを叩き、
**HTTP ステータスと本文の両方**を検査する。上の `curl` より厳密で、
3回試して1回でも健全なら成功、そうでなければジョブを失敗させる。

```bash
gh workflow run health-check.yml
gh run list --workflow=health-check.yml --limit 3
```

Actions タブの Health Check → Run workflow からでも同じことができる。

**定期実行はしない**（[ADR 0017](./adr/0017-health-check-is-on-demand-only.md) が
[ADR 0013](./adr/0013-health-check-runs-on-github-actions.md) の cron 判断を上書き）。
検証環境は7日使われないと自動で一時停止するため、常時監視すると
「今日も眠っている」という通知が鳴り続けるだけになる。

#### 確認先 URL の設定

リポジトリの Settings → Secrets and variables → Actions → Variables に
`HEALTH_CHECK_URL` を追加する（オリジンまで。`/api/health` はワークフローが付ける）。

**既定値は無い。** 公開デモを終了したため
（[ADR 0021](./adr/0021-public-demo-is-retired.md)）、設定するまでこの確認は
「設定が要る」と表示して失敗する。

```
HEALTH_CHECK_URL=https://<デプロイ先>
```

#### この確認で分かること

ステータスコードだけでなく本文（`"status":"ok"` と `"database":"ok"`）まで
見ているため、以下を区別できる。

| 症状                           | 意味                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| `503` + `"error"`              | DB に到達できていない（`DATABASE_URL`、または **Supabase プロジェクトの一時停止**） |
| `503` で本文が上の JSON でない | Vercel プロジェクトの一時停止（`DEPLOYMENT_PAUSED`）                                |
| `307` で `/login` へ           | `/api/health` が公開パスから外れた                                                  |
| `200` だが HTML が返る         | 確認先が別プロジェクト                                                              |
| 接続できない                   | デプロイ・DNS ごと落ちている（`http=000`）                                          |

### 検証環境が一時停止したら

Supabase の無料枠は**7日間使われないとプロジェクトを自動で一時停止する**。
このとき `/api/health` は `503 {"status":"error","database":"error"}` を返す。
アプリ（Vercel）は生きていて DB だけが落ちている状態なので、`/login` は開くが
ログインできず、`supabase db push` も通らない。

**復帰は Supabase のダッシュボードから手で行う。** `supabase projects` に
復帰用のサブコマンドは無い。

```bash
# 現在の状態を確認する。status が INACTIVE なら一時停止している（表の出力に status は無い）
npx supabase projects list -o json
```

> **監視を動かしても一時停止は防げない。** 以前は死活確認を定期実行しており、
> 停止までの7日間も DB に `select 1` を投げ続けていたが、それでも一時停止した。
> キープアライブ目的で監視を回す意味は無い（[ADR 0017](./adr/0017-health-check-is-on-demand-only.md)）。

### 「ログインはできるのに全画面エラー」になったら

**ほぼ確実に `DATABASE_URL` の問題**。認証（Supabase Auth）と DB アクセス（Drizzle）は
別系統で、前者は anon key、後者は `DATABASE_URL` を使う。DB だけ落ちると
この症状になる。

| 症状                                    | 意味            |
| --------------------------------------- | --------------- |
| `/login` は開く、ダッシュボードが全滅   | DB 接続だけ失敗 |
| `/api/health` が 503                    | 同上（確定）    |
| `/api/health` が 200 なのに画面が落ちる | DB 以外の原因   |

よくある原因:

- **DB パスワードを再発行したのに `DATABASE_URL` を差し替えていない。**
  パスワード変更は既存の接続文字列を無効にする
- **環境変数を保存しただけで再デプロイしていない。**
  Vercel の環境変数はデプロイ時に取り込まれる。保存だけでは動いている
  インスタンスに反映されない
- **Environment の選択漏れ。** Production にチェックが入っているか
- **ポート違い。** アプリ用は Transaction pooler（**6543**）。
  Direct connection（`db.<ref>.supabase.co`）は AAAA しか返さないため、
  IPv4 のみの環境からは到達できない

切り分けの早道は、手元のアプリを検証環境の DB に向けて動かすこと。
これが動けば DB・データ・スキーマは無実で、原因は実行環境の設定に絞れる。

```bash
DATABASE_URL='postgresql://postgres.<ref>:<pw>@aws-<n>-<region>.pooler.supabase.com:6543/postgres' \
NEXT_PUBLIC_SUPABASE_URL='https://<ref>.supabase.co' \
NEXT_PUBLIC_SUPABASE_ANON_KEY='<anon key>' \
PORT=3100 pnpm dev
```

### 画面から確認する

死活確認が通ったら、次を順に確かめる。

1. サインアップして組織を作成できる
2. ログイン後、従業員一覧が表示される（空状態でよい）
3. 従業員を1件登録し、監査ログに記録されることを確認する
4. 2つの組織に所属させ、**組織スイッチャーで切り替えるとデータが入れ替わる**。
   画面からは2つ目の組織に入れないので、別のアカウントで組織を作り、
   SQL で `memberships` に自分の行を足す

症状と原因の対応は以下のとおり。

| 症状                                                         | 疑うべき箇所                                                                            |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| ログイン後、リダイレクトがループする                         | 「3. Auth 設定の反映」のフックの設定漏れ                                                |
| 組織を切り替えるとエラーになる                               | `SUPABASE_SERVICE_ROLE_KEY` 未設定                                                      |
| パスワードリセットのリンクが localhost                       | 「3. Auth 設定の反映」の Site URL の再設定漏れ、または `NEXT_PUBLIC_APP_URL` の直し漏れ |
| ログイン直後に `/login?reason=membership-revoked` へ戻される | `DATABASE_URL` が別プロジェクトの DB を指している                                       |

4 の組織切り替えは、`SUPABASE_SERVICE_ROLE_KEY` が正しく設定されていないと動かない。
組織切替は JWT の `app_metadata` を Auth Admin API で書き換える実装であり、
このキーが無いとサーバー側でエラーになる（`src/lib/supabase/admin.ts`）。
フックの疎通と service_role の疎通を一度に確認できるので、必ず通しておく。

## デモデータの確認と作り直し

投入の手順は「[デモデータの投入](#デモデータの投入)」にある。

### 投入後の確認

接続文字列は投入のときと同じ Session pooler のもの。

```bash
psql "postgresql://postgres.<project-ref>:<db-password>@aws-<n>-<region>.pooler.supabase.com:5432/postgres" -c \
  "select email from auth.users where email like '%@fondra.example.com' order by email;"
```

4件（`hr@` / `manager@` / `owner@` / `viewer@`）が返れば成功。
アプリ側で `owner@fondra.example.com` でログインできることまで見る。

### 荒れたときの作り直し

`DEMO_READONLY_ORG_ID` を設定してあれば、**デモ組織への書き込みは Service Layer が拒否する**
（[ADR 0012](./adr/0012-demo-org-is-read-only.md)）。
そのため通常の操作でデータが壊れることはない。
seed をやり直したいときは、投入と同じコマンドを再実行すればよい。

組織単位で消したいだけなら `purge_organization()` を使う
（[テナント分離設計](./architecture/multi-tenancy.md)）。監査ログは追記専用トリガーで
保護されているため通常の `DELETE` では消えず、この関数が必要になる。

検証環境そのものは壊れても作り直せる前提でいる。新しい Supabase プロジェクトを作り、
「1. Supabase Cloud プロジェクトの作成」からやり直す。URL・キー・接続文字列が変わるため、
Vercel の環境変数も差し替えて再デプロイする。
同じプロジェクトに `db push` をやり直しても、適用済みのマイグレーションは飛ばされるので、
壊れたスキーマやデータは戻らない。
