# 実装ルール

Claude Code / Codex は、以下の6ステージで作業する。
`AGENTS.md` と `CLAUDE.md` は同じ内容を保ち、変更時は両方を更新する。
通常の実装依頼はPR作成とレビュー・改善まで進める。ユーザーが作業範囲を限定した場合は、その指定を優先する。

## 作業の共通ルール

- `git status` で既存差分を確認し、他の作業を保持する。1タスクにつき1ブランチ・1 worktree を基本とする。
- 通常の新規作業は、このforkの最新 `main` を基点にする。remote名だけで対象を判断せず、接続先を確認する。
- Scheduler管理のworktreeでは、用意されたブランチで作業し、main同期やブランチ切り替えを行わない。
- 既存の固定ツールチェーンとlockfileを使い、無関係な依存更新を混ぜない。
- 一時的な作業スペースは ホストが指定した、十分な容量のある一時作業領域を使うこと。

## 1. 仕様プランニング

- Issue・依頼、README、関連仕様、実装、テストを読み、要件と矛盾を確認する。矛盾は推測で解消しない。
- 変更範囲・対象外・依存関係・設計・受け入れ条件・テスト方針を、既存の仕様文書または作業計画にまとめる。
- 複雑な計画は planner、設計判断は architect のサブエージェントを活用し、実装を小さな手順に分ける。

## 2. サブエージェントによる仕様レビュー

- 仕様の作成者とは別のサブエージェントに、要件の漏れ・設計の妥当性・安全性・テスト可能性をレビューさせる。
- 妥当な指摘を仕様へ反映し、再レビューする。不採用の指摘には根拠を残す。
- 妥当な未解決指摘がなくなってから、TDD実装へ進む。

## 3. TDD実装（Red → Green → Refactor）

- tdd-guide と進め、受け入れ条件を示すテストを先に書き、意図した理由で失敗することを確認する（Red）。
- テストを通す最小限の実装を行う（Green）。責務・重複・命名を整理し、再度テストを通す（Refactor）。
- unit・integration・E2Eの該当層で正常系と重要な異常系を検証し、外部依存はfake・fixtureで隔離する。
- 入力は境界で検証し、更新は新しい値として組み立てる。秘密情報をコード・ログ・fixtureへ残さない。
- KiCadの対象とlive / 保存済みデータを区別する。書き込み前に検証し、書き込み後はreadbackで結果を確認する。
- 部分成功・書き込み後の不確実な状態・検証不能を成功扱いせず、復旧に必要な情報を残す。
- 挙動変更と同時に関連文書を更新する。文書のみの変更では実行時テストを増やさず、内容・リンク・差分を確認する。

## 4. 検証・品質ゲート

- まず対象テストを実行し、コード変更のPR前には以下のRust品質ゲートと変更領域に対応するCIチェックを実行する。

```sh
cargo fmt --all -- --check
cargo test --workspace --locked --lib --tests
cargo test --workspace --locked --doc
cargo clippy --workspace --locked --all-targets -- -D warnings
```

- line・branch coverageは80%以上を維持する。計測結果を記録し、未計測を達成済みと表現しない。
- 依存変更ではlockfileの差分と脆弱性を確認する。KiCad実機・viewer・plugin・packagingの検証は変更範囲に応じて追加する。
- 失敗は修正して再検証する。実行できない検証は理由と未確認範囲を記録し、skipや環境制約による失敗をPASSと報告しない。

## 5. コミット・push・PR作成

- `git diff --check` と差分レビューを行い、秘密情報や無関係な変更がないことを確認する。
- 対象ファイルだけをstageし、`<type>: <description>` 形式でコミットする。
- 接続先・作業ブランチ・送信する差分を確認してpushする。mainへの直接pushやforce pushは行わない。
- 必要な検証が成功してからPRを作成する。環境依存の未検証事項が残る場合はdraftとし、完了扱いしない。
- PRには対応Issue、変更内容と理由、受け入れ条件の充足、検証結果、互換性・安全性への影響、未検証事項を記載する。

## 6. サブエージェントによるPRレビュー・改善ループ

