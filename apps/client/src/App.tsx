import { useEffect, useMemo, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { BOARD_HEIGHT, BOARD_WIDTH, type GameState, type RoomSnapshot } from "../../../shared/game";

const SERVER_URL = import.meta.env.VITE_SERVER_URL || "http://localhost:3001";
const socket: Socket = io(SERVER_URL, { autoConnect: true });
type AckResult<T> = { ok: true; data: T } | { ok: false; error: string };

const seatNames = ["青鸾", "月下清风", "赤焰", "星河"];
const seatColors = ["blue", "blue", "red", "red"];

function PlayerPortrait({ seat, active, mine }: { seat: number; active: boolean; mine: boolean }) {
  return <div className={`portrait portrait-${seat} ${active ? "portrait-active" : ""} ${mine ? "portrait-mine" : ""}`}>
    <span>{["鸾", "月", "焰", "星"][seat]}</span>
  </div>;
}

export default function App() {
  const [connected, setConnected] = useState(socket.connected);
  const [displayName, setDisplayName] = useState("");
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [message, setMessage] = useState("");
  const [previewMode, setPreviewMode] = useState(false);

  function openPreview() {
    const demo: GameState = { roomCode: "DEMO1", status: "playing", roundNumber: 1, turnOrder: ["demo-0","demo-1","demo-2","demo-3"], activePlayerId: "demo-0", players: [
      { id:"demo-0", displayName:"樱之诗", seat:0, position:{x:3,y:4}, level:1, experience:2, energy:4, movement:5, handCount:6, isConnected:true },
      { id:"demo-1", displayName:"月下清风", seat:1, position:{x:4,y:12}, level:2, experience:3, energy:5, movement:5, handCount:7, isConnected:true },
      { id:"demo-2", displayName:"赤焰之翼", seat:2, position:{x:11,y:4}, level:1, experience:1, energy:4, movement:5, handCount:6, isConnected:true },
      { id:"demo-3", displayName:"星河", seat:3, position:{x:10,y:12}, level:3, experience:0, energy:8, movement:5, handCount:8, isConnected:true },
    ]};
    setPreviewMode(true); setGameState(demo); setSnapshot({state:demo,isHost:true,myPlayerId:"demo-0"}); setMessage("界面预览模式：示例数据不会保存，也不是真实联机。");
  }

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("preview") === "1") openPreview();
  }, []);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    const onRoomState = (state: GameState) => {
      setGameState(state);
      setSnapshot((current) => current ? { ...current, state } : current);
    };
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("room:state", onRoomState);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("room:state", onRoomState);
    };
  }, []);

  function createRoom() {
    socket.emit("room:create", { displayName }, (result: AckResult<RoomSnapshot>) => {
      if (!result.ok) return setMessage(result.error);
      setSnapshot(result.data); setGameState(result.data.state); setMessage("房间创建成功，把房间码分享给另外三名玩家吧。");
    });
  }
  function joinRoom() {
    socket.emit("room:join", { displayName, roomCode: roomCodeInput }, (result: AckResult<RoomSnapshot>) => {
      if (!result.ok) return setMessage(result.error);
      setSnapshot(result.data); setGameState(result.data.state); setMessage("加入房间成功。");
    });
  }
  function startGame() {
    if (previewMode) { setMessage("预览模式中，对局流程尚未连接。"); return; }
    socket.emit("game:start", {}, (result: AckResult<GameState>) => {
      if (!result.ok) return setMessage(result.error);
      setGameState(result.data); setMessage("对局开始！");
    });
  }
  function endTurn() {
    if (previewMode) { setMessage("这是界面预览，真实回合操作将在联机服务器接入后生效。"); return; }
    socket.emit("turn:end", {}, (result: AckResult<GameState>) => {
      if (!result.ok) return setMessage(result.error);
      setGameState(result.data); setMessage("回合已结束。");
    });
  }

  const activePlayer = useMemo(() => gameState?.players.find(p => p.id === gameState.activePlayerId) ?? null, [gameState]);
  const myPlayer = gameState?.players.find(p => p.id === snapshot?.myPlayerId) ?? null;
  const isMyTurn = Boolean(myPlayer && gameState?.activePlayerId === myPlayer.id);
  const cells = useMemo(() => Array.from({ length: BOARD_WIDTH * BOARD_HEIGHT }, (_, index) => ({ x: index % BOARD_WIDTH, y: Math.floor(index / BOARD_WIDTH) })), []);

  if (!snapshot || !gameState) return <main className="entry-screen">
    <div className="entry-top"><span className="sigil">✦</span><span>BLOODY MURDER</span><span className={connected ? "status-on" : "status-off"}>● {connected ? "服务器已连接" : "正在连接服务器"}</span></div>
    <section className="entry-card">
      <div className="entry-emblem">BM</div><div className="eyebrow">FOUR SOULS · ONE BATTLEFIELD</div>
      <h1>血色决斗</h1><p>四人集结，决战棋盘。创建一场对局，或加入已有战局。</p>
      <label>你的名字</label><input value={displayName} maxLength={16} onChange={e => setDisplayName(e.target.value)} placeholder="输入玩家昵称" />
      <button className="gold-button" disabled={!connected || !displayName.trim()} onClick={createRoom}>创建房间</button>
      <div className="entry-separator"><span>或者加入战局</span></div>
      <input value={roomCodeInput} maxLength={5} onChange={e => setRoomCodeInput(e.target.value.toUpperCase())} placeholder="输入五位房间码" />
      <button className="dark-button" disabled={!connected || !displayName.trim() || roomCodeInput.trim().length !== 5} onClick={joinRoom}>加入房间</button>\n      <button className="preview-button" onClick={openPreview}>先看看完整战场界面</button>
      <div className="entry-message" role="status">{message}</div>
    </section>
    <div className="entry-foot">TACTICAL CARD BATTLE · 2 VS 2</div>
  </main>;

  const playerAtSeat = (seat: number) => gameState.players.find(p => p.seat === seat);
  const playerPanel = (seat: number) => {
    const player = playerAtSeat(seat);
    const active = player?.id === gameState.activePlayerId;
    const mine = player?.id === snapshot.myPlayerId;
    return <section key={seat} className={`fighter-card ${seatColors[seat]} ${active ? "fighter-active" : ""} ${mine ? "fighter-mine" : ""}`}>
      <PlayerPortrait seat={seat} active={Boolean(active)} mine={Boolean(mine)} />
      <div className="fighter-info">
        <div className="fighter-name"><span className="team-ribbon">{seat < 2 ? "队伍 A" : "队伍 B"}</span><strong>{player?.displayName || "等待加入"}</strong></div>
        <div className="fighter-stats">
          <span title="能量">✧ <b>{player?.energy ?? "—"}</b></span>
          <span title="移动力">♟ <b>{player?.movement ?? "—"}</b></span>
          <span title="手牌">▤ <b>{player?.handCount ?? "—"}</b></span>
        </div>
        <div className="fighter-foot"><span>{player ? (player.isConnected ? "● 在线" : "○ 断线") : "等待玩家"}</span>{mine && <b>你</b>}{active && <em>行动中</em>}</div>
      </div>
      <div className="level-medallion">{player?.level ?? "—"}</div>
    </section>;
  };

  return <main className="battle-screen">
    <header className="battle-topbar">
      <div className="brand-mark"><span>✦</span><b>血色决斗</b></div>
      <div className="connection-pill"><i className={connected ? "online-dot" : "offline-dot"} />{connected ? "连接稳定" : "连接中断"}</div>
      <div className="round-display"><small>THE BATTLE BEGINS</small><strong>第 {gameState.roundNumber} 大回合</strong><span>{activePlayer ? `当前：${activePlayer.displayName}` : "等待行动顺序"}</span></div>
      <div className="top-actions"><span>📜 任务</span><span>☁ 天气 · 待定</span><span>✧ 令咒</span><b>房间 {gameState.roomCode}</b></div>
    </header>

    <div className="arena-layout">
      <aside className="fighter-rail left-rail">{playerPanel(0)}{playerPanel(1)}</aside>
      <section className="battlefield-wrap">
        <div className="board-caption"><span>✦ 战 场 ✦</span><small>15 × 17 · 八方向棋盘</small></div>
        <div className="battlefield-frame">
          <div className="board" style={{ gridTemplateColumns: `repeat(${BOARD_WIDTH}, minmax(0, 1fr))` }}>
            {cells.map(cell => {
              const occupants = gameState.players.filter(p => p.position.x === cell.x && p.position.y === cell.y && gameState.status === "playing");
              return <div className={`cell ${(cell.x + cell.y) % 2 ? "cell-dark" : "cell-light"} ${occupants.length ? "cell-occupied" : ""}`} key={`${cell.x}-${cell.y}`} title={`(${cell.x + 1}, ${cell.y + 1})`}>
                {occupants.map(p => <span key={p.id} className={`player-token team-${p.seat < 2 ? "a" : "b"} ${p.id === gameState.activePlayerId ? "active-token" : ""} ${p.id === snapshot.myPlayerId ? "my-token" : ""}`}>{p.seat + 1}</span>)}
              </div>;
            })}
            <div className="board-watermark">✧</div>
          </div>
        </div>
        <div className="board-legend"><span><i className="legend-a" />队伍 A</span><span><i className="legend-b" />队伍 B</span><span>金色边框：当前行动玩家</span></div>
      </section>
      <aside className="fighter-rail right-rail">{playerPanel(2)}{playerPanel(3)}
        <section className="deck-counter"><span>▤</span><div><b>牌堆</b><strong>—</strong></div><span className="counter-divider" /><span>▧</span><div><b>弃牌堆</b><strong>—</strong></div></section>
      </aside>
    </div>

    <section className="bottom-console">
      <div className="self-panel">
        <div className="self-portrait"><span>{myPlayer ? ["鸾","月","焰","星"][myPlayer.seat] : "?"}</span></div>
        <div className="self-details"><small>YOUR CHARACTER</small><strong>{myPlayer?.displayName ?? "等待玩家"}</strong><span>等级 {myPlayer?.level ?? "—"}　经验 {myPlayer?.experience ?? "—"}</span>
          <div className="self-resources"><b>✧ {myPlayer?.energy ?? "—"}</b><b>♟ {myPlayer?.movement ?? "—"}</b><b>▤ {myPlayer?.handCount ?? "—"}</b></div>
        </div>
      </div>
      <div className="hand-zone">
        <div className="hand-heading"><span>手 牌</span><small>{myPlayer ? `${myPlayer.handCount} 张` : "等待加入"}</small></div>
        <div className="hand-placeholder">{Array.from({length: Math.min(myPlayer?.handCount ?? 0, 8)}, (_, i) => <div className={`card-back card-back-${i % 4}`} key={i}><span>✦</span><small>待接入卡牌数据</small></div>)}{(!myPlayer || myPlayer.handCount === 0) && <span className="empty-hand">当前没有手牌</span>}</div>
      </div>
      <div className="turn-console">
        {gameState.status === "lobby" ? <><div className="turn-hint">等待四名玩家集结</div>{snapshot.isHost ? <button className="end-turn-button" disabled={gameState.players.length !== 4} onClick={startGame}>开始对局</button> : <div className="waiting-host">等待房主开始</div>}</> :
          <><div className="turn-hint">{isMyTurn ? "轮到你行动" : `等待 ${activePlayer?.displayName ?? "玩家"} 行动`}</div><button className="end-turn-button" disabled={!isMyTurn} onClick={endTurn}>结束<br/>回合</button></>}
      </div>
    </section>
    <div className="battle-message" role="status">{message}</div>
  </main>;
}
