# musasabi

学童野球・少年野球チーム向けの、スケジュール・出欠・車の乗合・弁当注文を一元管理するWebアプリ（SaaS）。

- サービス名: **musasabi**
- リポジトリ名: `musasabi-schedule`
- 基盤: Cloudflare Workers / D1 / Hono / React / Vite / Drizzle ORM / Astryx

仕様は [docs/SPEC.md](docs/SPEC.md)、デザインは [docs/DESIGN.md](docs/DESIGN.md) を参照してください。開発タスクは GitHub Issues / Milestones で管理します。

## ステータス

v0.1.0 は架空チーム向けのローカル検証版です。月間予定、イベント別の回答（出欠・乗合・弁当）と日付別集計を提供します。認証・公開・管理用CRUD・月間集計は含みません。フィルターとソートは先行実装です。

## ローカル開発

[.node-version](.node-version) と [package.json](package.json) の Node/npm を使います。

```sh
npm ci
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

`http://127.0.0.1:5173` を開きます。`/api/health` は同じオリジンです。架空の予定は **2026年12月** を選んで確認します。チームIDはサーバーの `TEAM_ID` バインディングに固定されており、ユーザー入力で切り替えられません。今後認証を追加する際はこの暫定コンテキストを置き換えます。検証版では期限超過・中止・終了は表示だけで、回答編集を禁止しません。

検証は直列に実行します。`npm run format:check`、`npm run lint`、`npm run policy:check`、`npm run typecheck`、`npm run test:coverage`、`npm run build`、`npm run test:e2e`（事前に `npx --no-install playwright install chromium`）、`npx --no-install astryx doctor`、`git diff --check`。テーマ編集後は `npm run theme:build` と `npm run theme:check`。Cargoワークスペース・Rustソース・KiCad実装がないため、それらの検証は該当しません。

DB再現・分離とアクセス制限付き検証の方針は [検証環境の手順](docs/deployment.md)、TDDとTCの対応は [実装証跡](docs/verification.md) を参照してください。

## 注意

公開リポジトリです。実データ・秘密情報・本番のリソースIDをコミットしないでください（SPEC 13.4）。
