# 開発環境を wslc（WSL コンテナー）に移す検討

検討日: 2026-12-10　状態: **未着手**（検討のみ。試していない）

## 背景
現在の開発環境は Windows 上の Node v24（`npm run dev:worker` と `npm run dev`）。これを、このマシンに入っている wslc（WSL 3.0.5 付属の Container CLI、Docker 互換）のコンテナーで動かせるかを検討した。

確認したこと:
- `C:\Program Files\WSL\wslc.exe` は v3.0.5。
- `run` は `-p`、`-v`、`--mount`、`-w`、`-e`、`--env-file`、`--rm` に対応し、`build` で Dockerfile からイメージを作れる。
- 既存のイメージ `conttest` と `my-wslc-app` があり、wslc 自体は動いている。
- compose に相当するコマンドはない。

## 結論
移せる見込み。ただし次の 4 点に手当てが必要。
1. **node_modules**: Windows 用の `node_modules` は使い回せない。workerd、esbuild、rollup のネイティブバイナリが win32 用のため。
2. **ファイル監視**: Windows ドライブ（G:）をバインドマウントすると inotify が届かない可能性が高い。その場合は監視をポーリングにする。
3. **待ち受けアドレス**: wrangler と vite は既定で 127.0.0.1 にしか bind しない。コンテナーの外から接続できるように 0.0.0.0 で待ち受けさせる。
4. **作業の分担**: git、gh、Claude Code、デプロイは Windows 側に残す。コンテナーはアプリの実行だけを受け持つ。

## 方針
ソースは `G:\scripts\marui` をそのままバインドマウントし、編集と git は Windows 側で行う。`node_modules` だけはコンテナーの名前付きボリュームに分ける。worker と vite は同じコンテナーで動かすので、vite のプロキシ先 `127.0.0.1:8787` は変えなくてよい。

### 追加・変更するファイル（案）
- **`Dockerfile.dev`**（新規）
  - ベースイメージは `node:24-bookworm-slim`。workerd が glibc を必要とするので alpine は使わない。
  - `WORKDIR /app` とし、ポート 8787 と 5173 を公開する。ソースはイメージに入れず、マウントで渡す。
  - CMD は `sh -c "npm run dev:worker -- --ip 0.0.0.0 & npm run dev -- --host 0.0.0.0"`。
- **`.dockerignore`**（新規）: `node_modules`、`dist`、`.wrangler`、`.dev.vars*`、`.git` を除外する。API キーをイメージに入れないため。
- **`vite.config.ts`**: 環境変数（例: `WSLC=1`）が設定されているときだけ `server.watch.usePolling: true` にする。Windows で直接動かすときの動作は変えない。
- **`scripts/dev-container.ps1`**（新規）。中身は次のとおり。
  ```powershell
  wslc build -t marui-dev -f Dockerfile.dev .
  wslc run --rm -it --name marui-dev -p 5173:5173 -p 8787:8787 `
    -v G:\scripts\marui:/app -v marui-node-modules:/app/node_modules marui-dev
  ```
  初回とロックファイルを変えたときは `wslc exec marui-dev npm ci` を実行する。`npm ci` は CMD の前に条件付きで実行してもよい。
- **README.md / CLAUDE.md**: コンテナーでの開発手順を追記する。
  - テストと型チェックは `wslc exec marui-dev npm test` などで実行できることを書く。
  - `.dev.vars` はマウント経由で読まれ、イメージには入らないことを書く。
  - Windows で直接動かす手順は残す。

### 影響しないもの
- アプリのコード（`src/`）と `wrangler.jsonc`。
- デプロイ。`npm run deploy` は Windows 側で続ける。コンテナーからデプロイする場合は `CLOUDFLARE_API_TOKEN` を `-e` で渡す必要がある。ブラウザで認証する `wrangler login` はコンテナーからは使いにくい。

## リスクと代替
- G: ドライブ越しのマウントは I/O が遅い可能性がある。`npm ci` やビルドが極端に遅い場合は、ソースもコンテナーのボリュームに置く方法がある。ただしその場合、Windows 側の Claude Code からファイルを直接編集できなくなる。
- wslc の `-v` が Windows パス（`G:\...`）を受け付けるかは未確認なので、最初に確かめる。受け付けない場合は `/mnt/g/scripts/marui` の形式か `--mount type=bind` を試す。

## 検証手順
1. `wslc run --rm -v G:\scripts\marui:/app -w /app node:24-bookworm-slim ls` で、マウントできることを確かめる。
2. イメージをビルドして起動し、Windows のブラウザで http://localhost:5173 を開く。部屋を作れて、WebSocket がつながることを確かめる。
3. `src/client` のファイルを保存して HMR が効くことを確かめる。`src/worker` のファイルを保存して wrangler が再起動することも確かめる。
4. `wslc exec marui-dev npm test` と `npm run typecheck` が通ることを確かめる。
5. E2E スクリプトを Windows から localhost:8787 に向けて実行し、全項目が通ることを確かめる。
