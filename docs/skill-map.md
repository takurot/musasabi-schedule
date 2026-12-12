# musasabi スキルマップ

依頼内容から、最初に読むスキルと組み合わせる手順を選ぶための一覧です。

## 呼び出し方

1. 依頼でスキルが指定されていれば、その名前を使います。指定がなければ、下の表から作業の目的と発生している症状に合うスキルを選びます。musasabi固有のデータや手順はローカルスキルを起点にし、一般的な作業手順はグローバルスキルを組み合わせます。
2. Codexで一覧に出ているスキルは、チャットで `$musasabi-d1-roster-capacity` のようにスキル名を指定できます。エージェントが作業中に選ぶ場合は、スキルの `SKILL.md` を開き、作業に適用する範囲を伝えます。
3. ローカルスキル本体は `.agents/skills/<スキル名>/SKILL.md` に置きます。表の10件はローカルで管理しており、新規クローンだけでは入手できません。利用中の環境でファイルを確認し、見つからない場合は表の対応文書から作業手順を確認します。

## プロジェクトローカルのスキル

| 作業・症状                                                       | 最初に読むスキル                          | 対応文書                          |
| ---------------------------------------------------------------- | ----------------------------------------- | --------------------------------- |
| GitHub Issueをバージョン計画に割り当てる                         | `musasabi-milestone-roadmap`              | [仕様とロードマップ](SPEC.md)     |
| Dependabotの依存不一致、生成テーマの差分、lockfile競合を直す     | `musasabi-coupled-dependency-ci`          | [開発と検証の手順](../README.md)  |
| 親PRのスカッシュマージ後に、子PRの競合を直す                     | `musasabi-stacked-pr-conflict-recovery`   | [作業とPRのルール](../AGENTS.md)  |
| 予定回答の空欄に新しい既定値を導入する                           | `musasabi-answer-default-compatibility`   | [回答と集計の仕様](SPEC.md)       |
| 出欠・乗合・お弁当の行の並び、折り返し、色を変更する             | `musasabi-answer-row-layout-verification` | [画面設計](DESIGN.md)             |
| お弁当写真を選んでも表示されない、または保存結果が分からない     | `musasabi-bounded-image-upload-readback`  | [写真の仕様](SPEC.md)             |
| 同じ予定に対する管理者の更新と一般ユーザーの閲覧をE2Eで確認する  | `musasabi-playwright-role-isolation`      | [検証手順と証跡](verification.md) |
| 選手登録、CSV取込、再有効化の在籍上限と監査記録を変更する        | `musasabi-d1-roster-capacity`             | [選手管理の仕様](SPEC.md)         |
| D1の追加マイグレーションを伴う本番切り替えを行う                 | `musasabi-d1-migration-cutover`           | [配信・移行手順](deployment.md)   |
| レビュー済みの `main` をCloudflare本番に配信し、公開版を照合する | `musasabi-verified-cloudflare-release`    | [配信・移行手順](deployment.md)   |

## グローバルのスキル

ユーザー領域の `~/.codex/skills/`・`~/.agents/skills/` や導入済みプラグインから提供される、musasabiにも関係するスキルです。利用中のCodexで登録名と利用可否を確認し、表の名前の前に `$` を付けて指定します。たとえば `$everything-claude-code:gh-fix-ci` でCI調査を依頼できます。未導入の環境では、表で案内する対応文書を参照します。

