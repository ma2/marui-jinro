import { GENRES, LIMITS, type Settings } from "./protocol";

export function isRoomCode(code: unknown): code is string {
  return typeof code === "string" && /^\d{4}$/.test(code);
}

/** 前後の空白を除き、制御文字を取り除く。 */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (text.length === 0 || [...text].length > max) return null;
  return text;
}

export function validGenres(genres: unknown): string[] | null {
  if (!Array.isArray(genres) || genres.length !== 3) return null;
  const set = new Set(genres);
  if (set.size !== 3) return null;
  for (const g of genres) {
    if (!(GENRES as readonly string[]).includes(g)) return null;
  }
  return genres as string[];
}

export function validSettings(s: unknown): Settings | null {
  if (typeof s !== "object" || s === null) return null;
  const v = s as Record<string, unknown>;
  const intIn = (n: unknown, min: number, max: number) =>
    typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
  if (!intIn(v.answerSeconds, LIMITS.answerSecondsMin, LIMITS.answerSecondsMax)) return null;
  if (typeof v.closeWhenAllSubmitted !== "boolean") return null;
  if (v.voteSeconds !== null && !intIn(v.voteSeconds, LIMITS.voteSecondsMin, LIMITS.voteSecondsMax)) return null;
  if (v.nameDisplay !== "afterVoting" && v.nameDisplay !== "always") return null;
  if (v.werewolfScoring !== "perVote" && v.werewolfScoring !== "flat" && v.werewolfScoring !== "none") return null;
  // allAi を知らない古いクライアントからの設定は「オフ」として受け付ける
  if (v.allAi !== undefined && typeof v.allAi !== "boolean") return null;
  return {
    answerSeconds: v.answerSeconds as number,
    closeWhenAllSubmitted: v.closeWhenAllSubmitted,
    voteSeconds: v.voteSeconds as number | null,
    nameDisplay: v.nameDisplay,
    werewolfScoring: v.werewolfScoring,
    allAi: v.allAi === true,
  };
}
