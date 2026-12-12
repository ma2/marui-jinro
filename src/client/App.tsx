import { useState, type FormEvent } from "react";
import { GENRES, LIMITS } from "../shared/protocol";
import { api, clearSession, loadSession, saveSession, type Session } from "./api";
import { RoomScreen } from "./Room";

type Screen =
  | { kind: "top"; notice?: string }
  | { kind: "howto" }
  | { kind: "create" }
  | { kind: "join" }
  | { kind: "room"; session: Session };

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
        <Top
          notice={screen.notice}
          onCreate={() => setScreen({ kind: "create" })}
          onJoin={() => setScreen({ kind: "join" })}
          onHowTo={() => setScreen({ kind: "howto" })}
        />
      )}
      {screen.kind === "howto" && <HowTo onBack={() => setScreen({ kind: "top" })} />}
      {screen.kind === "create" && <CreateRoom onDone={enter} onBack={() => setScreen({ kind: "top" })} />}
      {screen.kind === "join" && <JoinRoom onDone={enter} onBack={() => setScreen({ kind: "top" })} />}
      {screen.kind === "room" && <RoomScreen key={screen.session.token} session={screen.session} onExit={toTop} />}
    </div>
  );
}

function Top(props: { notice?: string; onCreate: () => void; onJoin: () => void; onHowTo: () => void }) {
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
      <button className="link" onClick={props.onHowTo}>遊び方</button>
    </main>
  );
}

function HowTo(props: { onBack: () => void }) {
  return (
    <main className="panel howto">
      <h2>遊び方</h2>

      <h3>どんなゲーム？</h3>
      <p>
        司会が出すお題（例:「まるいもので『ち』」）に合う言葉と、その理由を書くゲームです。
        参加者のうち 1 人は毎回<strong>人狼</strong>になり、AI が考えた回答を出します。
        みんなは「人狼ではなく、いちばん面白い」と思う回答に投票します。
      </p>

      <h3>準備</h3>
      <ol>
        <li>司会は「部屋を作る」で 4 桁の暗証番号と部屋名を決め、暗証番号をみんなに伝えます。</li>
        <li>参加者は「部屋に入る」で暗証番号を入れ、名前と興味のあるジャンルを 3 つ選びます。</li>
        <li>参加者が {LIMITS.minPlayers} 人以上そろったら始められます（最大 {LIMITS.maxPlayers} 人）。</li>
      </ol>

      <h3>1 ラウンドの流れ</h3>
      <ol>
        <li><strong>出題</strong>: 司会が条件と頭文字を入れてお題を出します。</li>
        <li><strong>回答</strong>: 制限時間内に、お題に合う言葉と理由を書いて提出します。人狼に選ばれた人の画面には AI の回答が入っています。回答は変えられませんが、理由は書き直せます。</li>
        <li><strong>投票</strong>: 全員の回答が並びます。人狼ではなく、いちばん面白いと思う回答に 1 票入れます。自分の回答と、ほかの人とかぶった回答には投票できません。</li>
        <li><strong>結果</strong>: 得票と、人狼が誰だったかが発表されます。</li>
      </ol>

      <h3>得点</h3>
      <ul>
        <li>いちばん票を集めた回答（人狼以外）を書いた人: +1 点（同数なら全員）</li>
        <li>人狼の回答に投票してしまった人: -1 点</li>
        <li>ほかの人や人狼とかぶった回答: そのラウンドは 0 点</li>
        <li>人狼: 票が入ると点がもらえます（入り方は部屋の設定によります）</li>
      </ul>
      <p>ラウンド数は決まっていません。司会が「ゲーム終了」を押すと最終結果が出ます。</p>

      <h3>チャット</h3>
      <p>投票中は誰でも匿名で発言できます。司会はいつでも発言できます。</p>

      <h3>全員AIモード</h3>
      <p>司会がひとりで遊べるモードです。部屋の設定でオンにすると、AI 5 人が参加者になって回答と投票をします。</p>

      <button className="primary" onClick={props.onBack}>トップにもどる</button>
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
