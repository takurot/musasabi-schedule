# 配信準備と公開判定（#22）

検証専用の `OPS-22-CONFIG` と、実環境に配信する `OPS-22-LIVE` の手順を記載します。各環境の構成・適用・配信・実地検証は、承認記録と実行結果で判定します。

## ローカル検証（OPS-22-CONFIG）

認証・権限・監査を含むアプリ差分に依存します。この設定差分だけを旧匿名アプリへ適用して公開要件を満たすとはみなしません。セットアップは [README](../README.md)、アプリの受入試験は [検証記録](verification.md) を参照してください。

```sh
npm ci
node --test tests/delivery.test.mjs
npm run build
node scripts/verify-delivery.mjs staging
node scripts/verify-delivery.mjs production
```

[架空環境の例](../config/delivery.example.json) は合成値のみ。検証は [追跡Wrangler設定](../wrangler.jsonc) を固定版Wranglerで直接解釈し、DB・資材・弁当画像用R2・レート枠のバインディング、Worker優先、移行ディレクトリ、互換日付、プレビューとルートの制約を照合します。契約と異なる設定や追加キーがあればdry-run前に停止します。追跡設定のアカウント値を架空設定に継承することはありません。Worker・D1・弁当画像用R2・レート枠が環境別で、二つの組を厳密に検査して、選択の誤り・値の入れ替え・欠落・余分なキー・ローカル既定値の混入を拒否します。スクリプトの唯一の Wrangler 呼び出しは、検証用の一時HOME/作業ディレクトリ、資格情報を引き継がない環境、合成値、`--dry-run` に固定。利用者の資格情報や `.dev.vars` を与えず、URLやルート、リモートバインディングを生成しません。ログの `--dry-run: exiting now`、バインディング名、終了値を確認してください。この結果は設定・資材のローカル検査で、Cloudflare が設定を受け入れることや運用上の経路を証明しません。

[検証専用workflow](../.github/workflows/deploy.yml) は手動入力 `staging` / `production` を受け、架空設定でビルドとdry-runを行います。使用する権限は `contents: read` です。

保存・試験が失敗したときは、SHA、ローカル永続領域、時刻、終了値、読戻し結果を記録し、DBを削除せず保持します。別の新しい架空ローカル領域で開発seedを適用するのは初期状態の再現であり、元の回答の復旧ではありません。開発seedは決してリモートに使わないでください。

## `main` のマージ保護（#123）

#148 の取り込み後、`main` の正確なコミットSHAで push CI が成功したことを確認してから ruleset を更新します。PRの実行でも同じチェック名が成功していることを確認します。

1. チェック実行の `name` と `app.slug` を読み戻し、`MVP CI / verify` と `github-actions` に一致することを確認します。
2. GitHub の **Settings → Rules → Rulesets** で既定ブランチを対象にした有効な ruleset を更新します。削除禁止、force push 禁止、空のバイパスリストを保持します。
3. **Require a pull request before merging** と **Require status checks to pass** を有効にします。GitHub Actions の `MVP CI / verify` を必須にし、マージ前に対象ブランチの最新状態を要求します。
4. `gh api repos/takurot/musasabi-schedule/rules/branches/main` と ruleset の詳細を読み戻します。`pull_request`、`required_status_checks`、`deletion`、`non_fast_forward` が有効で、必須チェックの提供元が実行結果と一致していることを確認します。必須チェックが失敗したPRで GitHub がマージをブロックすることを確認し、実行URLと ruleset ID を #123 に記録します。

配信に使う Environment の独立承認と対象ブランチ制限は #50 の手順で確認します。

## 手動配信（OPS-22-LIVE）

[実配信用workflow](../.github/workflows/release.yml) は `main` から手動実行します。対象環境とレビュー済みの完全なコミットSHAを入力します。ビルドジョブはCloudflareの資格情報なしで固定lockfileからテスト・ビルドを行います。配信ジョブは同じ実行の成果物をIDで取得し、SHA-256とソースSHAを照合します。環境承認を待つ間に `main` が進んだ場合は停止します。

