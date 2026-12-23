<p align="center">
  <img src="../assets/logo.png" alt="AIPilot logo" width="180">
</p>

<h1 align="center">AIPilot</h1>

<p align="center">
  コーディングエージェントのためのドキュメント駆動・ステージゲート型プロダクト開発ワークフロー。
</p>

<p align="center">
  <img alt="Release 2.13.0" src="https://img.shields.io/badge/release-2.13.0-12B5EA">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-0B1537">
  <img alt="Claude Code、Codex、Pi" src="https://img.shields.io/badge/agents-Claude%20Code%20%7C%20Codex%20%7C%20Pi-F7B32B">
</p>

<p align="center">
  <a href="../README.md">English</a> | <a href="README_zh-CN.md">中文</a> | 日本語 | <a href="README_es-ES.md">Español</a>
</p>

AIPilot は、AI コーディングエージェント向けの専門的なワークフロースキル群であり、日常のソフトウェア開発を自動化および構造化します。要件の定義、設計上の決定、実行可能な計画の作成、コードの実装、結果のレビュー、承認された更新のプロジェクトドキュメントへのマージといったプロダクト開発を、検査可能なステージゲートプロセスに変換します。単一のエントリポイントから開始すると、AIPilot はプロジェクトの状態を自動的に検査し、適切なスキルに作業をルーティングします。

