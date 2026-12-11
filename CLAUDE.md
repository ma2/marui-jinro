# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Multiplayer browser party game 「丸いもので人狼」. `spec.md` (Japanese) is the source of truth for rules and behavior — read it before changing game logic, and update it when a behavior decision changes. UI text and spec are Japanese.

## Commands

- `npm run dev:worker` — wrangler dev on :8787 (Worker + Durable Objects). Needs `.dev.vars` (copy `.dev.vars.example`).
- `npm run dev` — Vite on :5173, proxies `/api` (incl. WebSocket) to :8787. Run both for local dev.
- `npm test` — vitest; `npx vitest run src/worker/game.test.ts -t "<name>"` for a single test.
- `npm run typecheck` — two tsconfigs: `tsconfig.json` (client, DOM) and `tsconfig.worker.json` (worker, `@cloudflare/workers-types`). `src/shared` is checked by both, so it must not use DOM- or Workers-only APIs.
- `npm run deploy` / `npm run deploy:dev` — build client to `dist/client`, then `wrangler deploy` (production, Worker `marui-jinro`) / `--env development` (Worker `marui-jinro-development`). Normally CI does this: `.github/workflows/ci.yml` tests every push/PR and deploys `dev` → development, `main` → production. Work on `dev`; merge `dev` into `main` to release.
- `wrangler.jsonc` `env.development` must repeat `durable_objects` and `vars` (not inherited); `migrations` are inherited.

## Architecture

- `src/worker/index.ts` — Hono app for `/api/*` only (`run_worker_first`); static assets/SPA come from Workers Static Assets. Routes call Durable Object RPC methods (`create`/`info`/`join`) and forward the WebSocket upgrade to the room's `fetch`. A per-IP `RateLimiter` DO guards everything except `/ws`.
- `src/worker/room.ts` — `Room` Durable Object, one per 4-digit code (`idFromName(code)`). It is the only authority for game state: the whole state is one object persisted under the `state` key after every mutation (`commit()` = save + reschedule alarm + broadcast). Uses the WebSocket Hibernation API, so per-socket identity lives in `serializeAttachment`, not memory. A single alarm covers answer deadline, vote deadline and 2h idle dissolve; `save()` recomputes it.
- `view(att)` builds a per-recipient `RoomView`; secrecy (who the werewolf is, hidden names during voting, anonymous chat) is enforced here — never send data to a client and rely on the UI to hide it.
- `src/worker/game.ts` — pure functions (answer normalization, duplicate marking, `scoreRound`). Keep scoring rules here and covered by `game.test.ts`.
- `src/worker/ai.ts` — werewolf answer via `@anthropic-ai/sdk` (`beta.messages.parse` + zod structured output, server-side refusal fallbacks). Runs async from the DO with `ctx.waitUntil`; after the await, the DO checks the round number/phase is unchanged before applying. `FAKE_AI=1` skips the API.
- `src/shared/protocol.ts` — wire types (`ClientMessage`/`ServerMessage`/`RoomView`) and constants (genres, limits, defaults) shared by both sides; `validate.ts` holds input validation used server-side.
- `src/client/` — React SPA with no router: `App.tsx` switches TOP/create/join/room; `useRoom.ts` owns the WebSocket (reconnect, server clock offset, chat queue); `Room.tsx` renders by role (host/player) × phase (`lobby`/`answering`/`voting`/`result`/`final`).

## Secrets

`ANTHROPIC_API_KEY` is a Workers secret (`wrangler secret put`) and lives in `.dev.vars` locally (gitignored). Never put keys in code or `wrangler.jsonc`.
