import { useEffect, useState, type FormEvent } from "react";
import {
  ALL_AI_PLAYERS,
  CHAT_POPUP_MAX,
  CHAT_POPUP_MS,
  LIMITS,
  type ClientMessage,
  type EntryView,
  type PlayerView,
  type RoomView,
  type Settings,
} from "../shared/protocol";
import type { Session } from "./api";
import { useRemaining, useRoom, type ChatItem, type Ended } from "./useRoom";

type Send = (msg: ClientMessage) => void;

export function RoomScreen(props: { session: Session; onExit: (notice?: string) => void }) {
  const onEnded = (e: Ended) => {
    if (e.kind === "left") props.onExit();
    else props.onExit(e.reason);
  };
  const room = useRoom(props.session, onEnded);
  const { view, send } = room;

  if (!view) {
    return (
      <main className="panel">
        <p>部屋に接続しています…</p>
        <button className="link" onClick={() => props.onExit()}>TOP にもどる</button>
      </main>
    );
  }

  const isHost = view.you.role === "host";

  return (
    <div className="room">
      <header className="room-header">
        <div>
          <div className="room-name">{view.room.name}</div>
          <div className="room-meta">
            暗証番号 {view.room.code} ・ {isHost ? "司会" : view.you.name}
            {!room.connected && <span className="offline">（再接続中…）</span>}
          </div>
        </div>
        <LeaveButton isHost={isHost} onLeave={() => send({ type: "leave" })} />
      </header>

      {room.error && (
        <div className="error-bar" role="alert">
          {room.error}
          <button className="link" onClick={room.clearError}>閉じる</button>
        </div>
      )}

      <ChatPopups chats={room.chats} onDismiss={room.dismissChat} />

      <main className="room-main">
        {isHost ? <HostView view={view} send={send} offset={room.clockOffset} /> : <PlayerView view={view} send={send} offset={room.clockOffset} />}
      </main>

      <PlayerList view={view} />
      <ChatInput view={view} send={send} />
    </div>
  );
}

function LeaveButton(props: { isHost: boolean; onLeave: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return <button className="secondary small" onClick={() => setConfirming(true)}>部屋を出る</button>;
  }
  return (
    <div className="leave-confirm">
      <span>{props.isHost ? "部屋を解散します。よいですか？" : "退室しますか？"}</span>
      <button className="danger small" onClick={props.onLeave}>{props.isHost ? "解散する" : "退室する"}</button>
      <button className="link small" onClick={() => setConfirming(false)}>やめる</button>
    </div>
  );
}

// ---- 共通の部品 -----------------------------------------------------------------

function Topic(props: { condition: string; initial: string; no: number }) {
  return (
    <div className="topic">
      <div className="topic-no">第 {props.no} ラウンド</div>
      <div className="topic-text">
        {props.condition}なもので<span className="topic-initial">"{props.initial}"</span>
      </div>
    </div>
  );
}

function Timer(props: { deadline: number | null | undefined; offset: number; label: string }) {
  const left = useRemaining(props.deadline, props.offset);
  if (left === null) return null;
  return (
    <div className={`timer ${left <= 10 ? "hurry" : ""}`}>
      {props.label} あと <strong>{left}</strong> 秒
    </div>
  );
}

function EntryCard(props: { entry: EntryView; selected?: boolean; onVote?: () => void; reveal?: boolean }) {
  const e = props.entry;
  const classes = ["entry"];
  if (props.selected) classes.push("selected");
  if (e.duplicate) classes.push("dup");
  if (props.reveal && e.isWerewolf) classes.push("wolf");
  if (props.reveal && e.top) classes.push("top");
  const votable = props.onVote && !e.duplicate && !e.mine;
  return (
    <li className={classes.join(" ")}>
      <div className="entry-answer">
        {e.answer}
        {e.mine && <span className="tag">あなた</span>}
        {e.duplicate && <span className="tag">重複</span>}
        {e.isWerewolf && <span className="tag wolf-tag">人狼</span>}
        {props.reveal && e.top && <span className="tag top-tag">最多得票</span>}
      </div>
      <div className="entry-reason">{e.reason}</div>
      {e.name && (
        <div className="entry-name">
          {e.name}
          {e.genres && e.genres.length > 0 && <span className="genres-inline">（{e.genres.join("・")}）</span>}
        </div>
      )}
      {e.votes !== undefined && <div className="entry-votes">{e.votes} 票</div>}
      {votable && (
        <button className={props.selected ? "primary small" : "secondary small"} onClick={props.onVote}>
          {props.selected ? "投票中" : "これに投票"}
        </button>
      )}
    </li>
  );
}

