import { useState, type FormEvent } from "react";
import { GENRES, LIMITS } from "../shared/protocol";
import { api, clearSession, loadSession, saveSession, type Session } from "./api";
import { RoomScreen } from "./Room";

type Screen = { kind: "top"; notice?: string } | { kind: "create" } | { kind: "join" } | { kind: "room"; session: Session };

export function App() {
  const [screen, setScreen] = useState<Screen>(() => {
    const s = loadSession();
    return s ? { kind: "room", session: s } : { kind: "top" };
  });

  const enter = (session: Session) => {
    saveSession(session);
    setScreen({ kind: "room", session });
  };
  const toTop = (notice?: string) => {
    clearSession();
    setScreen({ kind: "top", notice });
  };

  return (
    <div className="app">
      {screen.kind === "top" && (
        <Top notice={screen.notice} onCreate={() => setScreen({ kind: "create" })} onJoin={() => setScreen({ kind: "join" })} />
      )}
      {screen.kind === "create" && <CreateRoom onDone={enter} onBack={() => setScreen({ kind: "top" })} />}
      {screen.kind === "join" && <JoinRoom onDone={enter} onBack={() => setScreen({ kind: "top" })} />}
      {screen.kind === "room" && <RoomScreen key={screen.session.token} session={screen.session} onExit={toTop} />}
    </div>
  );
}

function Top(props: { notice?: string; onCreate: () => void; onJoin: () => void }) {
  return (
    <main className="top">
      <h1 className="title">
        <span className="title-ball" aria-hidden>●</span>
        丸いもので人狼
      </h1>
      {props.notice && <p className="notice">{props.notice}</p>}
      <div className="top-buttons">
        <button className="primary big" onClick={props.onJoin}>部屋に入る</button>
        <button className="secondary big" onClick={props.onCreate}>部屋を作る</button>
      </div>
    </main>
  );
}

function CodeInput(props: { value: string; onChange: (v: string) => void }) {
  return (
    <input
      className="code-input"
      inputMode="numeric"
      autoComplete="off"
      maxLength={4}
      pattern="\d{4}"
      placeholder="0000"
      value={props.value}
      onChange={(e) => props.onChange(e.target.value.replace(/\D/g, "").slice(0, 4))}
      required
    />
  );
}

function CreateRoom(props: { onDone: (s: Session) => void; onBack: () => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token } = await api.createRoom({ code, name });
      props.onDone({ code, token });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="panel">
      <h2>部屋を作る</h2>
      <form onSubmit={submit} className="form">
        <label>
          暗証番号（4 桁）
          <CodeInput value={code} onChange={setCode} />
        </label>
        <label>
          部屋名
          <input value={name} maxLength={LIMITS.roomNameMax} onChange={(e) => setName(e.target.value)} required />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy || code.length !== 4 || !name.trim()}>作成して司会になる</button>
        <button type="button" className="link" onClick={props.onBack}>もどる</button>
      </form>
    </main>
  );
}

function JoinRoom(props: { onDone: (s: Session) => void; onBack: () => void }) {
  const [code, setCode] = useState("");
  const [roomName, setRoomName] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [genres, setGenres] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const checkCode = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const info = await api.roomInfo(code);
      if (info.allAi) throw new Error("この部屋は全員AIモードのため入れません");
      if (info.full) throw new Error("部屋が満員です");
      setRoomName(info.name);
    });
  };

  const join = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const { token } = await api.joinRoom(code, { name, genres });
      props.onDone({ code, token });
    });
  };

  const toggle = (g: string) =>
    setGenres((list) => (list.includes(g) ? list.filter((x) => x !== g) : list.length < 3 ? [...list, g] : list));

  if (roomName === null) {
    return (
      <main className="panel">
        <h2>部屋に入る</h2>
        <form onSubmit={checkCode} className="form">
          <label>
            暗証番号
            <CodeInput value={code} onChange={setCode} />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="primary" disabled={busy || code.length !== 4}>次へ</button>
          <button type="button" className="link" onClick={props.onBack}>もどる</button>
        </form>
      </main>
    );
  }

  return (
    <main className="panel">
      <h2>「{roomName}」に入る</h2>
      <form onSubmit={join} className="form">
        <label>
          あなたの名前
          <input value={name} maxLength={LIMITS.nameMax} onChange={(e) => setName(e.target.value)} required />
        </label>
        <fieldset>
          <legend>興味のあるジャンルを 3 つ（{genres.length}/3）</legend>
          <div className="genres">
            {GENRES.map((g) => (
              <button
                type="button"
                key={g}
                className={`chip ${genres.includes(g) ? "on" : ""}`}
                aria-pressed={genres.includes(g)}
                disabled={!genres.includes(g) && genres.length >= 3}
                onClick={() => toggle(g)}
              >
                {g}
              </button>
            ))}
          </div>
        </fieldset>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy || !name.trim() || genres.length !== 3}>入室する</button>
        <button type="button" className="link" onClick={() => setRoomName(null)}>もどる</button>
      </form>
    </main>
  );
}
