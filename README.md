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

```sh
npx wrangler secret put ANTHROPIC_API_KEY
npm run deploy
```

使うモデルは `wrangler.jsonc` の `vars.CLAUDE_MODEL` で変えられる。
