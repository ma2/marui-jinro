// IP ごとの回数制限（spec 6）。キーごとに 1 インスタンス。
// アイドル時にインスタンスが破棄されても数え直しにならないよう、記録はストレージに置く。

import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";

export class RateLimiter extends DurableObject<Env> {
  /** 窓の中で limit 回までなら true を返して記録する。 */
  async hit(limit: number, windowMs: number): Promise<boolean> {
    const now = Date.now();
    const hits = ((await this.ctx.storage.get<number[]>("hits")) ?? []).filter((t) => now - t < windowMs);
    const allowed = hits.length < limit;
    if (allowed) hits.push(now);
    await this.ctx.storage.put("hits", hits);
    // 窓が過ぎたら記録を消す
    await this.ctx.storage.setAlarm(now + windowMs);
    return allowed;
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}
