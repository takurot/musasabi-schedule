# D1 バックアップと復旧（#32）

専用 Worker の Cron が毎日 03:00 JST（前日 18:00 UTC）に Workflow を起動します。Workflow は対象 D1 の SQL をエクスポートし、非公開 R2 に `d1/YYYY-MM-DD.sql` として保存します。日付は JST です。エクスポート中は D1 がクエリに応答できなくなる場合があるため、配信・移行の時間と重ねず、実環境と同じプランの隔離先で停止時間を測ってから本番で有効にします。 [D1 エクスポート API](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/export/)

## 配信の準備と確認

1. ステージングと本番のそれぞれで、アカウント、バックアップ Worker、Workflow、移行台帳を含むソース D1 の名前と UUID、バックアップ専用 R2 を非公開の台帳に記録します。専用 R2 は弁当画像バケットから分離します。復旧テストでは架空データのソース D1 と別の復旧先 D1 を用意し、両方の UUID が稼働中のステージング・本番 D1 と異なることを確認します。
2. レビュー済みの `main` SHA と固定 Wrangler で `node scripts/verify-backup.mjs staging` と `node scripts/verify-backup.mjs production` を実行します。`wrangler.backup.jsonc` は架空の検証用設定です。配信用の設定はアクセス制限付きの別ファイルに置き、`D1_ACCOUNT_ID`、`D1_DATABASE_ID`、`D1_DATABASE_NAME`、`BACKUP_WORKFLOW`、`BACKUP_BUCKET` と対象リソースを照合します。実際にアップロードする単一の JavaScript 成果物を Wrangler の `deploy --dry-run --outdir` で作成し、ソース SHA と成果物 SHA-256 を記録します。以降は同じ成果物を `deploy --config <private-config> --no-bundle` で配信し、配信版とスクリプトを読戻します。
3. Worker の `workers.dev`、プレビュー URL、カスタムドメインとルート、Cron を無効にした状態で準備します。対象アカウント限定の `D1 Write` API トークンを専用 Worker の `D1_BACKUP_API_TOKEN` に `wrangler secret put D1_BACKUP_API_TOKEN --config <private-config>` の非エコー入力で登録します。自動化でも専用トークンは標準入力で渡します。このコマンドは新しい Worker 版を直ちに配信するため、Cron を止めたまま操作します。配信用資格情報と実行時トークンは別々に管理します。トークン値、署名付き URL、SQL、実リソースの ID は Git やログに残しません。 [Wrangler のシークレット管理](https://developers.cloudflare.com/workers/wrangler/commands/workers/#secret)
4. 専用の非公開 R2 設定を指定し、`wrangler r2 bucket dev-url get <bucket> --config <private-config>` と `wrangler r2 bucket domain list <bucket> --config <private-config>` でマネージド URL が無効、カスタムドメインがゼロであることを確認します。ライフサイクル規則が未登録なら `wrangler r2 bucket lifecycle add <bucket> d1-backups-30d d1/ --expire-days 30 --config <private-config>` で追加し、`wrangler r2 bucket lifecycle list <bucket> --config <private-config>` で `d1/` の30日後失効が有効であることを確認します。削除は失効時刻から通常24時間以内に反映されます。 [R2 の公開設定](https://developers.cloudflare.com/r2/buckets/public-buckets/) · [R2 のライフサイクル](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)
5. Worker 版、アカウント、バインディング、シークレット名、公開設定を読戻します。lockfileで固定したWranglerに渡す設定には、[検証用設定](../wrangler.backup.jsonc)と同じく `logpush`、`observability.enabled`、`observability.logs.enabled`、`observability.logs.invocation_logs`、`observability.traces.enabled` の `false` を明記します。

   - Workers Beta の `GET /accounts/{account_id}/workers/workers/{worker_id}` を、照合済みの Worker ID または名前で呼び出します。成功応答の `result` が対象 Worker と一致し、`logpush`、`observability.enabled`、`observability.logs.enabled`、`observability.traces.enabled` がいずれも明示的に `false` であることを確認します。`observability.logs.destinations` と `observability.traces.destinations` に送信先がなく、`tail_consumers` に登録がないことを確認します。旧 `script-settings` API の `null` や、Workers Beta API で有効・無効を確認できない応答は未確認として扱い、Cron を停止したままにします。 [Workers Beta の Get Worker API](https://developers.cloudflare.com/api/resources/workers/subresources/beta/subresources/workers/methods/get/)
   - Cloudflare が `logs.invocation_logs` や `logs.persist`、`traces.persist` を `true` に正規化して返した場合は、親の無効化と送信先なしを確認したうえで、その値も証跡に記録します。固定版 Wrangler 4.169.0 の設定検証も `logs.enabled: false` のとき `invocation_logs: true` は効かないと明記しています。結果は非公開の Workflow 実行ステータスと正常終了時の検証値で確認します。トークンと署名付き URL はこれらにも記録しません。 [Wrangler 4.169.0 の設定検証](https://github.com/cloudflare/workers-sdk/blob/370ea36c3b25414b7ee521238db8cbd54e19e522/packages/workers-utils/src/config/validation.ts#L7881-L7884) · [Workers Logs の設定](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) · [Workers Traces の設定](https://developers.cloudflare.com/workers/observability/traces/)

6. `0 18 * * *` を有効にし、Cron 一覧、実際の Workflow 起動時刻、正常終了、R2 オブジェクトのアップロード時刻・サイズ・メタデータを読戻します。オブジェクトのソース D1 と取得時刻を証跡に記録します。Cron を無効にしても開始済みの Workflow は残るため、D1 移行前には実行中のエクスポートがないことまで確認します。

毎日の運用では R2 の最新成功オブジェクトの取得時刻を確認します。Workflow の失敗、予定時刻を過ぎても増えない成功オブジェクト、取得時刻から 24 時間超のいずれかを異常として扱います。既存の同日 Workflow の状態と R2 の状態を先に確認し、前のエクスポートが停止したと確認できた場合に限り同じ日の失敗ジョブを再実行します。有効なバックアップを上書きしません。日次スケジュールの設定だけでは、障害時点の RPO が 24 時間以内である証拠にはなりません。

## 弁当画像の参照点検（#126）

公開アプリの Cron は `lunch/` の R2 オブジェクトを最大64件ずつ列挙し、続きのキーを D1 に保存します。作成から24時間以上経過した画像について、現行メニュー、予定別のメニュースナップショット、予定の写真2枠からの参照を照合します。無効なメニューや論理削除済みの予定の参照も含めます。`LUNCH_IMAGE_AUDIT` ログには、調査件数、現在参照されていない候補件数、全ページを一巡したかどうかを記録します。

既定は点検のみです。削除を有効にするには、以下の検証結果に基づき `LUNCH_IMAGE_GC_VERIFIED_RECOVERY_DAYS` に10進整数の日数を文字列で設定します。未設定、不正値、31日未満では、新たな未参照観測の記録も、既に削除確定したキーの R2 削除も行いません。

1. [#32](https://github.com/takurot/musasabi-schedule/issues/32) の本番受け入れを終え、対象 D1 の Time Travel、取得した SQL の復旧点と R2 への保存時刻の差、R2 の失効・削除遅延、手動保管分を確認します。最も古い利用可能な復旧点までの日数を切り上げ、30日保存の SQL エクスポートと取得・失効の遅延を含めます。31日はコード上の下限です。実測した遅延が1日を超える場合やより古い復旧点が残る場合は、その分も含めます。上限を確認できない場合は点検のみを継続します。隔離先で古い D1 復旧点を復元し、画像の参照先を取得して元のバイト列と一致することを確認します。承認済みの対象、確認日時、保持期間と遅延の根拠を復旧台帳に記録します。
2. 点検モードで GC テーブルの移行と対応 Worker の配信を済ませます。チームメニューと予定写真の両アップロードが削除確定キーを拒否し、参照を保存する同じ D1 トランザクションで未参照観測を消すことを確認します。旧版へのルーティングを外し、処理中の旧版アップロードと定期処理が終了してから設定を有効にします。予定別メニュースナップショットは SQL で現行参照をコピーします。
3. 有効化後、作成から24時間以上経過した画像の最初の未参照を D1 の実時刻で記録します。設定日数が経過しても参照がないことを、削除確定の書き込みと同じ D1 トランザクションで確認してから R2 を削除します。R2 削除が失敗したキーは、後の巡回でその時点の設定日数を再照合してから再試行します。削除確定行は保持し、同じバイトを再アップロードする場合は別のキーを使用します。競合で409が返った場合は画面の最新状態を確認して再送します。有効時のログには R2 削除成功の件数も記録します。

### 停止・切り戻し・D1 復旧

- 設定を外して点検モードに戻し、開始済みの GC と旧 Writer が終了したことを確認します。切り戻しには削除確定キーを拒否する互換 Writer を使います。互換性のない版が必要な場合は、画像の参照を作る書き込みを停止した状態でのみ使用します。
- D1 を巻き戻す前に、現在の `lunch_image_gc` から全削除確定行（`retired_at IS NOT NULL`）を非公開の復旧資材に退避します。復旧点の D1 に必要な移行を適用し、退避分と復旧点の削除確定行をキーごとに突き合わせます。同じ `image_key` が両方にある場合は、削除確定状態と、後の方の `orphaned_at` を保持します。復旧を繰り返しても、すでに延長した旧キーの保持期間を短縮しません。削除確定キーを参照する行と R2 にない参照先を、現行メニュー、予定別メニュー、予定の写真2枠すべてで検査します。削除確定キーを参照している場合は、保護された画像本体を別の未使用キーに復元し、対象 D1 の参照を新しいキーに移して読み戻します。古い復旧点でも画像を読めるよう、旧キーの画像本体を保持し、そのキーの `orphaned_at` を参照の移し替えが完了した時刻に更新します。削除確定状態は保持します。保護された画像が取れない場合は、復旧先を公開せず運用担当者が判断します。D1 の復旧だけでは画像本体は戻りません。
- 再有効化の前に、GC と Writer を停止した状態で削除確定行を保持し、未確定観測だけを `DELETE FROM lunch_image_gc WHERE retired_at IS NULL` で消します。必要なら `lunch_image_audit_state` の巡回位置も初期化します。復旧後の最新の保持期間を再確認し、互換 Writer のみが稼働していることを読み戻してから、新たな観測期間を開始します。削除確定行を確保できない場合は、同じ R2 を旧キーから書き込める状態で公開せず、画像参照を作る書き込みと GC を停止したまま復旧します。

## 月次の隔離復旧テスト

運用担当者は月に一度、直近の成功オブジェクトと、クラウド上に分けて用意した復旧専用 D1 で下記を実行します。架空データに、複数チーム、予定、回答・除外と更新バージョン、弁当の価格スナップショット、通知、監査履歴を含めます。復旧先の Worker は公開せず、HTTPS の確認が必要な場合に限り承認済みのアクセス制限付き経路を使います。D1 の SQL には弁当画像への参照が含まれます。画像ファイル本体の復旧は別作業です。

1. 対象アカウント、R2 名、オブジェクトキー、記録した元 D1 の UUID、バックアップ取得時刻、サイズとチェックサムを照合します。R2 の読み取り資格情報で、非公開の作業領域（ディレクトリ 0700、ファイル 0600）に取得します。`PRIVATE_DUMP` と `ORDERED_DUMP` には、まだ存在しない別々の絶対パスを指定します。次の例の各設定ファイルは、対象アカウントと専用リソースを指定したローカルの非公開設定です。

   ```sh
   umask 077
   "$WRANGLER" r2 object get "$BACKUP_BUCKET/$BACKUP_KEY" --remote --file "$PRIVATE_DUMP" --config "$R2_READ_CONFIG"
   wc -c < "$PRIVATE_DUMP"
   openssl dgst -md5 "$PRIVATE_DUMP"
   shasum -a 256 "$PRIVATE_DUMP"
   ```

   ダウンロードしたファイルのバイト数と MD5 を、正常終了した Workflow の非公開実行結果に記録されたバイト数と MD5（16進32桁）と照合します。Workflow の結果は Free で3日、Paid で既定7日のため、オブジェクトの保存期間中に参照できるよう、日次確認時にバイト数と MD5 を非公開の復旧台帳に保存します。値が不足するか異なる場合は中断します。SHA-256 はダウンロードしたファイルの識別子として記録します。D1 互換のフル SQL ダンプを使い、R2 の単一 PUT は 5 GiB − 5 MiB、D1 のインポートはファイル 5 GiB、SQL 文 100,000 バイトの上限を確認します。 [Workflow の保持期間](https://developers.cloudflare.com/workflows/reference/limits/) · [R2 の制限](https://developers.cloudflare.com/r2/platform/limits/) · [D1 インポートの制限](https://developers.cloudflare.com/d1/best-practices/import-export-data/)

2. リモートへ投入する前に、Python 3.11 以降の標準ライブラリで検証済みの別ファイルを生成します。過去の隔離試験では、未整形のフルダンプが外部キーの依存順で失敗しました。

   ```sh
   python3 scripts/order-d1-snapshot.py "$PRIVATE_DUMP" "$ORDERED_DUMP"
   shasum -a 256 "$ORDERED_DUMP"
   ```

   整形ツールは musasabi のテーブル・索引とリテラルの挿入を対象にします。外部 DB の接続、拡張、トリガー、テーブル依存の循環、壊れた入力を拒否します。生ファイルと整形後の SQL をディスク上の隔離 SQLite で照合し、スキーマ、全行、`sqlite_sequence`、外部キーが一致した場合だけファイルを出力します。作業領域には、ダンプ2本と検証用 SQLite ファイル群を置ける空き容量を確保します。

3. 専用設定で復旧先 D1 のアカウント、名前、UUID を読戻し、バックアップ元および全稼働 D1 と異なることと、アプリのテーブルが存在しないことを確認します。フルダンプにはスキーマと移行台帳が入っているため、復旧先へ先に migrations や seed を適用しません。隔離先の書き込み資格情報で検証済みの SQL を投入します。失敗時はリモート DB を読み直し、空と確認できた専用 D1 を再試行先とします。

   ```sh
   "$WRANGLER" d1 execute "$RESTORE_DB" --remote --file "$ORDERED_DUMP" --config "$RESTORE_D1_CONFIG"
   ```

4. 復旧先の `PRAGMA quick_check` が `ok`、`PRAGMA foreign_key_check` がゼロ行であることを確認します。移行台帳をバックアップ取得時点のコミットに対応する一覧と照合し、テーブルごとの件数、架空データの回答バージョン・除外・集計・通知・監査を確認します。保護された復旧先でログインと権限境界も確認します。私用ファイル、生の SQL、シークレットを証跡に含めず、検証後は作業ファイルと一時リソースを片付けます。

本番障害は別の承認を取り、公開経路を閉じてから本番データと対象 UUID を照合します。隔離先で同じ復旧点からの整合性を確認した後、承認された D1 復旧・切り替え手順を適用します。復旧点より後に失効したセッションや変更されたパスワードが復元され得るため、公開再開前に復旧されたセッションを無効化し、必要に応じて最新の共有パスワードを再設定して照合します。オーナー制のチームでは、公開再開前に承認台帳と復旧した所有権・管理所属を照合します。[チームオーナーの復旧手順](team-ownership.md)

## Time Travel と復旧時間

`wrangler d1 info <DB> --config <private-config>` で対象が Time Travel 対応のストレージであることを確認し、対象アカウントの契約プランと実際の保持期間を記録します。Cloudflare の保持期間は Free が7日、Paid が30日です。月次試験では SQL の投入先とは別の隔離 D1 にマーカーを書き、`wrangler d1 time-travel info <DB>` でブックマークを取得してから追加行を書き込みます。`wrangler d1 time-travel restore <DB> --bookmark <bookmark>` は対象 D1 をその場で上書きするため、専用設定と対象 UUID を再確認し、試験では隔離 D1 だけに実行します。元のマーカーをはじめ、同じデータと疎通が復元されたことを読戻します。 [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

| 記録する時点・指標                       | 判定                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| 取得したデータの復旧点・障害想定時刻     | RPO = 障害想定時刻 − 復旧点。24時間以内                                                    |
| 障害想定時刻・サービスの疎通確認完了時刻 | RTO = 疎通確認完了 − 障害想定時刻。4時間以内                                               |
| プラン・取得方式・対象の区別・事前準備   | R2 復旧と Time Travel の結果を別々に記録。既に用意したリソースを使った場合はその条件を記載 |

## 隔離試験の実績と本番の受け入れ条件

2026年12月3日の隔離ステージング試験では、03:00 JST の日次 Cron で Workflow が完了しました。`d1/` の30日失効を設定した非公開 R2 に SQL が保存され、取得したファイルのバイト数と MD5 が一致しました。別の空の D1 に投入し、移行台帳、参照整合性、架空の回答・通知・監査履歴など、9項目の一致を確認しました。試験後は Cron が解除されたことを読み戻しました。 [実装 PR #59](https://github.com/takurot/musasabi-schedule/pull/59)

運用受け入れには、承認済みの対象環境で Time Travel の実際の保持期間、エクスポート中のクエリ応答、日次 Cron の実行と R2 への保存結果を記録します。月次の隔離試験では、R2 と Time Travel の復旧結果をそれぞれ記録し、保護されたアプリでログインと権限を確認するところまで含めて RPO 24時間・RTO 4時間を検証します。隔離試験の証跡範囲は [受け入れ記録 PR #195](https://github.com/takurot/musasabi-schedule/pull/195) を参照してください。本番の定期実行、実保持期間、エクスポート停止時間、保護されたアプリの RPO・RTO は未確認です。#126 の本番設定はこの隔離結果だけでは有効化できません。 [運用受け入れの Issue #32](https://github.com/takurot/musasabi-schedule/issues/32)
