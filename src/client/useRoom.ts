import { useCallback, useEffect, useRef, useState } from "react";
import type { ClientMessage, RoomView, ServerMessage } from "../shared/protocol";
import { api, ApiError, type Session } from "./api";

export interface ChatItem {
  key: number;
  text: string;
  fromHost: boolean;
}

export type Ended = { kind: "dissolved"; reason: string } | { kind: "left" } | { kind: "invalid"; reason: string };

/** 部屋への WebSocket 接続。切れたら再接続する。 */
export function useRoom(session: Session, onEnded: (e: Ended) => void) {
  const [view, setView] = useState<RoomView | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chats, setChats] = useState<ChatItem[]>([]);
  const [clockOffset, setClockOffset] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;

  useEffect(() => {
    let stopped = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let chatKey = 0;

    const finish = (e: Ended) => {
      stopped = true;
      endedRef.current(e);
    };

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(
        `${proto}://${location.host}/api/rooms/${session.code}/ws?token=${encodeURIComponent(session.token)}`,
      );
      wsRef.current = ws;
      let gotState = false;

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data as string) as ServerMessage;
        switch (msg.type) {
          case "state":
            gotState = true;
            retry = 0;
            setConnected(true);
            setClockOffset(msg.view.serverNow - Date.now());
            setView(msg.view);
            break;
          case "chat": {
            const key = ++chatKey;
            setChats((list) => [...list, { key, text: msg.text, fromHost: msg.fromHost }]);
            break;
          }
          case "error":
            setError(msg.message);
            break;
          case "dissolved":
            finish({ kind: "dissolved", reason: msg.reason });
            break;
          case "left":
            finish({ kind: "left" });
            break;
        }
      };

      ws.onclose = async () => {
        setConnected(false);
        if (stopped) return;
        if (!gotState) {
          // 一度もつながらなかった: 部屋がなくなったか、トークンが無効
          try {
            await api.roomInfo(session.code);
          } catch (e) {
            if (e instanceof ApiError && e.status === 404) {
              finish({ kind: "invalid", reason: "部屋が見つかりません。解散した可能性があります" });
              return;
            }
          }
          if (retry >= 3) {
            finish({ kind: "invalid", reason: "部屋に接続できませんでした" });
            return;
          }
        }
        retry += 1;
        timer = setTimeout(connect, Math.min(1000 * 2 ** retry, 10000));
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [session.code, session.token]);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    else setError("接続が切れています。再接続を待ってください");
  }, []);

  const dismissChat = useCallback((key: number) => {
    setChats((list) => list.filter((c) => c.key !== key));
  }, []);

  return { view, connected, error, clearError: () => setError(null), chats, dismissChat, send, clockOffset };
}

/** サーバの時計に合わせた残り秒数 */
export function useRemaining(deadline: number | null | undefined, clockOffset: number): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!deadline) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [deadline]);
  if (!deadline) return null;
  return Math.max(0, Math.ceil((deadline - (now + clockOffset)) / 1000));
}
