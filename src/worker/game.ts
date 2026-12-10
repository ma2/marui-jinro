// ゲームの純粋なロジック（正規化・重複判定・得点計算）。Durable Object から呼ぶ。

import type { ScoreLine, WerewolfScoring } from "../shared/protocol";

/** 重複判定用に回答を正規化する（spec 3.2）。 */
export function normalizeAnswer(answer: string): string {
  return answer
    .trim()
    .normalize("NFKC")
    .toLowerCase()
    // カタカナ → ひらがな
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    // 長音・波線の揺れをそろえる
    .replace(/[~〜～‐‑‒–—―−ｰ]/g, "ー")
    // 空白・記号を除く
    .replace(/[\s\p{P}\p{S}]/gu, "");
}

export interface Entry {
  entryId: string;
  playerId: string;
  name: string;
  genres: string[];
  answer: string;
  reason: string;
  isWerewolf: boolean;
  duplicate: boolean;
}

/** 正規化した回答が同じエントリに duplicate を立てる。 */
export function markDuplicates(entries: Entry[]): void {
  const groups = new Map<string, Entry[]>();
  for (const e of entries) {
    const key = normalizeAnswer(e.answer);
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  }
  for (const list of groups.values()) {
    const dup = list.length > 1;
    for (const e of list) e.duplicate = dup;
  }
}

/** 投票できるエントリか（重複は対象外、自分の回答も対象外）。 */
export function canVoteFor(entry: Entry, voterId: string): boolean {
  return !entry.duplicate && entry.playerId !== voterId;
}

export interface ScoreInput {
  entries: Entry[];
  /** voterId -> entryId */
  votes: Record<string, string>;
  /** そのラウンドの参加者（点を記録する対象） */
  participants: { id: string; name: string }[];
  werewolfId: string;
  scoring: WerewolfScoring;
}

export interface ScoreOutput {
  lines: ScoreLine[];
  votesByEntry: Record<string, number>;
  topEntryIds: string[];
}

/** 1 ラウンドの得点を計算する（spec 3.2）。 */
export function scoreRound(input: ScoreInput): ScoreOutput {
  const { entries, votes, participants, werewolfId, scoring } = input;
  const lines = new Map<string, ScoreLine>();
  for (const p of participants) {
    lines.set(p.id, { playerId: p.id, name: p.name, delta: 0, notes: [] });
  }

  const byId = new Map(entries.map((e) => [e.entryId, e]));
  const votesByEntry: Record<string, number> = {};
  for (const e of entries) votesByEntry[e.entryId] = 0;
  for (const [voterId, entryId] of Object.entries(votes)) {
    const entry = byId.get(entryId);
    if (!entry || !canVoteFor(entry, voterId)) continue;
    votesByEntry[entryId]++;
  }

  // 1. 重複
  for (const e of entries) {
    if (e.duplicate && !e.isWerewolf) {
      lines.get(e.playerId)?.notes.push("ほかの回答と重複（0 点）");
    }
  }

  // 2. 最多得票（人狼以外・重複以外）
  const candidates = entries.filter((e) => !e.isWerewolf && !e.duplicate);
  const max = Math.max(0, ...candidates.map((e) => votesByEntry[e.entryId]));
  const topEntryIds: string[] = [];
  if (max > 0) {
    for (const e of candidates) {
      if (votesByEntry[e.entryId] === max) {
        topEntryIds.push(e.entryId);
        const line = lines.get(e.playerId);
        if (line) {
          line.delta += 1;
          line.notes.push(`最多得票（${max} 票）+1`);
        }
      }
    }
  }

  // 3. 人狼に投票した人は -1
  const wolfEntry = entries.find((e) => e.isWerewolf);
  let wolfVotes = 0;
  if (wolfEntry) {
    for (const [voterId, entryId] of Object.entries(votes)) {
      if (entryId !== wolfEntry.entryId || !canVoteFor(wolfEntry, voterId)) continue;
      wolfVotes++;
      const line = lines.get(voterId);
      if (line) {
        line.delta -= 1;
        line.notes.push("人狼の回答に投票 -1");
      }
    }
  }

  // 4. 人狼の得点
  const wolfLine = lines.get(werewolfId);
  if (wolfLine) {
    const gain = scoring === "perVote" ? wolfVotes : scoring === "flat" ? (wolfVotes > 0 ? 1 : 0) : 0;
    if (gain > 0) {
      wolfLine.delta += gain;
      wolfLine.notes.push(`人狼として ${wolfVotes} 人をだました +${gain}`);
    } else {
      wolfLine.notes.push("人狼");
    }
  }

  return { lines: [...lines.values()], votesByEntry, topEntryIds };
}

/** Fisher–Yates */
export function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function randomId(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}
