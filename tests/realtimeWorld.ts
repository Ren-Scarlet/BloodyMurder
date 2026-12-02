import { buildLayout } from '../src/game/rooms';
import { HUNTING_GROUNDS, applyHuntingGround } from '../src/game/maps';
import { buildWorld, blockedAt } from '../src/realtime/world';
import { buildNav, findPath } from '../src/realtime/nav';
import { createSeededRandom, withRandomSource } from '../src/game/random';
import { LAYOUT_TEMPLATES } from '../src/game/layoutTemplates';

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

for (const ground of HUNTING_GROUNDS) {
  buildLayout(ground.layoutStyle, ground.id);
  applyHuntingGround(ground.id);
  const world = buildWorld();
  const grid = buildNav(world);

  let blockedDoorApproaches = 0;
  const blockedDetails: string[] = [];
  for (const door of world.doors) {
    const cx = door.x + door.w / 2;
    const cy = door.y + door.h / 2;
    for (const roomId of [door.a, door.b]) {
      const room = world.roomById.get(roomId);
      if (!room) {
        blockedDoorApproaches += 1;
        continue;
      }
      const horizontal = door.w >= door.h;
      const dx = horizontal ? 0 : room.cx < cx ? -1 : 1;
      const dy = horizontal ? room.cy < cy ? -1 : 1 : 0;
      for (const distance of [44, 72]) {
        const x = cx + dx * distance;
        const y = cy + dy * distance;
        if (blockedAt(world, x, y, 16, 'nav')) {
          blockedDoorApproaches += 1;
          blockedDetails.push(`${door.id}:${roomId}@${Math.round(distance)}`);
        }
      }
    }
  }
  check(`${ground.name}：每扇门两侧入口都有净空`, blockedDoorApproaches === 0,
    `受阻采样点=${blockedDoorApproaches} ${blockedDetails.join(',')}`);

  const blockedCrossings: string[] = [];
  for (const door of world.doors) {
    const previousState = door.state;
    door.state = 'open';
    const cx = door.x + door.w / 2, cy = door.y + door.h / 2;
    const horizontal = door.w >= door.h;
    const dx = horizontal ? 0 : 1;
    const dy = horizontal ? 1 : 0;
    for (let offset = -44; offset <= 44; offset += 8) {
      if (blockedAt(world, cx + dx * offset, cy + dy * offset, 16, 'nav')) {
        blockedCrossings.push(door.id);
        break;
      }
    }
    door.state = previousState;
  }
  check(`${ground.name}：门洞本身可以完整穿过`, blockedCrossings.length === 0,
    `被实体挡住的门=${blockedCrossings.join(',') || '无'}`);

  const navBlockedDoors: string[] = [];
  const noPropsWorldForDoors = { ...world, props: [] };
  const noPropsGridForDoors = buildNav(noPropsWorldForDoors);
  for (const door of world.doors) {
    const roomA = world.roomById.get(door.a)!;
    const roomB = world.roomById.get(door.b)!;
    const cx = door.x + door.w / 2, cy = door.y + door.h / 2;
    const horizontal = door.w >= door.h;
    const ax = horizontal ? 0 : roomA.cx < cx ? -1 : 1;
    const ay = horizontal ? roomA.cy < cy ? -1 : 1 : 0;
    const bx = horizontal ? 0 : roomB.cx < cx ? -1 : 1;
    const by = horizontal ? roomB.cy < cy ? -1 : 1 : 0;
    const route = findPath(noPropsWorldForDoors, noPropsGridForDoors,
      { x: cx + ax * 72, y: cy + ay * 72 },
      { x: cx + bx * 72, y: cy + by * 72 }, 14);
    if (!route.length) navBlockedDoors.push(`${door.a}<->${door.b}`);
  }
  check(`${ground.name}：每扇门都能被寻路穿过`, navBlockedDoors.length === 0,
    `寻路无法穿过=${navBlockedDoors.join(',') || '无'}`);

  const route = findPath(
    world,
    grid,
    { x: world.entry.cx, y: world.entry.cy },
    { x: world.exit.cx, y: world.exit.cy },
    14,
  );
  check(`${ground.name}：入口到出口存在可走路线`, route.length > 0,
    `房间数=${world.rooms.length} 门数=${world.doors.length}`);

  const openWorld = {
    ...world,
    props: [],
    doors: world.doors.map((door) => ({ ...door, state: 'open' as const, closed: 0 })),
  };
  const openGrid = buildNav(openWorld);
  const nearestGridCell = (point: { x: number; y: number }): number => {
    const sx = Math.floor(point.x / 10), sy = Math.floor(point.y / 10);
    for (let ring = 0; ring <= 12; ring += 1) {
      for (let oy = -ring; oy <= ring; oy += 1) {
        for (let ox = -ring; ox <= ring; ox += 1) {
          if (Math.max(Math.abs(ox), Math.abs(oy)) !== ring) continue;
          const x = sx + ox, y = sy + oy;
          if (x >= 0 && y >= 0 && x < openGrid.cols && y < openGrid.rows &&
              openGrid.free[y * openGrid.cols + x] === 1) return y * openGrid.cols + x;
        }
      }
    }
    return -1;
  };
  const floodStart = nearestGridCell({ x: world.entry.cx, y: world.entry.cy });
  const floodGoal = nearestGridCell({ x: world.exit.cx, y: world.exit.cy });
  let floodReachable = false;
  if (floodStart >= 0 && floodGoal >= 0) {
    const seen = new Uint8Array(openGrid.free.length);
    const queue = [floodStart];
    seen[floodStart] = 1;
    const steps: Array<[number, number]> = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const key = queue[cursor];
      if (key === floodGoal) { floodReachable = true; break; }
      const x = key % openGrid.cols, y = Math.floor(key / openGrid.cols);
      for (const [dx, dy] of steps) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= openGrid.cols || ny >= openGrid.rows) continue;
        const next = ny * openGrid.cols + nx;
        if (seen[next] || openGrid.free[next] !== 1) continue;
        if (dx && dy) {
          if (openGrid.free[y * openGrid.cols + nx] !== 1 ||
              openGrid.free[ny * openGrid.cols + x] !== 1) continue;
        }
        seen[next] = 1;
        queue.push(next);
      }
    }
  }
  check(`${ground.name}：无家具地图网格连通`, floodReachable,
    `入口格=${floodStart} 出口格=${floodGoal}`);

  const graphReached = new Set<string>([world.entry.id]);
  const graphQueue = [world.entry.id];
  for (let cursor = 0; cursor < graphQueue.length; cursor += 1) {
    const current = graphQueue[cursor];
    for (const door of world.doors) {
      const next = door.a === current ? door.b : door.b === current ? door.a : null;
      if (next && !graphReached.has(next)) {
        graphReached.add(next);
        graphQueue.push(next);
      }
    }
  }
  check(`${ground.name}：房间门网本身完整连通`, graphReached.size === world.rooms.length,
    `门网可达=${graphReached.size}/${world.rooms.length}；缺失=${world.rooms.filter((room) => !graphReached.has(room.id)).map((room) => room.id).join(',')}`);

  let unreachableRooms = 0;
  const unreachableIds: string[] = [];
  for (const room of world.rooms) {
    if (room.id === world.entry.id) continue;
    const roomDoors = world.doors.filter((door) => door.a === room.id || door.b === room.id);
    const reachable = roomDoors.some((door) => {
      const cx = door.x + door.w / 2;
      const cy = door.y + door.h / 2;
      const horizontal = door.w >= door.h;
      const dx = horizontal ? 0 : room.cx < cx ? -1 : 1;
      const dy = horizontal ? room.cy < cy ? -1 : 1 : 0;
      const target = { x: cx + dx * 72, y: cy + dy * 72 };
      return findPath(
        world,
        grid,
        { x: world.entry.cx, y: world.entry.cy },
        target,
        14,
      ).length > 0;
    });
    if (!reachable) {
      unreachableRooms += 1;
      unreachableIds.push(room.id);
    }
  }
  const unlockedDoorStates = world.doors.map((door) => door.state);
  world.doors.forEach((door) => { if (door.state === 'locked') door.state = 'open'; });
  const unlockedGrid = buildNav(world);
  const noPropsWorld = { ...world, props: [] };
  const noPropsGrid = buildNav(noPropsWorld);
  const unreachableDetails = unreachableIds.map((id) => {
    const room = world.roomById.get(id as never);
    if (!room) return id;
    const actualDoors = world.doors.filter((door) => door.a === room.id || door.b === room.id)
      .map((door) => `${door.a}<->${door.b}(${door.state})`);
    const unlockedReachable = world.doors
      .filter((door) => door.a === room.id || door.b === room.id)
      .some((door) => {
        const cx = door.x + door.w / 2, cy = door.y + door.h / 2;
        const horizontal = door.w >= door.h;
        const dx = horizontal ? 0 : room.cx < cx ? -1 : 1;
        const dy = horizontal ? room.cy < cy ? -1 : 1 : 0;
        return findPath(world, unlockedGrid, { x: world.entry.cx, y: world.entry.cy },
          { x: cx + dx * 72, y: cy + dy * 72 }, 14).length > 0;
      });
    const noPropsReachable = world.doors
      .filter((door) => door.a === room.id || door.b === room.id)
      .some((door) => {
        const cx = door.x + door.w / 2, cy = door.y + door.h / 2;
        const horizontal = door.w >= door.h;
        const dx = horizontal ? 0 : room.cx < cx ? -1 : 1;
        const dy = horizontal ? room.cy < cy ? -1 : 1 : 0;
        return findPath(noPropsWorld, noPropsGrid, { x: world.entry.cx, y: world.entry.cy },
          { x: cx + dx * 72, y: cy + dy * 72 }, 14).length > 0;
      });
    return `${id}[邻居:${room.neighbors.join('/')};实际门:${actualDoors.join('/') || '无'};全解锁可达:${unlockedReachable};移除家具后可达:${noPropsReachable}]`;
  });
  world.doors.forEach((door, index) => { door.state = unlockedDoorStates[index]; });
  check(`${ground.name}：入口可到达所有房间`, unreachableRooms === 0,
    `不可达房间数=${unreachableRooms} ${unreachableDetails.join('; ')}`);
}

