import {
  CABINET_ROOMS,
  ENTRY_ROOM,
  EXIT_ROOM,
  HUNTING_GROUND_SCALE,
  OBSTACLE_ROOMS,
  PHONE_ROOMS,
  ROOMS,
  TOTEM_ROOMS,
  WEAPON_ROOMS,
} from '../game/rooms';
import type { RoomId } from '../game/types';
import { EXECUTION_METHODS } from '../game/execution/sites';
import { createSeededRandom } from '../game/random';

/**
 * 实时模式的物理空间。
 *
 * 回合制里的房间只是图上的一个节点；这里要把它变成真正能走过去的地方。
 * 好在地图生成器（rooms.ts 的 buildLayout）本来就是用 BSP 把建筑切成互不重叠的
 * 整数格矩形，门只出现在物理共边的房间之间——这份数据直接就是一张平面图。
 *
 * 于是：房间格 → 世界像素，共边且互为邻居 → 开门洞，共边但不是邻居 → 实墙。
 */

/**
 * 一个地图格对应的世界像素。
 *
 * 回合制里 1 格就是 1 个房间节点；实时模式下 1 格必须够走几步，
 * 否则 150px/s 的人会一步跨过一整间屋。16×12 格 × 110 ≈ 1760×1320，
 * 和参考实现的 1800×1180 是同一个量级，追击和绕圈才有意义。
 */
export const UNIT = 110;
/** 墙体厚度。 */
export const WALL = 14;
/** 房间地板边缘到墙内的安全内缩。 */
export const INSET = 32;
/** 门洞宽度范围。 */
const DOOR_MIN = 68;
const DOOR_MAX = 116;

