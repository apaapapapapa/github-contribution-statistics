# GitHub Repository Stats

GitHubの公開リポジトリURLをブラウザに貼り付けると、Pull Request、PRコメント、コミット、追加・削除行数をユーザー別に集計するGitHub Pages向けアプリです。

## 集計項目

- Pull Request総数と状態別内訳
- PR提出者数
- ユーザー別PR提出数
- PR Conversationコメント数
- 差分上のレビューコメント数
- ユーザー別コミット数
- ユーザー別追加・削除行数
- 変更ステップ数（追加行数 + 削除行数）
- CSV出力

## URL入力

次のようなURLを入力できます。

```text
https://github.com/owner/repository
https://github.com/owner/repository/pulls
https://github.com/owner/repository/issues/123
https://github.com/owner/repository/blob/main/README.md
```

`owner/repository` 形式も受け付けます。

## ローカル起動

Node.js 22以上を使用します。依存パッケージのインストールは不要です。

```bash
npm run dev
```

ブラウザで `http://127.0.0.1:4173` を開きます。

## テスト

```bash
npm test
npm run check
```

## GitHub Pagesへの公開

1. GitHubで公開リポジトリを作成する
2. このプロジェクトを `main` ブランチへpushする
3. Repository Settings → Pages → Sourceを **GitHub Actions** に設定する
4. `Deploy GitHub Pages` workflowの完了を待つ

公開URLは通常、次の形式です。

```text
https://YOUR-USERNAME.github.io/REPOSITORY-NAME/
```

## GitHub APIの制約

- トークンなしの公開API利用は、送信元IP単位で1時間60リクエストです。
- 大規模リポジトリではページングにより複数リクエストを消費します。
- 任意のPersonal access tokenを入力すると上限を緩和できます。トークンは保存しません。
- Contributor statisticsはGitHub側で非同期生成され、最初にHTTP 202が返る場合があります。
- Contributor statisticsはマージコミットと空コミットを除外します。
- 10,000コミット以上のリポジトリでは、追加・削除行数が0になる場合があります。

## セキュリティ

このアプリは完全な静的サイトです。入力したトークンはブラウザのメモリ内だけで利用し、Local StorageやSession Storageには保存しません。トークンはGitHub APIへのリクエスト以外には送信しません。

## License

MIT
