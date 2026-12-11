# 丸いもので人狼

複数人で遊ぶブラウザゲーム。仕様は [spec.md](spec.md)。

Cloudflare Workers + Durable Objects + Hono（サーバ）、React + Vite（クライアント）。人狼の回答は Claude API で作る。

## セットアップ

```sh
npm install
cp .dev.vars.example .dev.vars   # ローカル用の秘密情報。API キーを入れるか、FAKE_AI=1 のままにする
```

`FAKE_AI=1` のあいだは Claude を呼ばず、決まった回答を返す（API キーなしで動作確認できる）。

## 開発

ターミナルを 2 つ使う。

```sh
npm run dev:worker   # wrangler dev（:8787）
npm run dev          # vite（:5173）。/api は :8787 へプロキシ
```

ブラウザで http://localhost:5173 を開く。複数人を試すときは、シークレットウィンドウや別ブラウザを使う（セッションは localStorage に 1 つだけ持つため）。

## テスト・型チェック

```sh
npm test             # 得点計算などの単体テスト（vitest）
npm run typecheck
```

## デプロイ

GitHub Actions（`.github/workflows/ci.yml`）で自動デプロイする。

| ブランチ | テスト | デプロイ先 |
|---|---|---|
| `dev` に push | typecheck / test / build | development（Worker `marui-jinro-development`） |
| `main` に push（`dev` をマージ） | 同上 | production（Worker `marui-jinro`） |
| `dev` / `main` 宛ての PR | 同上 | なし |

テストが失敗したらデプロイしない。

### 初回設定

1. Cloudflare で API トークンを作る（テンプレート「Edit Cloudflare Workers」）。
2. GitHub リポジトリの Settings → Environments で `development` と `production` を作り、それぞれに Secrets `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を登録する（リポジトリ全体の Secrets でもよい）。
3. Worker ごとに Claude の API キーを登録する。

   ```sh
   npx wrangler secret put ANTHROPIC_API_KEY --env development   # development
   npx wrangler secret put ANTHROPIC_API_KEY                     # production
   ```

### 手元からデプロイする場合

```sh
npm run deploy:dev   # development
npm run deploy       # production
```

使うモデルは `wrangler.jsonc` の `vars.CLAUDE_MODEL`（development は `env.development.vars`）で変えられる。