[ezreview](https://github.com/JililiDD/ezreview) と連携することで、AIPilot は Markdown ドキュメントをブラウザレビュー用の対話型 HTML ページとしてレンダリングします。ブラウザ上で特定の見出し、段落、インターフェース要素に直接注釈を追加できます。AIPilot はフィードバックを Markdown ソースに適用し、HTML プレビューを更新して、承認または現在の版の却下までレビューサイクルを維持します。却下後は元の Markdown を保持して停止し、次の指示を尋ねます。

## AIPilot のインストール

### Claude Code

```bash
claude plugin marketplace add JililiDD/aipilot
claude plugin install aipilot@aipilot
```

### Codex

```bash
codex plugin marketplace add JililiDD/aipilot
codex plugin add aipilot@aipilot
```

### Pi（1.10 以降）

```bash
pi install git:github.com/JililiDD/aipilot@v2.13.0
```

インストール後、Pi を再起動するか `/reload` を実行してください。

## エージェントとモデルの選択（任意）

Claude Code では `/aipilot-config`、Codex では `$aipilot-config` を入力します。Claude Code のルーティングモジュールが有効なら、フォームはモデルを介さずにすぐ開きます。現在の端末でプロジェクトのパスを確認し、プロジェクト用または全体用の設定を選びます。モデルの候補はログイン済みの CLI から取得します。最後のページでは、対象の範囲で維持または新たに選んだ各モデルの思考レベルを、保存済みのレベルから変更できます。最後に確定するまで保存されません。

- `manual`：Claude Code の `/model` など、ホストの機能でモデルを手動で切り替えます。AIPilot は自動で切り替えず、保存済みの設定も削除しません。
- `simple`：現在のホストまたは指定したメインエージェントを使用します。ステージ別の設定は削除しません。
- `advanced`：ステージ別の設定を有効にします。指定のないステージはメイン設定を引き継ぎます。
- `status`：有効な設定を表示します。例：`$aipilot-config status`。

フォームとルーターには Node.js 18 以上が必要です。サポート中の LTS 版を推奨します。ホストが同梱の MCP サーバーを標準入出力で起動します。ブラウザーや待ち受けポートは不要です。起動の依頼と結果の表示にはモデルの利用枠を消費する場合があります。2 回目以降は前回取得したモデル一覧をすぐに表示し、裏で更新します。保存時は更新後の一覧で新しい選択を確認します。プロジェクト設定は全体設定より優先され、どちらも `~/.aipilot/` に保存されます。

Claude Code のルーティングモジュールが有効なら、ステージ宣言後の次のリクエストから同じセッション内でモデルを切り替えます。思考レベルは元のままの場合があります。実験機能（既定ではオフ）として、`$aipilot-config` で **Codex TUI model switch** をオンにすると、Codex のターミナル UI では `stage` ツールが同じスレッド内でモデルを切り替えます。現在のターンは `AIPilot →` の行で終わり、AIPilot がステージのモデルで次のターンを 1 回開始して、以降の既定モデルを元に戻します。中断、別メッセージの送信や予約、設定変更があれば切り替えを取り消し、再試行しません。これは Codex の実験的な共有 App Server インターフェースを使います。それ以外の対話型 Codex は、モデルと明示した思考レベルの一致を確認できれば現在のスレッドを使います。それ以外は同じプロバイダーでスレッド ID があれば分岐し、親には報告とファイル変更だけが戻ります。別のプロバイダーには必要な作業内容と文書だけを渡します。レビューと裁定は常に独立したコンテキストで行います。`codex-session` は外部コントローラー専用の実験的な機能です。

Claude Code と Codex の `judge` は、設定したモデルと思考レベルを指定し、最大 30 分待ちます。ホストは結果を実装担当に返します。レビューのたびに確認を求めず、修正、検証、再レビューを繰り返します。ホストの権限設定と、より短いタイムアウトは引き続き有効です。モデルが未設定の場合は、ホストの独立したエージェントが審査します。

## 単一エントリポイントの使用

スキルを手動で選択する必要はありません。`workflow-orchestrator` は現在のプロジェクト状態を読み取り、中断された記録を回復し、各ステージに必要なスキルに作業を自動的にルーティングします。

スラッシュコマンドまたは自然言語プロンプトを使用して作業を開始または再開します：

```text
/aipilot TODOリストアプリを構築する
```
*または*
```text
AIPilot を使用して TODO リストアプリを構築する。
```

**Codex** では、プラグインリストから AIPilot を選択するか、エントリポイントとして `Aipilot: Workflow Orchestrator` を選択します。

```mermaid
flowchart LR
    Entry["/aipilot"] --> Orchestrator["workflow-orchestrator"]
    Orchestrator --> Requirement["product-spec-builder"]
    Requirement --> Design["design-spec-builder"]
    Design --> Plan["dev-plan-builder"]
    Plan --> Build["dev-builder"]
    Build --> Review["code-reviewer"]
    Review --> Merge["マージバック"]
    Review -->|指摘事項| Build
```

* **スマートなステージルーティング:** ユーザーインターフェースのないタスクでは、ビジュアルデザイン（`design-spec-builder`）は自動的にスキップされます。リリース準備（Release Readiness、`release-builder`）は、あなたが依頼したときだけ実行されます。たとえば、パッケージング、デプロイ、公開配布、または最終ハンドオフの前です。
* **ヒューマンインザループ・レビュー:** AIPilot はデフォルトでステージの境界で一時停止し、次のスキルが開始する前に各ドキュメントをレビューできるようにします。これにより、間違って理解された要件が誤った実装になることを防ぎます。

## AIPilot が停止する頻度の選択

既存プロジェクトへの変更では、AIPilot はまず実行方法を尋ねます。この選択は現在のセッションの間有効です。

| モード | 動作 |
| --- | --- |
| **(a) ステージごとに停止**（推奨） | AIPilot は要件、デザイン、計画のそれぞれの後に停止し、レビューと確認を求めます。 |
| **(b) 計画の後に一度だけ停止** | AIPilot はビルド設定を先に尋ね、計画の後に一度だけ確認を求めます。 |
| **(c) ゴールモード** | AIPilot はビルド設定を一度だけ尋ね、その後は質問せずに最後まで実行します。不明点はそれぞれ仮定として記録し、最終レポートにすべての仮定、推測したデザイン、途中で見つけたバグを一覧にします。 |

どのモードでも、AIPilot はコードレビューの指摘を修正して再レビューし、そのために停止して質問することはありません。ゴールモードでも、あなたにしか解決できない問題では停止します。たとえば、破壊的な操作が必要な場合や、不具合を再現できない場合です。複数のロードマップフェーズを一度に実行するには、残りのフェーズをすべて実行するよう AIPilot に依頼してください。AIPilot はゴールモードを提案し、あなたが確認してから開始します。

ビルドの前に、AIPilot はコミット方法も尋ねます：

- `manual`（推奨）：AIPilot はコミットしません。作業ツリーの確認とコミットはあなたが行います。
- `branch`：AIPilot は最後のドキュメント更新も含めて `aipilot/<work-item>` ブランチにコミットし、git merge はあなたが行います。
- `auto`：コードレビューに合格するたびに、AIPilot が現在のブランチにコミットします。

Git を使用していないプロジェクトでは、この質問は省略されます。

## ezreview を使用した HTML でのドキュメントレビュー（オプション）

AIPilot は [ezreview](https://github.com/JililiDD/ezreview) と連携し、プロダクト仕様、設計仕様、計画、および UI プロトタイプ向けの対話型ブラウザレビューサイクルを提供します。

1. **トークン消費ゼロのレンダリング:** AIPilot は、API トークンを消費することなく [marked](https://github.com/markedjs/marked) を使用して Markdown ソースを一時的な HTML ファイルにローカル変換します。同梱の [Mermaid](https://github.com/mermaid-js/mermaid) は、オフラインの ELK レイアウトでフローチャートを描画し、失敗時には Dagre に切り替えます。図のソースは引き続き Mermaid のみです。各図を全画面表示し、幅に合わせる・全体表示・拡大縮小ができます。`ezreview` で注釈する前に全画面表示を終了してください。
2. **ブラウザ内注釈:** `ezreview` は注釈ツールを備えたページを開き、特定の見出し、段落、または UI 要素にコメントを添付できるようにします。
3. **自動更新:** AIPilot はフィードバックを Markdown ソースに直接適用し、注釈に返信して、次のパスのために HTML プレビューを再読み込みします。
4. **承認とクリーンアップ:** 最終承認を与えるまでサイクルが繰り返されます。Markdown は単一の信頼できる情報源（Single Source of Truth）として維持され、レビュー終了時に一時 HTML ファイルはセッションスクラッチパッドから削除されます（ビジュアルデザイン成果物として保持する場合を除く）。

## 各スキルの役割

ワークフローオーケストレーターはプロジェクトの状態に基づいてこれらのスキルを自動的に選択しますが、必要に応じて任意のスキルを直接呼び出すこともできます。

| スキル | 役割 |
| --- | --- |
| [`workflow-orchestrator`](../skills/workflow-orchestrator/SKILL.md) | ワークフローステージのオーケストレーション、プロジェクト状態の追跡、確認ゲートの管理、および承認された作業のマージ |
| [`product-spec-builder`](../skills/product-spec-builder/SKILL.md) | 構造化インタビューを通じて要件、スコープ、動作、データ境界、および受入基準を明確化 |
| [`design-spec-builder`](../skills/design-spec-builder/SKILL.md) | 抽象的な視覚的方向性を具体的なレイアウト、タイポグラフィ、コンポーネント相互作用、設計決定に変換 |
| [`dev-plan-builder`](../skills/dev-plan-builder/SKILL.md) | 順序付けられたタスク、再利用戦略、および検証テスト計画を備えた実行可能なフェーズロードマップを構築 |
| [`dev-builder`](../skills/dev-builder/SKILL.md) | 承認された計画を実装し、実行証拠を収集し、テスト/ビルド失敗時に根本原因を診断 |
| [`code-reviewer`](../skills/code-reviewer/SKILL.md) | 要件仕様、設計ガイドライン、実装計画、およびテスト証拠に対してクリーンなコンテキストでコードレビューを実施 |
| [`release-builder`](../skills/release-builder/SKILL.md) | パッケージング、権限、プライバシーコンプライアンス、リリースノート、およびデプロイ準備を検証 |
| [`note-keeper`](../skills/note-keeper/SKILL.md) | アーキテクチャ上の決定、発見された落とし穴、およびプロジェクトガイドラインを永続メモリに記録 |

## 会話間でのプロジェクトメモリの保持

AIPilot はプロジェクトドキュメントに永続的なコンテキストを保存します。`workflow-orchestrator` は、以降のセッションが開始されたときに有効なメモリファイルを読み取ります。これらのファイルには、現在も有効で、仕様書に書かれていない内容だけが残ります。

### `memory/decisions.md` は将来の作業を形作る選択を記録します

将来の実装を制約し、プロダクトや設計の仕様でまだ明確になっていない技術的またはアーキテクチャ上の選択に `memory/decisions.md` を使用します。例としては、サービス境界、永続化戦略、認証モデル、トランザクション境界、プロダクトの長期的な設計方向性を変更する決定などがあります。

プロジェクトが決定を置き換えると、古いエントリはアーカイブに移動し、新しいエントリがその代わりになります。

### `memory/lessons.md` は制約と落とし穴を記録します

実装、診断、または統合作業を通じて発見された事実には `memory/lessons.md` を使用します。例としては、サードパーティ API の制限、未ドキュメントの SDK の動作、ビルドシステムの罠、プラットフォーム権限要件、将来の作業が遵守すべきリポジトリの規約などがあります。

レッスンにより、以降のセッションがデバッグの繰り返しを通じて同じ失敗を再発見することを防ぎます。

### `memory/agent-guideline.md` はワークフローの改善を記録します

AIPilot がどのように計画、質問、停止、レビュー、または報告を行うべきかに関するプロジェクト固有の指示には `memory/agent-guideline.md` を使用します。これらのルールは、全リポジトリで AIPilot を変更することなく、このプロジェクトのワークフローを変更します。

ワークフローに欠陥がある場合は、変更すべき内容を AIPilot に伝え、意図を永続化させます。例：

```text
For this project, always show API contract changes before writing the implementation plan. Remember this as a workflow rule.
```

### `memory/archive.md` は有効でなくなったエントリを保管します

新しいエントリに置き換えられたとき、またはマージバックで仕様書に同じ内容があると確認されたとき、エントリは上記の 3 つのファイルから外れます。元の文章は、日付と理由とともに `memory/archive.md` に移動します。一部だけがまだ有効な場合、その部分は元のファイルに残ります。AIPilot はアーカイブを指示として扱いません。決定の経緯を調べるとき、または一度却下された方法を再び採用する前にだけ開きます。

2 つのエントリが矛盾し、どちらが有効か分からない場合、AIPilot はあなたに質問します。仕様書と重複しているように見えるだけの古いエントリについても、アーカイブする前に一度だけ質問します。

## AIPilot プロジェクトドキュメントの保存場所の選択

最初の AIPilot 実行でプロジェクトが初期化され、ドキュメントの保存場所が尋ねられます。プロジェクト内に保持するには `docs/aipilot/` を受け入れるか、任意のカスタムディレクトリを指定します。

カスタムディレクトリはリポジトリの内部または外部に配置できます。外部ドキュメントルートの場合、AIPilot はプロジェクト名のサブフォルダーを作成して、複数のプロジェクトで 1 つの親ディレクトリを共有できます。外部ドキュメントは Git ブランチやリポジトリのクローンと一緒に移動しないため、個別ストレージが意図的である場合にのみそのオプションを選択してください。

AIPilot は解決された場所をプロジェクトルートの `AGENTS.md` 内の `## AIPilot` 見出しに書き込みます。以降のセッションでは、プロジェクト状態を開く前にそのポインターを読み取ります。デフォルトのレイアウトは次のとおりです：

```text
docs/aipilot/
├── product-spec.md
├── design-spec.md
├── architecture.md       # 最初のアーキテクチャビューが作成されたときに生成
├── dev-phase-plan.md
├── memory/               # 最初のメモリが記録されたときに生成
│   ├── decisions.md
│   ├── lessons.md
│   ├── agent-guideline.md
│   └── archive.md        # 最初のエントリが無効になったときに生成
├── design-assets/
└── work-items/
    ├── 2026-07-02-1432-cancel-running-jobs.md   # 進行中の作業項目ごとに 1 ファイル
    └── merged/
```

マスター仕様書は承認されたプロダクト状態を説明します。アクティブなワークアイテムは、レビューが完了するまで保留中の Requirement、Design、Plan、および Execution Record を所有します。マージバックによりマスタードキュメントが更新され、完了したワークアイテムが `work-items/merged/` に移動します。別のワークアイテムのタスクがすべて完了していてもマージバックされていない場合、AIPilot はマージバックを終えるか破棄するかをあなたに確認します。

コールドスタートにより `work-items/`、`work-items/merged/`、および `design-assets/` が作成されます。`memory/` ディレクトリは遅延生成され、最初のメモリを記録するスキルが対応する Markdown ファイルおよび必要な見出しと一緒に作成します。

## サードパーティソフトウェア

AIPilot には、オフラインドキュメントレビュー用に 3 つのオープンソースコンポーネントが含まれています：

- [ezreview](https://github.com/JililiDD/ezreview) `1.0.1` レビュー可能な HTML を開き、要素にアンカーされた注釈を返し、現在の版の却下をサポートします
- [marked](https://github.com/markedjs/marked) `18.0.6` 実行時のダウンロードなしで Markdown をレンダリングします
- [mermaid](https://github.com/mermaid-js/mermaid) `12.2.0` は内蔵の ELK レイアウトで図を描画します。`elkjs` には別途 EPL-2.0 ライセンスが適用されます

ソースとライセンスの詳細については [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) を参照してください。