| 作業・症状                                        | グローバルスキル                                                   | musasabiでの使い方・参照先                                                                                              |
| ------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| 起票済みIssueが現行仕様に合うか調べる             | `everything-claude-code:issue-triage-contract-validation`          | 起票内容をコード、テスト、[現行仕様](SPEC.md) と照合する                                                                |
| 依存する複数Issueを別PRで進める                   | `everything-claude-code:dependency-ordered-worktree-delivery`      | レビューできる差分に分け、依存順とworktreeを管理する。[作業ルール](../AGENTS.md)                                        |
| 機能追加や不具合修正をテストで始める              | `everything-claude-code:tdd-workflow`                              | 失敗する期待動作を再現し、修正後に対象テストを通す。[検証手順](../README.md)                                            |
| 実装やPRの差分をレビューする                      | `everything-claude-code:code-review`                               | 仕様、回帰、未検証項目を確認する。[PRレビューのルール](../AGENTS.md)                                                    |
| 認証、チーム境界、API、秘密情報を扱う差分を調べる | `codex-security:security-diff-scan`                                | 変更差分を対象にし、チーム分離や認証の悪化を確認する。[セッション検証](session-privacy-verification.md)                 |
| UI、テーマ、コンポーネントを変更する              | `astryx`                                                           | プロジェクトの固定版のコンポーネントとトークンを確認する。[画面設計](DESIGN.md)                                         |
| 実ブラウザで再現、DOM取得、画面撮影を行う         | `everything-claude-code:playwright`                                | 手動再現や画面調査に使う。リポジトリのE2Eスイートは [既存の検証コマンド](../README.md) で実行する                       |
| GitHub Actionsの失敗ログを調べる                  | `everything-claude-code:gh-fix-ci`                                 | 失敗したステップと原因を絞る。連動する依存の修復には `musasabi-coupled-dependency-ci` を使う。[検証手順](../README.md)  |
| CIの部分再実行や複数回の結果を照合する            | `everything-claude-code:github-actions-attempt-aware-verification` | 対象コミットと試行番号、必須ジョブ・ステップの実行結果を確認する。[品質ゲート](../AGENTS.md)                            |
| 自動生成PRにCIチェックが作られない                | `everything-claude-code:bot-generated-pr-ci-gap-validation`        | チェックが起動しない理由を調べ、必要な検証の証拠を確認する。[作業ルール](../AGENTS.md)                                  |
| Workflow、Dependabot、配信設定を変更する          | `everything-claude-code:config-as-code-tdd-validation`             | 構文と設定の意図を確認し、実際のジョブで有効性を検証する。[配信手順](deployment.md)                                     |
| 依存ライブラリの脆弱性アラートを調査する          | `codex-security:resolve-dependency-alert`                          | 直接依存か推移依存かを特定し、修正版とlockfileを確認する。[依存の検証手順](../README.md)                                |
| マージ済みPRのworktreeとブランチを整理する        | `everything-claude-code:squash-merge-worktree-cleanup`             | GitHubのマージ状態と残すべき作業を確認する。整理対象のworktreeに限る。[作業ルール](../AGENTS.md)                        |
| コードに合わせて仕様や開発ガイドを更新する        | `everything-claude-code:doc-updater`                               | 現行のコードと設定を確認し、[仕様](SPEC.md) や [開発ガイド](../README.md) の該当箇所を更新する                          |
| 作業の知見を再利用できるスキルにまとめる          | `everything-claude-code:learn`                                     | 保存前に内容と保存先を確認する。musasabi固有の知見は `.agents/skills/` を保存先の候補にする。[作業ルール](../AGENTS.md) |

## 組み合わせ方

- **予定詳細のUI変更**は、利用可能なら `astryx` で既存コンポーネントとデザイントークンを確認します。回答行の表示を変える場合は `musasabi-answer-row-layout-verification`、役割ごとの見え方を確認する場合は `musasabi-playwright-role-isolation` を組み合わせます。
- **CI失敗**の一般的な調査には、利用可能なら `everything-claude-code:gh-fix-ci` を使います。依存更新が原因なら `musasabi-coupled-dependency-ci` でバージョンとlockfileを確認します。親PRのスカッシュマージ後に子PRが競合した場合は、取り込み前後のGitツリーを `musasabi-stacked-pr-conflict-recovery` で比較します。
- **D1移行を伴う本番配信**は `musasabi-d1-migration-cutover` で既存データの保全・移行・復旧を確認し、`musasabi-verified-cloudflare-release` でCI成果物と配信版を照合します。選手管理APIの在籍上限は `musasabi-d1-roster-capacity` の対象です。

作業範囲と承認条件には [リポジトリの作業ルール](../AGENTS.md) と [配信・移行手順](deployment.md) を適用します。CIが起動しないPRも、リポジトリが定める検証とマージの承認条件を確認します。移行や本番配信では、配信手順に定められた承認を確認します。
