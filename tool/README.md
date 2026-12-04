# GameBase Particle Studio

Electron + TypeScript製のパーティクル素材編集ツールです。

## 起動

```powershell
npm install
npm run dev
```

型チェックと配布用レンダラーのビルド:

```powershell
npm run typecheck
npm run build
```

Windows用インストーラーの作成:

```powershell
npm run dist:win
```

インストーラーは6種類のパーツ拡張子をアプリに関連付けます。

## 使い方

- 左の「新規パーツ」からガイド線、カスタムイージング、粒子、放出ルール、パーティクルライン、パーティクルシナリオを作成します。
- 各パーツはYAML形式で、種類ごとの `.gamebase.<kind>` 拡張子を付けて保存します。UUIDは新規作成時に採番し、編集画面には読み取り専用で表示します。
- 「ワークスペース」でルートディレクトリを選択すると、配下のパーツファイルを一覧できます。ファイルはダブルクリックまたはドラッグ＆ドロップで開けます。
- シナリオの「MessagePackを出力」は、ワークスペース内の参照パーツをUUIDで検索して埋め込み、シナリオに指定した相対パスへ出力します。
- `Ctrl+S` / `Ctrl+O` / `Ctrl+Z` / `Ctrl+Y` で保存、読み込み、Undo、Redoを行えます。ページ履歴は `Alt+←` / `Alt+→` です。