let worldGeneration = 0;
let worldRandomSource = createSeededRandom(Date.now());
/** 稳定哈希只用于固定门网属性；家具与可互动设施使用每局随机源。 */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}
function worldRandom(): number {
  return worldRandomSource();
}
function shuffleWorld<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(worldRandom() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type PropKind =
  | 'furniture'
  | 'locker'
  | 'phone'
  | 'weapon'
  | 'pallet'
  | 'totem'
  | 'itemBox'
  | 'generator'
  | 'executionSite';

/**
 * 门的状态。
 *
 * 原作的房间之间是有门的：木门可以撞开（1 AP），电子门锁要先切断对应区域电力，
 * 或者硬撞。实时版把这些都做成实物——门是挡人、挡视线、会响的东西，
 * 而不是墙上的一个装饰洞。
 */
export type DoorState = 'open' | 'closed' | 'locked' | 'broken';

export interface Door {
  id: string;
  /** 门洞在世界里的矩形（含墙厚）。 */
  x: number;
  y: number;
  w: number;
  h: number;
  side: 'n' | 's' | 'e' | 'w';
  /** 门两侧的房间。 */
  a: RoomId;
  b: RoomId;
  state: DoorState;
  hp: number;
  maxHp: number;
  /** 开合动画：1 = 完全关闭，0 = 完全打开。 */
  closed: number;
  /** 电子锁所属回路；普通木门为 null。 */
  circuit: string | null;
  /** 门轴在左半还是右半，纯粹为了画出来不一样。 */
  flip: boolean;
}

/** 一条配电回路：板上的电闸控制它，毁掉电闸这片的电子锁与照明一起失效。 */
export interface PowerCircuit {
  id: string;
  name: string;
  room: RoomId;
  breaker: Rect;
  broken: boolean;
  /** 断电后变暗的房间。 */
  rooms: RoomId[];
}

export interface Prop extends Rect {
  id: string;
  kind: PropKind;
  name: string;
  room: RoomId;
  /** 高家具挡视线；矮家具只挡路。 */
  tall: boolean;
  /** 木板/图腾/道具箱/发电机可以被杀手砸掉。 */
  broken: boolean;
  /** 木板是否已经放下来挡路。没放下之前只是靠墙的备用板，不参与碰撞与寻路。 */
  down: boolean;
  hp: number;
  /** 道具箱：还能翻几次；被砸毁后归零。 */
  charges?: number;
  executionMethodId?: string;
}

export interface WorldRoom {
  id: RoomId;
  name: string;
  desc: string;
  /** 世界像素矩形，不含墙。 */
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  neighbors: RoomId[];
}

export interface World {
  rooms: WorldRoom[];
  roomById: Map<RoomId, WorldRoom>;
  walls: Rect[];
  doors: Door[];
  circuits: PowerCircuit[];
  props: Prop[];
  width: number;
  height: number;
  entry: WorldRoom;
  exit: WorldRoom;
  /** 出口大门区域，站进去按住 E 撤离。 */
  gate: Rect;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** 某个格子属于哪间房（BSP 保证不重叠，线性查表足够快）。 */
function roomAtCell(rooms: WorldRoom[], col: number, row: number, unit: number): WorldRoom | null {
  for (const room of rooms) {
    const c = Math.round(room.x / unit);
    const r = Math.round(room.y / unit);
    if (col >= c && col < c + Math.round(room.w / unit) && row >= r && row < r + Math.round(room.h / unit)) {
      return room;
    }
  }
  return null;
}

interface EdgeHit {
  room: WorldRoom | null;
  /** 与当前房间共边的长度（格）。 */
  overlap: number;
  /** 对方房间在这条共享边上的起点（格）。 */
  start: number;
}

function neighborsAcross(
  rooms: WorldRoom[],
  room: WorldRoom,
  side: 'n' | 's' | 'e' | 'w',
  unit: number,
): EdgeHit[] {
  const col = Math.round(room.x / unit);
  const row = Math.round(room.y / unit);
  const cols = Math.round(room.w / unit);
  const rows = Math.round(room.h / unit);
  const hits: EdgeHit[] = [];

  if (side === 'n' || side === 's') {
    const probe = side === 'n' ? row - 1 : row + rows;
    let cursor = col;
    while (cursor < col + cols) {
      const found = roomAtCell(rooms, cursor, probe, unit);
      if (!found) {
        cursor += 1;
        continue;
      }
      const start = cursor;
      while (cursor < col + cols && roomAtCell(rooms, cursor, probe, unit) === found) cursor += 1;
      hits.push({ room: found, overlap: cursor - start, start });
    }
    return hits;
  }

  const probe = side === 'w' ? col - 1 : col + cols;
  let cursor = row;
  while (cursor < row + rows) {
    const found = roomAtCell(rooms, probe, cursor, unit);
    if (!found) {
      cursor += 1;
      continue;
    }
    const start = cursor;
    while (cursor < row + rows && roomAtCell(rooms, probe, cursor, unit) === found) cursor += 1;
    hits.push({ room: found, overlap: cursor - start, start });
  }
  return hits;
}

export function buildWorld(): World {
  // 场景摆设使用独立随机流，不消耗战斗/NPC 决策的随机序列。
  worldGeneration += 1;
  worldRandomSource = createSeededRandom((Date.now() + worldGeneration * 0x85ebca6b) >>> 0);
  const rooms: WorldRoom[] = ROOMS.map((room) => ({
    id: room.id,
    name: room.name,
    desc: room.desc,
    x: room.cell.left * UNIT,
    y: room.cell.top * UNIT,
    w: room.cell.width * UNIT,
    h: room.cell.height * UNIT,
    cx: 0,
    cy: 0,
    neighbors: [...room.neighbors],
  }));
  rooms.forEach((room) => {
    room.cx = room.x + room.w / 2;
    room.cy = room.y + room.h / 2;
  });

  const roomById = new Map(rooms.map((room) => [room.id, room]));
  const walls: Rect[] = [];
  const doors: Door[] = [];
  const doorKeys = new Set<string>();
  const seen = new Set<string>();
  const pushWall = (x: number, y: number, w: number, h: number) => {
    if (w <= 0.5 || h <= 0.5) return;
    const key = `${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)}`;
    if (seen.has(key)) return;
    seen.add(key);
    walls.push({ x, y, w, h });
  };

  /**
   * 一面墙可以连接多间相邻房间：每段真实共边独立判断是否开门，
   * 不能只取重叠最长的邻居，否则主题门网中的其他连接会变成假门。
   */
  const fillEdge = (room: WorldRoom, side: 'n' | 's' | 'e' | 'w', hits: EdgeHit[]) => {
    const horizontal = side === 'n' || side === 's';
    const lineX = side === 'w' ? room.x : room.x + room.w;
    const lineY = side === 'n' ? room.y : room.y + room.h;
    const from = horizontal ? room.x : room.y;
    const to = horizontal ? room.x + room.w : room.y + room.h;

    const openings = hits
      .filter((hit) => hit.room && room.neighbors.includes(hit.room.id))
      .map((hit) => {
        const overlapPx = hit.overlap * UNIT;
        const overlapFrom = hit.start * UNIT;
        // 门宽不能超过共享边长度；窄门仍保留足够的角色碰撞净宽。
        const doorPx = Math.min(overlapPx - 20, clamp(overlapPx * 0.35, DOOR_MIN, DOOR_MAX));
        const doorFrom = overlapFrom + (overlapPx - doorPx) / 2;
        return { hit, start: doorFrom, end: doorFrom + doorPx, size: doorPx };
      })
      .filter((opening) => opening.size >= 40)
      .sort((a, b) => a.start - b.start);

    let wallCursor = from;
    for (const opening of openings) {
      if (opening.start > wallCursor) {
        if (horizontal) pushWall(wallCursor, lineY - WALL / 2, opening.start - wallCursor, WALL);
        else pushWall(lineX - WALL / 2, wallCursor, WALL, opening.start - wallCursor);
      }

      const other = opening.hit.room!;
      const key = [room.id, other.id].sort().join('|');
      // 马路被固定骨架分成多个路段只是为了地图连接与寻路，
      // 路段之间是连续道路，不是建筑门洞，绝不能生成木门。
      const streetPassage = room.id.startsWith('street') || other.id.startsWith('street');
      if (!doorKeys.has(key)) {
        doorKeys.add(key);
        if (!streetPassage) {
          const rect: Rect = horizontal
            ? { x: opening.start, y: lineY - WALL / 2, w: opening.size, h: WALL }
            : { x: lineX - WALL / 2, y: opening.start, w: WALL, h: opening.size };
          const seed = hash(`door:${key}`);
          doors.push({
            id: `door-${doors.length}`,
            x: rect.x,
            y: rect.y,
            w: rect.w,
            h: rect.h,
            side,
            a: room.id,
            b: other.id,
            state: seed > 0.55 ? 'closed' : 'open',
            hp: 2,
            maxHp: 2,
            closed: seed > 0.55 ? 1 : 0,
            circuit: null,
            flip: hash(`flip:${key}`) > 0.5,
          });
        }
      }
      wallCursor = Math.max(wallCursor, opening.end);
    }

    if (wallCursor < to) {
      if (horizontal) pushWall(wallCursor, lineY - WALL / 2, to - wallCursor, WALL);
      else pushWall(lineX - WALL / 2, wallCursor, WALL, to - wallCursor);
    }
  };

  for (const room of rooms) {
    for (const side of ['n', 's', 'e', 'w'] as const) {
      fillEdge(room, side, neighborsAcross(rooms, room, side, UNIT));
    }
  }

  /* ------------------------------ 电子门锁与配电 ------------------------------ */

  /**
   * 并不是每扇木门都上锁：那样地图会变成迷宫。规则是——
   * 只锁「两边都还有别的路」的门（每侧至少两扇门），并且不超过两扇。
   * 这样被锁住的人永远绕得出去，锁只改变路线，不会把人关死在里面。
   */
  const perRoom = new Map<RoomId, number>();
  for (const door of doors) {
    perRoom.set(door.a, (perRoom.get(door.a) ?? 0) + 1);
    perRoom.set(door.b, (perRoom.get(door.b) ?? 0) + 1);
  }
  const candidates = doors
    .filter(
      (door) =>
        (perRoom.get(door.a) ?? 0) >= 2 &&
        (perRoom.get(door.b) ?? 0) >= 2 &&
        door.a !== EXIT_ROOM &&
        door.b !== EXIT_ROOM &&
        !door.a.startsWith('street') && !door.b.startsWith('street'),
    )
    .sort((x, y) => hash(`lock:${x.a}${x.b}`) - hash(`lock:${y.a}${y.b}`));

  const circuits: PowerCircuit[] = [];
  const lockedPerRoom = new Set<RoomId>();
  const lockedDoorIds = new Set<string>();
  // 门数不少于两扇只是初筛；真正上锁前还要验证移除这扇门后整张房间图仍连通。
  const remainsConnected = (excluded: Set<string>): boolean => {
    const reached = new Set<RoomId>([ENTRY_ROOM]);
    const queue: RoomId[] = [ENTRY_ROOM];
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const current = queue[cursor];
      for (const door of doors) {
        if (excluded.has(door.id)) continue;
        const next = door.a === current ? door.b : door.b === current ? door.a : null;
        if (!next || reached.has(next)) continue;
        reached.add(next);
        queue.push(next);
      }
    }
    return reached.size === rooms.length && reached.has(EXIT_ROOM);
  };

  for (const door of candidates) {
    if (circuits.length >= 2) break;
    // 一间房最多锁一扇门，且锁门后必须仍能从入口到达所有房间和出口。
    if (lockedPerRoom.has(door.a) || lockedPerRoom.has(door.b)) continue;
    const trialLocks = new Set(lockedDoorIds);
    trialLocks.add(door.id);
    if (!remainsConnected(trialLocks)) continue;

    const roomId = (perRoom.get(door.a) ?? 0) >= (perRoom.get(door.b) ?? 0) ? door.a : door.b;
    const room = roomById.get(roomId);
    if (!room) continue;
    lockedPerRoom.add(door.a);
    lockedPerRoom.add(door.b);
    lockedDoorIds.add(door.id);
    const id = `c${circuits.length}`;
    door.state = 'locked';
    door.hp = 3;
    door.maxHp = 3;
    door.closed = 1;
    door.circuit = id;
    circuits.push({
      id,
      name: `${room.name}配电箱`,
      room: roomId,
      breaker: {
        x: room.cx - 13,
        y: room.y + 9,
        w: 26,
        h: 42,
      },
      broken: false,
      rooms: [roomId, door.a === roomId ? door.b : door.a],
    });
  }

  /* ------------------------------ 家具与可交互物 ------------------------------ */

  const props: Prop[] = [];
  let propSeq = 0;
  const intersects = (a: Rect, b: Rect, gap = 8): boolean =>
    a.x < b.x + b.w + gap && a.x + a.w + gap > b.x &&
    a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

  // 门洞内侧必须留出一条可供玩家和 NPC 穿过的入口走廊。
  // 家具、电话、衣柜、图腾等所有实体物件都走同一套安全摆放检查。
  const doorApproaches = (room: WorldRoom): Rect[] => {
    const zones = doors
      .filter((door) => door.a === room.id || door.b === room.id)
      .map((door) => {
        const cx = door.x + door.w / 2;
        const cy = door.y + door.h / 2;
        const depth = 260;
        const sideGap = 96;
        if (door.w >= door.h) {
          const fromNorth = Math.abs(cy - room.y) <= Math.abs(cy - (room.y + room.h));
          return {
            x: door.x - sideGap,
            y: fromNorth ? room.y : room.y + room.h - depth,
            w: door.w + sideGap * 2,
            h: depth,
          };
        }
        const fromWest = Math.abs(cx - room.x) <= Math.abs(cx - (room.x + room.w));
        return {
          x: fromWest ? room.x : room.x + room.w - depth,
          y: door.y - sideGap,
          w: depth,
          h: door.h + sideGap * 2,
        };
      });

    // 临街建筑没有木门，但街道与建筑之间仍是入口；家具必须给这个入口留出走廊。
    for (const neighborId of room.neighbors) {
      const neighbor = roomById.get(neighborId);
      if (!neighbor?.id.startsWith('street')) continue;
      const depth = 260;
      const sideGap = 96;
      const overlapY0 = Math.max(room.y, neighbor.y);
      const overlapY1 = Math.min(room.y + room.h, neighbor.y + neighbor.h);
      const overlapX0 = Math.max(room.x, neighbor.x);
      const overlapX1 = Math.min(room.x + room.w, neighbor.x + neighbor.w);
      if (Math.abs(room.x + room.w - neighbor.x) <= 1) {
        const cy = (overlapY0 + overlapY1) / 2;
        zones.push({ x: room.x + room.w - depth, y: cy - sideGap, w: depth, h: sideGap * 2 });
      } else if (Math.abs(neighbor.x + neighbor.w - room.x) <= 1) {
        const cy = (overlapY0 + overlapY1) / 2;
        zones.push({ x: room.x, y: cy - sideGap, w: depth, h: sideGap * 2 });
      } else if (Math.abs(room.y + room.h - neighbor.y) <= 1) {
        const cx = (overlapX0 + overlapX1) / 2;
        zones.push({ x: cx - sideGap, y: room.y + room.h - depth, w: sideGap * 2, h: depth });
      } else if (Math.abs(neighbor.y + neighbor.h - room.y) <= 1) {
        const cx = (overlapX0 + overlapX1) / 2;
        zones.push({ x: cx - sideGap, y: room.y, w: sideGap * 2, h: depth });
      }
    }
    return zones;
  };

  const fitsRoom = (room: WorldRoom, rect: Rect): boolean => {
    const margin = 12;
    if (
      rect.x < room.x + margin || rect.y < room.y + margin ||
      rect.x + rect.w > room.x + room.w - margin ||
      rect.y + rect.h > room.y + room.h - margin
    ) return false;
    if (doorApproaches(room).some((zone) => intersects(rect, zone, 18))) return false;
    if (props.some((other) => other.room === room.id && !other.broken && intersects(rect, other, 10))) return false;
    return true;
  };

  const safePosition = (room: WorldRoom, desired: Rect): Rect | null => {
    const maxX = room.x + room.w - desired.w - 12;
    const maxY = room.y + room.h - desired.h - 12;
    const preferred = {
      x: clamp(desired.x, room.x + 12, maxX),
      y: clamp(desired.y, room.y + 12, maxY),
      w: desired.w,
      h: desired.h,
    };
    if (fitsRoom(room, preferred)) return preferred;

    // 原位置撞上门口或其他物件时，按离原位置最近的空位重排，而不是硬塞进去。
    const candidates: Array<Rect & { distance: number }> = [];
    for (let y = room.y + 12; y <= maxY; y += 24) {
      for (let x = room.x + 12; x <= maxX; x += 24) {
        const candidate = { x, y, w: desired.w, h: desired.h };
        if (!fitsRoom(room, candidate)) continue;
        candidates.push({
          ...candidate,
          distance: Math.hypot(candidate.x - desired.x, candidate.y - desired.y),
        });
      }
    }
    candidates.sort((a, b) => a.distance - b.distance);
    return candidates[0] ?? null;
  };

  // 除了门口净空，还要保证同一房间的多个门洞彼此可达。
  // 否则家具可能不堵门，却把房间内部切成两个互不相通的区域。
  const roomDoorAccessConnected = (room: WorldRoom): boolean => {
    const roomDoors = doors.filter((door) => door.a === room.id || door.b === room.id);
    if (!roomDoors.length) return true;

    // 与实时寻路网格保持相同的 10px 采样和 14px 身体半径，避免粗采样漏掉窄通道。
    const step = 10;
    const margin = 15;
    const cols = Math.max(1, Math.floor((room.w - margin * 2) / step) + 1);
    const rows = Math.max(1, Math.floor((room.h - margin * 2) / step) + 1);
    const points: Array<{ x: number; y: number; free: boolean }> = [];
    for (let gy = 0; gy < rows; gy += 1) {
      for (let gx = 0; gx < cols; gx += 1) {
        const x = room.x + margin + gx * step;
        const y = room.y + margin + gy * step;
        const blocked = props.some((prop) =>
          prop.room === room.id &&
          !prop.broken &&
          prop.kind !== 'executionSite' &&
          !(prop.kind === 'pallet' && !prop.down) &&
          circleHitsRect(x, y, 14, prop),
        );
        points.push({ x, y, free: !blocked });
      }
    }

    const nearestFreeCell = (target: { x: number; y: number }): number => {
      let best = -1;
      let bestDistance = Infinity;
      points.forEach((point, index) => {
        if (!point.free) return;
        const distance = Math.hypot(point.x - target.x, point.y - target.y);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      return bestDistance <= 32 ? best : -1;
    };

    const targets = [
      ...roomDoors.map((door) => {
        const cx = door.x + door.w / 2;
        const cy = door.y + door.h / 2;
        const horizontal = door.w >= door.h;
        const dx = horizontal ? 0 : room.cx < cx ? -1 : 1;
        const dy = horizontal ? room.cy < cy ? -1 : 1 : 0;
        return { x: cx + dx * 72, y: cy + dy * 72 };
      }),
      // 入口、出口和 NPC 的房间内活动都要能从门口走到房间核心区域。
      { x: room.cx, y: room.cy },
    ];
    const targetCells = targets.map(nearestFreeCell);
    if (targetCells.some((cell) => cell < 0)) return false;

    const start = targetCells[0];
    const visited = new Uint8Array(points.length);
    const queue = [start];
    visited[start] = 1;
    const directions: Array<[number, number]> = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
      [1, 1], [1, -1], [-1, 1], [-1, -1],
    ];
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const current = queue[cursor];
      const gx = current % cols;
      const gy = Math.floor(current / cols);
      for (const [dx, dy] of directions) {
        const nx = gx + dx;
        const ny = gy + dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const next = ny * cols + nx;
        if (visited[next] || !points[next].free) continue;
        if (dx && dy) {
          const sideA = gy * cols + nx;
          const sideB = ny * cols + gx;
          if (!points[sideA]?.free || !points[sideB]?.free) continue;
        }
        visited[next] = 1;
        queue.push(next);
      }
    }
    return targetCells.every((cell) => visited[cell] === 1);
  };

  const addProp = (p: Omit<Prop, 'id' | 'broken' | 'hp' | 'down'> & { hp?: number }) => {
    const room = roomById.get(p.room);
    if (!room) return;
    const placed = safePosition(room, p);
    // 极小房间优先保留通路；放不下的普通物件宁可不生成，也不能堵住门。
    if (!placed) return;
    const prop: Prop = {
      ...p,
      ...placed,
      id: `p${propSeq + 1}`,
      broken: false,
      down: false,
      hp: p.hp ?? (p.kind === 'pallet' ? 2 : 99),
    };
    props.push(prop);
    if (!roomDoorAccessConnected(room)) {
      props.pop();
      return;
    }
    propSeq += 1;
  };

  const FURNITURE: Record<string, string[]> = {
    bedroom: ['床', '床头柜'],
    nursery: ['婴儿床', '玩具箱'],
    bathroom: ['浴缸', '洗手台'],
    study: ['书桌', '书架'],
    dining: ['长桌', '餐椅'],
    storage: ['货架', '木箱'],
    hall: ['长桌', '衣帽架'],
    corridor: ['边柜'],
    conservatory: ['花架', '花盆'],
    kitchen: ['操作台', '冰箱'],
    basement: ['旧沙发', '煤箱'],
    laundry: ['洗衣机', '晾衣架'],
    garage: ['工具台', '油桶'],
    foyer: ['鞋柜', '衣帽架'],
    library: ['书架', '矮桌'],
    wine: ['酒架', '木桶'],
    guestroom: ['床', '衣柜'],
    workshop: ['工作台', '铁架'],
    stairwell: ['工具箱'],
    chapel: ['长凳', '烛台'],
    balcony: ['围栏桌'],
    attic: ['旧箱', '木架'],
    exit: ['门禁柜'],
  };

  for (const room of rooms) {
    const names = FURNITURE[room.id] ?? ['杂物'];
    // 每间屋子只摆 2 件家具时，房间大得像个空仓库。
    // 密度提上来之后才有「住过人的屋子」的样子，同时也多了可绕的障碍。
    const baseRoomWidth = room.w / HUNTING_GROUND_SCALE;
    const baseRoomHeight = room.h / HUNTING_GROUND_SCALE;
    const areaUnits = (baseRoomWidth * baseRoomHeight) / (UNIT * UNIT);
    // 地图扩大不代表家具也按比例膨胀；按原始房间面积决定数量与实体尺寸，避免堵死门路。
    const count = room.id === 'balcony' || room.id === 'workshop' ? 0 : areaUnits <= 4 ? 1 : areaUnits <= 6 ? 2 : areaUnits <= 10 ? 3 : 4;
    for (let i = 0; i < count; i += 1) {
      const h1 = worldRandom();
      const h2 = worldRandom();
      const name = names[i % names.length];
      const wide = 0.5 + h1 * 0.35;
      const w = clamp(baseRoomWidth * (0.13 + h2 * 0.1), 26, baseRoomWidth * 0.34);
      const h = clamp(baseRoomHeight * (0.13 + h1 * 0.1) * wide, 22, baseRoomHeight * 0.34);
      // 家具靠四角摆，中间留出走道。
      // 之前是全房间均匀随机，结果每间屋子都像刚搬完家——家具浮在空地上，不像住过人的地方，
      // 而且四散的大件会把追逐路线切碎。靠角之后，屋子有「墙边一圈、中间空场」的真实格局。
      let x: number;
      let y: number;
      if (i < 4) {
        const onLeft = i % 2 === 0;
        const onTop = i < 2;
        x = onLeft ? room.x + INSET : room.x + room.w - INSET - w;
        y = onTop ? room.y + INSET : room.y + room.h - INSET - h;
        // 轻微抖动，免得四个角摆得像图钉
        x += (h2 - 0.5) * 26;
        y += (h1 - 0.5) * 26;
      } else {
        // 第五件是岛式家具：放在房间中偏一点，给追逐时留一条要绕的路
        x = room.cx - w / 2 + (h2 - 0.5) * room.w * 0.16;
        y = room.cy - h / 2 + (h1 - 0.5) * room.h * 0.16;
      }
      x = clamp(x, room.x + 8, room.x + room.w - w - 8);
      y = clamp(y, room.y + 8, room.y + room.h - h - 8);
      addProp({
        x,
        y,
        w,
        h,
        kind: 'furniture',
        name,
        room: room.id,
        tall: h2 > 0.45,
      });
    }
  }

  // 地点处决必须有真实场景物件；沿用安全摆放检查，不能占门口或切断通路。
  for (const method of EXECUTION_METHODS) {
    const room = roomById.get(method.room);
    if (!room) continue;
    const w = 48, h = 38;
    const hx = worldRandom();
    const hy = worldRandom();
    addProp({
      x: room.x + INSET + hx * Math.max(0, room.w - INSET * 2 - w),
      y: room.y + INSET + hy * Math.max(0, room.h - INSET * 2 - h),
      w, h, kind: 'executionSite', name: method.name, room: room.id,
      tall: true, executionMethodId: method.id,
    });
  }

  for (const room of rooms) {
    const put = (kind: PropKind, name: string, tall: boolean, seed: string) => {
      const h1 = worldRandom();
      const h2 = worldRandom();
      const size = kind === 'locker' ? 34 : 30;
      const x = room.x + INSET + h1 * Math.max(0, room.w - INSET * 2 - size);
      const y = room.y + INSET + h2 * Math.max(0, room.h - INSET * 2 - size);
      addProp({ x, y, w: size, h: size, kind, name, room: room.id, tall });
      return { x, y, w: size, h: size };
    };

    if (CABINET_ROOMS.includes(room.id)) put('locker', '衣柜', true, 'locker');
    if (PHONE_ROOMS.includes(room.id)) put('phone', '电话', false, 'phone');
    if (WEAPON_ROOMS.includes(room.id)) put('weapon', '武器架', false, 'weapon');
    if (OBSTACLE_ROOMS.includes(room.id)) {
      // 木板放在房间中心偏一点，被追的人会绕过来放下它。
      addProp({
        x: room.cx - 46,
        y: room.cy - 9,
        w: 92,
        h: 18,
        kind: 'pallet',
        name: '木板',
        room: room.id,
        tall: false,
      });
    }
    // 图腾：只在阁楼与地下设备层；旧版语义是双向的——
    // 杀手能汲取图腾拿奖励（抽卡/回体力），幸存者警觉后也会拆毁图腾。
    if (TOTEM_ROOMS.includes(room.id)) {
      addProp({
        x: room.cx - 16,
        y: room.cy - 16,
        w: 32,
        h: 32,
        kind: 'totem',
        name: '图腾',
        room: room.id,
        tall: false,
        hp: 3,
      });
    }
    // 发电机：地下设备层 / 工具间的固定设施，砸毁会发出巨响暴露位置。
    if (room.id === 'basement' || room.id === 'workshop') {
      addProp({
        x: room.x + INSET + worldRandom() * Math.max(0, room.w - INSET * 2 - 40),
        y: room.y + INSET + worldRandom() * Math.max(0, room.h - INSET * 2 - 40),
        w: 40,
        h: 40,
        kind: 'generator',
        name: '发电机',
        room: room.id,
        tall: false,
        hp: 2,
      });
    }
  }

  // 道具箱：每局 2 个，随机放在非出入口的房间。幸存者可以翻出道具，
  // 杀手可以砸毁（砸毁后本局失效）。放两个，给双方都留一点博弈空间。
  const boxCandidates = rooms.filter(
    (room) => room.id !== ENTRY_ROOM && room.id !== EXIT_ROOM && !OBSTACLE_ROOMS.includes(room.id),
  );
  const boxRooms = shuffleWorld(boxCandidates).slice(0, 2);
  for (const room of boxRooms) {
    addProp({
      x: room.x + INSET + worldRandom() * Math.max(0, room.w - INSET * 2 - 34),
      y: room.y + INSET + worldRandom() * Math.max(0, room.h - INSET * 2 - 34),
      w: 34,
      h: 34,
      kind: 'itemBox',
      name: '道具箱',
      room: room.id,
      tall: false,
      hp: 1,
      charges: 3,
    });
  }

  const exit = roomById.get(EXIT_ROOM) ?? rooms[0];
  const entry = roomById.get(ENTRY_ROOM) ?? rooms[0];
  const gate: Rect = {
    x: exit.x + exit.w / 2 - 52,
    y: exit.y + exit.h / 2 - 30,
    w: 104,
    h: 60,
  };

  const width = Math.max(...rooms.map((r) => r.x + r.w));
  const height = Math.max(...rooms.map((r) => r.y + r.h));

  return { rooms, roomById, walls, doors, circuits, props, width, height, entry, exit, gate };
}

/* ---------------------------------- 碰撞 ---------------------------------- */

export function circleHitsRect(x: number, y: number, r: number, rect: Rect): boolean {
  const cx = clamp(x, rect.x, rect.x + rect.w);
  const cy = clamp(y, rect.y, rect.y + rect.h);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy < r * r;
}

export function pointInRect(x: number, y: number, rect: Rect): boolean {
  return x > rect.x && x < rect.x + rect.w && y > rect.y && y < rect.y + rect.h;
}

/** 实体是否被挡：墙永远挡，门看状态，家具按是否可破坏决定。 */
export type BlockMode = 'body' | 'sight' | 'nav';

/** 关着的门当一块比墙略厚的板，免得身体从门缝里挤过去。 */
export function doorSlab(door: Door): Rect {
  // 门框只负责视觉；身体半径已在碰撞检测中计算，不再额外侵占门洞净宽。
  const pad = 0;
  if (door.side === 'n' || door.side === 's') {
    return { x: door.x, y: door.y - pad, w: door.w, h: door.h + pad * 2 };
  }
  return { x: door.x - pad, y: door.y, w: door.w + pad * 2, h: door.h };
}

/**
 * 门在这一层语义下是否挡路。
 *
 * `nav` 是给寻路用的：关着的木门能推开，所以算通；只有电子锁才是真障碍。
 * 其余两层按实物判断。
 */
export function doorBlocks(door: Door, mode: BlockMode): boolean {
  if (door.state === 'broken' || door.state === 'open') return false;
  if (mode === 'nav') return door.state === 'locked';
  return true;
}

export function blockedAt(world: World, x: number, y: number, r: number, mode: BlockMode = 'body'): boolean {
  // 世界边界是实体边界：不能让角色走出地图后贴在画面边缘，也不能让寻路把边界外当作可走区域。
  if (x < r + 2 || y < r + 2 || x > world.width - r - 2 || y > world.height - r - 2) return true;
  for (const wall of world.walls) {
    if (circleHitsRect(x, y, r, wall)) return true;
  }
  for (const door of world.doors) {
    if (doorBlocks(door, mode) && circleHitsRect(x, y, r, doorSlab(door))) return true;
  }
  for (const prop of world.props) {
    if (prop.broken) continue;
    // 地点处决设施是贴近互动的场景道具，不作为门口/通道的硬碰撞体。
    if (prop.kind === 'executionSite') continue;
    // 还没放下的木板只是靠墙的一块料，谁都能从上面走过去
    if (prop.kind === 'pallet' && !prop.down) continue;
    if (mode === 'sight' && !prop.tall) continue;
    if (circleHitsRect(x, y, r, prop)) return true;
  }
  return false;
}

/**
 * 射线与矩形的交点距离；没打中返回 Infinity。起点在矩形内视为打不中。
 *
 * `far = true` 时返回「穿出矩形的距离」而不是「进入的距离」——墙和门是实体，
 * 光要照到它们的面上，而不是停在迎面那条看不见的线上。墙有厚度，停在背面
 * 也不会漏到隔壁房间。
 */
function rayRect(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  rect: Rect,
  maxT: number,
  far = false,
): number {
  let t0 = 0;
  let t1 = maxT;
  if (Math.abs(dx) < 1e-9) {
    if (ox < rect.x || ox > rect.x + rect.w) return Infinity;
  } else {
    const inv = 1 / dx;
    let ta = (rect.x - ox) * inv;
    let tb = (rect.x + rect.w - ox) * inv;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return Infinity;
  }
  if (Math.abs(dy) < 1e-9) {
    if (oy < rect.y || oy > rect.y + rect.h) return Infinity;
  } else {
    const inv = 1 / dy;
    let ta = (rect.y - oy) * inv;
    let tb = (rect.y + rect.h - oy) * inv;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return Infinity;
  }
  if (t0 <= 0.5) return Infinity;
  return far ? t1 : t0;
}

/**
 * 朝某个方向最远能看/走多远。
 *
 * 视野锥就是这样求出来的：以玩家为原点打一圈射线，每根被墙、关着的门或高家具
 * 截断，端点连起来就是真正可见的区域。这样「站在走廊里能看见隔壁房间」的
 * 穿墙视野自然消失，而不是靠房间矩形硬裁。
 */
export function castRay(world: World, ox: number, oy: number, angle: number, maxDist: number): number {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let best = maxDist;
  for (const wall of world.walls) {
    const t = rayRect(ox, oy, dx, dy, wall, best, true);
    if (t < best) best = t;
  }
  for (const door of world.doors) {
    if (!doorBlocks(door, 'sight')) continue;
    const t = rayRect(ox, oy, dx, dy, doorSlab(door), best, true);
    if (t < best) best = t;
  }
  for (const prop of world.props) {
    if (prop.broken || !prop.tall) continue;
    const t = rayRect(ox, oy, dx, dy, prop, best, true);
    if (t < best) best = t;
  }
  return best;
}

/** 离某点最近的门（带朝向判定，避免隔着墙开关门）。 */
export function nearestDoor(world: World, x: number, y: number, maxDist = 62): Door | null {
  let best: Door | null = null;
  let bestDist = maxDist;
  for (const door of world.doors) {
    const cx = door.x + door.w / 2;
    const cy = door.y + door.h / 2;
    const d = Math.hypot(cx - x, cy - y);
    if (d < bestDist) {
      bestDist = d;
      best = door;
    }
  }
  return best;
}

/** 分步移动，撞墙时沿表面滑动——不然贴墙走会一直卡住。 */
export function moveBody(
  world: World,
  body: { x: number; y: number; r: number },
  dx: number,
  dy: number,
): { moved: number } {
  const length = Math.hypot(dx, dy);
  if (length < 0.0001) return { moved: 0 };
  const steps = Math.max(1, Math.ceil(length / 2));
  const sx = dx / steps;
  const sy = dy / steps;
  let moved = 0;
  for (let i = 0; i < steps; i += 1) {
    if (!blockedAt(world, body.x + sx, body.y + sy, body.r)) {
      body.x += sx;
      body.y += sy;
      moved += Math.hypot(sx, sy);
      continue;
    }
    let slid = false;
    if (Math.abs(sx) > 0.0001 && !blockedAt(world, body.x + sx, body.y, body.r)) {
      body.x += sx;
      moved += Math.abs(sx);
      slid = true;
    }
    if (Math.abs(sy) > 0.0001 && !blockedAt(world, body.x, body.y + sy, body.r)) {
      body.y += sy;
      moved += Math.abs(sy);
      slid = true;
    }
    if (!slid) break;
  }
  return { moved };
}

/** 视线是否被墙、关着的门或高家具挡住。 */
export function sightBlocked(world: World, ax: number, ay: number, bx: number, by: number): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dist = Math.hypot(dx, dy);
  const steps = Math.ceil(dist / 9);
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    const x = ax + dx * t;
    const y = ay + dy * t;
    for (const wall of world.walls) {
      if (pointInRect(x, y, wall)) return true;
    }
    for (const door of world.doors) {
      if (!doorBlocks(door, 'sight')) continue;
      if (pointInRect(x, y, doorSlab(door))) return true;
    }
    for (const prop of world.props) {
      if (prop.broken || !prop.tall) continue;
      if (pointInRect(x, y, prop)) return true;
    }
  }
  return false;
}

export function roomAtPoint(world: World, x: number, y: number): WorldRoom | null {
  for (const room of world.rooms) {
    if (x >= room.x && x <= room.x + room.w && y >= room.y && y <= room.y + room.h) return room;
  }
  return null;
}

export const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
export const distOf = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
