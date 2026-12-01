/**
 * 幸存者的「逃跑」与「喊人」。
 *
 * 这两件事绑在一起：跑动会留下脚印与声响，喊叫会把警戒传给同屋和隔壁。
 * 只通过 `NpcHost` 调引擎的写服务，不 import engine.ts。
 */
import { SURVIVOR_INJURED_HP } from '../../constants';
import { roomName } from '../../missions';
import { roomDistance } from '../../navigation';
import { nextStepToward } from '../../world/pathfinding';
import { random } from '../../random';
import { ROOM_MAP } from '../../rooms';
import type { GameState, Person, RoomId } from '../../types';
import { canStand, isLocked, isRoomLit, peopleInRoom } from '../../world/roomState';
import type { NpcHost } from './host';
import { effectiveFearRadius, isQuietMove, playerIsHidden } from './predicates';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * 追逐期间为每名幸存者保留一个稳定的逃跑目的地。
 * 这避免 NPC 每次只挑「离杀手更远」的邻房，随后又因局部距离变化来回折返。
 * 杀手占据原路线时会重新寻路；路线被截断后则选择另一处可达的安全房间。
 */
const fleeTargets = new WeakMap<GameState, Map<string, RoomId>>();
const fleeNextSteps = new WeakMap<GameState, Map<string, RoomId>>();

/** 只在正式追逐中向界面提供一格路线预测，不泄露候选目标的真实位置。 */
export function chaseRouteHint(state: GameState, person: Person): { destination: RoomId; nextRoom: RoomId } | null {
  if (state.chaseTargetId !== person.id || person.hp <= 0 || person.hidden) return null;
  const destination = fleeTargets.get(state)?.get(person.id) ?? person.escapeTargetRoom ?? null;
  if (!destination || destination === person.room) return null;
  const avoid = [state.playerRoom, ...(person.lastFleeRoom ? [person.lastFleeRoom] : [])];
  const nextRoom = nextStepToward(state, person.room, destination, avoid)
    ?? nextStepToward(state, person.room, destination, [state.playerRoom]);
  return nextRoom ? { destination, nextRoom } : null;
}

function fleeTargetFor(state: GameState, person: Person): RoomId | null {
  let targets = fleeTargets.get(state);
  if (!targets) {
    targets = new Map<string, RoomId>();
    fleeTargets.set(state, targets);
  }
  const existing = targets.get(person.id);
  if (existing && existing !== person.room && existing !== state.playerRoom
    && !isLocked(state, existing) && canStand(state, existing)
    && !state.barricades.includes(existing)
    && nextStepToward(state, person.room, existing, [state.playerRoom]) !== null) {
    return existing;
  }

  const candidates = (Object.keys(ROOM_MAP) as RoomId[])
    .filter((room) => room !== person.room && room !== state.playerRoom
      && !isLocked(state, room) && canStand(state, room)
      && !state.barricades.includes(room)
      && nextStepToward(state, person.room, room, [state.playerRoom]) !== null)
    .sort((a, b) =>
      roomDistance(b, state.playerRoom) - roomDistance(a, state.playerRoom)
      || roomDistance(person.room, a) - roomDistance(person.room, b)
      || a.localeCompare(b),
    );

  const selected = candidates[0] ?? null;
  if (selected) targets.set(person.id, selected);
  else targets.delete(person.id);
  return selected;
}

/**
 * 往离玩家最远的方向跑一步。
 *
 * quiet：玩家每动一下都会触发一次这样的逃跑，日志不能跟着刷屏；
 * 这时候只留地面上的痕迹，让玩家自己看地板。
 */
