/**
 * 新决策的"执行器"：把 behavior.decide 选出的动作真正做出来。
 *
 * 这是新旧 AI 的切换点——只替换"这一回合做什么"，回合结算、伤害、陷阱、
 * 对白仍然走原来的底层，所以切换风险最小。
 */
import { REACT_MOVE_CAP } from '../../constants';
import { roomDistance } from '../../navigation';
import { roomName } from '../../missions';
import { ROOM_MAP, ROOMS } from '../../rooms';
import type { GameState, Person, RoomId } from '../../types';
import { nextStepToward } from '../../world/pathfinding';
import { phoneWorks } from '../../world/phones';
import { cabinetRoomsFor, isRoomLit, npcPeople as npcs, peopleInRoom } from '../../world/roomState';
import { decide, type ActionKind, type DecisionContext } from './behavior';
import { type ChaseState, afterFlee, canFlee, createChaseState, tickChase } from './chase';
import { CHASE } from './chase';
import { decayAlert } from './model';
import type { NpcHost } from './host';
import { canPlaceBarricade } from './predicates';
import { nearestRoom, survivorArchetypeOf } from './archetypes';
import { dailyRoutineFor } from './routines';

/** 每个幸存者的追逐体力（按 id 记，避免往存档结构里加字段） */
const chaseStates = new WeakMap<GameState, Map<string, ChaseState>>();

function chaseOf(state: GameState, person: Person): ChaseState {
  let gameStates = chaseStates.get(state);
  if (!gameStates) { gameStates = new Map(); chaseStates.set(state, gameStates); }
  let chase = gameStates.get(person.id);
  if (!chase) {
    chase = createChaseState();
    gameStates.set(person.id, chase);
  }
  return chase;
}

function buildContext(state: GameState, person: Person): DecisionContext {
  const here = peopleInRoom(state, person.room);
  const chase = chaseOf(state, person);
  const brokenCircuits = state.powerCircuits.filter((circuit) => circuit.broken);
  const repairer = brokenCircuits.length
    ? npcs(state)
      .filter((candidate) => candidate.hp > 0 && !candidate.hidden && candidate.alert < 75 && candidate.fear < 60 && candidate.blockedTurns <= 0 && candidate.room !== state.playerRoom && state.chaseTargetId !== candidate.id)
      .sort((a, b) => {
        const da = Math.min(...brokenCircuits.map((circuit) => roomDistance(a.room, circuit.breakerRoom)));
        const db = Math.min(...brokenCircuits.map((circuit) => roomDistance(b.room, circuit.breakerRoom)));
        return da - db || a.id.localeCompare(b.id);
      })[0]
    : undefined;
  const availableCabinets = cabinetRoomsFor(state).filter((room) =>
    !state.corpseMarkers.some((body) => body.room === room && body.hidden)
    && (room === person.room || nextStepToward(state, person.room, room, [state.playerRoom]) !== null),
  );
  const hideTargetRoom = nearestRoom(person.room, availableCabinets, roomDistance);
  const workingPhoneRooms = state.phones.filter((room) =>
    phoneWorks(state, room)
    && (room === person.room || nextStepToward(state, person.room, room, [state.playerRoom]) !== null),
  );
  const phoneTargetRoom = nearestRoom(person.room, workingPhoneRooms, roomDistance);
  const noiseRoom = state.noiseRoom;
  const investigateRoom = noiseRoom
    && noiseRoom !== person.room
    && noiseRoom !== state.playerRoom
    && roomDistance(person.room, noiseRoom) <= 2
    && nextStepToward(state, person.room, noiseRoom, [state.playerRoom]) !== null
      ? noiseRoom
      : null;

  return {
    alert: person.alert,
    fear: person.fear,
    archetypeId: survivorArchetypeOf(person),
    currentRoom: person.room,
    hideTargetRoom,
    phoneTargetRoom,
    investigateRoom,
    control: person.hp <= 0 ? 'downed' : person.blockedTurns > 0 ? 'stunned' : 'normal',
    sameRoomKiller: person.room === state.playerRoom,
    justAttacked: state.lastAttackedId === person.id && person.alert >= 100,
    startled: (person.startleTurns ?? 0) > 0,
    // 候选目标也仍处于逃跑阶段；只有 chaseTargetId 控制追逐音乐与正式追踪奖励。
    chased: state.chaseTargetId === person.id || state.chaseCandidateId === person.id,
    phoneHere: phoneWorks(state, person.room),
    repairAvailable: repairer?.id === person.id,
    totemHere: state.totems.includes(person.room),
    tvHere: state.tvRooms.includes(person.room) && !state.tvClosed.includes(person.room),
    allyDownedHere: here.some((other) => other.id !== person.id && other.role !== 'police' && other.hp <= 0),
    allyInjuredHere: here.some((other) => other.id !== person.id && other.role !== 'police' && other.hp > 0 && other.hp <= 2),
    gateOpen: state.escapeRooms.length > 0,
    atExit: state.escapeRooms.includes(person.room),
    canHideHere: availableCabinets.includes(person.room),
    canBarricadeHere: canPlaceBarricade(state, person),
    canLockHere: !isRoomLit(state, person.room) ? false : (state.roomLocks[person.room] ?? 0) <= 0,
    chase,
  };
}

