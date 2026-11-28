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

画面ログインからのブラウザ Cookie 往復・画面回帰、実 `POST /api/events` / `DELETE /api/events/:id` による v0.2.0 TC-015 は製品スライスで検証。CSV出力権限は v0.3.0 の #24 / TC-015-CSV。公開 Workers の PBKDF2 上限・CPU、IP の信頼境界、分散制限・Cloudflare本番HTMLは未確認。リモートD1適用・デプロイは未実施。