export function fleeAway(
  host: NpcHost,
  state: GameState,
  person: Person,
  quiet = false,
  ignoreFear = false,
): boolean {
  if (state.pinnedPeople.includes(person.id) || person.blockedTurns > 0 || person.hp <= 0 || (person.fear >= 100 && !ignoreFear)) return false;
  if (person.room !== state.playerRoom && person.hp <= SURVIVOR_INJURED_HP && person.movesThisTurn % 2 === 1) {
    person.activity = '重伤拖慢了脚步，踉跄着停了一下';
    return false;
  }
  // 房门封锁会把房间内的人也困住，不能从锁住的房间直接跑出去。
  if (isLocked(state, person.room)) return false;
  // 出口是独立的建筑节点：只有本来就打算离开、或者已经吓破胆的人才会往那里跑。
  // 否则「被追」等于「自动逃生」，玩家把人逼到出口附近反而在帮对手。
  const mayExit =
    person.alert >= 75 || person.hp <= SURVIVOR_INJURED_HP || state.emergencyActive || person.escapeProgress > 0;
  const shouldRouteToExit = mayExit || Boolean(person.escapeTargetRoom && state.escapeRooms.includes(person.escapeTargetRoom));
  const options = ROOM_MAP[person.room].neighbors.filter(
    (r) =>
      r !== state.playerRoom &&
      !isLocked(state, r) &&
      canStand(state, r) &&
      !state.barricades.includes(r) &&
      (shouldRouteToExit || !state.escapeRooms.includes(r)),
  );
  if (!options.length) return false;
  const from = roomName(person.room);
  const fromId = person.room;
  const previousPredictedNext = fleeNextSteps.get(state)?.get(person.id) ?? null;
  let strategicTarget: RoomId | null = null;
  // 双方在同一明亮房间互相发现，且幸存者确实开始逃跑：建立候选目标。
  // 这里只记录候选，不播放追逐音乐；玩家必须沿此人的脚印追踪才正式开始。
  const mutualDiscovery = person.room === state.playerRoom && !person.hidden
    && !playerIsHidden(state) && effectiveFearRadius(state) > 0
    && isRoomLit(state, person.room)
    && (person.statusEffects?.blind ?? 0) <= 0
    && (person.statusEffects?.oblivious ?? 0) <= 0;
  if (mutualDiscovery && !state.chaseTargetId && !state.chaseCandidateId) state.chaseCandidateId = person.id;

  // 高警觉或最终危机时，不再随机朝「更远一点」的房间乱跑：锁定一个出口，沿 BFS 最短路持续前进。
  let destination: (typeof options)[number] | null = null;
  if (shouldRouteToExit && state.escapeRooms.includes(person.room)) {
    person.activity = '守在逃生出口附近';
    return false;
  }
  if (shouldRouteToExit && state.escapeRooms.length) {
    const targets = state.escapeRooms.filter((room) => room !== person.room && !isLocked(state, room));
    const target = person.escapeTargetRoom && targets.includes(person.escapeTargetRoom)
      ? person.escapeTargetRoom
      : [...targets].sort((a, b) => roomDistance(person.room, a) - roomDistance(person.room, b) || a.localeCompare(b))[0];
    if (target) {
      const route = nextStepToward(state, person.room, target, [state.playerRoom, ...(person.lastFleeRoom ? [person.lastFleeRoom] : [])]);
      const fallbackRoute = route ?? nextStepToward(state, person.room, target, [state.playerRoom]);
      if (fallbackRoute && options.includes(fallbackRoute)) {
        destination = fallbackRoute;
        strategicTarget = target;
        person.escapeTargetRoom = target;
      } else {
        person.escapeTargetRoom = undefined;
      }
    }
  }

  // 追逐中先锁定一个远端目的地，沿可达路径持续前进。
  // 杀手进入路线节点后，寻路会绕开杀手；若整条路线失效，则重选目的地。
  if (!destination && (state.chaseTargetId === person.id || state.chaseCandidateId === person.id || person.alert >= 75)) {
    const target = fleeTargetFor(state, person);
    if (target) {
      const route = nextStepToward(state, person.room, target, [state.playerRoom, ...(person.lastFleeRoom ? [person.lastFleeRoom] : [])]);
      const fallbackRoute = route ?? nextStepToward(state, person.room, target, [state.playerRoom]);
      if (fallbackRoute && options.includes(fallbackRoute)) {
        destination = fallbackRoute;
        strategicTarget = target;
      }
    }
  }

  // 非正式追逐阶段仍采用局部避险；上一格暂时排除，避免 A→B→A 折返。
  if (!destination) {
    const forwardOptions = options.filter((room) => room !== person.lastFleeRoom);
    const candidates = forwardOptions.length ? forwardOptions : options;
    destination = [...candidates].sort((a, b) =>
      roomDistance(b, state.playerRoom) - roomDistance(a, state.playerRoom) ||
      a.localeCompare(b),
    )[0];
  }
  if (!destination) return false;
  person.lastFleeRoom = fromId;
  person.room = destination;
  person.alert = Math.max(0, person.alert - 12);
  const routeWasBlocked = state.chaseTargetId === person.id && previousPredictedNext === state.playerRoom;
  person.activity = routeWasBlocked
    ? `发现前路被堵，改道逃往${roomName(strategicTarget ?? destination)}`
    : strategicTarget
      ? `正沿路线逃往${roomName(strategicTarget)}`
      : '夺路而逃';
  if (routeWasBlocked) {
    host.log(state, `${person.name}发现你堵住了原定路线，立即改道逃跑！`);
  }
  let nextSteps = fleeNextSteps.get(state);
  if (!nextSteps) { nextSteps = new Map<string, RoomId>(); fleeNextSteps.set(state, nextSteps); }
  const nextAfterMove = strategicTarget
    ? nextStepToward(state, person.room, strategicTarget, [state.playerRoom, fromId])
      ?? nextStepToward(state, person.room, strategicTarget, [state.playerRoom])
    : null;
  if (nextAfterMove) nextSteps.set(person.id, nextAfterMove);
  else nextSteps.delete(person.id);
  // 基础幸存者不会随机抹除追逐脚印；追踪必须可读、可复盘。反追踪能力应由明确技能/卡牌触发。
  host.pushTrail(state, fromId, person.room, person.hp <= SURVIVOR_INJURED_HP, person.id);
  if (!isQuietMove(state, person)) host.addDisturbance(state, person.room);
  if (!quiet) {
    host.log(state, `${person.name} 从${from}逃向${roomName(person.room)}。`);
    shout(host, state, person, 14);
  }
  host.triggerBearTrapForPerson(state, person);
  return true;
}