/** 沿可达路径向一个明确目标移动一间房。 */
function moveTowardRoom(state: GameState, person: Person, target: RoomId | null | undefined, activity: string): boolean {
  if (!target || target === person.room) return false;
  const step = nextStepToward(state, person.room, target, [state.playerRoom]);
  if (!step) return false;
  person.room = step;
  person.activity = activity;
  return true;
}

/**
 * 日常移动：按人格剧本前往偏好的房间。
 * 同一人格在同一阶段有稳定目标；不同 NPC 用稳定 ID 偏移分散目标，不会每次行动重掷随机数。
 */
function dailyMove(state: GameState, person: Person): boolean {
  const routine = dailyRoutineFor(survivorArchetypeOf(person), state.turn);
  const activeRooms = new Set(ROOMS.map((room) => room.id));
  const seed = [...person.id].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7);
  const options = routine.preferredRooms
    .map((room, index) => ({ room, index }))
    .filter(({ room }) =>
      activeRooms.has(room)
      && room !== state.playerRoom
      && (room === person.room || nextStepToward(state, person.room, room, [state.playerRoom]) !== null),
    )
    .map(({ room, index }) => {
      const occupants = peopleInRoom(state, room).filter((other) => other.id !== person.id && other.hp > 0 && !other.hidden).length;
      const preferenceRank = (index - (seed % routine.preferredRooms.length) + routine.preferredRooms.length) % routine.preferredRooms.length;
      return { room, score: roomDistance(person.room, room) * 10 + occupants * 3 + preferenceRank };
    })
    .sort((a, b) => a.score - b.score || a.room.localeCompare(b.room));

  const target = options[0]?.room;
  if (!target || target === person.room) {
    person.activity = routine.activity;
    return true;
  }

  const step = nextStepToward(state, person.room, target, [state.playerRoom]);
  if (!step) {
    person.activity = routine.activity;
    return true;
  }

  person.room = step;
  person.activity = `正前往${roomName(target)}，${routine.activity}`;
  return true;
}

function removeTotem(host: NpcHost, state: GameState, person: Person): boolean {
  const index = state.totems.indexOf(person.room);
  if (index < 0) return false;
  state.totems.splice(index, 1);
  host.log(state, `${person.name} 在${person.room}发现并破坏了图腾。`);
  host.log(state, `【图腾被拆】幸存者拆毁了图腾，剩余 ${state.totems.length} 座。`);
  return true;
}

function walkTowardExit(state: GameState, person: Person): boolean {
  if (!state.escapeRooms.length) return false;
  if (state.escapeRooms.includes(person.room)) {
    person.escapeProgress = 1;
    person.activity = '正在翻越逃生点';
    return true;
  }
  const routes = state.escapeRooms
    .filter((room) => room !== state.playerRoom)
    .map((room) => ({ room, step: nextStepToward(state, person.room, room, [state.playerRoom]) }))
    .filter((route): route is { room: RoomId; step: RoomId } => route.step !== null)
    .sort((a, b) => roomDistance(person.room, a.room) - roomDistance(person.room, b.room));
  const route = routes[0];
  if (!route) {
    person.activity = '逃生路线被杀手或障碍封锁';
    return true;
  }
  person.escapeTargetRoom = route.room;
  person.room = route.step;
  person.activity = `正赶往${roomName(route.room)}`;
  return true;
}

