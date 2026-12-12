// Types and constants shared by the Worker and the React client.

export const GENRES = [
  "食べ物", "お菓子・スイーツ", "飲み物", "料理", "動物",
  "植物", "自然・天気", "宇宙", "乗り物", "スポーツ",
  "アウトドア", "音楽", "映画", "アニメ", "漫画",
  "ゲーム", "本・文学", "美術・アート", "ファッション", "美容",
  "家具・インテリア", "文房具", "家電・ガジェット", "道具・工具", "おもちゃ",
  "歴史", "科学", "旅行・地理", "仕事", "学校",
] as const;

export const LIMITS = {
  minPlayers: 3,
  maxPlayers: 50,
  nameMax: 20,
  roomNameMax: 30,
  conditionMax: 20,
  answerMax: 30,
  reasonMax: 200,
  chatMax: 100,
  chatIntervalMs: 2000,
  answerSecondsMin: 10,
  answerSecondsMax: 600,
  voteSecondsMin: 10,
  voteSecondsMax: 600,
} as const;

export const CHAT_POPUP_MS = { player: 5000, host: 10000 } as const;
export const CHAT_POPUP_MAX = 5;

export type WerewolfScoring = "perVote" | "flat" | "none";
export type NameDisplay = "afterVoting" | "always";

export interface Settings {
  answerSeconds: number;
  closeWhenAllSubmitted: boolean;
  /** null = 制限時間なし */
  voteSeconds: number | null;
  nameDisplay: NameDisplay;
  werewolfScoring: WerewolfScoring;
  /** 全員AIモード: 参加者は AI 5 人（うち 1 人が人狼）。人間は司会だけ */
  allAi: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  answerSeconds: 60,
  closeWhenAllSubmitted: true,
  voteSeconds: null,
  nameDisplay: "afterVoting",
  werewolfScoring: "perVote",
  allAi: false,
};

/** 全員AIモードの AI 参加者の人数 */
export const ALL_AI_PLAYERS = 5;

export type Phase = "lobby" | "answering" | "voting" | "result" | "final";
export type AiStatus = "pending" | "ready" | "failed";

// ---- client -> server -------------------------------------------------------

export type ClientMessage =
  | { type: "ask"; condition: string; initial: string }
  | { type: "submit"; answer: string; reason: string }
  | { type: "vote"; entryId: string }
  | { type: "closeVoting" }
  | { type: "settings"; settings: Settings }
  | { type: "endGame" }
  | { type: "newGame" }
  | { type: "leave" }
  | { type: "chat"; text: string };

// ---- server -> client -------------------------------------------------------

export interface PlayerView {
  id: string;
  name: string;
  genres: string[];
  score: number;
  /** AI の参加者（全員AIモード） */
  ai?: boolean;
  /** このラウンドに参加しているか（途中入室なら false） */
  inRound: boolean;
  submitted: boolean;
  voted: boolean;
}

export interface EntryView {
  entryId: string;
  answer: string;
  reason: string;
  /** 名前を出してよいときだけ入る */
  name?: string;
  genres?: string[];
  duplicate: boolean;
  mine: boolean;
  // 以下は結果発表のときだけ入る
  votes?: number;
  isWerewolf?: boolean;
  top?: boolean;
}

export interface ScoreLine {
  playerId: string;
  name: string;
  delta: number;
  notes: string[];
}

export interface RoundView {
  no: number;
  condition: string;
  initial: string;
  answerDeadline: number;
  voteDeadline: number | null;
  /** 参加者本人から見た情報 */
  me?: {
    inRound: boolean;
    isWerewolf: boolean;
    aiStatus?: AiStatus;
    /** 人狼の回答（AI 作成） */
    fixedAnswer?: string;
    answer?: string;
    reason?: string;
    submitted: boolean;
    vote?: string;
  };
  /** 司会だけに見える情報 */
  host?: {
    werewolfId: string;
    werewolfName: string;
    aiStatus: AiStatus;
    aiAnswer?: string;
    aiReason?: string;
  };
  entries?: EntryView[];
  result?: {
    werewolfName: string;
    lines: ScoreLine[];
  };
}

export interface RoomView {
  serverNow: number;
  you: { role: "host" | "player"; id: string; name: string };
  room: { code: string; name: string };
  settings: Settings;
  phase: Phase;
  players: PlayerView[];
  round: RoundView | null;
}

export type ServerMessage =
  | { type: "state"; view: RoomView }
  | { type: "chat"; text: string; fromHost: boolean }
  | { type: "error"; message: string }
  | { type: "dissolved"; reason: string }
  | { type: "left" };

// ---- HTTP -------------------------------------------------------------------

export interface CreateRoomRequest { code: string; name: string }
export interface JoinRoomRequest { name: string; genres: string[] }
export interface SessionResponse { token: string }
export interface RoomInfoResponse { name: string; players: number; full: boolean; allAi: boolean }
export interface ErrorResponse { error: string }