- 実装者とは別の code-reviewer サブエージェントに、最新PR headの差分・仕様・受け入れ条件・検証結果をレビューさせる。
- セキュリティに関わる変更は security-reviewer にも依頼する。サブエージェントのレビューはGitHub上の承認や必須CIの代わりにしない。
- 指摘を仕様・再現手順・テストで確かめ、妥当な指摘を修正する。不採用の指摘には根拠を残す。
- 修正 → 必要なテスト・品質ゲートの再実行 → コミット・push → 最新headの再レビューを繰り返す。仕様が変わる場合はステージ1・2へ戻る。
- 妥当な未解決指摘がなく、最新headで必要な品質ゲートと必須CIが成功したら、レビュー待ちの成果としてPRと検証結果を報告する。
- merge・release・deployはこのフローに含めず、別途明示された場合だけ行う。PR作成とmerge完了を区別する。

## musasabi 開発

- `.node-version` の Node と `packageManager` の npm で `npm ci`。開発・DB・検証は README のコマンドを使用する。
- テストはローカルの架空データだけを使い、Workers とブラウザのテスト工程は直列化する。

<!-- ASTRYX:START -->
Astryx v0.7.17 · 174 components
CLI: run every command as `npx astryx <cmd>` (shown below as `astryx ...`).

SETUP (once, in app entry e.g. main.tsx) — without these, components render unstyled:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — start every page from a template, never from scratch:
1. `astryx build "<idea>"` — names the template to scaffold from and the parts it lacks.
2. `astryx template <name> <path>` — scaffold it; keep its frame, gap and padding; replace the content.
3. `astryx component <Name>` to read props before using one; `astryx template <Block>` prints a block example to read for a part it lacks. Astryx names differ from other libraries: buttons, badges, tokens and tabs take their text in `label` (Text, Heading and Link take children), booleans start with `is` or `has` (`isOpen`, `isDisabled`), and every input takes `value` and `onChange`.
Changing an existing page? Keep it: skip step 2 and add components inside its sections; read a block example when it helps.
Before you deliver a build, run `astryx doctor --built <dir>`; don't deliver it if it fails.

RULES:
- No <div> — components handle all layout and spacing.
- Read `astryx docs layout` before changing a template's frame.
- Dense data = rows (Table, List/Item), not Card-wrapped lists. Badge = counts only.
- Style with component props first, then Tailwind utilities backed by tokens. No raw hex/px.
- THEMES: palettes and custom colors go through the theme, never :root overrides; so does a denser or roomier app (`editor set <name> spacing tight`), never gap and padding changes page by page. A change to one kind of part (the sidebar, its selected item, the gaps in a form) is a theme change too, not props on one page: `editor how "<ask>"` names the `set … --on <part>` line. No app yet: `astryx experimental theme preview app <dir>` makes a starter app that shows the theme. To make or change a theme (colors, fonts, corners, spacing, a look from a picture), prefer the experimental theme editor over hand-written theme files: `astryx experimental theme editor new <name> --like neutral`, then `editor set <name> <thing> <value>` or `editor how "<what you want>"`; wire it with `astryx theme add <name>`; after each change look at it with `astryx experimental theme editor show <name> --png` (takes pictures of real components) and open the PNGs it writes; a theme change is not done until you have looked at the pictures. In code, extend an imported theme to customize it; `theme eject <slug>` only forks source. See `astryx docs theme`.
- SELF-CHECK: re-read the file; replace any style={{…}}, raw <div>/<span>, imported .css/@apply, or hardcoded/arbitrary value (bg-[#fff], p-[13px]) with the component or a token-backed utility.

`astryx help` lists every command. Key ones beyond the workflow:
  search "<query>"   find any component / hook / doc / template
  discover <words>   integrations you could add
  docs <topic>       getting-started, principles, tokens, theme … (`astryx docs` lists all)
  docs cli           commands and API reference
  docs authoring     build an integration package, and every field it holds
  upgrade --from <old version> --apply   run after a dependency bump
To remove this block, run `astryx init --remove-agents`, which removes it from the agent files at the project root and in the folder you run it in; from any other file it leaves, delete everything from ASTRYX:START to ASTRYX:END.
<!-- ASTRYX:END -->