/** 执行一个动作；返回是否真的做成了（做不成时调用方可回退到日常） */
function perform(host: NpcHost, state: GameState, person: Person, kind: ActionKind, ctx: DecisionContext): boolean {
  switch (kind) {
    case 'flee': {
      // 即时反应与回合末决策共用同一移动预算，避免同一回合再额外逃一格。
      if (person.movesThisTurn >= REACT_MOVE_CAP) return false;
      const chase = chaseOf(state, person);
      if (!canFlee(chase)) return false;
      // 崩溃的人会不顾一切地跑：旧逻辑里恐惧 100 会拒绝逃跑，这里显式放行
      const moved = host.fleeAway(state, person, false, person.fear >= 85);
      if (moved) {
        person.movesThisTurn = Math.min(REACT_MOVE_CAP, person.movesThisTurn + 1);
        chaseStates.get(state)!.set(person.id, afterFlee(chase));
        if (person.fear >= 85) person.activity = '尖叫着乱跑，完全失去了方向';
      }
      return moved;
    }
    case 'seek_hide':
      return moveTowardRoom(state, person, ctx.hideTargetRoom, '正寻找可以躲藏的柜子');
    case 'seek_phone':
      return moveTowardRoom(state, person, ctx.phoneTargetRoom, '正赶往电话旁报警');
    case 'investigate':
      return moveTowardRoom(state, person, ctx.investigateRoom, '循着刚才的动静前去查看');
    case 'barricade':
      return host.barricadeRoom(state, person);
    case 'lock':
      if ((state.roomLocks[person.room] ?? 0) > 0) return false;
      state.roomLocks[person.room] = 2;
      person.activity = '反锁了房门';
      host.log(state, `${person.name} 反锁了${roomName(person.room)}的房门，门锁会在两回合后失效。`);
      return true;
    case 'hide':
      if (!cabinetRoomsFor(state).includes(person.room)) return false;
      // 幸存者试图打开柜门躲藏时，若发现柜内尸体会受到惊吓，且无法占用该柜子。
      if (state.corpseMarkers.some((body) => body.room === person.room && body.hidden)) {
        person.fear = Math.min(100, person.fear + 25);
        person.alert = Math.min(100, person.alert + 15);
        person.activity = '打开柜门发现尸体，惊恐地退开';
        host.log(state, `${person.name} 打开${roomName(person.room)}的柜子，发现里面藏着尸体，恐惧 +25。`);
        return false;
      }
      person.hidden = true;
      person.activity = '钻进了柜子';
      return true;
    case 'call':
      return host.tryCall(state, person);
    case 'repair':
      return host.repairBreaker(state, person);
    case 'totem':
      return removeTotem(host, state, person);
    case 'tv': {
      if (state.killer !== '贞子' || person.hasTape) return false;
      const tv = state.tvRooms.find((room) => room === person.room && !state.tvClosed.includes(room));
      if (!tv) return false;
      state.tvClosed.push(tv);
      state.tvClosedAt[tv] = state.turn + 2;
      person.hasTape = true;
      person.activity = '关掉了电视，取走了录像带';
      host.log(state, `${person.name} 关掉了${roomName(person.room)}的电视，取走了里面的录像带。`);
      return true;
    }
    case 'rescue':
    case 'heal':
      return host.tryRescue(state, person);
    case 'escape':
      return walkTowardExit(state, person);
    case 'shout':
      host.shout(state, person, 14);
      person.activity = '一边跑一边喊人';
      return true;
    case 'observe':
      person.activity = '停下手里的事，侧耳听着';
      return true;
    case 'move':
      return dailyMove(state, person);
    case 'idle':
    default:
      person.activity = person.fear >= 85 ? '瘫软在地，止不住地发抖' : '做着自己的事';
      return true;
  }
}

/**
 * 新决策入口：给这个幸存者选一件事并执行。
 * 选出的动作做不成时，退回日常移动，避免"站着不动"。
 */
export function executeDecision(host: NpcHost, state: GameState, person: Person, endOfTurn = false): void {
  const ctx = buildContext(state, person);
  const decision = decide(ctx);
  if (!perform(host, state, person, decision.kind, ctx)) {
    // 已经用完本回合逃跑预算的人，不再被回合末决策额外送出一格。
    if (decision.kind === 'flee' && person.movesThisTurn >= REACT_MOVE_CAP && !ctx.sameRoomKiller) {
      person.activity = '本回合已经跑出极限，停下来喘息';
    // 崩溃的人跑不动时会缩在角落，而不是若无其事地开始日常
    } else if (person.fear >= 85 && decision.kind === 'flee') {
      person.activity = '缩在墙角，止不住地发抖';
      return;
    // 被堵在同一间屋、体力又见底时，仍然强行夺门而出；这是贴脸遭遇的紧急逃生例外。
    } else if (ctx.sameRoomKiller && decision.kind === 'flee' && host.fleeAway(state, person, false, true)) {
      person.movesThisTurn = Math.min(REACT_MOVE_CAP, person.movesThisTurn + 1);
      person.activity = '夺门而出';
      return;
    } else if (!perform(host, state, person, 'move', ctx)) {
      person.activity = '无处可去，只能待在原地';
    }
  }

  // 回合末：没被追、也不在玩家眼前时，警戒才会回落（慌乱衰减减半）
  if (person.startleTurns) person.startleTurns = Math.max(0, person.startleTurns - 1);
  if (endOfTurn && !ctx.chased && !ctx.sameRoomKiller) {
    const safe = distanceToPlayer(state, person) >= 2 && isRoomLit(state, person.room);
    decayAlert(person, safe);
  }
}

/** 回合结束时恢复追逐体力（由 npcTurn 在最后调用一次） */
export function tickAllChase(state: GameState): void {
  for (const person of state.people) {
    const chase = chaseStates.get(state)?.get(person.id);
    if (chase) chaseStates.get(state)!.set(person.id, tickChase(chase));
  }
  // 没人再被追时，体力恢复得更自然；这里只做清理，避免 id 无限增长
}

/** 供界面/调试查看某个幸存者还剩多少追逐体力（默认满值）。 */
export function chaseStaminaOf(state: GameState, personId: string): number {
  return chaseStates.get(state)?.get(personId)?.stamina ?? CHASE.maxStamina;
}

/** 距离玩家多远（供调试/UI 使用） */
export function distanceToPlayer(state: GameState, person: Person): number {
  return roomDistance(person.room, state.playerRoom);
}

/** 是否处于安全状态（新模型的安全判定） */
export function isPersonSafe(state: GameState, person: Person): boolean {
  return roomDistance(person.room, state.playerRoom) >= 2
    && state.chaseTargetId !== person.id
    && isRoomLit(state, person.room);
}