事前に GitHub の `staging` と `production` Environment を作成し、下記の承認・ブランチ制限を設定します。それぞれに対象アカウント限定の `CLOUDFLARE_API_TOKEN` と、非公開の `MUSASABI_LIVE_TARGETS` を登録します。トークンには D1 の読取りと対象 Worker の配信・読戻しに必要な権限に加え、同じアカウントの `Workers R2 Storage Read` を付けます。画像の読み書きは Worker の `LUNCH_IMAGES` バインディングで行います。

ビルド前に GitHub API で Environment の存在、必須レビュアーと自己承認禁止、`main` ブランチだけを指定したカスタムポリシーを確認します。配信前に同じ設定を再確認し、起動者と異なるレビュアーによる対象 Environment の承認が実行履歴に記録されてから Cloudflare の資格情報を使います。管理者バイパスの無効化は GitHub の設定画面で確認します。承認履歴は再実行単位では取得できないため、やり直す場合は新規の手動実行を起動します。

本番 Worker と空の D1 は手動で作成済みです。通常 HTTPS URL の匿名アクセス拒否、CSP、Origin 検証と無効なログインの制限を確認しています。実チームのログイン登録、GitHub Environment 経由の配信、ステージングの実環境検証は未実施です。

- `MUSASABI_LIVE_TARGETS` は `staging` と `production` をキーにしたJSONオブジェクトです。各項目に `accountId`、`worker`、`database`、`databaseId`、`lunchImagesBucket`、`namespace` を文字列で、`workersDev` を真偽値で指定します。
- 両環境に別の Cloudflare アカウント、Worker、D1、弁当画像用R2、レート制限の名前空間を割り当てます。このworkflowのステージングは `workersDev: false`、本番は `workersDev: true` です。本番は通常の `workers.dev` URL を公開し、版別URLは両環境とも無効です。
- D1 の作成と移行は別の承認済み作業として行います。専用の非公開 Wrangler 設定で対象DBを照合し、復旧点を確認した後、`wrangler d1 migrations apply DB --remote --config <private-config>` を実行します。適用後はマイグレーション台帳と既存データを読み戻します。 `0011_event_lunch_options.sql` の前後で、既存の回答番号、注文数、価格、画像参照と外部キー整合性を確認します。番号6・7の注文が保存された後は、番号1〜5だけを扱う旧Workerへの切り戻しで注文表示や集計が欠けるため、7枠に対応した版で復旧します。
- 初期ログインは既存のチームIDを指定し、対象DBを照合できる専用のD1トークンを使います。コマンドは `node scripts/create-team-login.mjs --remote <absolute-target-json> <team-id> <admin|general> <login-name>` です。非公開JSONに `accountId`、`databaseId`、`databaseName` を指定します。パスワードは非エコーの標準入力、トークンは `CLOUDFLARE_API_TOKEN` で渡します。
- 配信ジョブは選択したD1のID・名前と台帳を成果物と照合し、Workerを配信します。Cloudflare APIを読み戻して、指定バージョンへの100%配信、D1と `LUNCH_IMAGES` のバインディング、APIレート制限の名前空間・上限・期間、`workers.dev` と版別URLの有効状態を確認します。Cloudflare ダッシュボードの Worker の Domains & Routes でカスタムドメインと既存ルートが存在しないこと、Preview URLs が無効であることを独立承認の前に確認します。実HTTPの認証・権限・キャッシュ検証と公開判定は以下の手順で行います。