/** 喊叫：同房间的人立刻警觉，隔壁房间的人隔着墙听见 */
export function shout(host: NpcHost, state: GameState, person: Person, base = 18): void {
  // 呼喊本身就是一次可被杀手捕捉的声音事件；是否真正听见仍由声音系统判定。
  host.addDisturbance(state, person.room);
  peopleInRoom(state, person.room)
    .filter((p) => p.id !== person.id && p.role !== 'police' && p.hp > 0)
    .forEach((p) => {
      if (p.alert < 70) {
        p.alert = clamp(p.alert + base, 0, 100);
        p.lastHeardFrom = person.name;
        p.lastHeardRoom = person.room;
        p.lastHeardTurn = state.turn;
        host.log(state, `${p.name} 听见喊声，警觉升到 ${p.alert}/100。`);
      }
    });
  ROOM_MAP[person.room].neighbors.forEach((r) => {
    peopleInRoom(state, r)
      .filter((p) => p.role !== 'police' && p.hp > 0 && p.alert < 55)
      .forEach((p) => {
        p.alert = clamp(p.alert + Math.round(base * 0.55), 0, 100);
        p.lastHeardFrom = person.name;
        p.lastHeardRoom = person.room;
        p.lastHeardTurn = state.turn;
      });
  });
  // 喊叫只传播个人警觉，不再直接增加全局警报。
}
