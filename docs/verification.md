# v0.1.0 ローカル実装証跡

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
