# 架空データ用の検証環境

この文書は将来の手順であり、本PRでリモートのリソース作成・デプロイは行いません。実データ、資格情報、本番IDは使わないでください。

## ローカルのみ (MVP-LOCAL / MVP-RECOVERY)

[README](../README.md) の `npm ci`、`npm run db:migrate:local`、`npm run db:seed:local`、`npm run dev` の順に実行します。Wrangler と Vite の標準ローカル永続領域は `.wrangler/state` です。`/api/health` は Worker の稼働確認であり、データの確認には `/api/events?month=2026-12` の件数と、同月の 12/6 にある練習試合・午後練習を開いて回答と集計も確認します。seed は固定の架空データのみ。同じseedを再度実行しても保存値を上書きしません。実データの取り込みには使わないでください。

失敗時はコマンド、対象ローカル状態ディレクトリ、時刻、退出値、readback結果を記録し、既存DBを削除せず保持します。別の空のローカル領域（例 `.wrangler/recovery-demo`）に `npm run db:migrate:local -- --persist-to .wrangler/recovery-demo`、`npm run db:seed:local -- --persist-to .wrangler/recovery-demo`、`MUSASABI_LOCAL_STATE=.wrangler/recovery-demo npm run dev` を順に実行して確認します。この手順は架空の初期状態を再現するもので、元の回答を復元する手順ではありません。データ移行・Time Travel・RPO/RTOは対象外です。

保存中に接続が切れた場合は、サーバーで保存済みの可能性があるため、復帰後「最新値を再取得」で回答・集計を確認し、変更が必要なら明示的に操作し直します。画面の自動保存タイムアウトは8秒。同じ行の保留入力は結果不明・競合・拒否時に自動再送しません。

## アクセス制限付き検証環境 (MVP-ACCESS、手順のみ)

1. 検証専用のホスト名を決め、先に Cloudflare Zero Trust / Access の Self-hosted application をそのホスト全体に設定します。許可するテスターのみを登録し、Bypass ルールを使わないでください。SPAのルート、静的ファイル、直接ロードするイベント経路、`/api` と `/api/*` はすべて保護の対象です。別ホストから同じWorker/静的資材に到達できない構成にします。
2. 検証用設定は追跡対象外の `wrangler.verify.jsonc` を生成して使います。信頼済み環境から検証用D1の名前とID、固定の架空チームIDを読み、JSONを生成します。Wranglerの設定ファイル内で環境変数が暗黙に展開されるとは想定しません。設定を指定する操作では常に明示の `--config wrangler.verify.jsonc` を使い、ローカル用プレースホルダーを誤用しないでください。
3. 生成した設定を公開前に人が確認します。`workers_dev: false` と `preview_urls: false` を維持し、検証用の保護済みホスト以外のルートを作成しません。Viteのビルド後、同じ検証専用設定、Workerエントリとビルド済み静的資材、D1バインディング、`/api` Worker優先設定を確認します。デプロイは別途許可を得た担当者のみが行います。
4. テスターにURLを知らせる前に、未認証ブラウザの `/`、API、静的資材、イベントの直接ロードが Access により拒否されること、許可されたテスターは同経路を読み込めること、その他のホスト（`workers.dev`、preview、別ドメイン）ではアクセスできないことを確認します。ルート未作成による404だけを「Accessで保護できた」証拠にしません。Accessはサイト境界であり、アプリのチーム内認証・権限を提供しません。