function ResultView(props: { view: RoomView }) {
  const r = props.view.round;
  if (!r?.entries || !r.result) return null;
  const lines = [...r.result.lines].sort((a, b) => b.delta - a.delta);
  return (
    <section>
      <Topic condition={r.condition} initial={r.initial} no={r.no} />
      <p className="wolf-reveal">人狼は <strong>{r.result.werewolfName}</strong> さんでした</p>
      <ul className="entries">
        {[...r.entries].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0)).map((e) => (
          <EntryCard key={e.entryId} entry={e} reveal />
        ))}
      </ul>
      <h3>このラウンドの得点</h3>
      <table className="score-table">
        <tbody>
          {lines.map((l) => (
            <tr key={l.playerId}>
              <td>{l.name}</td>
              <td className={l.delta > 0 ? "plus" : l.delta < 0 ? "minus" : ""}>{l.delta > 0 ? `+${l.delta}` : l.delta}</td>
              <td className="notes">{l.notes.join(" / ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function FinalView(props: { view: RoomView }) {
  const ranked = [...props.view.players].sort((a, b) => b.score - a.score);
  let rank = 0;
  let prev: number | null = null;
  return (
    <section>
      <h2>最終結果</h2>
      <ol className="ranking">
        {ranked.map((p, i) => {
          if (p.score !== prev) rank = i + 1;
          prev = p.score;
          return (
            <li key={p.id} className={rank === 1 ? "winner" : ""}>
              <span className="rank">{rank} 位</span>
              <span>{p.name}</span>
              <span className="score">{p.score} 点</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ---- 司会 -----------------------------------------------------------------------

function HostView(props: { view: RoomView; send: Send; offset: number }) {
  const { view, send, offset } = props;
  const r = view.round;
  const canAsk = view.phase === "lobby" || view.phase === "result";

  return (
    <>
      {view.phase === "answering" && r?.host && (
        <section>
          <Topic condition={r.condition} initial={r.initial} no={r.no} />
          <Timer deadline={r.answerDeadline} offset={offset} label="回答締切まで" />
          <div className="host-wolf">
            人狼: <strong>{r.host.werewolfName}</strong>
            <div>
              {r.host.aiStatus === "pending" && "人狼の回答を作っています…"}
              {r.host.aiStatus === "ready" && (
                <>
                  回答「{r.host.aiAnswer}」 理由「{r.host.aiReason}」
                </>
              )}
            </div>
          </div>
          <SubmitStatus players={view.players} field="submitted" label="提出" />
        </section>
      )}

      {view.phase === "voting" && r && (
        <section>
          <Topic condition={r.condition} initial={r.initial} no={r.no} />
          <Timer deadline={r.voteDeadline} offset={offset} label="投票締切まで" />
          <ul className="entries">
            {r.entries?.map((e) => <EntryCard key={e.entryId} entry={e} />)}
          </ul>
          <SubmitStatus players={view.players} field="voted" label="投票" />
          <button className="primary" onClick={() => send({ type: "closeVoting" })}>集計する</button>
        </section>
      )}

      {view.phase === "result" && <ResultView view={view} />}
      {view.phase === "final" && (
        <>
          <FinalView view={view} />
          <button className="primary" onClick={() => send({ type: "newGame" })}>新しいゲームを始める（点を 0 に戻す）</button>
        </>
      )}

      {view.phase === "lobby" && !view.settings.allAi && (
        <p className="hint">
          参加者が {LIMITS.minPlayers} 人以上そろったら出題できます（いま {view.players.length} 人）。暗証番号 <strong>{view.room.code}</strong> を伝えてください。
        </p>
      )}
      {view.phase === "lobby" && view.settings.allAi && (
        <p className="hint">全員AIモードです。AI {view.players.length} 人が回答と投票をします。お題を出してください。</p>
      )}

      {canAsk && <AskForm send={send} disabled={view.players.length < LIMITS.minPlayers} />}
      {view.phase !== "answering" && view.phase !== "voting" && (
        <SettingsForm settings={view.settings} send={send} hasHumans={view.players.some((p) => !p.ai)} />
      )}
      {view.phase !== "final" && (
        <button className="secondary" onClick={() => send({ type: "endGame" })}>ゲーム終了（最終結果を出す）</button>
      )}
    </>
  );
}

function SubmitStatus(props: { players: PlayerView[]; field: "submitted" | "voted"; label: string }) {
  const inRound = props.players.filter((p) => p.inRound);
  const done = inRound.filter((p) => p[props.field]).length;
  return (
    <details className="status">
      <summary>
        {props.label}済み {done}/{inRound.length}
      </summary>
      <ul>
        {inRound.map((p) => (
          <li key={p.id}>
            {p[props.field] ? "✔" : "…"} {p.name}
          </li>
        ))}
      </ul>
    </details>
  );
}

function AskForm(props: { send: Send; disabled: boolean }) {
  const [condition, setCondition] = useState("");
  const [initial, setInitial] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    props.send({ type: "ask", condition: condition.trim(), initial: initial.trim() });
  };
  return (
    <form className="ask form" onSubmit={submit}>
      <h3>お題を出す</h3>
      <div className="ask-row">
        <input
          placeholder="まるい"
          value={condition}
          maxLength={LIMITS.conditionMax}
          onChange={(e) => setCondition(e.target.value)}
          required
        />
        <span>もので「</span>
        <input
          className="initial-input"
          placeholder="ち"
          value={initial}
          maxLength={1}
          onChange={(e) => setInitial(e.target.value)}
          required
        />
        <span>」</span>
      </div>
      <button className="primary" disabled={props.disabled || !condition.trim() || !initial.trim()}>出題する</button>
    </form>
  );
}

function SettingsForm(props: { settings: Settings; send: Send; hasHumans: boolean }) {
  const [s, setS] = useState(props.settings);
  useEffect(() => setS(props.settings), [props.settings]);
  const changed = JSON.stringify(s) !== JSON.stringify(props.settings);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((prev) => ({ ...prev, [k]: v }));

  return (
    <details className="settings">
      <summary>設定</summary>
      <div className="form">
        <label>
          回答の制限時間（秒）
          <input
            type="number"
            min={LIMITS.answerSecondsMin}
            max={LIMITS.answerSecondsMax}
            value={s.answerSeconds}
            onChange={(e) => set("answerSeconds", Number(e.target.value))}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={s.closeWhenAllSubmitted}
            onChange={(e) => set("closeWhenAllSubmitted", e.target.checked)}
          />
          全員が提出したら締め切る
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={s.voteSeconds !== null}
            onChange={(e) => set("voteSeconds", e.target.checked ? 60 : null)}
          />
          投票に制限時間を設ける
        </label>
        {s.voteSeconds !== null && (
          <label>
            投票の制限時間（秒）
            <input
              type="number"
              min={LIMITS.voteSecondsMin}
              max={LIMITS.voteSecondsMax}
              value={s.voteSeconds}
              onChange={(e) => set("voteSeconds", Number(e.target.value))}
            />
          </label>
        )}
        <label>
          回答者の名前
          <select value={s.nameDisplay} onChange={(e) => set("nameDisplay", e.target.value as Settings["nameDisplay"])}>
            <option value="afterVoting">投票中は伏せて、集計後に出す</option>
            <option value="always">最初から出す</option>
          </select>
        </label>
        <label>
          人狼の得点
          <select
            value={s.werewolfScoring}
            onChange={(e) => set("werewolfScoring", e.target.value as Settings["werewolfScoring"])}
          >
            <option value="perVote">入った票 1 つにつき +1</option>
            <option value="flat">1 票でも入れば +1</option>
            <option value="none">なし</option>
          </select>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={s.allAi}
            disabled={!s.allAi && props.hasHumans}
            onChange={(e) => set("allAi", e.target.checked)}
          />
          全員AIモード（AI {ALL_AI_PLAYERS} 人が参加し、うち 1 人が人狼。人間は入室できない）
        </label>
        {!s.allAi && props.hasHumans && <p className="hint">人間の参加者がいる間は全員AIモードにできません。</p>}
        <button className="primary" disabled={!changed} onClick={() => props.send({ type: "settings", settings: s })}>
          設定を保存
        </button>
      </div>
    </details>
  );
}

// ---- 参加者 ---------------------------------------------------------------------

function PlayerView(props: { view: RoomView; send: Send; offset: number }) {
  const { view, send, offset } = props;
  const r = view.round;
  const me = r?.me;

  if (view.phase === "lobby") return <p className="hint">司会がお題を出すのを待っています…</p>;
  if (view.phase === "final") return <FinalView view={view} />;
  if (view.phase === "result") return <ResultView view={view} />;
  if (!r || !me) return null;

  if (!me.inRound) {
    return (
      <section>
        <Topic condition={r.condition} initial={r.initial} no={r.no} />
        <p className="hint">次のラウンドから参加します。</p>
        {view.phase === "voting" && (
          <ul className="entries">
            {r.entries?.map((e) => <EntryCard key={e.entryId} entry={e} />)}
          </ul>
        )}
      </section>
    );
  }

  if (view.phase === "answering") {
    return (
      <section>
        <Topic condition={r.condition} initial={r.initial} no={r.no} />
        <Timer deadline={r.answerDeadline} offset={offset} label="回答締切まで" />
        <AnswerForm key={r.no} view={view} send={send} />
      </section>
    );
  }

  // voting
  return (
    <section>
      <Topic condition={r.condition} initial={r.initial} no={r.no} />
      <Timer deadline={r.voteDeadline} offset={offset} label="投票締切まで" />
      <p className="hint">「人狼ではなく」「いちばん面白い」と思う回答に投票してください。</p>
      <ul className="entries">
        {r.entries?.map((e) => (
          <EntryCard
            key={e.entryId}
            entry={e}
            selected={me.vote === e.entryId}
            onVote={() => send({ type: "vote", entryId: e.entryId })}
          />
        ))}
      </ul>
    </section>
  );
}

function AnswerForm(props: { view: RoomView; send: Send }) {
  const me = props.view.round!.me!;
  const [answer, setAnswer] = useState(me.answer ?? "");
  const [reason, setReason] = useState(me.reason ?? "");
  const [touched, setTouched] = useState(false);

  // 人狼の回答ができたら、まだ触っていなければ書き込む
  useEffect(() => {
    if (me.isWerewolf && me.fixedAnswer) {
      setAnswer(me.fixedAnswer);
      if (!touched) setReason(me.reason ?? "");
    }
  }, [me.isWerewolf, me.fixedAnswer]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: FormEvent) => {
    e.preventDefault();
    props.send({ type: "submit", answer: answer.trim(), reason: reason.trim() });
  };

  const waitingAi = me.isWerewolf && me.aiStatus !== "ready";

  return (
    <form className="form answer-form" onSubmit={submit}>
      {me.isWerewolf && (
        <div className="wolf-banner">
          あなたは<strong>人狼</strong>です。回答はコンピュータが考えたもので、変えられません。理由は書き直せます。
          ほかの人に見破られないようにしましょう。
        </div>
      )}
      <label>
        回答
        <input
          value={waitingAi ? "" : answer}
          placeholder={waitingAi ? "生成中…" : ""}
          maxLength={LIMITS.answerMax}
          readOnly={me.isWerewolf}
          onChange={(e) => setAnswer(e.target.value)}
          required
        />
      </label>
      <label>
        理由
        <textarea
          value={reason}
          maxLength={LIMITS.reasonMax}
          rows={3}
          disabled={waitingAi}
          onChange={(e) => {
            setTouched(true);
            setReason(e.target.value);
          }}
          required
        />
      </label>
      <button className="primary" disabled={waitingAi || !answer.trim() || !reason.trim()}>
        {me.submitted ? "書き直して提出" : "提出する"}
      </button>
      {me.submitted && <p className="ok">提出しました。締切までは書き直せます。</p>}
    </form>
  );
}

// ---- 参加者一覧・チャット ---------------------------------------------------------

function PlayerList(props: { view: RoomView }) {
  const players = [...props.view.players].sort((a, b) => b.score - a.score);
  return (
    <details className="player-list">
      <summary>参加者 {players.length} 人</summary>
      <ul>
        {players.map((p) => (
          <li key={p.id} className={p.id === props.view.you.id ? "me" : ""}>
            <span className="p-name">
              {p.name}
              {p.ai && <span className="ai-badge">AI</span>}
            </span>
            <span className="genres-inline">{p.genres.join("・")}</span>
            <span className="score">{p.score} 点</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ChatInput(props: { view: RoomView; send: Send }) {
  const [text, setText] = useState("");
  const isHost = props.view.you.role === "host";
  const enabled = isHost || props.view.phase === "voting";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    props.send({ type: "chat", text: text.trim() });
    setText("");
  };
  return (
    <form className="chat-input" onSubmit={submit}>
      <input
        value={text}
        maxLength={LIMITS.chatMax}
        disabled={!enabled}
        placeholder={enabled ? (isHost ? "司会として発言（全員に表示）" : "匿名で発言") : "投票中だけ発言できます"}
        onChange={(e) => setText(e.target.value)}
      />
      <button className="primary small" disabled={!enabled || !text.trim()}>送信</button>
    </form>
  );
}

function ChatPopups(props: { chats: ChatItem[]; onDismiss: (key: number) => void }) {
  const visible = props.chats.slice(-CHAT_POPUP_MAX);
  // 表示しきれない古いものは捨てる
  useEffect(() => {
    for (const c of props.chats.slice(0, -CHAT_POPUP_MAX)) props.onDismiss(c.key);
  }, [props.chats, props.onDismiss]);
  return (
    <div className="chat-popups" aria-live="polite">
      {visible.map((c) => (
        <ChatPopup key={c.key} item={c} onDone={() => props.onDismiss(c.key)} />
      ))}
    </div>
  );
}

function ChatPopup(props: { item: ChatItem; onDone: () => void }) {
  useEffect(() => {
    const id = setTimeout(props.onDone, props.item.fromHost ? CHAT_POPUP_MS.host : CHAT_POPUP_MS.player);
    return () => clearTimeout(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`chat-popup ${props.item.fromHost ? "from-host" : ""}`}>
      {props.item.fromHost && <span className="host-label">司会</span>}
      {props.item.text}
    </div>
  );
}
