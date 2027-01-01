# musasabi

学童野球・少年野球チーム向けの、スケジュール・出欠・車の乗合・弁当注文を一元管理するWebアプリ（SaaS）。

- サービス名: **musasabi**
- リポジトリ名: `musasabi-schedule`
- 基盤: Cloudflare Workers / D1 / Hono / React / Vite / Drizzle ORM / Astryx

仕様は [docs/SPEC.md](docs/SPEC.md)、デザインは [docs/DESIGN.md](docs/DESIGN.md) を参照してください。開発タスクは GitHub Issues / Milestones で管理します。

## ステータス

開発版では、月間予定、回答、日付別集計、チーム共有ログイン、予定・選手管理、端末設定、操作履歴を利用できます。ヘッダーの「メニュー」から「月間集計」を開き、選択した月の選手別出席率を確認できます。管理者は月間集計から「月間出欠CSV」と「月間集計CSV」を保存できます。ここでの検証は架空チームを使ったローカル検証です。

## ローカル開発

[.node-version](.node-version) と [package.json](package.json) の Node/npm を使います。

```sh
npm ci
npm run build
npx --no-install playwright install chromium
npm run test:e2e
```

Playwrightはビルド済み画面をループバックで起動し、実行ごとに隔離したローカルD1へ架空チーム・ログインを作成します。テスト用Workerの停止時に、その実行専用の一時D1を削除します。2026年12月の架空予定を使い、チームはCookieのセッションから決まります。一般ログインの回答は期限・中止・終了でロックされます。公開用Workerは信頼されたIPを取得できないと保護APIを拒否します。独立したE2E用WorkerのローカルIP注入を公開設定に持ち込まないでください。

検証は直列に実行します。`npm run format:check`、`npm run lint`、`npm run policy:check`、`npm run typecheck`、`npm run test:coverage`、`npm run build`、`npm run test:e2e`（事前に `npx --no-install playwright install chromium`）、`npx --no-install astryx doctor`、`git diff --check`。テーマ編集後は `npm run theme:build` と `npm run theme:check`。Cargoワークスペース・Rustソース・KiCad実装がないため、それらの検証は該当しません。

`npm run lint` は TypeScript と JavaScript を検査します。画面の JSX には React Hooks とアクセシビリティのルールを適用します。`npm run typecheck` はブラウザー、Cloudflare Workers、Service Worker、Node.js、ユニットテスト、D1 テスト、Playwright を個別の設定で検査します。Node.js の JavaScript は JSDoc と推論で型を検査し、既存の未注釈パラメーターには暗黙の `any` を許容します。

`npm run typecheck` は `@typescript/native` に割り当てた TypeScript 7 の `tsc` を使います。`typescript` は TypeScript 6 の互換パッケージを指し、typescript-eslint などが使うコンパイラ API を提供します。

DB再現・分離とアクセス制限付き検証の方針は [検証環境の手順](docs/deployment.md)、TDDとTCの対応は [実装証跡](docs/verification.md) を参照してください。

PR と `main` への push で CI が実行されます。`npm run test:scripts` で Node のスクリプトテストを検出し、`npm run db:check` で Drizzle のスキーマとマイグレーション履歴を検証します。SQL をインメモリ SQLite に適用し、テーブル・列・外部キー・インデックスをスキーマ定義と照合します。ビルド後は staging と production の Worker 配信設定・バックアップ設定をローカル dry-run で検証します。CIでは `npm audit --omit=dev --audit-level=high` も実行します。npm依存関係とGitHub Actionsの更新は週次のDependabot PRで確認します。CIのActionsはコミットSHAで固定し、同じPRに新しいpushがあると実行中の旧CIをキャンセルします。開発依存関係を含めて調べる場合は `npm audit` を使います。

## 注意

公開リポジトリです。実データ・秘密情報・本番のリソースIDをコミットしないでください（SPEC 13.4）。
