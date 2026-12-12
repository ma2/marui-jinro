// 部屋ごとの Durable Object。部屋の状態をすべて持ち、WebSocket で各クライアントに配る。

import { DurableObject } from "cloudflare:workers";
import {
  ALL_AI_PLAYERS,
  DEFAULT_SETTINGS,
  GENRES,
  LIMITS,
  type AiStatus,
  type ClientMessage,
  type EntryView,
  type Phase,
  type PlayerView,
  type RoomInfoResponse,
  type RoomView,
  type RoundView,
  type ScoreLine,
  type ServerMessage,
  type Settings,
} from "../shared/protocol";
import { cleanText, validGenres, validSettings } from "../shared/validate";
import { chooseVotes, generateHumanAnswers, generateWerewolfAnswer, type AiAnswer, type Persona, type Voter } from "./ai";
import { canVoteFor, markDuplicates, randomId, scoreRound, shuffle, type Entry } from "./game";
import type { Env } from "./env";

const IDLE_MS = 2 * 60 * 60 * 1000;
const AI_ATTEMPTS = 3; // 初回 + 再試行 2 回
/** 全員AIモードの AI 参加者の名前の候補 */
const AI_NAMES = ["ハル", "ミナト", "ソラ", "ユイ", "レン", "アオイ", "カイ", "ミオ", "リク", "ナギ", "ツムギ", "コハル"];

interface Player {
  id: string;
  token: string;
  name: string;
  genres: string[];
  score: number;
  /** 全員AIモードの AI 参加者 */
  ai?: boolean;
}

interface Round {
  no: number;
  condition: string;
  initial: string;
  prevPhase: Phase;
  participantIds: string[];
  werewolfId: string;
  werewolfName: string;
  aiStatus: AiStatus;
  aiAnswer: AiAnswer | null;
  werewolfReason: string | null;
  werewolfSubmitted: boolean;
  answers: Record<string, { answer: string; reason: string }>;
  answerDeadline: number;
  /** 締切を過ぎたが AI の回答がまだのとき true。できしだい締め切る */
  closeWhenReady: boolean;
  entries: Entry[];
  votes: Record<string, string>;
  voteDeadline: number | null;
  result: { lines: ScoreLine[]; votesByEntry: Record<string, number>; topEntryIds: string[] } | null;
}

interface State {
  code: string;
  name: string;
  hostId: string;
  hostToken: string;
  lastActivity: number;
  settings: Settings;
  phase: Phase;
  players: Player[];
  roundNo: number;
  round: Round | null;
}

interface Attachment {
  id: string;
  role: "host" | "player";
}

export type CreateResult = { ok: true; token: string } | { ok: false; error: string };
export type JoinResult = CreateResult;

const sameName = (a: string, b: string) => a.normalize("NFKC") === b.normalize("NFKC");

