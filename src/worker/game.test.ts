import { describe, expect, it } from "vitest";
import { markDuplicates, normalizeAnswer, scoreRound, type Entry } from "./game";

function entry(id: string, answer: string, isWerewolf = false): Entry {
  return {
    entryId: `e-${id}`,
    playerId: id,
    name: id.toUpperCase(),
    genres: [],
    answer,
    reason: "",
    isWerewolf,
    duplicate: false,
  };
}

describe("normalizeAnswer", () => {
  it("treats katakana, hiragana, width and spaces the same", () => {
    expect(normalizeAnswer(" チーズ ")).toBe(normalizeAnswer("ちーず"));
    expect(normalizeAnswer("ﾁｰｽﾞ")).toBe(normalizeAnswer("ちーず"));
    expect(normalizeAnswer("ち〜ず")).toBe(normalizeAnswer("ちーず"));
    expect(normalizeAnswer("ちーず！")).toBe(normalizeAnswer("ちーず"));
  });
  it("keeps different words different", () => {
    expect(normalizeAnswer("ちくわ")).not.toBe(normalizeAnswer("ちーず"));
  });
});

describe("scoreRound", () => {
  const participants = ["a", "b", "c", "w"].map((id) => ({ id, name: id.toUpperCase() }));

  it("gives +1 to the top answer and -1 to those who voted for the werewolf", () => {
    const entries = [entry("a", "ちくわ"), entry("b", "ちーず"), entry("c", "ちきゅう"), entry("w", "ちょうちん", true)];
    markDuplicates(entries);
    const out = scoreRound({
      entries,
      votes: { a: "e-b", b: "e-w", c: "e-b", w: "e-a" },
      participants,
      werewolfId: "w",
      scoring: "perVote",
    });
    const delta = Object.fromEntries(out.lines.map((l) => [l.playerId, l.delta]));
    expect(delta).toEqual({ a: 0, b: 0, c: 0, w: 1 });
    // b: +1 (top) -1 (voted wolf)
    expect(out.topEntryIds).toEqual(["e-b"]);
  });

  it("gives +1 to every answer tied for most votes", () => {
    const entries = [entry("a", "ちくわ"), entry("b", "ちーず"), entry("c", "ちきゅう"), entry("w", "ちょうちん", true)];
    markDuplicates(entries);
    const out = scoreRound({
      entries,
      votes: { a: "e-b", b: "e-a" },
      participants,
      werewolfId: "w",
      scoring: "perVote",
    });
    expect(out.topEntryIds.sort()).toEqual(["e-a", "e-b"]);
  });

  it("excludes duplicates from voting, including a duplicate of the werewolf's answer", () => {
    const entries = [entry("a", "チーズ"), entry("b", "ちーず"), entry("c", "ちょうちん"), entry("w", "ちょうちん", true)];
    markDuplicates(entries);
    expect(entries.every((e) => e.duplicate)).toBe(true);
    const out = scoreRound({
      entries,
      votes: { a: "e-b", b: "e-w", c: "e-a" },
      participants,
      werewolfId: "w",
      scoring: "perVote",
    });
    expect(out.lines.every((l) => l.delta === 0)).toBe(true);
    expect(out.topEntryIds).toEqual([]);
  });

  it("ignores votes for one's own answer", () => {
    const entries = [entry("a", "ちくわ"), entry("w", "ちょうちん", true)];
    markDuplicates(entries);
    const out = scoreRound({
      entries,
      votes: { a: "e-a", w: "e-w" },
      participants,
      werewolfId: "w",
      scoring: "perVote",
    });
    expect(out.votesByEntry).toEqual({ "e-a": 0, "e-w": 0 });
  });

  it("applies the werewolf scoring setting", () => {
    const mk = () => {
      const entries = [entry("a", "ちくわ"), entry("b", "ちーず"), entry("c", "ちきゅう"), entry("w", "ちょうちん", true)];
      markDuplicates(entries);
      return entries;
    };
    const votes = { a: "e-w", b: "e-w", c: "e-a" };
    const wolf = (scoring: "perVote" | "flat" | "none") =>
      scoreRound({ entries: mk(), votes, participants, werewolfId: "w", scoring }).lines.find((l) => l.playerId === "w")!.delta;
    expect(wolf("perVote")).toBe(2);
    expect(wolf("flat")).toBe(1);
    expect(wolf("none")).toBe(0);
  });

  it("still penalizes voters when the werewolf has left", () => {
    const entries = [entry("a", "ちくわ"), entry("b", "ちーず"), entry("w", "ちょうちん", true)];
    markDuplicates(entries);
    const out = scoreRound({
      entries,
      votes: { a: "e-w" },
      participants: participants.filter((p) => p.id !== "w"),
      werewolfId: "w",
      scoring: "perVote",
    });
    const delta = Object.fromEntries(out.lines.map((l) => [l.playerId, l.delta]));
    expect(delta.a).toBe(-1);
    expect(delta.w).toBeUndefined();
  });
});
