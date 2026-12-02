# ローカル実装証跡

## v0.1.0

対象は最初の13 Issue (#1–#12、#36)。`tests` の名前にある `TC-*` は正式仕様の番号、`MVP-*` はMVP固有の検証項目。テスト用の個人名・チーム・予定は架空で、Cloudflareアカウントは使わない。Node 24.13.1 / npm 11.8.0。macOS arm64。Vitestは単体とWorkersのD1をまとめ、PlaywrightはChromium 1 workerで順に実行する。Vitestは `src/**/*.{ts,tsx}` を母集団とし宣言ファイルを除外、E2E実行値はカバレッジに足していない。

| 順  | Issue / 検証対象                       | 観測された Red（exit 1）                                                                              | Green / Refactor の再検証                                                                                              |
| --- | -------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1   | #1 #11 / MVP-BOOT                      | `npm test -- tests/integration/bootstrap.test.ts`: 稼働する空のWorkerが `/api/health` に404           | HonoのヘルスAPI・D1で `SELECT 1`; `npm test` で共通成功エンベロープも再検証                                            |
| 2   | #2 / MVP-DB                            | `npm test -- tests/integration/database.test.ts`: 実D1に6業務テーブルがなく `[]`                      | DrizzleからSQL生成、6表を適用し越境FK・CHECK拒否と初期値を読戻し                                                       |
| 3   | #3 / TC-004–006                        | `npm test -- tests/integration/seed.test.ts`: 架空チーム件数が0                                       | 架空seed適用後30人と同日2予定、選択的対象生成、seed再実行後の保存値を読戻し                                            |
| 4   | #4–#7 / API・JST・楽観ロック           | `npm test -- tests/integration/api.test.ts`: no-storeなし、月間404、保存2件が404/404、Origin拒否が404 | 共通スキーマ、リポジトリと保存規則を分離。実D1で200/409、400/403/404/422、確定値と集計、UPDATE失敗、件数非比例を再検証 |
| 5   | #36 #8 #9 / TC-001/002/003/007/013/014 | `npm run test:e2e -- --grep 'light mobile'`: 稼働するReactに月間予定の見出しなし                      | Astryx UIでJST翌月、カレンダー→同日選択→回答、確認・取消・再読込を両テーマで検証                                       |
| 6   | #9 #10 / MVP-SAVE/FILTER               | `npm test -- tests/unit/answers.test.ts`: 空の保存境界はPATCH 0件、絞り込みの戻り値が `[]`            | 行ごとの直列処理・フィルターの独立化。最新version、キュー停止・明示回復・日本語ソート、応答喪失後の読戻しを再検証      |
| 7   | #11 #12 / MVP-CI/LOCAL/ACCESS          | #11は上記テストとCI設定、#12は運用文書のみ                                                            | GitHub CIはPR作成後に独立確認。Accessの手順は文書確認のみ。リモート設定・デプロイ・公開は行っていない                  |

追加回帰には両テーマの未丸めAA判定と不適合配色の故障入力、意図的な禁止マークアップ、オフライン、ブラウザだけの保存応答喪失（その前に実D1が200を返すことをテスト内確認）を含める。`astryx doctor` がパッケージ配布テーマ未導入を警告する場合がある。プロジェクト固有のテーマを `defineTheme` で作成し、`npm run theme:check` とビルドを別に実行する。

Astryxのテンプレート選定は `astryx build` のdashboard/settings、テーマは `astryx theme template`。出力CSS・JS・型をコミットし `theme:check` でドリフトを検出。自前フォントはInter Latin 400/600、Noto Sans JP 400/600（Unicode range別）、JetBrains Mono Latin 700のみを参照。Chromiumで出席の実描画色を比較し、Astryx既定のステータス用ユーティリティとの名前衝突を検出・解消した。Cargoワークスペース・Rust・KiCadコードは存在しないためRust/KiCadゲートは非該当。

## PR #37 の F2–F5 回帰

- F5: 直接URLの不正形式、13月、平年の2月29日、4月31日、空の日付に対し旧版は6件失敗。修正後は案内と復帰リンクを出し、API呼び出し・再試行はなし。うるう日と普通の日付は従来の月取得を維持する。
- F2/F4: 実D1でversionだけの欠落（400）、非出席に明示した非初期値（422）、削除済み予定への保存（404）と拒否後の回答・version不変を検証。旧月の応答を意図的に遅らせても表示は新月のまま。通信応答喪失後は、UIの出席・未回答集計と、読戻しversionが実D1で保存された値と一致することを明暗で確認する。
- F3/F4: `npm run build` の後に `npm run test:e2e` を実行。GitHub CIもこの順で、固定ビルドの `vite preview` とD1用の実行ごとに異なるローカル領域を使い、Chromiumは1 worker。ハッシュ付きモジュールの直接ロードと、同一画面でOS設定をライト→ダーク→ライトと切り替えた際の描画を検証する。
- AA: 実描画では、両テーマの本文/背景（予定見出し）、文字・accent/surface（ナビと日付リンク）、補足文字/背景（曜日）、主要ボタンの通常/hover、日付リンクの通常/hover/キーボードfocus、出欠3状態と警告/surface、中止・オフラインのdanger/danger-surfaceを計測。前景と祖先の背景色を合成した文字の比を丸めず4.5以上で検査し、Playwrightの注釈に組み合わせと値を記録する。テーマ定義の標準ペアと不適合色の負例もVitestで検証する。非テキストの境界色やフォーカス線は同じ数値閾値の対象ではない。

## v0.2.0 A0 — #13 追加スキーマ

[0001](../migrations/0001_team_auth.sql) は4表とインデックスのみを追加する。チームに管理用・一般用の共有ログインをそれぞれ最大1件、ログイン名を全体で一意にする。反復数は正の安全な整数に制約するが、Workersで実際に使用できる反復数・ハッシュ処理は #14 の検証対象。セッションはハッシュ識別子をキーにし、チームはログインから導出する。監査はチームとログインの組を複合外部キーで拘束し、自己申告の操作者名と変更前後は省略できる。チームの表示名設定は行なしを許し、行を作る場合の既定値は `full_name`（姓名）。この移行はログイン・設定の行を作成せず、権限や保存、表示挙動を変更しない。

固定 Node 24.13.1 / npm 11.8.0、Wrangler 4.169.0、macOS arm64。Workersとブラウザは直列に実行する。

```sh
npm ci
npm test -- tests/integration/auth-schema.test.ts tests/integration/auth-schema-upgrade.test.ts
npm test -- --project d1
npm run db:generate
```

- **Red:** 0001追加前、空のD1には旧6表のみ、既存データからの移行では `no such table: team_logins`。2件失敗（exit 1）。
- **Green:** 0001を追加し、旧APIの保存がもともと `updated_by_role='admin'`・`updated_by_name=NULL` を書くことを既存回帰に照合。空D1とpopulated 0000の2件が成功（exit 0）。移行前の値は再帰属せず、開発版の固定チームAPIは従来どおり保存する。
- **Refactor:** 移行フェーズの選択と適用をテストfixtureに集約。D1 6ファイル16件成功（exit 0）。旧6表の定義・全行、除外済み回答、楽観ロックの版、乗合・弁当の集計、旧APIの移行前後の読戻しと移行後の保存（古い版は409）を検証。`db:generate` の再実行で追加差分なし。

### Wrangler台帳の再現（ローカル専用）

上の Workers テストはSQLをD1へ適用するが、Wranglerの移行台帳は使わない。別に次の手順で、架空データ専用の異なる `--persist-to` を指定して検証する。`--remote` は使用しない。

1. ホスト指定の一時領域にディレクトリを新規作成する。populated側は検証用設定ファイルのコピーと `migrations/` を用意し、その `migrations/` には `0000_curly_gorgon.sql` だけを置く。本リポジトリの設定と同じローカルD1のbinding・database IDを使う。
2. `npx --no-install wrangler d1 migrations apply DB --local --persist-to "$populated" --config "$initial_config"` で0000だけを適用する。同じ `$populated` に `npx --no-install wrangler d1 execute DB --local --persist-to "$populated" --file scripts/seed.sql` を実行し、架空の回答1行を `present`・`required`・弁当2・version 4・`excluded_at` 設定済みにする。`execute ... --json --command` で旧6表全行（`ORDER BY rowid`）と `SELECT * FROM d1_migrations ORDER BY id` の `results` を保存する。
3. 本リポジトリの設定で `npx --no-install wrangler d1 migrations apply DB --local --persist-to "$populated"` を実行する（0001だけが適用対象）。別の空の `$fresh` にも同じコマンドを実行する（0000と0001が適用対象）。populated側では旧6表全行と台帳の0000レコードが前と一致し、両DBの台帳には両マイグレーションが1件ずつ存在することを確認する。
4. 両DBに手順3を再実行する。実測では両方で `No migrations to apply!`（exit 0）、台帳全行と業務行の読戻し差分はゼロだった。

8 GB環境で `npm run test:coverage` は9ファイル40件成功、行89.57%・分岐89.19%。カバレッジはアプリ全体の値であり、追加SQLの制約は上記D1テストの許可例・拒否例で検証した。

認証・監査の実行経路、公開Workers上の動作、リモートD1への適用はこの検証の対象外。

## v0.2.0 A — サーバー基盤

承認済み計画 `320b65f`、#13 統合済み `bbe651c5` が基点。`0000`・`0001` は変更せず、`0002_auth_failures` に厳密な共有失敗枠を追加。テストは架空データのみ。Node 24.13.1 / npm 11.8.0 / Wrangler 4.169.0。

| 範囲                     | Red                                                                                               | Green / Refactor の確認                                                                                                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #14/#21 セッションと防御 | 匿名イベントが200、ログインの不正Origin・`/api/me` が404。ログイン・制限・HTMLヘッダーも個別にRed | D1を正とするセッション、Cookie属性・ダイジェスト保存・30日境界・失効、未知名共通応答、2 Worker インスタンス間の5回ロック、パスワード変更と競合した旧資格情報の発行拒否。制限なし／不明なIPは許可しない。CSPはローカル本番ビルドのHTML応答でも確認。 |
| #16/#20 回答と監査       | 一般の期限時点で `editable=true`、保存に監査連携なし                                              | 同一判定の `editable` と確定バッチ、介在する中止・削除・除外・期限・機能フラグ・失効、全拒否時の回答と監査、管理成功、二者CAS、監査・回答書込例外でロールバック、UTF-8名の許可・拒否。                                                              |
| #15 管理再認証と変更     | 変更ルートなしで404                                                                               | 一般拒否、管理自身の認証、端末と対象ロールを越える専用ロック、別チームの独立、監査書込失敗のロールバック、一般資格情報の変更と管理自身の再発行、他端末の無効化。                                                                                    |

```sh
npm test -- --project d1
npm run test:coverage
npm run build
```

ローカル初期ログインは、マイグレーション済み・チームが存在するローカルD1の**絶対**永続ディレクトリを指定し、資格情報を表示しない入力元から stdin に渡す。

```sh
node scripts/create-team-login.mjs --local "$state" "$team_id" admin "$login_name"
```

上記コマンドは端末からの直接入力を拒否するため、組織で認められた非表示入力をパイプで接続する。平文を引数やファイルに置かない。既存ログインを上書きせず、リモートモードを受け付けない。架空DBで新規作成1件・重複拒否・非ローカル拒否を観測した。

画面ログインからのブラウザ Cookie 往復・画面回帰、実 `POST /api/events` / `DELETE /api/events/:id` による v0.2.0 TC-015 は次節に分離。CSV出力権限は v0.3.0 の #24 / TC-015-CSV。公開 Workers の PBKDF2 上限・CPU、IP の信頼境界、分散制限・Cloudflare本番HTMLは未確認。リモートD1適用・デプロイは未実施。

## v0.2.0 B — 管理・端末設定

| 範囲                                           | Red                                                                  | 検証の入口                                                                                                                                                                                                                     |
| ---------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| TC-023/036、SCR-001                            | `/login` にログイン見出しなし                                        | `tests/e2e/auth.spec.ts`: Chromium の実 `Set-Cookie`、属性と `/api/me` の往復、ログアウト後401。ローカル専用WorkerのIP注入と上限値は実環境の証拠ではない。                                                                     |
| v0.2.0 TC-015、TC-004/005/006/020/021、SCR-006 | 実POST/DELETE/PATCHが404                                             | `tests/integration/event-management.test.ts`: 一般403、予定/対象/回答/監査の前後同一と管理成功対照、対象確認の版競合、保存済み回答の復帰、監査失敗の原子ロールバック、日付・時刻変更の `reschedule` 監査。通知配送は行わない。 |
| TC-027/034、SCR-007                            | 選手API、明示追加と学年変更が404                                     | `tests/integration/member-management.test.ts`: 管理スコープ、CSVの訂正と無書込プレビュー、操作IDの再実行で二重登録なし、未来への明示追加、6年据え置き、表示名のプライバシー。`0003` ではnullableの4列のみ追加。                |
| TC-033、TC-026/037、SCR-010/012                | スクリーンと端末の選択 UI が存在しない                               | `tests/e2e/product.spec.ts` と `tests/unit/product-ui.test.tsx`: 管理再認証、別端末失効、複数の子の抽出、ストレージ例外とチーム分離、操作者名を監査で確認。                                                                    |
| TC-015-CSV                                     | v0.3.0 [#24](https://github.com/takurot/musasabi-schedule/issues/24) | v0.2.0 の対象外・未実行。CSV取込試験や仮の403で代用しない。                                                                                                                                                                    |

### #18・#19 の受け入れ追試（ローカルD1）

以下の4件は、製品コードを変えずに追加した初回の対象実行で全件成功した。既存テストと同じ可変fixtureを共有した関連実行では3件が失敗したため、追加テストを独立ファイルへ移し、ケースごとにD1の架空データを初期化した。未実装を示す Red ではなく、既存挙動の回帰証跡である。リモート環境やブラウザでの新規確認を意味しない。

- **#18 / TC-027・034:** [追加受け入れテスト](../tests/integration/member-event-acceptance.test.ts) で、回答済みの過去予定を用意し、在籍選手を実APIで卒団扱いにした直後と新入団選手を実APIで登録した直後に、対象予定のD1回答全行と集計APIの全応答をそれぞれ基準と照合する。
- **#19 / TC-005・006:** 同じ統合テスト で、全員・学年・グループ・個別の4指定を実 `POST /api/events` で登録する。卒団選手と別チームを除いた対象ID全件、出欠・乗合の未回答、弁当不要、初期版、API集計を読戻す。
- **#19 / TC-021 と弁当スナップショット:** 同日2件を実登録し、同じ対象選手の異なる回答を保存するたびに両予定のD1行を読み、互いに上書きされないことを確認する。MVPには弁当マスタの更新APIがないため、ローカルD1のマスタ名だけを更新し、変更前に実登録した予定の5メニューは不変、変更後に実登録した予定には新名称が保存されることを照合する。

管理の一括変更は、CSV最大80件・32,000文字、学年変更・未来への追加・予定編集の対象最大500件の範囲で、SQLと監査を単一のD1バッチにまとめる。予定登録・編集、選手操作の結果が不明なときは、同じログインで操作IDを照会し、元の書込を自動再送しない。

8 GB環境で `npm run test:coverage` は16ファイル86件（行89.32%、分岐81.84%）。Workers試験に続いて `npm run build`、`npm run test:e2e` を直列実行し、Chromium 1 workerで26件が成功。管理・端末設定・認証をモバイル相当/デスクトップ相当の明暗で実操作し、主要な見出し・既存UIの主要テキストの実描画コントラストを未丸めの比で確認した。実機・リモート環境の証拠ではない。

## OPS-22-CONFIG — 配信設定の非デプロイ検証

アプリの基点 `b5b4c32` と承認済み計画 `320b65f` の差分。Redでは [配信検証テスト](../tests/delivery.test.mjs) の3件がworkflow／検証モジュール不足で失敗。Greenで検証専用workflowと架空環境のみの入力境界を追加。Refactor後はCLI引数の拒否ケースも含めて検証した。固定 Node/npm、Wrangler 4.169.0で、両環境のビルド済み資材とバインディングを読み取り、両方の `--dry-run: exiting now` を確認した。

再現は [ローカル手順](deployment.md#ローカル検証ops-22-config) を参照。アプリの受入試験は別範囲であり、`OPS-22-LIVE`、GitHub上のworkflow実行、実リソース・デプロイ・承認ルールの適用はしていない。

## BASIC-CORE — 基本操作Aの通し確認

[Chromium受け入れテスト](../tests/e2e/product.spec.ts) の `BASIC-CORE` は、管理者が実UIで合成選手を新規登録し、その1人だけを対象に乗合と弁当を有効にした未来の予定を保存する。別ブラウザコンテキストの同じチームの一般利用者が出席・乗合必要・弁当種類2を順に保存する。毎回実PATCHの成功と画面の保存状態を確認し、再読込で3値を照合する。管理者は予定を新規に読み込み、出席1・欠席0・未回答0、乗合必要1、種類2が1個・弁当総数1を表示で確認する。モバイル相当とデスクトップ相当の明暗4通りで、日付別集計見出しの実描画コントラストも判定する。

初回の失敗はアクセシブル名や回答セクションの探索範囲など、テスト側のロケーターが原因だった。対象4件はロケーター修正後、製品無変更で通過した。全体実行では既存のパスワード変更ケースが後続のプロジェクトに変更済みの一般資格情報を残すため、同ケースの後処理で合成fixtureを復元する。BASIC-COREの登録・回答・集計はモックせず、テスト用のローカルD1を使用する。実機・リモート環境、期限境界、LINEコピー、子供フィルターの追加検証はこの段階では行わない。

```sh
npm run test:coverage
npm run build
npm run test:e2e -- tests/e2e/product.spec.ts --grep BASIC-CORE --workers=1
npm run test:e2e -- --workers=1
```

固定 Node 24.13.1 / npm 11.8.0 で直列実行し、Vitest 95件（行90.71%、分岐82.22%）、`BASIC-CORE` 単独4件、Chromium全体36件が成功した。

## 基本操作B — #23 回答期限と管理者訂正

[実D1の追加テスト](../tests/integration/answer-deadline.test.ts) は、明示期限・期限未設定で終了時刻あり・日付のみ（JST 23:59:59）の各境界について、直前1 msの一般利用者の保存成功と到達時の閲覧専用・拒否コードを比較する。中止時も、期限が未来のまま `EVENT_CLOSED` で拒否される。全ケースで拒否前後の回答全列と監査件数が不変であり、管理者の訂正と同一対象の操作者名付き監査を読み戻せることを確認する。[既存の監査試験](../tests/integration/answer-audit.test.ts) で強制監査失敗時の回答ロールバックと、競合時の単一成功も再検証する。

`BASIC-CORE` ではAの集計確認後に同じ予定の回答期限を実UIで過去のUTC日時へ変更し、JST表示と一般の回答UIが全項目閲覧専用になることを確認する。管理者は乗合を「不要」に訂正でき、管理集計と一般の再読込が一致する。既存製品で新規D1ケースと最初のブラウザ対象が通ったため、製品コード・権限判定は変更していない。実機・リモート・通知は対象外。

```sh
npm test -- --project d1 tests/integration/answer-deadline.test.ts tests/integration/answer-audit.test.ts tests/integration/event-management.test.ts
npm run test:coverage
npm run build
npm run test:e2e -- tests/e2e/product.spec.ts --grep BASIC-CORE --workers=1
npm run test:e2e -- --workers=1
```

Node 24.13.1 / npm 11.8.0 で直列実行し、関連D1 25件、Vitest全体99件（行90.71%、分岐82.22%）、BASIC-CORE 4件とChromium全体36件が成功した。

## 基本操作C — #25 LINE共有用テキスト

日付別集計で、既存の集計応答と予定情報から[仕様の形式](SPEC.md#76-line共有用テキスト生成)のテキストを作り、利用者が明示的にコピーする。閲覧権限を変えず、個人の回答行や選手名を出力しない。無効な乗合・弁当欄は省略し、数値や弁当総数の再計算はしない。オフライン、集計の更新中・取得失敗、保存中や結果未確認時はコピーできない。クリップボードへの書き込みに失敗した場合は成功を表示せず、同じテキストを読み取り専用欄から手動選択できる。

[整形の単体試験](../tests/unit/line-share.test.ts) は仕様例完全一致、JST日付繰越、任意項目、機能の全組合せと0件、弁当の順序と既存総数を検査する。`BASIC-CORE` は実ローカルD1の集計から生成したテキストを、Chromium内の合成クリップボード境界で確認する。コピー操作のキーボード利用と明暗コントラスト、合成拒否後の手動選択、管理訂正後の実集計応答を遅らせた間の無効化と再有効化も検証する。実OSのクリップボードやLINE利用、リモート環境・本番公開は対象外。

```sh
npm test -- --project unit tests/unit/line-share.test.ts
npm run test:coverage
npm run build
npm run test:e2e -- tests/e2e/product.spec.ts --grep BASIC-CORE --workers=1
npm run test:e2e -- --workers=1
```

Redは整形の7件の期待差分と初回Chromiumでのコピー操作未実装。Greenと再検証ではVitest全106件（行90.52%、分岐82.14%）、BASIC-CORE 4件、Chromium全体36件が成功した。

## 基本操作D — 自分の子供フィルター（#27の一部）

[ChromiumのBASIC-CORE](../tests/e2e/product.spec.ts) でA〜Cの予定を確認した後、既存の別の合成予定に移り、端末設定で選んだ2人だけの表示、学年との積、再読込、同一ブラウザでの別チームへの切替と元チームへの復帰を確認する。空選択でONは回答行0、選択を残してOFFは全30人に戻る。端末設定はチーム単位で、日付別画面に別の切替や保存先を追加していない。ON/OFF、学年との積、空選択の前後で、日付別の表示集計とLINE用テキストが完全に一致する。テキストはOSのクリップボードに書かず、合成拒否時の手動コピー欄から取得する。

[端末設定の単体試験](../tests/unit/product-ui.test.tsx) では、ストレージ書き込みが拒否されると永続値は作られず、現在ページのチーム別メモリ内の設定だけで表示を絞り込めることを確認する。書き込み失敗後の再読込への保持は保証しない。初回の対象試験は既存製品で成功し、製品・権限や保存規約の変更はない。操作履歴画面、監査一覧API、他フィルター拡張、物理端末やリモートの検証はこの段階の対象外。

## #27 — 管理者向け操作履歴（SCR-011）

[ローカルD1](../tests/integration/audit-list.test.ts) で既存 `{ entries }`、公開列、no-store、匿名401・一般403、検索と続きの認証チーム境界、回答の複合ID、JST日付境界、同時刻ログと途中追加、不正な条件とカーソル、監査ログが読み取りで変化しないことを確認する。[UI単体](../tests/unit/product-ui.test.tsx) は旧応答の破棄・取得失敗時の再試行、[Chromium](../tests/e2e/product.spec.ts) は実ローカル設定変更から履歴を作り、絞り込み・空結果・前後ページ・リセット・キーボードと明暗コントラスト・一般直URL拒否を確認する。`BASIC-CORE` のATT-008とLINE共有も維持する。リモートや実データでは実行しない。

対象種別の絞り込みで、#46 の月間CSVレポートと #47 の運転手操作を対象IDと組み合わせて検索できることを確認する。TC-026 は架空の兄弟2名を設定し、30名の回答一覧で両名が先頭に出ること、再読込後も並び順を保持すること、絞り込みを有効にすると両名だけが表示されることを確認する。

```sh
npm test -- --project d1 tests/integration/audit-list.test.ts tests/integration/answer-audit.test.ts tests/integration/member-management.test.ts
npm test -- --project unit tests/unit/product-ui.test.tsx
npm run test:coverage
npm run build
npm run test:e2e -- tests/e2e/product.spec.ts --grep 'SCR-011|BASIC-CORE|TC-026' --workers=1
npm run test:e2e -- --workers=1
```
