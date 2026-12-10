import { Hono } from "hono";
import { LIMITS, type CreateRoomRequest, type ErrorResponse, type JoinRoomRequest } from "../shared/protocol";
import { cleanText, isRoomCode } from "../shared/validate";
import type { Env } from "./env";

export { Room } from "./room";
export { RateLimiter } from "./rate-limiter";

/** 暗証番号の総当たり対策。部屋の作成・確認・入室をあわせて、IP ごとに 1 分あたりこの回数まで */
const RATE_LIMIT = { limit: 20, windowMs: 60_000 };

const app = new Hono<{ Bindings: Env }>();

const fail = (error: string): ErrorResponse => ({ error });

app.use("/api/rooms/*", async (c, next) => {
  // WebSocket はトークンが要るので対象外
  if (c.req.path.endsWith("/ws")) return next();
  const ip = c.req.header("CF-Connecting-IP") ?? "local";
  const limiter = c.env.RATE_LIMITER.get(c.env.RATE_LIMITER.idFromName(ip));
  if (!(await limiter.hit(RATE_LIMIT.limit, RATE_LIMIT.windowMs))) {
    return c.json(fail("操作が多すぎます。少し待ってからやり直してください"), 429);
  }
  return next();
});

const room = (env: Env, code: string) => env.ROOM.get(env.ROOM.idFromName(code));

app.post("/api/rooms", async (c) => {
  const body = await c.req.json<CreateRoomRequest>().catch(() => null);
  if (!body || !isRoomCode(body.code)) return c.json(fail("暗証番号は 4 桁の数字で入力してください"), 400);
  const name = cleanText(body.name, LIMITS.roomNameMax);
  if (!name) return c.json(fail(`部屋名は 1〜${LIMITS.roomNameMax} 文字で入力してください`), 400);
  const res = await room(c.env, body.code).create(body.code, name);
  if (!res.ok) return c.json(fail(res.error), 409);
  return c.json({ token: res.token });
});

app.get("/api/rooms/:code", async (c) => {
  const code = c.req.param("code");
  if (!isRoomCode(code)) return c.json(fail("暗証番号は 4 桁の数字で入力してください"), 400);
  const info = await room(c.env, code).info();
  if (!info) return c.json(fail("その暗証番号の部屋はありません"), 404);
  return c.json(info);
});

app.post("/api/rooms/:code/join", async (c) => {
  const code = c.req.param("code");
  if (!isRoomCode(code)) return c.json(fail("暗証番号は 4 桁の数字で入力してください"), 400);
  const body = await c.req.json<JoinRoomRequest>().catch(() => null);
  if (!body) return c.json(fail("入力が正しくありません"), 400);
  const res = await room(c.env, code).join(body.name, body.genres);
  if (!res.ok) return c.json(fail(res.error), 400);
  return c.json({ token: res.token });
});

app.get("/api/rooms/:code/ws", async (c) => {
  const code = c.req.param("code");
  if (!isRoomCode(code)) return c.text("Bad room code", 400);
  return room(c.env, code).fetch(c.req.raw);
});

app.all("/api/*", (c) => c.json(fail("Not found"), 404));

export default app;
