# musasabi スキルマップ

依頼内容から、最初に読むスキルと組み合わせる手順を選ぶための一覧です。

## 呼び出し方

1. 依頼でスキルが指定されていれば、その名前を使います。指定がなければ、下の表から作業の目的と発生している症状に合うスキルを選びます。
2. Codexで一覧に出ているスキルは、チャットで `$musasabi-d1-roster-capacity` のようにスキル名を指定できます。エージェントが作業中に選ぶ場合は、スキルの `SKILL.md` を開き、作業に適用する範囲を伝えます。
3. ローカルスキル本体は `.agents/skills/<スキル名>/SKILL.md` に置きます。表の10件はローカルで管理しており、新規クローンだけでは入手できません。利用中の環境でファイルを確認し、見つからない場合は表の対応文書から作業手順を確認します。

## 作業別のスキル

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

## 組み合わせ方

- **予定詳細のUI変更**は、利用可能なら `astryx` で既存コンポーネントとデザイントークンを確認します。回答行の表示を変える場合は `musasabi-answer-row-layout-verification`、役割ごとの見え方を確認する場合は `musasabi-playwright-role-isolation` を組み合わせます。
- **CI失敗**の一般的な調査には、利用可能なら `everything-claude-code:gh-fix-ci` を使います。依存更新が原因なら `musasabi-coupled-dependency-ci` でバージョンとlockfileを確認します。親PRのスカッシュマージ後に子PRが競合した場合は、取り込み前後のGitツリーを `musasabi-stacked-pr-conflict-recovery` で比較します。
- **D1移行を伴う本番配信**は `musasabi-d1-migration-cutover` で既存データの保全・移行・復旧を確認し、`musasabi-verified-cloudflare-release` でCI成果物と配信版を照合します。選手管理APIの在籍上限は `musasabi-d1-roster-capacity` の対象です。

作業範囲と承認条件には [リポジトリの作業ルール](../AGENTS.md) と [配信・移行手順](deployment.md) を適用します。移行や本番配信のスキルを選んだ場合も、手順に定められた承認を確認してください。