// 每局变化回归：建筑骨架固定，普通房间分区与场景摆设必须变化。
for (const ground of HUNTING_GROUNDS) {
  const template = LAYOUT_TEMPLATES[ground.id];
  let firstRooms = new Map<string, { left: number; top: number; width: number; height: number }>();
  let firstProps: string[] = [];
  withRandomSource(createSeededRandom(101), () => {
    buildLayout(ground.layoutStyle, ground.id);
    applyHuntingGround(ground.id);
    const world = buildWorld();
    firstRooms = new Map(world.rooms.map((room) => [room.id, {
      left: room.x, top: room.y, width: room.w, height: room.h,
    }]));
    firstProps = world.props.map((prop) => `${prop.kind}:${prop.room}:${Math.round(prop.x)}:${Math.round(prop.y)}`);
  });

  let secondRooms = new Map<string, { left: number; top: number; width: number; height: number }>();
  let secondProps: string[] = [];
  withRandomSource(createSeededRandom(202), () => {
    buildLayout(ground.layoutStyle, ground.id);
    applyHuntingGround(ground.id);
    const world = buildWorld();
    secondRooms = new Map(world.rooms.map((room) => [room.id, {
      left: room.x, top: room.y, width: room.w, height: room.h,
    }]));
    secondProps = world.props.map((prop) => `${prop.kind}:${prop.room}:${Math.round(prop.x)}:${Math.round(prop.y)}`);
  });

  const fixedIds = new Set((template.fixedRooms ?? []).map((fixed) => fixed.room));
  const fixedStable = [...fixedIds].every((id) =>
    JSON.stringify(firstRooms.get(id)) === JSON.stringify(secondRooms.get(id)));
  const variableRooms = [...firstRooms.keys()].filter((id) => !fixedIds.has(id));
  const roomVariation = variableRooms.some((id) =>
    JSON.stringify(firstRooms.get(id)) !== JSON.stringify(secondRooms.get(id)));
  const propVariation = firstProps.join('|') !== secondProps.join('|');
  check(`${ground.name}：固定地标骨架跨局不变`, fixedStable);
  check(`${ground.name}：普通房间布局跨局变化`, roomVariation);
  check(`${ground.name}：家具与设施跨局变化`, propVariation);
}

console.log(`\n实时地图通行 ${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exitCode = 1;
