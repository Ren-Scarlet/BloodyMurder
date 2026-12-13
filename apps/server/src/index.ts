import cors from "cors";
import express from "express";
import { createServer } from "node:http";
import { randomInt } from "node:crypto";
import { Server, type Socket } from "socket.io";
import {
  BASE_MOVEMENT,
  BOARD_HEIGHT,
  BOARD_WIDTH,
  DEFAULT_ENERGY_CAP,
  PLAYER_COUNT,
  STARTING_ENERGY,
  STARTING_HAND_SIZE,
  type GameState,
  type PlayerState,
} from "../../../shared/game.js";

const PORT = Number(process.env.PORT ?? 3001);
const app = express();
app.use(cors({ origin: true }));
app.get("/health", (_req, res) => res.json({ ok: true, service: "bloody-murder-server" }));

const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: true } });

interface Room {
  state: GameState;
  hostPlayerId: string;
}

type Ack = (result: { ok: true; data: unknown } | { ok: false; error: string }) => void;
const rooms = new Map<string, Room>();

function makeRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  do {
    code = Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function makePlayer(id: string, displayName: string, seat: number): PlayerState {
  return {
    id,
    displayName: displayName.trim().slice(0, 16) || `玩家 ${seat + 1}`,
    seat,
    position: { x: 0, y: 0 },
    level: 1,
    experience: 0,
    energy: STARTING_ENERGY,
    movement: BASE_MOVEMENT,
    handCount: STARTING_HAND_SIZE,
    isConnected: true,
  };
}

function emitRoom(room: Room): void {
  io.to(room.state.roomCode).emit("room:state", room.state);
}

function getRoomForSocket(socket: Socket): Room | undefined {
  const roomCode = socket.data.roomCode as string | undefined;
  return roomCode ? rooms.get(roomCode) : undefined;
}

io.on("connection", (socket) => {
  socket.on("room:create", (payload: { displayName?: string }, ack: Ack) => {
    const roomCode = makeRoomCode();
    const player = makePlayer(socket.id, payload?.displayName ?? "房主", 0);
    const state: GameState = {
      roomCode,
      status: "lobby",
      roundNumber: 0,
      players: [player],
      turnOrder: [],
      activePlayerId: null,
    };
    const room: Room = { state, hostPlayerId: socket.id };
    rooms.set(roomCode, room);
    socket.data.roomCode = roomCode;
    socket.join(roomCode);
    ack({ ok: true, data: { state, isHost: true, myPlayerId: socket.id } });
    emitRoom(room);
  });

  socket.on("room:join", (payload: { roomCode?: string; displayName?: string }, ack: Ack) => {
    const roomCode = (payload?.roomCode ?? "").trim().toUpperCase();
    const room = rooms.get(roomCode);
    if (!room) return ack({ ok: false, error: "找不到这个房间，请检查房间码。" });
    if (room.state.status !== "lobby") return ack({ ok: false, error: "对局已经开始，暂时不能加入。" });
    if (room.state.players.length >= PLAYER_COUNT) return ack({ ok: false, error: "房间已满。" });
    if (socket.data.roomCode) return ack({ ok: false, error: "你已经在一个房间里了。" });

    const seat = room.state.players.length;
    room.state.players.push(makePlayer(socket.id, payload?.displayName ?? "玩家", seat));
    socket.data.roomCode = roomCode;
    socket.join(roomCode);
    ack({ ok: true, data: { state: room.state, isHost: false, myPlayerId: socket.id } });
    emitRoom(room);
  });

  socket.on("game:start", (_payload: unknown, ack: Ack) => {
    const room = getRoomForSocket(socket);
    if (!room) return ack({ ok: false, error: "你还没有加入房间。" });
    if (room.hostPlayerId !== socket.id) return ack({ ok: false, error: "只有房主可以开始游戏。" });
    if (room.state.players.length !== PLAYER_COUNT) return ack({ ok: false, error: "需要四名玩家全部加入才能开始。" });

    const players = [...room.state.players];
    for (const player of players) {
      // 玩家允许同格，因此出生点随机分配，不强制去重。
      player.position = { x: randomInt(BOARD_WIDTH), y: randomInt(BOARD_HEIGHT) };
      player.energy = STARTING_ENERGY;
      player.movement = BASE_MOVEMENT;
      player.handCount = STARTING_HAND_SIZE;
    }
    const turnOrder = players.map((player) => player.id);
    for (let i = turnOrder.length - 1; i > 0; i -= 1) {
      const j = randomInt(i + 1);
      [turnOrder[i], turnOrder[j]] = [turnOrder[j], turnOrder[i]];
    }

    room.state.status = "playing";
    room.state.roundNumber = 1;
    room.state.players = players;
    room.state.turnOrder = turnOrder;
    room.state.activePlayerId = turnOrder[0];
    ack({ ok: true, data: room.state });
    emitRoom(room);
  });

  socket.on("turn:end", (_payload: unknown, ack: Ack) => {
    const room = getRoomForSocket(socket);
    if (!room || room.state.status !== "playing") return ack({ ok: false, error: "当前没有进行中的对局。" });
    if (room.state.activePlayerId !== socket.id) return ack({ ok: false, error: "还没有轮到你行动。" });

    const currentIndex = room.state.turnOrder.indexOf(socket.id);
    const nextIndex = (currentIndex + 1) % room.state.turnOrder.length;
    if (nextIndex === 0) {
      room.state.roundNumber += 1;
      for (const player of room.state.players) {
        player.movement = BASE_MOVEMENT;
        player.handCount = [6, 7, 8][player.level - 1];
        const levelRecovery = [2, 3, 4][player.level - 1];
        player.energy = Math.min(DEFAULT_ENERGY_CAP, player.energy + levelRecovery);
      }
      // 每个大回合结束后，起始玩家顺时针轮换到下一席位。
      const firstPlayer = room.state.turnOrder.shift();
      if (firstPlayer) room.state.turnOrder.push(firstPlayer);
      room.state.activePlayerId = room.state.turnOrder[0] ?? null;
    } else {
      room.state.activePlayerId = room.state.turnOrder[nextIndex];
    }
    ack({ ok: true, data: room.state });
    emitRoom(room);
  });

  socket.on("disconnect", () => {
    const room = getRoomForSocket(socket);
    if (!room) return;
    const player = room.state.players.find((item) => item.id === socket.id);
    if (player) {
      player.isConnected = false;
      emitRoom(room);
    }
  });
});

httpServer.listen(PORT, () => {
  console.log(`Bloody Murder server listening on http://localhost:${PORT}`);
});
