import type { Room } from "./room";
import type { RateLimiter } from "./rate-limiter";

export interface Env {
  ROOM: DurableObjectNamespace<Room>;
  RATE_LIMITER: DurableObjectNamespace<RateLimiter>;
  /** Secret。`wrangler secret put ANTHROPIC_API_KEY`、ローカルでは .dev.vars に置く */
  ANTHROPIC_API_KEY: string;
  CLAUDE_MODEL: string;
  /** ローカル開発用。"1" なら Claude を呼ばずに決まった回答を返す */
  FAKE_AI?: string;
}