1. **変更許可と独立承認**: 承認対象に環境・作業範囲・作業者・対象の固定SHAと有効時間を記載。ステージングと本番の承認は別。ライブ配信は手動で起動する。事前作成したGitHub Environmentsの承認者、自己承認禁止、`main` のブランチ制限と管理者バイパス不可を確認する。ステージング／本番への書込み主体は別々かつ最小権限。リモート操作は対象の環境／DB単位で直列化し、進行中の変更を別要求で中断・重複させない。
2. **正しい成果物**: `main` のレビュー済みコミットについて、固定SHAのActionと固定lockfileによるビルド・テスト・独立レビューの証跡を用意する。配信元のリポジトリ、workflow、実行ID、ソースSHAと単一成果物のダイジェストを独立照合する。
3. **明示の環境マップ**: 非公開の承認台帳から、環境別にアカウント、Worker、専用ルートとD1（名前・ID・バインディング）、弁当画像用R2、レート枠、期待するSecrets名と専用資格情報を取り、操作前に別の担当者がCloudflareの読戻しと照合します。値はGitやログに含めず、環境間・ローカル既定値へのフォールバックはしない。両環境のD1が同じ・名前だけが一致・Secret不明・確認不能なら停止。アプリの共有ログインのパスワード初期化はD1へ保存するが、開発seed、平文、Cookie、ハッシュ値を証跡へ載せない。テスト・preview・`workers.dev` や別ホストで保護を迂回できないことを確認する。

### 弁当画像用R2（#29）

各環境の対象アカウントに弁当画像専用のデフォルト管轄R2バケットを事前作成し、`musasabi-` で始まる異なる名前を `lunchImagesBucket` に指定します。ローカル・ブラウザ試験・dry-runの合成名は、実配信のターゲットに指定できません。

