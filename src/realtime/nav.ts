import { blockedAt, type World, type WorldRoom } from './world';

/**
 * 网格 A*。
 *
 * 幸存者要绕过家具追人、要跑向出口、要躲进衣柜，靠「朝目标直走」会一直卡在
 * 桌子角上。这里用 20px 的粗网格 + 半径扩张的障碍，路线做一次视线平滑，
 * 保证画出来的路线真的能走（不会贴着门框蹭）。
 */

// 与注释中的 20px 粗网格保持一致。地图扩大后仍维持接近原来的节点总量，
// 避免每次重建寻路网格和 A* 搜索都额外承担 4 倍节点。
const CELL = 20;
const BASE_RADIUS = 14;

export interface NavGrid {
  cols: number;
  rows: number;
  free: Uint8Array;
}

export function buildNav(world: World): NavGrid {
  const cols = Math.ceil(world.width / CELL) + 1;
  const rows = Math.ceil(world.height / CELL) + 1;
  const free = new Uint8Array(cols * rows);
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const px = x * CELL + CELL / 2;
      const py = y * CELL + CELL / 2;
      // 关着的木门算通行（幸存者会推开），电子锁才是真障碍
      free[y * cols + x] = blockedAt(world, px, py, BASE_RADIUS, 'nav') ? 0 : 1;
    }
  }
  return { cols, rows, free };
}

const inside = (grid: NavGrid, x: number, y: number) => x >= 0 && y >= 0 && x < grid.cols && y < grid.rows;
const isFree = (grid: NavGrid, x: number, y: number) => inside(grid, x, y) && grid.free[y * grid.cols + x] === 1;

function nearestFree(grid: NavGrid, cx: number, cy: number): { x: number; y: number } | null {
  if (isFree(grid, cx, cy)) return { x: cx, y: cy };
  for (let ring = 1; ring <= 12; ring += 1) {
    for (let oy = -ring; oy <= ring; oy += 1) {
      for (let ox = -ring; ox <= ring; ox += 1) {
        if (Math.max(Math.abs(ox), Math.abs(oy)) !== ring) continue;
        if (isFree(grid, cx + ox, cy + oy)) return { x: cx + ox, y: cy + oy };
      }
    }
  }
  return null;
}

const center = (cx: number, cy: number) => ({ x: cx * CELL + CELL / 2, y: cy * CELL + CELL / 2 });

/** 两点之间能不能直着走过去（按身体半径判定）。 */
export function lineClear(world: World, ax: number, ay: number, bx: number, by: number, radius: number): boolean {
  const dist = Math.hypot(bx - ax, by - ay);
  const steps = Math.max(1, Math.ceil(dist / 8));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    if (blockedAt(world, ax + (bx - ax) * t, ay + (by - ay) * t, radius + 1)) return false;
  }
  return true;
}

const DIRS: Array<[number, number, number]> = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, 1.4142],
  [1, -1, 1.4142],
  [-1, 1, 1.4142],
  [-1, -1, 1.4142],
];

/**
 * 返回从 from 到 to 的路点（不含起点）。走不通时返回空数组，
 * 调用方自己决定是原地转圈还是换个目标。
 */
export function findPath(
  world: World,
  grid: NavGrid,
  from: { x: number; y: number },
  to: { x: number; y: number },
  radius = 14,
): Array<{ x: number; y: number }> {
  const start = nearestFree(grid, Math.floor(from.x / CELL), Math.floor(from.y / CELL));
  const goal = nearestFree(grid, Math.floor(to.x / CELL), Math.floor(to.y / CELL));
  if (!start || !goal) return [];

  if (start.x === goal.x && start.y === goal.y) {
    return lineClear(world, from.x, from.y, to.x, to.y, radius) ? [{ ...to }] : [];
  }

  const total = grid.cols * grid.rows;
  const gScore = new Float32Array(total).fill(Infinity);
  const fScore = new Float32Array(total).fill(Infinity);
  const came = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const startKey = start.y * grid.cols + start.x;
  const goalKey = goal.y * grid.cols + goal.x;

  // 堆条目保存入堆时的 fScore 快照。若只存 key，后续 fScore 更新会破坏堆序，
  // 在大地图上可能让 A* 长时间追逐过期节点，漏掉实际可走的路线。
  const heap: Array<{ key: number; score: number }> = [];
  gScore[startKey] = 0;
  fScore[startKey] = Math.hypot(goal.x - start.x, goal.y - start.y);
  heap.push({ key: startKey, score: fScore[startKey] });

  const push = (key: number) => {
    heap.push({ key, score: fScore[key] });
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].score <= heap[i].score) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
    }
  };
  const pop = (): { key: number; score: number } => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let small = i;
        if (l < heap.length && heap[l].score < heap[small].score) small = l;
        if (r < heap.length && heap[r].score < heap[small].score) small = r;
        if (small === i) break;
        [heap[small], heap[i]] = [heap[i], heap[small]];
        i = small;
      }
    }
    return top;
  };

  let guard = 0;
  let found = false;
  // 网格细化后节点数显著增加；固定 20,000 次会在大地图上提前放弃可行路线。
  while (heap.length && guard < total * 2) {
    guard += 1;
    const entry = pop();
    const current = entry.key;
    if (entry.score !== fScore[current] || closed[current]) continue;
    closed[current] = 1;
    if (current === goalKey) {
      found = true;
      break;
    }
    const cx = current % grid.cols;
    const cy = Math.floor(current / grid.cols);
    for (const [dx, dy, cost] of DIRS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!isFree(grid, nx, ny)) continue;
      if (dx && dy && (!isFree(grid, cx + dx, cy) || !isFree(grid, cx, cy + dy))) continue;
      const key = ny * grid.cols + nx;
      if (closed[key]) continue;
      const tentative = gScore[current] + cost;
      if (tentative >= gScore[key]) continue;
      gScore[key] = tentative;
      came[key] = current;
      fScore[key] = tentative + Math.hypot(goal.x - nx, goal.y - ny);
      push(key);
    }
  }

  if (!found) return [];

  const raw: Array<{ x: number; y: number }> = [];
  let cursor = goalKey;
  while (cursor !== startKey && cursor >= 0) {
    raw.push(center(cursor % grid.cols, Math.floor(cursor / grid.cols)));
    cursor = came[cursor];
  }
  raw.reverse();

  // 视线平滑：能直着看到更远的点就直接跳过去。
  const path: Array<{ x: number; y: number }> = [];
  let anchor = { x: from.x, y: from.y };
  let index = 0;
  while (index < raw.length) {
    let far = index;
    for (let probe = raw.length - 1; probe > index; probe -= 1) {
      if (lineClear(world, anchor.x, anchor.y, raw[probe].x, raw[probe].y, radius)) {
        far = probe;
        break;
      }
    }
    path.push(raw[far]);
    anchor = raw[far];
    index = far + 1;
  }
  if (lineClear(world, anchor.x, anchor.y, to.x, to.y, radius)) path.push({ ...to });
  return path;
}

/** 房间内一个离门远一点的随机点，用于巡逻和闲逛。 */
export function randomPointIn(room: WorldRoom, seed: number): { x: number; y: number } {
  const h1 = ((seed * 9301 + 49297) % 233280) / 233280;
  const h2 = ((seed * 4523 + 12345) % 233280) / 233280;
  const pad = 46;
  return {
    x: room.x + pad + h1 * Math.max(0, room.w - pad * 2),
    y: room.y + pad + h2 * Math.max(0, room.h - pad * 2),
  };
}
