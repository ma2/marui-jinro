import type {
  CreateRoomRequest,
  ErrorResponse,
  JoinRoomRequest,
  RoomInfoResponse,
  SessionResponse,
} from "../shared/protocol";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = (await res.json().catch(() => null)) as T | ErrorResponse | null;
  if (!res.ok) {
    const message = body && typeof body === "object" && "error" in body ? body.error : `エラーが起きました（${res.status}）`;
    throw new ApiError(message, res.status);
  }
  return body as T;
}

export const api = {
  createRoom: (req: CreateRoomRequest) =>
    call<SessionResponse>("/api/rooms", { method: "POST", body: JSON.stringify(req) }),
  roomInfo: (code: string) => call<RoomInfoResponse>(`/api/rooms/${code}`),
  joinRoom: (code: string, req: JoinRoomRequest) =>
    call<SessionResponse>(`/api/rooms/${code}/join`, { method: "POST", body: JSON.stringify(req) }),
};

// ---- セッション（再接続用のトークン）。spec 6 ----

export interface Session {
  code: string;
  token: string;
}

const KEY = "marui-session";

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function saveSession(session: Session): void {
  localStorage.setItem(KEY, JSON.stringify(session));
}

export function clearSession(): void {
  localStorage.removeItem(KEY);
}