export class Room extends DurableObject<Env> {
  private s: State | null = null;
  private lastChat = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.s = (await ctx.storage.get<State>("state")) ?? null;
      // 設定の項目が増えたときのため、保存済みの部屋にも既定値を補う
      if (this.s) this.s.settings = { ...DEFAULT_SETTINGS, ...this.s.settings };
    });
  }

  // ---- RPC（Hono から呼ぶ） -------------------------------------------------

  async create(code: string, name: string): Promise<CreateResult> {
    if (this.s) return { ok: false, error: "その暗証番号の部屋はすでにあります" };
    const hostToken = randomId();
    this.s = {
      code,
      name,
      hostId: randomId(8),
      hostToken,
      lastActivity: Date.now(),
      settings: { ...DEFAULT_SETTINGS },
      phase: "lobby",
      players: [],
      roundNo: 0,
      round: null,
    };
    await this.save();
    return { ok: true, token: hostToken };
  }

  async info(): Promise<RoomInfoResponse | null> {
    if (!this.s) return null;
    const s = this.s;
    return {
      name: s.name,
      players: s.players.length,
      full: s.players.length >= LIMITS.maxPlayers,
      allAi: s.settings.allAi,
    };
  }

  async join(rawName: unknown, rawGenres: unknown): Promise<JoinResult> {
    const s = this.s;
    if (!s) return { ok: false, error: "部屋が見つかりません" };
    if (s.settings.allAi) return { ok: false, error: "この部屋は全員AIモードのため入れません" };
    const name = cleanText(rawName, LIMITS.nameMax);
    if (!name) return { ok: false, error: `名前は 1〜${LIMITS.nameMax} 文字で入力してください` };
    const genres = validGenres(rawGenres);
    if (!genres) return { ok: false, error: "興味のあるジャンルを 3 つ選んでください" };
    if (s.players.length >= LIMITS.maxPlayers) return { ok: false, error: "部屋が満員です" };
    if (sameName(name, "司会") || s.players.some((p) => sameName(p.name, name))) {
      return { ok: false, error: "その名前はこの部屋ですでに使われています" };
    }
    const player: Player = { id: randomId(8), token: randomId(), name, genres, score: 0 };
    s.players.push(player);
    s.lastActivity = Date.now();
    await this.save();
    this.broadcast();
    return { ok: true, token: player.token };
  }

  // ---- WebSocket ------------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected WebSocket", { status: 426 });
    const s = this.s;
    if (!s) return new Response("Room not found", { status: 404 });
    const token = new URL(request.url).searchParams.get("token") ?? "";
    let att: Attachment | null = null;
    if (token === s.hostToken) att = { id: s.hostId, role: "host" };
    else {
      const p = s.players.find((x) => x.token === token);
      if (p) att = { id: p.id, role: "player" };
    }
    if (!att) return new Response("Unknown session", { status: 403 });

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(att);
    this.sendTo(server, { type: "state", view: this.view(att) });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const s = this.s;
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!s || !att) {
      ws.close(1000, "room closed");
      return;
    }
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    // 退室済みのプレイヤー
    if (att.role === "player" && !s.players.some((p) => p.id === att.id)) {
      this.sendTo(ws, { type: "left" });
      ws.close(1000, "left");
      return;
    }

    const error = await this.handle(att, msg);
    if (error) this.sendTo(ws, { type: "error", message: error });
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    // 切断しても部屋には残す（再接続できるように）。
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
  }

  async alarm(): Promise<void> {
    const s = this.s;
    if (!s) return;
    const now = Date.now();
    if (now >= s.lastActivity + IDLE_MS) {
      await this.dissolve("しばらく操作がなかったため、部屋を解散しました");
      return;
    }
    const r = s.round;
    if (s.phase === "answering" && r && !r.closeWhenReady && now >= r.answerDeadline) {
      this.closeAnswering();
    } else if (s.phase === "voting" && r && r.voteDeadline !== null && now >= r.voteDeadline) {
      this.closeVoting();
    }
    await this.commit();
  }

  // ---- メッセージ処理 --------------------------------------------------------

  private async handle(att: Attachment, msg: ClientMessage): Promise<string | null> {
    const s = this.s!;
    const isHost = att.role === "host";
    s.lastActivity = Date.now();

    switch (msg.type) {
      case "chat":
        return this.chat(att, msg.text);

      case "leave":
        if (isHost) {
          await this.dissolve("司会が退室したため、部屋を解散しました");
          return null;
        }
        this.removePlayer(att.id);
        for (const ws of this.ctx.getWebSockets()) {
          const a = ws.deserializeAttachment() as Attachment | null;
          if (a?.id === att.id) {
            this.sendTo(ws, { type: "left" });
            ws.close(1000, "left");
          }
        }
        break;

      case "ask": {
        if (!isHost) return "司会だけが出題できます";
        if (s.phase !== "lobby" && s.phase !== "result") return "いまは出題できません";
        if (s.players.length < LIMITS.minPlayers) return `参加者が ${LIMITS.minPlayers} 人以上必要です`;
        const condition = cleanText(msg.condition, LIMITS.conditionMax);
        const initial = cleanText(msg.initial, 1);
        if (!condition) return "お題の条件を入力してください";
        if (!initial) return "頭文字を 1 文字入力してください";
        this.startRound(condition, initial);
        break;
      }

      case "submit": {
        const r = s.round;
        if (isHost || s.phase !== "answering" || !r || !r.participantIds.includes(att.id)) return "いまは回答できません";
        const reason = cleanText(msg.reason, LIMITS.reasonMax);
        if (!reason) return `理由を 1〜${LIMITS.reasonMax} 文字で入力してください`;
        if (att.id === r.werewolfId) {
          if (r.aiStatus !== "ready") return "人狼の回答を作っています。少し待ってください";
          r.werewolfReason = reason;
          r.werewolfSubmitted = true;
        } else {
          const answer = cleanText(msg.answer, LIMITS.answerMax);
          if (!answer) return `回答を 1〜${LIMITS.answerMax} 文字で入力してください`;
          r.answers[att.id] = { answer, reason };
        }
        this.maybeCloseAnswering();
        break;
      }

      case "vote": {
        const r = s.round;
        if (isHost || s.phase !== "voting" || !r || !r.participantIds.includes(att.id)) return "いまは投票できません";
        const entry = r.entries.find((e) => e.entryId === msg.entryId);
        if (!entry) return "その回答は見つかりません";
        if (!canVoteFor(entry, att.id)) return "その回答には投票できません";
        r.votes[att.id] = entry.entryId;
        this.maybeCloseVoting();
        break;
      }

      case "closeVoting":
        if (!isHost) return "司会だけが集計できます";
        if (s.phase !== "voting") return "いまは集計できません";
        this.closeVoting();
        break;

      case "settings": {
        if (!isHost) return "司会だけが設定を変えられます";
        if (s.phase === "answering" || s.phase === "voting") return "設定はラウンドとラウンドの間に変えてください";
        const settings = validSettings(msg.settings);
        if (!settings) return "設定の値が正しくありません";
        if (settings.allAi && !s.settings.allAi) {
          if (s.players.some((p) => !p.ai)) return "全員AIモードにするには、人間の参加者が退室している必要があります";
          s.players.push(...makeAiPlayers());
        } else if (!settings.allAi && s.settings.allAi) {
          s.players = s.players.filter((p) => !p.ai);
        }
        s.settings = settings;
        break;
      }

      case "endGame":
        if (!isHost) return "司会だけがゲームを終了できます";
        if (s.phase === "final") return null;
        s.round = null;
        s.phase = "final";
        break;

      case "newGame":
        if (!isHost) return "司会だけが新しいゲームを始められます";
        if (s.phase !== "final") return "ゲームを終了してから始めてください";
        for (const p of s.players) p.score = 0;
        s.roundNo = 0;
        s.round = null;
        s.phase = "lobby";
        break;

      default:
        return "不明な操作です";
    }

    await this.commit();
    return null;
  }

  private chat(att: Attachment, rawText: unknown): string | null {
    const s = this.s!;
    const isHost = att.role === "host";
    if (!isHost && s.phase !== "voting") return "参加者は投票中だけ発言できます";
    const text = cleanText(rawText, LIMITS.chatMax);
    if (!text) return `発言は 1〜${LIMITS.chatMax} 文字で入力してください`;
    const now = Date.now();
    if (now - (this.lastChat.get(att.id) ?? 0) < LIMITS.chatIntervalMs) return "続けて発言するには少し待ってください";
    this.lastChat.set(att.id, now);
    // 発言者は送らない（匿名）。司会の発言かどうかだけ付ける。
    const out: ServerMessage = { type: "chat", text, fromHost: isHost };
    for (const ws of this.ctx.getWebSockets()) this.sendTo(ws, out);
    return null;
  }

  // ---- ラウンド進行 ----------------------------------------------------------

  private startRound(condition: string, initial: string): void {
    const s = this.s!;
    const wolf = s.players[Math.floor(Math.random() * s.players.length)];
    s.roundNo += 1;
    const round: Round = {
      no: s.roundNo,
      condition,
      initial,
      prevPhase: s.phase,
      participantIds: s.players.map((p) => p.id),
      werewolfId: wolf.id,
      werewolfName: wolf.name,
      aiStatus: "pending",
      aiAnswer: null,
      werewolfReason: null,
      werewolfSubmitted: false,
      answers: {},
      answerDeadline: Date.now() + s.settings.answerSeconds * 1000,
      closeWhenReady: false,
      entries: [],
      votes: {},
      voteDeadline: null,
      result: null,
    };
    s.round = round;
    s.phase = "answering";
    const humans = s.settings.allAi
      ? s.players.filter((p) => p.ai && p.id !== wolf.id).map((p) => ({ id: p.id, name: p.name, genres: p.genres }))
      : [];
    this.ctx.waitUntil(this.runAi(round.no, condition, initial, wolf.genres, humans));
  }

  /** AI の呼び出しを AI_ATTEMPTS 回まで試す。全部失敗したら null。 */
  private async retry<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
    for (let i = 0; i < AI_ATTEMPTS; i++) {
      try {
        return await fn();
      } catch (err) {
        console.error(`${label} attempt ${i + 1} failed:`, err instanceof Error ? err.message : err);
      }
    }
    return null;
  }

  private notifyHost(message: string): void {
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a?.role === "host") this.sendTo(ws, { type: "error", message });
    }
  }

  private async runAi(
    roundNo: number,
    condition: string,
    initial: string,
    genres: string[],
    humans: (Persona & { id: string })[],
  ): Promise<void> {
    // 人狼の回答と、全員AIモードなら人間役の回答を並行して作る
    const [answer, humanAnswers] = await Promise.all([
      this.retry("Werewolf answer", () => generateWerewolfAnswer(this.env, condition, initial, genres)),
      humans.length > 0
        ? this.retry("Human answers", () => generateHumanAnswers(this.env, condition, initial, humans))
        : Promise.resolve([] as AiAnswer[]),
    ]);

    const s = this.s;
    const r = s?.round;
    // 待っている間にラウンドが変わった（ゲーム終了・解散など）
    if (!s || !r || r.no !== roundNo || s.phase !== "answering") return;

    if (answer && humanAnswers) {
      r.aiStatus = "ready";
      r.aiAnswer = answer;
      if (s.settings.allAi) {
        // AI の人狼は AI の理由のまま提出し、人間役も全員提出する
        r.werewolfSubmitted = true;
        humans.forEach((h, i) => (r.answers[h.id] = humanAnswers[i]));
      }
      if (r.closeWhenReady) this.closeAnswering();
      else this.maybeCloseAnswering();
    } else {
      // 出題を取り消して司会に知らせる
      s.phase = r.prevPhase;
      s.round = null;
      s.roundNo -= 1;
      this.notifyHost("AI の回答を作れなかったため、出題を取り消しました。もう一度出題してください");
    }
    await this.commit();
  }

  private presentIds(): Set<string> {
    return new Set(this.s!.players.map((p) => p.id));
  }

  private maybeCloseAnswering(): void {
    const s = this.s!;
    const r = s.round;
    if (!r || s.phase !== "answering" || !s.settings.closeWhenAllSubmitted || r.aiStatus !== "ready") return;
    const present = this.presentIds();
    const all = r.participantIds
      .filter((id) => present.has(id))
      .every((id) => (id === r.werewolfId ? r.werewolfSubmitted : id in r.answers));
    if (all) this.closeAnswering();
  }

  private closeAnswering(): void {
    const s = this.s!;
    const r = s.round;
    if (!r || s.phase !== "answering") return;
    if (r.aiStatus !== "ready" || !r.aiAnswer) {
      r.closeWhenReady = true;
      return;
    }
    const byId = new Map(s.players.map((p) => [p.id, p]));
    const entries: Entry[] = [];
    for (const [playerId, a] of Object.entries(r.answers)) {
      const p = byId.get(playerId);
      if (!p) continue;
      entries.push({ entryId: randomId(6), playerId, name: p.name, genres: p.genres, answer: a.answer, reason: a.reason, isWerewolf: false, duplicate: false });
    }
    const wolf = byId.get(r.werewolfId);
    entries.push({
      entryId: randomId(6),
      playerId: r.werewolfId,
      name: r.werewolfName,
      genres: wolf?.genres ?? [],
      answer: r.aiAnswer.answer,
      reason: r.werewolfReason ?? r.aiAnswer.reason,
      isWerewolf: true,
      duplicate: false,
    });
    markDuplicates(entries);
    r.entries = shuffle(entries);
    r.voteDeadline = s.settings.voteSeconds === null ? null : Date.now() + s.settings.voteSeconds * 1000;
    s.phase = "voting";
    if (s.settings.allAi) this.ctx.waitUntil(this.runAiVotes(r.no));
  }

  /** 全員AIモード: AI 参加者の投票を作って入れる。失敗したらランダムに入れる。 */
  private async runAiVotes(roundNo: number): Promise<void> {
    const s = this.s!;
    const r = s.round!;
    const entries = r.entries.map((e) => ({ ...e }));
    const voters: (Voter & { id: string })[] = s.players
      .filter((p) => p.ai && r.participantIds.includes(p.id))
      .map((p) => ({
        id: p.id,
        name: p.name,
        genres: p.genres,
        allowed: entries.flatMap((e, i) => (canVoteFor(e, p.id) ? [i] : [])),
      }))
      .filter((v) => v.allowed.length > 0);
    if (voters.length === 0) return;

    const chosen = await this.retry("AI votes", () =>
      chooseVotes(this.env, r.condition, r.initial, entries, voters),
    );

    const cur = this.s?.round;
    if (!this.s || !cur || cur.no !== roundNo || this.s.phase !== "voting") return;
    for (const v of voters) {
      if (v.id in cur.votes) continue;
      const idx = chosen?.get(v.name) ?? v.allowed[Math.floor(Math.random() * v.allowed.length)];
      cur.votes[v.id] = entries[idx].entryId;
    }
    if (!chosen) this.notifyHost("AI の投票を作れなかったため、AI はランダムに投票しました");
    this.maybeCloseVoting();
    await this.commit();
  }

  private maybeCloseVoting(): void {
    const s = this.s!;
    const r = s.round;
    if (!r || s.phase !== "voting") return;
    const present = this.presentIds();
    const voters = r.participantIds.filter(
      (id) => present.has(id) && r.entries.some((e) => canVoteFor(e, id)),
    );
    if (voters.length > 0 && voters.every((id) => id in r.votes)) this.closeVoting();
  }

  private closeVoting(): void {
    const s = this.s!;
    const r = s.round;
    if (!r || s.phase !== "voting") return;
    const present = this.presentIds();
    const participants = s.players.filter((p) => r.participantIds.includes(p.id) && present.has(p.id));
    const votes = Object.fromEntries(Object.entries(r.votes).filter(([id]) => present.has(id)));
    const out = scoreRound({
      entries: r.entries,
      votes,
      participants,
      werewolfId: r.werewolfId,
      scoring: s.settings.werewolfScoring,
    });
    for (const line of out.lines) {
      const p = s.players.find((x) => x.id === line.playerId);
      if (p) p.score += line.delta;
    }
    r.result = out;
    r.voteDeadline = null;
    s.phase = "result";
  }

  private removePlayer(id: string): void {
    const s = this.s!;
    s.players = s.players.filter((p) => p.id !== id);
    this.lastChat.delete(id);
    const r = s.round;
    if (!r) return;
    if (s.phase === "answering") {
      // 回答中の退室は提出しなかった扱い。人狼の回答は残す。
      delete r.answers[id];
      this.maybeCloseAnswering();
    } else if (s.phase === "voting") {
      delete r.votes[id];
      this.maybeCloseVoting();
    }
  }

  private async dissolve(reason: string): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      this.sendTo(ws, { type: "dissolved", reason });
      try {
        ws.close(1000, "dissolved");
      } catch {
        // ignore
      }
    }
    this.s = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  // ---- 保存・配信 ------------------------------------------------------------

  private async save(): Promise<void> {
    const s = this.s;
    if (!s) return;
    await this.ctx.storage.put("state", s);
    const r = s.round;
    let next = s.lastActivity + IDLE_MS;
    if (s.phase === "answering" && r && !r.closeWhenReady) next = Math.min(next, r.answerDeadline);
    if (s.phase === "voting" && r?.voteDeadline != null) next = Math.min(next, r.voteDeadline);
    await this.ctx.storage.setAlarm(next);
  }

  private async commit(): Promise<void> {
    if (!this.s) return;
    await this.save();
    this.broadcast();
  }

  private broadcast(): void {
    if (!this.s) return;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att) this.sendTo(ws, { type: "state", view: this.view(att) });
    }
  }

  private sendTo(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // 切断済み
    }
  }

  /** 受け手が見てよい情報だけを組み立てる（spec 5.2）。 */
  private view(att: Attachment): RoomView {
    const s = this.s!;
    const r = s.round;
    const isHost = att.role === "host";
    const me = s.players.find((p) => p.id === att.id);

    const players: PlayerView[] = s.players.map((p) => {
      const inRound = !!r && r.participantIds.includes(p.id);
      return {
        id: p.id,
        name: p.name,
        genres: p.genres,
        score: p.score,
        ai: p.ai,
        inRound,
        submitted:
          s.phase === "answering" && inRound && !!r &&
          (p.id === r.werewolfId ? r.werewolfSubmitted : p.id in r.answers),
        voted: s.phase === "voting" && inRound && !!r && p.id in r.votes,
      };
    });

    let round: RoundView | null = null;
    if (r && s.phase !== "final") {
      round = {
        no: r.no,
        condition: r.condition,
        initial: r.initial,
        answerDeadline: r.answerDeadline,
        voteDeadline: r.voteDeadline,
      };

      if (!isHost) {
        const inRound = r.participantIds.includes(att.id);
        const isWolf = inRound && att.id === r.werewolfId;
        const own = r.answers[att.id];
        round.me = {
          inRound,
          isWerewolf: isWolf,
          submitted: isWolf ? r.werewolfSubmitted : !!own,
          vote: r.votes[att.id],
        };
        if (isWolf) {
          round.me.aiStatus = r.aiStatus;
          if (r.aiAnswer) {
            round.me.fixedAnswer = r.aiAnswer.answer;
            round.me.answer = r.aiAnswer.answer;
            round.me.reason = r.werewolfReason ?? r.aiAnswer.reason;
          }
        } else if (own) {
          round.me.answer = own.answer;
          round.me.reason = own.reason;
        }
      } else {
        round.host = {
          werewolfId: r.werewolfId,
          werewolfName: r.werewolfName,
          aiStatus: r.aiStatus,
          aiAnswer: r.aiAnswer?.answer,
          aiReason: r.werewolfReason ?? r.aiAnswer?.reason,
        };
      }

      if (s.phase === "voting" || s.phase === "result") {
        const revealed = s.phase === "result";
        const showNames = revealed || isHost || s.settings.nameDisplay === "always";
        round.entries = r.entries.map((e): EntryView => {
          const v: EntryView = {
            entryId: e.entryId,
            answer: e.answer,
            reason: e.reason,
            duplicate: e.duplicate,
            mine: e.playerId === att.id,
          };
          if (showNames) {
            v.name = e.name;
            v.genres = e.genres;
          }
          if (revealed || isHost) v.isWerewolf = e.isWerewolf;
          if (revealed && r.result) {
            v.votes = r.result.votesByEntry[e.entryId] ?? 0;
            v.top = r.result.topEntryIds.includes(e.entryId);
          }
          return v;
        });
        if (revealed && r.result) round.result = { werewolfName: r.werewolfName, lines: r.result.lines };
      }
    }

    return {
      serverNow: Date.now(),
      you: { role: att.role, id: att.id, name: isHost ? "司会" : (me?.name ?? "") },
      room: { code: s.code, name: s.name },
      settings: s.settings,
      phase: s.phase,
      players,
      round,
    };
  }
}

/** 全員AIモードの AI 参加者を作る。名前とジャンルはランダム。 */
function makeAiPlayers(): Player[] {
  const names = shuffle([...AI_NAMES]).slice(0, ALL_AI_PLAYERS);
  return names.map((name) => ({
    id: randomId(8),
    token: randomId(), // 接続には使わないが、空にしない（空トークンでの接続を防ぐ）
    name,
    genres: shuffle([...GENRES]).slice(0, 3),
    score: 0,
    ai: true,
  }));
}
