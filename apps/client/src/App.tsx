import { useEffect, useMemo, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  type GameState,
  type RoomSnapshot,
} from "../../../shared/game";

const SERVER_URL = import.meta.env.VITE_SERVER_URL || "http://localhost:3001";
const socket: Socket = io(SERVER_URL, { autoConnect: true });

type AckResult<T> = { ok: true; data: T } | { ok: false; error: string };

export default function App() {
  const [connected, setConnected] = useState(socket.connected);
  const [displayName, setDisplayName] = useState("");
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [message, setMessage] = useState("");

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
      setSnapshot(result.data);
      setGameState(result.data.state);
      setMessage("房间创建成功，把房间码发给另外三名玩家吧。");
    });
  }

  function joinRoom() {
    socket.emit("room:join", { displayName, roomCode: roomCodeInput }, (result: AckResult<RoomSnapshot>) => {
      if (!result.ok) return setMessage(result.error);
      setSnapshot(result.data);
      setGameState(result.data.state);
      setMessage("加入房间成功。");
    });
  }

  function startGame() {
    socket.emit("game:start", {}, (result: AckResult<GameState>) => {
      if (!result.ok) return setMessage(result.error);
      setGameState(result.data);
      setMessage("对局开始！");
    });
  }

  function endTurn() {
    socket.emit("turn:end", {}, (result: AckResult<GameState>) => {
      if (!result.ok) return setMessage(result.error);
      setGameState(result.data);
      setMessage("回合已结束。");
    });
  }

  const activePlayer = useMemo(
    () => gameState?.players.find((player) => player.id === gameState.activePlayerId) ?? null,
    [gameState],
  );
  const myPlayer = gameState?.players.find((player) => player.id === snapshot?.myPlayerId) ?? null;
  const isMyTurn = Boolean(myPlayer && gameState?.activePlayerId === myPlayer.id);
  const cells = useMemo(
    () => Array.from({ length: BOARD_WIDTH * BOARD_HEIGHT }, (_, index) => ({
      x: index % BOARD_WIDTH,
      y: Math.floor(index / BOARD_WIDTH),
    })),
    [],
  );

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <div className="eyebrow">2 VS 2 CARD BATTLE</div>
          <h1>Bloody Murder</h1>
        </div>
        <div className={`connection ${connected ? "online" : "offline"}`}>
          <span />{connected ? "服务器已连接" : "正在连接服务器"}
        </div>
      </header>

      {!snapshot || !gameState ? (
        <section className="join-panel">
          <div className="panel-copy">
            <div className="eyebrow">NEW MATCH</div>
            <h2>进入战场</h2>
            <p>创建一个房间，或输入朋友分享的房间码加入。</p>
          </div>
          <label className="field-label">玩家昵称</label>
          <input value={displayName} maxLength={16} onChange={(event) => setDisplayName(event.target.value)} placeholder="输入昵称" />
          <div className="join-actions">
            <button className="primary-button" disabled={!connected} onClick={createRoom}>创建房间</button>
            <div className="join-divider">或</div>
            <input className="room-input" value={roomCodeInput} maxLength={5} onChange={(event) => setRoomCodeInput(event.target.value.toUpperCase())} placeholder="五位房间码" />
            <button className="secondary-button" disabled={!connected || roomCodeInput.trim().length !== 5} onClick={joinRoom}>加入房间</button>
          </div>
          <p className="message" role="status">{message}</p>
        </section>
      ) : (
        <div className="game-layout">
          <section className="board-panel">
            <div className="section-heading">
              <div>
                <div className="eyebrow">BATTLEFIELD · 15 × 17</div>
                <h2>{gameState.status === "lobby" ? "等待玩家加入" : `第 ${gameState.roundNumber} 大回合`}</h2>
              </div>
              <div className="room-code"><span>房间码</span><strong>{gameState.roomCode}</strong></div>
            </div>
            <div className="board" style={{ gridTemplateColumns: `repeat(${BOARD_WIDTH}, minmax(0, 1fr))` }}>
              {cells.map((cell) => {
                const occupants = gameState.players.filter((player) => player.position.x === cell.x && player.position.y === cell.y && gameState.status === "playing");
                return (
                  <div className={`cell ${occupants.length ? "occupied" : ""}`} key={`${cell.x}-${cell.y}`} title={`(${cell.x + 1}, ${cell.y + 1})`}>
                    {occupants.map((player) => (
                      <span className={`player-token ${player.id === gameState.activePlayerId ? "active-token" : ""} ${player.id === snapshot.myPlayerId ? "my-token" : ""}`} key={player.id}>
                        {player.seat + 1}
                      </span>
                    ))}
                  </div>
                );
              })}
            </div>
            <div className="board-legend">
              <span><i className="legend-dot mine" />你</span>
              <span><i className="legend-dot active" />当前行动玩家</span>
              <span>玩家可以处于同一格</span>
            </div>
          </section>

          <aside className="side-panel">
            <section className="info-card">
              <div className="eyebrow">PLAYERS · {gameState.players.length}/4</div>
              <h3>玩家席位</h3>
              <div className="player-list">
                {[0, 1, 2, 3].map((seat) => {
                  const player = gameState.players.find((item) => item.seat === seat);
                  return (
                    <div className={`player-row ${player?.id === gameState.activePlayerId ? "turn-row" : ""}`} key={seat}>
                      <div className="seat-number">{seat + 1}</div>
                      <div className="player-meta">
                        <strong>{player?.displayName ?? "等待加入"}</strong>
                        <span>{player ? (player.isConnected ? "在线" : "已断线") : "空席位"}</span>
                      </div>
                      {player?.id === snapshot.myPlayerId && <span className="you-tag">你</span>}
                      {player?.id === gameState.activePlayerId && <span className="turn-tag">行动中</span>}
                    </div>
                  );
                })}
              </div>
            </section>

            {gameState.status === "lobby" ? (
              <section className="info-card action-card">
                <h3>准备开始</h3>
                <p>四名玩家加入后，房主即可开始。出生点与起始行动顺序会随机分配。</p>
                {snapshot.isHost ? (
                  <button className="primary-button full-width" disabled={gameState.players.length !== 4} onClick={startGame}>开始对局</button>
                ) : <div className="waiting-note">等待房主开始对局…</div>}
              </section>
            ) : (
              <section className="info-card action-card">
                <div className="eyebrow">CURRENT TURN</div>
                <h3>{activePlayer ? `${activePlayer.displayName} 的回合` : "等待行动"}</h3>
                {myPlayer && (
                  <div className="resource-grid">
                    <div><span>等级</span><strong>{myPlayer.level}</strong></div>
                    <div><span>经验</span><strong>{myPlayer.experience}</strong></div>
                    <div><span>能量</span><strong>{myPlayer.energy}</strong></div>
                    <div><span>移动力</span><strong>{myPlayer.movement}</strong></div>
                    <div><span>手牌</span><strong>{myPlayer.handCount}</strong></div>
                  </div>
                )}
                <button className="primary-button full-width" disabled={!isMyTurn} onClick={endTurn}>结束我的回合</button>
                {!isMyTurn && <div className="waiting-note">等待当前玩家行动…</div>}
              </section>
            )}
            <p className="message" role="status">{message}</p>
          </aside>
        </div>
      )}
      <footer>原型开发中 · 当前仅包含房间、棋盘与基础回合轮转</footer>
    </main>
  );
}
