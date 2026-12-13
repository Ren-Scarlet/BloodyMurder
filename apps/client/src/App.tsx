import { useEffect, useMemo, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { BOARD_HEIGHT, BOARD_WIDTH, type GameState, type RoomSnapshot } from "../../../shared/game";

const SERVER_URL = import.meta.env.VITE_SERVER_URL || "http://localhost:3001";
const socket: Socket = io(SERVER_URL, { autoConnect: true });
type AckResult<T> = { ok: true; data: T } | { ok: false; error: string };

const names = ["樱之诗", "月下清风", "赤焰之翼", "星河"];
const portraits = ["sakura", "moon", "flame", "star"];
const demoCards = [
  { cost: 2, name: "幻影斩", desc: "造成 2 点伤害\n并获得 1 点移动力", art: "violet", symbol: "✧" },
  { cost: 1, name: "疾风步", desc: "移动 3 格", art: "blue", symbol: "➶" },
  { cost: 1, name: "守护", desc: "获得 3 点护盾", art: "gold", symbol: "◈" },
  { cost: 2, name: "烈焰斩", desc: "造成 3 点伤害", art: "red", symbol: "✦" },
  { cost: 1, name: "治愈之光", desc: "恢复 3 点生命", art: "green", symbol: "✥" },
];

function Portrait({ seat, large = false }: { seat: number; large?: boolean }) {
  return <div className={`portrait-art ${portraits[seat]} ${large ? "portrait-large" : ""}`}>
    <div className="portrait-hair"/><div className="portrait-face"><i/><b/></div><div className="portrait-neck"/><div className="portrait-clothes"/>
    <span className="portrait-flower">✿</span>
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
  const [selectedCard, setSelectedCard] = useState<number | null>(null);

  function openPreview() {
    const demo: GameState = { roomCode: "DEMO1", status: "playing", roundNumber: 1,
      turnOrder: ["demo-0","demo-1","demo-2","demo-3"], activePlayerId: "demo-0",
      players: [
        { id:"demo-0", displayName:names[0], seat:0, position:{x:3,y:4}, level:1, experience:2, energy:4, movement:5, handCount:6, isConnected:true },
        { id:"demo-1", displayName:names[1], seat:1, position:{x:4,y:12}, level:2, experience:3, energy:5, movement:5, handCount:7, isConnected:true },
        { id:"demo-2", displayName:names[2], seat:2, position:{x:11,y:4}, level:1, experience:1, energy:4, movement:5, handCount:6, isConnected:true },
        { id:"demo-3", displayName:names[3], seat:3, position:{x:10,y:12}, level:3, experience:0, energy:8, movement:5, handCount:8, isConnected:true },
      ]};
    setPreviewMode(true); setGameState(demo);
    setSnapshot({state:demo,isHost:true,myPlayerId:"demo-0"});
    setMessage("视觉预览模式 · 示例卡牌与玩家数据仅用于展示");
  }

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("preview") === "1") openPreview();
  }, []);

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => setConnected(false);
    const onRoomState = (state: GameState) => {
      setGameState(state);
      setSnapshot(current => current ? { ...current, state } : current);
    };
    socket.on("connect", onConnect); socket.on("disconnect", onDisconnect); socket.on("room:state", onRoomState);
    return () => { socket.off("connect", onConnect); socket.off("disconnect", onDisconnect); socket.off("room:state", onRoomState); };
  }, []);

  function createRoom() {
    socket.emit("room:create", { displayName }, (result: AckResult<RoomSnapshot>) => {
      if (!result.ok) return setMessage(result.error);
      setSnapshot(result.data); setGameState(result.data.state); setMessage("房间创建成功，请邀请另外三名玩家。");
    });
  }
  function joinRoom() {
    socket.emit("room:join", { displayName, roomCode: roomCodeInput }, (result: AckResult<RoomSnapshot>) => {
      if (!result.ok) return setMessage(result.error);
      setSnapshot(result.data); setGameState(result.data.state); setMessage("加入房间成功。");
    });
  }
  function startGame() {
    if (previewMode) return setMessage("视觉预览中，联机操作尚未启用。");
    socket.emit("game:start", {}, (result: AckResult<GameState>) => {
      if (!result.ok) return setMessage(result.error);
      setGameState(result.data); setMessage("对局开始！");
    });
  }
  function endTurn() {
    if (previewMode) return setMessage("视觉预览中，联机操作尚未启用。");
    socket.emit("turn:end", {}, (result: AckResult<GameState>) => {
      if (!result.ok) return setMessage(result.error);
      setGameState(result.data); setMessage("回合已结束。");
    });
  }

  const activePlayer = useMemo(() => gameState?.players.find(p => p.id === gameState.activePlayerId) ?? null, [gameState]);
  const myPlayer = gameState?.players.find(p => p.id === snapshot?.myPlayerId) ?? null;
  const isMyTurn = Boolean(myPlayer && gameState?.activePlayerId === myPlayer.id);
  const cells = useMemo(() => Array.from({length: BOARD_WIDTH * BOARD_HEIGHT}, (_,i) => ({x:i%BOARD_WIDTH,y:Math.floor(i/BOARD_WIDTH)})), []);

  if (!snapshot || !gameState) return <main className="entry-screen">
    <div className="entry-top"><span className="brand-crest">✥</span><span>BLOODY MURDER</span><span className={connected ? "status-on" : "status-off"}>● {connected ? "服务器已连接" : "正在连接服务器"}</span></div>
    <section className="entry-card"><div className="entry-emblem">BM</div><div className="eyebrow">FOUR SOULS · ONE BATTLEFIELD</div>
      <h1>血色决斗</h1><p>四名英灵集结，在樱花庭院中决出胜负。</p>
      <label>你的名字</label><input value={displayName} maxLength={16} onChange={e=>setDisplayName(e.target.value)} placeholder="输入玩家昵称"/>
      <button className="gold-button" disabled={!connected || !displayName.trim()} onClick={createRoom}>创建房间</button>
      <div className="entry-separator"><span>或者加入战局</span></div>
      <input value={roomCodeInput} maxLength={5} onChange={e=>setRoomCodeInput(e.target.value.toUpperCase())} placeholder="输入五位房间码"/>
      <button className="dark-button" disabled={!connected || !displayName.trim() || roomCodeInput.trim().length!==5} onClick={joinRoom}>加入房间</button>
      <button className="preview-button" onClick={openPreview}>进入战场视觉预览</button>
      <div className="entry-message" role="status">{message}</div>
    </section><div className="entry-foot">TACTICAL CARD BATTLE · 2 VS 2</div>
  </main>;

  const playerAtSeat = (seat:number) => gameState.players.find(p=>p.seat===seat);
  const playerPanel = (seat:number) => {
    const player=playerAtSeat(seat); const active=player?.id===gameState.activePlayerId; const mine=player?.id===snapshot.myPlayerId;
    return <section key={seat} className={`fighter-card seat-${seat} ${seat<2?"team-blue":"team-red"} ${active?"fighter-active":""} ${mine?"fighter-mine":""}`}>
      <Portrait seat={seat}/>
      <div className="fighter-info"><div className="fighter-name"><span className="team-ribbon">队伍 {seat<2?"A":"B"}</span><strong>{player?.displayName||"等待加入"}</strong></div>
        <div className="fighter-stats"><span><i className="gem-icon">◆</i><b>{player?.energy??"—"}</b></span><span><i className="boot-icon">♟</i><b>{player?.movement??"—"}</b></span><span><i className="book-icon">▤</i><b>{player?.handCount??"—"}</b></span></div>
        <div className="fighter-foot"><span>{player?(player.isConnected?"● 在线":"○ 断线"):"等待玩家"}</span>{mine&&<b>你</b>}{active&&<em>行动中</em>}</div>
      </div><div className="level-medallion">{player?.level??"—"}</div>
    </section>;
  };

  return <main className="battle-screen">
    <div className="scene-vignette"/>
    <header className="battle-topbar">
      <div className="top-left"><div className="gear-seal">⚙</div><div className="brand-plaque">血色决斗</div><div className="connection-pill"><i className={connected?"online-dot":"offline-dot"}/>{connected?"32ms":"连接中断"}</div></div>
      <div className="round-display"><small>THE BATTLE BEGINS</small><strong>第 {gameState.roundNumber} 回合</strong><span>{activePlayer?activePlayer.displayName+" 行动":"等待行动"}</span></div>
      <div className="top-actions"><span>▤　任务</span><span>☁　天气 · 晴天</span><span className="command-plaque">✥　令咒　✿</span></div>
    </header>
    <div className="arena-layout">
      <aside className="fighter-rail left-rail">{playerPanel(0)}{playerPanel(1)}</aside>
      <section className="battlefield-wrap">
        <div className="board-caption"><span>✥　樱 花 结 界　✥</span><small>十五乘十七 · 战术区域</small></div>
        <div className="battlefield-frame"><div className="board" style={{gridTemplateColumns:`repeat(${BOARD_WIDTH}, minmax(0, 1fr))`,gridTemplateRows:`repeat(${BOARD_HEIGHT}, minmax(0, 1fr))`}}>
          {cells.map(cell=>{const occupants=gameState.players.filter(p=>p.position.x===cell.x&&p.position.y===cell.y&&gameState.status==="playing");return <div className={`cell ${(cell.x+cell.y)%2?"cell-dark":"cell-light"} ${occupants.length?"cell-occupied":""}`} key={`${cell.x}-${cell.y}`} title={`(${cell.x+1}, ${cell.y+1})`}>{occupants.map(p=><span key={p.id} className={`player-token team-${p.seat<2?"a":"b"} ${p.id===gameState.activePlayerId?"active-token":""} ${p.id===snapshot.myPlayerId?"my-token":""}`}><span>{p.seat+1}</span></span>)}</div>})}
          <div className="board-watermark">✥</div>
        </div></div>
        <div className="board-legend"><span><i className="legend-a"/>队伍 A</span><span><i className="legend-b"/>队伍 B</span><span>✦ 当前行动玩家</span></div>
      </section>
      <aside className="fighter-rail right-rail">{playerPanel(2)}{playerPanel(3)}<section className="deck-counter"><div className="deck-icon">▤</div><div><b>牌堆</b><strong>32</strong></div><i/><div className="trash-icon">▥</div><div><b>弃牌堆</b><strong>0</strong></div></section></aside>
    </div>
    <section className="bottom-console">
      <div className="self-panel"><div className="self-frame"><Portrait seat={myPlayer?.seat??0} large/></div><div className="self-details"><small>YOUR CHARACTER</small><strong>{myPlayer?.displayName??"等待玩家"}</strong><span>等级 {myPlayer?.level??"—"}　经验 {myPlayer?.experience??"—"}</span><div className="self-resources"><b>◆ {myPlayer?.energy??"—"}</b><b>♟ {myPlayer?.movement??"—"}</b><b>▤ {myPlayer?.handCount??"—"}</b></div><div className="move-pips">{Array.from({length:5},(_,i)=><i key={i} className={i<(myPlayer?.movement??0)?"pip-on":""}/>)}</div></div></div>
      <div className="hand-zone"><div className="hand-heading"><span>手 牌</span><small>{myPlayer?myPlayer.handCount+" 张":"等待加入"}</small></div><div className="hand-cards">{demoCards.map((card,i)=><button key={card.name} className={`playing-card ${card.art} ${selectedCard===i?"card-selected":""}`} onClick={()=>setSelectedCard(selectedCard===i?null:i)}><div className="card-cost">{card.cost}</div><div className="card-art"><span>{card.symbol}</span><i/></div><div className="card-title">{card.name}</div><div className="card-desc">{card.desc.split("\n").map((line,j)=><span key={j}>{line}</span>)}</div></button>)}</div></div>
      <div className="turn-console"><div className="turn-hint">{isMyTurn?"轮到你行动":`等待 ${activePlayer?.displayName??"玩家"} 行动`}</div>{gameState.status==="lobby"?<button className="end-turn-button" disabled={gameState.players.length!==4||!snapshot.isHost} onClick={startGame}>开始<br/>对局</button>:<button className="end-turn-button" disabled={!isMyTurn} onClick={endTurn}>结束<br/>回合</button>}</div>
    </section>
    <div className="battle-message" role="status">{message}</div>
  </main>;
}