配信スクリプトは対象アカウント内でバケット名を読み戻し、配信の前後で `r2.dev` が無効、カスタムドメインが0件であることを確認します。バケット未作成、権限不足、公開設定の不一致、読戻し不能の場合は停止します。直接配信の際も同じ読戻しを行います。画像は同一オリジンの認証付きAPIで確認します。画像を差し替えても、過去の予定が参照する画像オブジェクトは保持します。 [公開設定](https://developers.cloudflare.com/r2/buckets/public-buckets/)

### 非破壊移行と回復

1. 先に全経路を外部公開から遮断し、変更担当を固定する。対象WorkerとD1の設定・台帳・保有データ範囲を非公開で読戻す。対象コミットの非破壊SQLと snapshot/journal、適用順、適用予定の差分を独立確認する。ドロップ、再構築、既存行の再seedは停止条件。
2. バックアップまたはD1 Time Travel復旧点を確保し、別の承認済み隔離先に復旧できることとRPO/RTOを先に実測する。ステージングの架空データで移行前後の件数、参照整合性、回答・除外・version・集計・履歴、台帳の再検査を行う。既存DBの結果が不明なら再送せず台帳とデータを読み直す。
3. 独立承認後、対象環境の移行→安全な初期共有ログインの用意→固定成果物の新Worker→負例を含むsmokeを順に行う。移行・ビルド・配信・バインディングのどれかが不一致なら遮断を維持し、失敗状況を記録。匿名のv0.1.0を公開状態のまま戻さない。復旧は承認済みの復旧点と手順で別判断し、確認なしに再開しない。

### 出欠・乗合の詳細区分（#130）

新Workerの配信前に、承認済みの手順で `0014` を適用する。追加列は初期値がNULLで、従来の回答と監査履歴は保持される。既存の乗合「必要」には方向を補わない。旧クライアント用の応答フィールドには従来値も返し、新クライアントは詳細区分を優先する。詳細区分の保存を開始した後は、詳細列を読み書きできる版で復旧する。

### 新規チーム作成の上限（#128）

新Workerの配信前に承認済みの手順で `0016_team_creation_limits.sql` を適用する。追加するD1テーブルと期限インデックスは既存データを変更しない。旧Workerへ切り戻す場合はテーブルを残せるが、チーム作成の上限は新Workerの配信を再開するまで適用されない。新たなWorkerバインディングは不要。

Workerログの `TEAM_CREATION_LIMIT_REACHED` と `scope`（公開登録は `signup`、ログイン後の作成は `account`）で、作成枠を使い切る件数を監視する。IPアドレスや個人情報はログに含めない。D1には期限付きの照合用ダイジェストを最大1万行保持し、試行時に期限切れの行を削除する。

### 個人アカウントへのチーム単位移行（#96）

1. 先に #82 の操作者ログイン名と監査表示を移行し、確認します。対象アカウント・D1 の識別子と復旧点を確認し、`0013_shared_login_retirement.sql` 以降を適用します。既存チームの共有ログインは引き続き使えます。統合ログインを公開する前に、承認済みの非公開 D1 操作環境で次の読取を実行し、重複が0件であることを確認します。衝突があれば運用者が本人・チームと確認し、承認を得たうえでどちらのログイン名を変更するか決めます。行IDと所属・操作履歴を保持し、変更後に照合し直します。個人のログイン名とチームIDは公開ログや Issue に転記しません。

   ```sql
   SELECT l.team_id, l.login_name
   FROM team_logins l
   JOIN teams t ON t.id=l.team_id
   JOIN personal_accounts a ON a.login_name=l.login_name
   WHERE t.shared_login_disabled_at IS NULL;
   ```

2. 対象チームの管理を引き継ぐ人と、作成済みの個人アカウントを本人確認で特定します。共有ログイン名が似ていても本人確認の根拠には使いません。既存のリモート初期登録と同じ、承認済みの Cloudflare アカウントID・D1 UUID・D1名を含む非公開 JSON と、対象 D1 に限定した API トークンを使います。トークンは `CLOUDFLARE_API_TOKEN` に渡します。コマンドは実 D1 の UUID と名前、およびチームIDと表示名を照合します。以下の変数は運用者が非公開の台帳から設定します。

   ```sh
   node scripts/migrate-shared-team-login.mjs status "$D1_TARGET_JSON" "$TEAM_ID" "$TEAM_NAME" "$PERSONAL_ADMIN_LOGIN"
   node scripts/migrate-shared-team-login.mjs attach-admin "$D1_TARGET_JSON" "$TEAM_ID" "$TEAM_NAME" "$PERSONAL_ADMIN_LOGIN"
   ```

   `adminAttached` が1であることを確認します。`0020_team_owners.sql` を適用した環境で実行します。このコマンドで新規の管理所属を作成できるのは、オーナーと個人管理者がいないチームです。対象者にはチームの所属がないことを確認します。既存の所属は変更しません。候補者に一般所属がある場合は、[最初の個人管理者を設定する手順](team-ownership.md#個人管理者がいない共有ログインチーム)を使います。個人管理者がいるチームは[オーナーの初期設定手順](team-ownership.md)を使います。個人アカウントでログインし直して対象チームと管理機能を確認し、一般権限での参加には招待を用意します。個人の一般アカウントで予定閲覧・回答と管理機能の拒否を確認し、`generalAttached` が1であることを確認します。共有ログインはこの段階でも使えます。

3. 管理・一般の移行確認を記録し、別途承認を得て、互換 Worker の稼働中に対象チームだけの共有ログインを停止します。D1 がチームを停止状態にした時点で、そのチームの共有資格情報と既存共有セッションが無効になり、続けて共有セッションを削除します。個人セッション、所属、ロールに対応する既存ログイン行、操作履歴を保持します。この作業は担当者を固定し、同じチームの移行と復旧を並行実行しません。

   ```sh
   node scripts/migrate-shared-team-login.mjs retire "$D1_TARGET_JSON" "$TEAM_ID" "$TEAM_NAME" "$PERSONAL_ADMIN_LOGIN" --verified-personal-access
   ```

   `retired` が1、`sharedSessions` が0であることを読み戻し、旧共有 Cookie と新規の共有認証が拒否されること、管理・一般の個人アクセスが成功することを確認します。途中で結果を確認できなかった場合は `status` で読み戻し、停止済みで共有セッションが残っていれば同じ承認で `retire` の削除を再開します。

4. 共有ログイン停止後の配信復旧は `0013` の停止状態を適用する Worker を使用します。旧 Worker に切り戻すとチームの共有ログインが再び有効になるため、旧 Worker を稼働させないでください。承認を得て対象チームの共有ログインを一時的に再開する場合は、互換 Worker で `restore` を実行します。旧共有セッションが0、対象チームの共有ログイン名と個人ログイン名の重複が0であることが条件です。再開後の共有利用にはログインし直す必要があります。

   ```sh
   node scripts/migrate-shared-team-login.mjs restore "$D1_TARGET_JSON" "$TEAM_ID" "$TEAM_NAME" "$PERSONAL_ADMIN_LOGIN"
   ```

### 通知の Cron Trigger（#30）

定期削除を含む版の配信前に、承認済みの D1 移行手順で `0018_notification_retention.sql` を適用します。この SQL は通知の作成時刻に索引を追加します。期限切れのデータは、新版の稼働後に15分ごとの定期実行で各テーブル最大500件ずつ削除されます。

期限確認は未削除で `scheduled` の予定を、実行日時の JST 日付から5日前以降に絞り込む部分インデックスを使います。過去24時間の締切に加え、既存 D1 行の日付・24時台を SQLite が翌月・翌日に繰り越す場合も候補に残します。予定日の上限は設けず、将来の予定に設定した早期の明示期限も、従来どおり有効な期限の前後24時間で判定します。ローカルのクエリ計画と境界は [期限通知の D1 テスト](../tests/integration/deadline-notifications.test.ts)で確認します。

配信前に対象アカウントと Worker を照合し、稼働中の版IDと `GET /accounts/{account_id}/workers/scripts/{script_name}/schedules` の Cron 一覧を記録します。追跡 Wrangler 設定、架空の dry-run 設定、実配信設定では `*/15 * * * *` を一件だけ指定します。配信後の API 読み戻しでは `result.schedules[].cron` が指定の一件と一致することを確認します。直接配信でも同じ照合を行います。 [スケジュール取得API](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/get/)

Cron は UTC で、変更の伝播に最大15分かかります。APIへの登録を確認した後、伝播後の次回実行を Worker の実行記録と、承認済みの架空予定で作られた D1 通知で確認します。読み戻しの不一致で失敗した場合は、Worker の版と Cron 一覧を再確認してから対応します。 [Cron の反映と実行](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

復旧時は版と Cron 一覧をそれぞれ戻します。対象 Worker のスケジュール更新APIに配信前の Cron 一覧を `[{"cron":"…"}]` 形式で送ります。旧版に `scheduled` ハンドラーがない場合は、先に `[]` を設定し、削除の読み戻しと伝播を確認してから旧版に戻します。復旧後は指定した版への100%配信と Cron 一覧を照合します。 [スケジュール更新API](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/schedules/methods/update/)

### PWA の配信確認（#31）

HTTPS 上で `/manifest.webmanifest` とアイコンの応答、`/sw.js` の JavaScript MIME と `Cache-Control: no-cache`、HTML の CSP を確認します。Chromium で Service Worker の登録と認証付き操作を行い、Cache Storage に明示的に公開されたハッシュ付き静的資材だけが入ること、オフラインで回答できないこと、更新を選んだタブだけが再読み込みされることを確認します。端末のホーム画面への追加とスタンドアロン起動は対象端末で確認します。

PWA 導入前の Worker に戻すと、端末の Service Worker 登録は有効な更新版が配信されるまで残ることがあります。登録済みの Service Worker は HTML・API・キャッシュ対象外の資材をネットワークに通します。復旧後に、登録済み端末でも認証と回答が機能することを確認します。

別タブが古い画面を開いたままの場合、すでに配信が終わった旧版の静的資材を取得できないことがあります。入力と保存状況を確認し、そのタブの更新操作から画面を再読み込みします。

### 定期バックアップと月次復旧（#32）

バックアップ専用 Worker は公開アプリと別に配信します。対象の D1、非公開 R2、30日で削除するライフサイクル、予定された Workflow の実行と保存結果を確認します。 [専用 Worker の配信と復旧手順](backup-recovery.md)

### ステージングの HTTPS 照合（#51）

レビュー済み成果物に含まれる `dist/client` の絶対パスと、承認済みのステージング `workers.dev` オリジンを指定します。対象 Worker 全体を Cloudflare Access で保護し、プレビューが無効であることを事前に読み戻します。この試験専用の有効な Service Auth 資格情報を `CF_ACCESS_CLIENT_ID` と `CF_ACCESS_CLIENT_SECRET`、資格情報の送信先として承認した完全なオリジンを `CF_ACCESS_EXPECTED_ORIGIN` として、信頼できる設定からプロセスの環境に渡します。

```sh
node scripts/staging-https-check.mjs "$STAGING_ORIGIN" "$REVIEWED_CLIENT_DIR"
```

匿名の HTML・直接遷移・API・参照資材への応答が Cloudflare Access のログイン画面を指し、許可された HTML と JavaScript/CSS がレビュー済み成果物に対応することを確認します。静的資材の SHA-256、HTML の CSP とキャッシュ制御、アプリ未ログイン時の API の 401 を3回照合します。404 や HTML へのフォールバックが混じる場合は、その回を完了扱いにせず終了値を失敗にします。URL の開閉やデータ更新はこのコマンドの対象外です。結果には試験時刻、対象のレビュー済み SHA と接続元を記録し、アクセス用の資格情報は残さないでください。

ステージングへの承認済み CLI 直接配信を初回チーム利用の配信証跡に使う場合は、#52 に従って SHA、成果物のハッシュ、対象と配信後の読戻しを独立確認します。GitHub Environment を経由する実配信の確認は #50 で継続します。

### 複数種類の弁当注文と備考（#79・#85）

Worker の切り替え前に非破壊の D1 移行 `0012_answer_orders_remarks.sql` を適用します。既存の単一種類の注文は従来の種類・数量からそのまま読み取ります。同じ回答に複数種類ある場合だけ新しい列に全種類を保存し、既存列には番号順の最初の1種類を保持します。弁当を無効にした予定でも、回答の注文は保持します。

複数種類の注文や備考の受付を開始した後は、両方に対応する Worker を復旧先に使います。旧 Worker では複数種類をすべて表示・集計できず、備考も表示できません。D1 の制約は、保存済みの複数注文と矛盾する旧形式の種類・数量・出欠の更新を拒否します。ステージングで移行前の単一注文と、移行後の複数注文・備考を読み戻し、集計・CSVと、対応する Worker への復旧を確認します。

### 公開の受け入れ条件

- **アクセスと認証**: 先にアクセス制限付きステージングの全ホスト（SPA・静的資材と直接遷移を含む）を保護。未承認利用者の否定例と承認済みテスターの成功対照を比較。存在しないホストの404だけを保護の証拠にしない。HTTPSのSecure/HttpOnly/SameSite Cookieの往復、30日境界、ログアウト、パスワード変更後の他端末失効と再認証を確認。Accessはアプリ内部の権限に代わらない。
- **チームと権限**: 架空2チーム・管理/一般で、匿名API拒否・越境404・一般の予定登録/削除403とD1不変、管理成功、期限/更新競合・ロール別編集、回答と監査の読戻しを確認。資格情報なし・誤り・レート超過の否定例と異常時の失敗閉鎖も観測する。
- **本番相当の防御**: 信頼されるクライアントIPの根拠、ログイン名とIPの組ごとの失敗制限、認証を含む全APIのIP単位の拠点別近似枠、PBKDF2の100,000反復と並行負荷時のCPU、Origin検証、実HTML・JS/CSSとCSP、認証情報を含む画面/APIのキャッシュ、別ホスト・プレビューでのバイパスがないことを実地で検証。
- **決裁**: 独立担当者が証跡とロールバック結果を確認し、本番の公開可否を別承認として記録。未承認・未検証項目が残る限りdraftに留め、マージ・Issueクローズ・実チームへの公開は行わない。

## 予定の当番・お弁当写真の移行

新Workerの配信前に、承認済みの手順で `0015_event_display.sql` を適用する。予定に当番の名字と写真2枠のNULL許容列を追加する。旧Workerはこれらの列を使わず、既存の予定・注文・種類別画像を引き続き読み書きできる。R2のオブジェクトはこの移行で変更しない。
