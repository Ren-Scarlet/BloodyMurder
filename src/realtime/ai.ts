import { random, randomOf } from '../game/random';
import { SURVIVOR_MAX_HP } from '../game/constants';
import { angleDiff, blockedAt, moveBody, nearestDoor, sightBlocked, type Prop, type World } from './world';
import { findPath, lineClear, type NavGrid } from './nav';
import { survivorSpeed } from './entities';
import type { NoiseEvent, Sim, Survivor } from './types';
import { sfxAt } from './sound';
import { realtimeRoutineFor } from './npc-routines';
import type { RoomId } from '../game/types';

/* 现场动态直接写数组：ai.ts 被 sim.ts 导入，反过来 import 会成环。 */
let feedSeq = 10000;
function pushSurvivorFeed(sim: Sim, text: string, kind: 'info' | 'good' | 'bad'): void {
  feedSeq += 1;
  sim.feed.unshift({ id: feedSeq, text, kind, life: 11 });
  if (sim.feed.length > 6) sim.feed.length = 6;
}

/**
 * 幸存者的实时行为。
 *
 * 回合制里他们是「一回合走一格」的节点；这里每个人有一个身体、一条视线、
 * 一个会累的腿。四种性格的差异不再是权重表，而是**同一套状态机上的不同阈值**：
 *
 *   好奇型  — 听到动静就往那边走，看见血也敢凑近
 *   报警型  — 一旦确认你的存在，第一反应是跑去打电话
 *   逃避型  — 恐惧一高就找柜子，柜子比命重要
 *   谨慎型  — 没有特殊偏好，按「远离—躲藏—求援」的通用顺序来
 */

const VISION = 330;
const VISION_HALF_ANGLE = 1.15;
const CLOSE_SENSE = 78;

const STATE_LABEL: Record<Survivor['state'], string> = {
  idle: '发呆',
  patrol: '巡逻',
  investigate: '查看动静',
  search: '搜索',
  chase: '逃跑',
  flee: '逃跑',
  hide: '躲藏',
  call: '报警',
  armed: '拿起了武器',
  loot: '翻找补给',
  escape: '撤离',
  rescue: '救人',
  downed: '倒地',
  dead: '',
};

export const stateLabel = (s: Survivor) => STATE_LABEL[s.state];

/** 这名幸存者现在能不能看见杀手。 */
export function canSeeKiller(sim: Sim, s: Survivor): boolean {
  if (s.health === 'downed' || s.health === 'dead' || s.hidden) return false;
  const p = sim.player;
  const dx = p.x - s.x;
  const dy = p.y - s.y;
  const dist = Math.hypot(dx, dy);

  let range = VISION;
  if (p.crouching) range *= 0.62;
  if (p.undetectable) range = 0;
  if (p.stealth) range *= 0.4;
  if (s.health === 'injured') range *= 0.9;

  if (dist > range) {
    // 贴脸时不用看也能感觉到
    if (dist > CLOSE_SENSE) return false;
  } else {
    const toKiller = Math.atan2(dy, dx);
    const behind = Math.abs(angleDiff(toKiller, s.angle)) > VISION_HALF_ANGLE;
    if (behind && dist > CLOSE_SENSE) return false;
  }
  return !sightBlocked(sim.world, s.x, s.y, p.x, p.y);
}

function emitNoise(sim: Sim, x: number, y: number, power: number, source: NoiseEvent['source']) {
  sim.noises.push({ x, y, power, life: 1.6, source });
  if (sim.noises.length > 40) sim.noises.shift();
}

export function scream(sim: Sim, s: Survivor, text = '啊——！') {
  if (s.screamCooldown > 0) return;
  s.screamCooldown = 2.4;
  s.dialogue = text;
  s.dialogueTimer = 2;
  emitNoise(sim, s.x, s.y, 90, 'scream');
  sfxAt(s.gender === 'female' ? 'voiceFScream' : 'voiceMScream', sim, s.x, s.y, 0.85);
}

/**
 * 幸存者不会傻站在门前：撞上关着的门就推开。
 * 这一下会响——杀手听得见「有人从这扇门跑了」，这正是门存在的意义。
 */
function pushDoor(sim: Sim, s: Survivor) {
  const door = nearestDoor(sim.world, s.x, s.y, 52);
  if (!door || door.state !== 'closed') return;
  door.state = 'open';
  door.closed = 0;
  emitNoise(sim, s.x, s.y, 58, 'walk');
  sfxAt('cabinet', sim, s.x, s.y, 0.7);
}

function setState(s: Survivor, state: Survivor['state'], timer = 0) {
  if (s.state === state) return;
  s.state = state;
  s.stateTimer = timer;
  s.path = [];
  s.pathGoal = null;
  s.pathTimer = 0;
}

function pickRoomAway(sim: Sim, s: Survivor): { x: number; y: number } {
  // 逃跑要有方向感：背对「杀手最后出现的位置」跑，而不是随机挑一间房乱窜。
  // lastSeen 是幸存者自己记得的杀手位置；没看清过就退回用杀手当前站位。
  const p = sim.player;
  const threat = s.lastSeen ?? { x: p.x, y: p.y };

  // 从威胁点指向幸存者的方向，就是「远离杀手」的方向。
  const awayX = s.x - threat.x;
  const awayY = s.y - threat.y;
  const awayLen = Math.hypot(awayX, awayY) || 1;
  const dirX = awayX / awayLen;
  const dirY = awayY / awayLen;

  // 在远离方向上，给一个目标点（当前位置往外推一段），
  // 再按「离威胁越远越好」对可选房间打分，方向一致的房间得分更高。
  const rooms = sim.world.rooms.filter((room) => room.id !== sim.world.exit.id);
  const scored = rooms.map((room) => {
    const toRoomX = room.cx - s.x;
    const toRoomY = room.cy - s.y;
    const toRoomLen = Math.hypot(toRoomX, toRoomY) || 1;
    // 方向一致性（点积）：越顺着「远离」方向得分越高
    const align = (toRoomX / toRoomLen) * dirX + (toRoomY / toRoomLen) * dirY;
    // 距离威胁越远越好
    const farScore = Math.hypot(room.cx - threat.x, room.cy - threat.y);
    return { room, score: align * 0.6 + (farScore / 900) * 0.4 };
  }).sort((a, b) => b.score - a.score);

  // 取得分前几名里随机挑一个，避免每次都跑进同一间房（那样会显得机械）。
  const top = scored.slice(0, Math.min(3, scored.length));
  const pick = top[Math.floor(random() * top.length)] ?? scored[0];
  const room = pick ? pick.room : sim.world.rooms[0];
  const pad = 50;
  return {
    x: room.x + pad + random() * Math.max(0, room.w - pad * 2),
    y: room.y + pad + random() * Math.max(0, room.h - pad * 2),
  };
}

function nearestLocker(sim: Sim, s: Survivor) {
  const lockers = sim.world.props.filter((p) => p.kind === 'locker' && !p.broken);
  if (!lockers.length) return null;
  return lockers.sort(
    (a, b) => Math.hypot(a.x + a.w / 2 - s.x, a.y + a.h / 2 - s.y) - Math.hypot(b.x + b.w / 2 - s.x, b.y + b.h / 2 - s.y),
  )[0];
}

function nearestPhone(sim: Sim, s: Survivor) {
  const phones = sim.world.props.filter((p) => p.kind === 'phone' && !p.broken);
  if (!phones.length) return null;
  return phones.sort(
    (a, b) => Math.hypot(a.x + a.w / 2 - s.x, a.y + a.h / 2 - s.y) - Math.hypot(b.x + b.w / 2 - s.x, b.y + b.h / 2 - s.y),
  )[0];
}

function nearestWeapon(sim: Sim, s: Survivor) {
  const racks = sim.world.props.filter((p) => p.kind === 'weapon');
  if (!racks.length) return null;
  return racks.sort(
    (a, b) => Math.hypot(a.x + a.w / 2 - s.x, a.y + a.h / 2 - s.y) - Math.hypot(b.x + b.w / 2 - s.x, b.y + b.h / 2 - s.y),
  )[0];
}

function nearestItemBox(sim: Sim, s: Survivor) {
  const boxes = sim.world.props.filter((p) => p.kind === 'itemBox' && !p.broken && (p.charges ?? 0) > 0);
  if (!boxes.length) return null;
  return boxes.sort(
    (a, b) => Math.hypot(a.x + a.w / 2 - s.x, a.y + a.h / 2 - s.y) - Math.hypot(b.x + b.w / 2 - s.x, b.y + b.h / 2 - s.y),
  )[0];
}

function nearestTotem(sim: Sim, s: Survivor) {
  const totems = sim.world.props.filter((p) => p.kind === 'totem' && !p.broken);
  if (!totems.length) return null;
  return totems.sort(
    (a, b) => Math.hypot(a.x + a.w / 2 - s.x, a.y + a.h / 2 - s.y) - Math.hypot(b.x + b.w / 2 - s.x, b.y + b.h / 2 - s.y),
  )[0];
}

function walkTo(sim: Sim, grid: NavGrid, s: Survivor, target: { x: number; y: number }, dt: number, speedScale = 1): boolean {
  // 卡在墙角/家具边缘时，先走到当前房间内可站立的脱困点，再继续原目标。
  const recovery = s.recoveryTarget;
  const goal = recovery ?? target;
  if (Math.hypot(goal.x - s.x, goal.y - s.y) < (recovery ? 18 : 10)) {
    if (recovery) {
      s.recoveryTarget = null;
      s.path = [];
      s.pathGoal = null;
      s.repathTimer = 0;
      s.stuckTimer = 0;
      return false;
    }
    return true;
  }

  s.repathTimer -= dt;
  const needsPath =
    !s.path.length ||
    s.repathTimer <= 0 ||
    !s.pathGoal ||
    Math.hypot(s.pathGoal.x - goal.x, s.pathGoal.y - goal.y) > 40;

  if (needsPath) {
    s.path = lineClear(sim.world, s.x, s.y, goal.x, goal.y, s.r)
      ? [{ ...goal }]
      : findPath(sim.world, grid, s, goal, s.r + 2);
    s.pathGoal = { ...goal };
    s.repathTimer = s.state === 'flee' || s.state === 'escape' ? 0.45 : 0.9;
  }

  while (s.path.length && Math.hypot(s.path[0].x - s.x, s.path[0].y - s.y) < 12) s.path.shift();
  if (!s.path.length) {
    s.stuckTimer += dt;
    if (s.stuckTimer >= 1.0 && !s.recoveryTarget) {
      const escape = safeRoomPoint(sim, s.room, Math.floor(random() * 10000));
      if (Math.hypot(escape.x - s.x, escape.y - s.y) > 24) {
        s.recoveryTarget = escape;
        s.path = findPath(sim.world, grid, s, escape, s.r + 2);
        s.pathGoal = { ...escape };
        s.repathTimer = 0.35;
      }
      s.stuckTimer = 0;
    }
    return false;
  }

  const next = s.path[0];
  const angle = Math.atan2(next.y - s.y, next.x - s.x);
  s.angle = angle;
  const speed = survivorSpeed(s) * speedScale;
  const before = { x: s.x, y: s.y };
  moveBody(sim.world, s, Math.cos(angle) * speed * dt, Math.sin(angle) * speed * dt);
  const moved = Math.hypot(s.x - before.x, s.y - before.y);
  if (moved < 0.4) {
    s.stuckTimer += dt;
    pushDoor(sim, s);
    s.repathTimer = 0;
    if (s.stuckTimer >= 1.0 && !s.recoveryTarget) {
      const escape = safeRoomPoint(sim, s.room, Math.floor(random() * 10000));
      if (Math.hypot(escape.x - s.x, escape.y - s.y) > 24) {
        s.recoveryTarget = escape;
        s.path = findPath(sim.world, grid, s, escape, s.r + 2);
        s.pathGoal = { ...escape };
        s.repathTimer = 0.35;
      }
      s.stuckTimer = 0;
    }
  } else {
    s.stuckTimer = 0;
  }
  return false;
}

function safeRoomPoint(sim: Sim, room: Survivor['room'], seed: number): { x: number; y: number } {
  const candidates = [
    { x: room.cx, y: room.cy },
    { x: room.x + 58, y: room.y + 58 },
    { x: room.x + room.w - 58, y: room.y + 58 },
    { x: room.x + 58, y: room.y + room.h - 58 },
    { x: room.x + room.w - 58, y: room.y + room.h - 58 },
    { x: room.cx + (seed % 3 - 1) * 42, y: room.cy + ((seed + 1) % 3 - 1) * 42 },
  ];
  return candidates.find((point) => !blockedAt(sim.world, point.x, point.y, 16)) ?? { x: room.cx, y: room.cy };
}

function secureDoorBehind(sim: Sim, s: Survivor, previousRoom: RoomId, nextRoom: RoomId) {
  if (s.state !== 'flee' && s.state !== 'escape') return;
  const door = sim.world.doors.find((candidate) =>
    (candidate.a === previousRoom && candidate.b === nextRoom) ||
    (candidate.b === previousRoom && candidate.a === nextRoom),
  );
  if (!door || door.state !== 'open') return;

  const cx = door.x + door.w / 2;
  const cy = door.y + door.h / 2;
  door.state = 'closed';
  door.closed = 1;
  const shouldLock = s.archetype === 'alarmist' || (s.alert >= 65 && s.fear >= 65 && random() < 0.7);
  if (shouldLock) {
    door.state = 'locked';
    door.hp = 2;
    door.maxHp = 2;
    door.circuit = null;
  }
  sim.navDirty = true;
  emitNoise(sim, cx, cy, shouldLock ? 42 : 28, 'walk');
  sfxAt('click', sim, cx, cy, 0.55);
  pushSurvivorFeed(sim, shouldLock ? s.name + ' 逃进房间并反锁了身后的门' : s.name + ' 逃进房间并关上了门', 'bad');
}

function updateRoom(sim: Sim, s: Survivor) {
  for (const room of sim.world.rooms) {
    if (s.x >= room.x && s.x <= room.x + room.w && s.y >= room.y && s.y <= room.y + room.h) {
      if (s.room.id !== room.id) {
        const previousRoom = s.room.id;
        secureDoorBehind(sim, s, previousRoom, room.id);
        s.room = room;
        s.patrol = [0, 1, 2].map((n) => safeRoomPoint(sim, room, n + s.id.length));
        s.patrolIndex = 0;
        s.waitTimer = 0.25;
        s.path = [];
        s.pathGoal = null;
        s.repathTimer = 0;
      } else s.room = room;
      return;
    }
  }
}

function updateRoutine(sim: Sim, s: Survivor) {
  const routine = realtimeRoutineFor(sim.world, s.archetype, s.id, sim.time, s.routineSeed);
  if (s.routinePhase !== routine.phase || s.routineRoomId !== routine.room.id) {
    s.routinePhase = routine.phase;
    s.routineRoomId = routine.room.id;
    s.routineActivity = routine.activity;
    s.path = [];
    s.pathGoal = null;
    s.repathTimer = 0;
    s.waitTimer = 0.2;
  }
}

/** 主更新：感知 → 决策 → 移动 → 互动。 */
export function updateSurvivor(sim: Sim, grid: NavGrid, s: Survivor, dt: number) {
  if (s.health === 'dead') return;

  s.screamCooldown = Math.max(0, s.screamCooldown - dt);
  s.slowTimer = Math.max(0, s.slowTimer - dt);
  s.stunTimer = Math.max(0, s.stunTimer - dt);
  s.sprintBurst = Math.max(0, s.sprintBurst - dt);
  s.dialogueTimer = Math.max(0, s.dialogueTimer - dt);
  s.lootCooldown = Math.max(0, s.lootCooldown - dt);
  s.socialCooldown = Math.max(0, s.socialCooldown - dt);
  s.lastAnomalyAge += dt;
  if (s.lastAnomalyAge > 45) s.lastAnomaly = null;
  s.lastSeenAge += dt;
  s.threatMemoryTimer = Math.max(0, s.threatMemoryTimer - dt);
  updateRoom(sim, s);
  updateRoutine(sim, s);

  if (s.health === 'downed') {
    s.bleedout -= dt;
    s.rescueProgress = Math.max(0, s.rescueProgress - dt * 0.4);
    if (s.bleedout <= 0) {
      s.health = 'dead';
      s.state = 'dead';
      if (!sim.corpses.some(body => body.personId === s.id)) sim.corpses.push({ id: 'corpse-' + s.id, personId: s.id, name: s.name, portrait: s.portrait, gender: s.gender, x: s.x, y: s.y, room: s.room, carried: false, hidden: false, deathMethod: '失血身亡' });
      sim.kills += 1;
      sim.bpKills += 1;
      sim.bloodPoints += 500;
      sim.floats.push({ x: s.x, y: s.y, text: '失血身亡', life: 1.6, color: '#c66a52' });
      checkContract(sim);
    }
    return;
  }

  if (s.stunTimer > 0) return;

  if (s.bleedTimer > 0) {
    s.bleedTimer -= dt;
    if (s.bleedTimer <= 0) {
      s.hp -= 1;
      s.bleedTimer = 3;
      if (s.hp <= 0) downSurvivor(sim, s);
    }
  }

  const p = sim.player;
  const distToKiller = Math.hypot(p.x - s.x, p.y - s.y);
  const sees = canSeeKiller(sim, s);

  /* ------------------------------ 感知：尸体记忆与熟人传话 ------------------------------ */
  const visibleCorpse = sim.corpses.find((body) =>
    !body.hidden && !body.carried && !s.noticedCorpses.includes(body.id) &&
    Math.hypot(body.x - s.x, body.y - s.y) < 230 &&
    !sightBlocked(sim.world, s.x, s.y, body.x, body.y),
  );
  if (visibleCorpse) {
    s.noticedCorpses.push(visibleCorpse.id);
    s.lastAnomaly = { x: visibleCorpse.x, y: visibleCorpse.y };
    s.lastAnomalyAge = 0;
    s.noise = { x: visibleCorpse.x, y: visibleCorpse.y };
    s.alert = Math.min(100, s.alert + (s.archetype === 'curious' ? 22 : 38));
    s.fear = Math.min(100, s.fear + (s.archetype === 'avoidant' ? 30 : 22));
    s.dialogue = randomOf(['这里发生过什么……', '不……这不是真的。', '我得告诉其他人。']);
    s.dialogueTimer = 2.8;
    pushSurvivorFeed(sim, s.name + ' 发现了尸体', 'bad');
    const friend = s.friendId ? sim.survivors.find((other) => other.id === s.friendId && other.health !== 'dead' && other.health !== 'downed' && !other.hidden) : null;
    if (friend && Math.hypot(friend.x - s.x, friend.y - s.y) < 220) {
      friend.alert = Math.min(100, friend.alert + 12);
      friend.fear = Math.min(100, friend.fear + 10);
      friend.lastAnomaly = { x: visibleCorpse.x, y: visibleCorpse.y };
      friend.lastAnomalyAge = 0;
      friend.noise = { x: visibleCorpse.x, y: visibleCorpse.y };
      friend.dialogue = '等等……那边是不是出事了？';
      friend.dialogueTimer = 2.2;
    }
    if (s.archetype === 'alarmist' && nearestPhone(sim, s)) setState(s, 'call');
    else if (s.archetype === 'curious') setState(s, 'investigate', 5);
    else if (s.archetype === 'avoidant' && s.fear >= 55) setState(s, 'hide');
    else setState(s, 'flee');
  }

  /* ------------------------------ 感知 ------------------------------ */
  if (sees) {
    // 看见杀手先积累戒备；但抱着尸体/活人时是明确的暴力证据，任何人格都会立刻逃离。
    const closeThreat = distToKiller < 132;
    const carryingEvidence = Boolean(p.carryId || p.carriedCorpseId);
    const corpseWitness = carryingEvidence && distToKiller < 430;
    const pressure = closeThreat ? 1 : 0.38;
    s.alert = Math.min(100, s.alert + (closeThreat ? 26 : 9) * pressure * dt);
    s.fear = Math.min(100, s.fear + (s.archetype === 'avoidant' ? 11 : 7) * pressure * dt);
    s.lastSeen = { x: p.x, y: p.y };
    s.lastSeenAge = 0;
    if (closeThreat) s.threatMemoryTimer = Math.max(s.threatMemoryTimer, 5.5);
    sim.detected = s.alert >= 35;

    if (corpseWitness) {
      s.alert = 100;
      s.fear = Math.min(100, s.fear + 22 * dt + 18);
      s.threatMemoryTimer = Math.max(s.threatMemoryTimer, 28);
      if (s.state !== 'hide') setState(s, 'flee');
      s.sprintBurst = Math.max(s.sprintBurst, 1.1);
      if (s.dialogueTimer <= 0.4) {
        s.dialogue = randomOf(['他手里的是……尸体？！', '快离开这里！', '救命！他杀了人！']);
        s.dialogueTimer = 2.2;
      }
    } else if (
      closeThreat &&
      s.alert >= (s.archetype === 'avoidant' ? 62 : 76) &&
      (s.state === 'patrol' || s.state === 'idle' || s.state === 'search' || s.state === 'investigate' || s.state === 'loot')
    ) {
      scream(sim, s, randomOf(['那个人不对劲！', '我得离开这里！', '别靠近我！']));
      s.sprintBurst = 0.9;
      s.threatMemoryTimer = Math.max(s.threatMemoryTimer, 8);
      setState(s, 'flee');
    }
  } else {
    // 记忆期内警戒只缓慢下降；受过伤/见过暴力的人不会几秒后当作什么都没发生。
    s.alert = Math.max(0, s.alert - (s.threatMemoryTimer > 0 ? 1.1 : 7) * dt);
    if (s.lastSeenAge > 3.2 && s.threatMemoryTimer <= 0 && (s.state === 'flee' || s.state === 'chase')) {
      s.state = 'investigate';
      s.stateTimer = 4.5;
      s.path = [];
      s.pathGoal = null;
    }
  }

  // 听觉：最近的一次噪音够响就过去看看
  if (!sees && (s.state === 'patrol' || s.state === 'idle' || s.state === 'search')) {
    let best: NoiseEvent | null = null;
    let bestScore = 0;
    for (const n of sim.noises) {
      const d = Math.hypot(n.x - s.x, n.y - s.y);
      const hearing = n.power * (s.archetype === 'curious' ? 4.6 : 3.4);
      if (d < hearing && n.power > 20) {
        const score = hearing - d;
        if (score > bestScore) {
          bestScore = score;
          best = n;
        }
      }
    }
    if (best) {
      s.noise = { x: best.x, y: best.y };
      s.lastAnomaly = { x: best.x, y: best.y };
      s.lastAnomalyAge = 0;
      // 声音是玩家引导 NPC 的主要工具。不同人格有不同的好奇/谨慎阈值，
      // 不是所有人听见一点动静就逃跑，也不是只有好奇型才会调查。
      const investigateAt =
        s.archetype === 'curious' ? 18 :
        s.archetype === 'steady' ? 32 :
        s.archetype === 'alarmist' ? 56 : 76;
      const source = best.source;
      const isSupernatural = sim.killer.school === 'supernatural';
      const soundIsThreatening = source === 'scream' || source === 'trap' || source === 'power' || source === 'pallet';
      const shouldApproach =
        best.power >= investigateAt &&
        !(s.archetype === 'avoidant' && soundIsThreatening && best.power < 92) &&
        !(s.archetype === 'alarmist' && source === 'scream');
      if (shouldApproach) {
        // 好奇者追着异常走；谨慎者会放慢脚步查看。超自然异响既吸引注意，也增加恐惧。
        setState(s, 'investigate', source === 'scream' ? 4.5 : s.archetype === 'curious' ? 8 : 5.5);
        s.dialogue = source === 'scream'
          ? randomOf(['刚才有人尖叫？', '那边发生什么了？', '我得去看看。'])
          : source === 'power' && isSupernatural
            ? randomOf(['这声音不太对劲……', '刚才那是什么？', '我好像听到了什么。'])
            : randomOf(['什么声音？', '刚才是什么？', '我去看看。']);
        s.dialogueTimer = 2.2;
        if (isSupernatural && source === 'power') s.fear = Math.min(100, s.fear + 5);
      } else {
        s.alert = Math.min(100, s.alert + (s.archetype === 'alarmist' ? 12 : 5));
        if (source === 'scream' && s.archetype === 'alarmist') {
          const phone = nearestPhone(sim, s);
          if (phone) setState(s, 'call');
        }
        if (isSupernatural && soundIsThreatening) s.fear = Math.min(100, s.fear + 3);
      }
    }
  }

  /* ------------------------------ 决策 ------------------------------ */
  const exitGate = sim.world.gate;
  const shouldEscape = sim.alarm >= 60 || sim.exitOpen;

  switch (s.state) {
    case 'idle':
    case 'patrol': {
      if (shouldEscape || (s.fear > 92 && s.alert > 82)) {
        setState(s, 'escape');
        break;
      }
      // 拆图腾：旧版幸存者警觉（alert≥25）时会拆毁所在房间的图腾——
      // 图腾对杀手是奖励点，对幸存者是威胁，双方都能动它。这里照搬旧版语义。
      if (s.alert >= 25) {
        const totem = sim.world.props.find(
          (p) => p.kind === 'totem' && !p.broken && p.room === s.room.id,
        );
        if (totem) {
          const d = Math.hypot(totem.x + totem.w / 2 - s.x, totem.y + totem.h / 2 - s.y);
          if (d < 30) {
            totem.broken = true;
            pushSurvivorFeed(sim, `${s.name} 拆毁了一座图腾`, 'bad');
            setState(s, 'flee');
            break;
          }
          // 走过去拆
          if (walkTo(sim, grid, s, { x: totem.x + totem.w / 2, y: totem.y + totem.h / 2 }, dt, 0.8)) {
            totem.broken = true;
            pushSurvivorFeed(sim, `${s.name} 拆毁了一座图腾`, 'bad');
            setState(s, 'flee');
          }
          break;
        }
      }
      if (s.archetype === 'alarmist' && s.alert > 45) {
        const phone = nearestPhone(sim, s);
        if (phone) {
          setState(s, 'call');
          s.pathGoal = null;
          break;
        }
      }
      if (s.archetype === 'avoidant' && s.fear > 58) {
        const locker = nearestLocker(sim, s);
        if (locker) {
          setState(s, 'hide');
          s.pathGoal = null;
          break;
        }
      }
      if (s.armedTimer <= 0 && s.alert > 70 && !s.armed && s.threat) {
        const rack = nearestWeapon(sim, s);
        if (rack && Math.hypot(rack.x - s.x, rack.y - s.y) < 260) {
          setState(s, 'armed');
          s.pathGoal = null;
          break;
        }
      }
      // 受伤/害怕时找补给：道具箱能给回一口血
      if ((s.health === 'injured' || s.fear > 45) && s.lootCooldown <= 0) {
        const box = nearestItemBox(sim, s);
        if (box && Math.hypot(box.x + box.w / 2 - s.x, box.y + box.h / 2 - s.y) < 420) {
          setState(s, 'loot');
          s.pathGoal = null;
          break;
        }
      }
      const routineRoom = s.routineRoomId ? sim.world.roomById.get(s.routineRoomId) : null;
      if (s.alert < 25 && routineRoom && routineRoom.id !== s.room.id) {
        const anchor = safeRoomPoint(sim, routineRoom, s.id.length);
        walkTo(sim, grid, s, anchor, dt, 0.68);
        break;
      }
      if (s.alert < 25 && s.socialCooldown <= 0 && s.friendId && s.id.localeCompare(s.friendId) < 0) {
        const friend = sim.survivors.find((other) => other.id === s.friendId && other.health !== 'dead' && !other.hidden);
        if (friend && (friend.room.id === s.room.id || s.room.neighbors.includes(friend.room.id))) {
          const friendDistance = Math.hypot(friend.x - s.x, friend.y - s.y);
          if (friendDistance > 145) {
            walkTo(sim, grid, s, { x: friend.x, y: friend.y }, dt, 0.58);
            break;
          }
          s.angle = Math.atan2(friend.y - s.y, friend.x - s.x);
          friend.angle = Math.atan2(s.y - friend.y, s.x - friend.x);
          s.dialogue = randomOf(['最近总觉得这地方怪怪的。', '等会儿一起去看看？', '你听到刚才的声音了吗？']);
          friend.dialogue = randomOf(['可能是风吧。', '好，别走太远。', '我也有这种感觉。']);
          s.dialogueTimer = friend.dialogueTimer = 3;
          s.socialCooldown = friend.socialCooldown = 24;
          s.waitTimer = friend.waitTimer = 2.8;
          break;
        }
      }
      if (s.waitTimer > 0) {
        s.waitTimer -= dt;
        break;
      }
      const target = s.patrol[s.patrolIndex % s.patrol.length];
      if (walkTo(sim, grid, s, target, dt, 0.72)) {
        s.patrolIndex += 1;
        s.waitTimer = 2 + random() * 3.4;
        if (s.routineActivity && random() < 0.45) { s.dialogue = s.routineActivity; s.dialogueTimer = 2.8; }
        // 巡逻顺便换一个目标点，别像钟摆一样来回
        if (random() < 0.35 && s.patrol.length) {
          s.patrol[s.patrolIndex % s.patrol.length] = {
            x: s.room.x + 50 + random() * Math.max(0, s.room.w - 100),
            y: s.room.y + 50 + random() * Math.max(0, s.room.h - 100),
          };
        }
        s.footstep += 1;
        if (s.footstep % 2 === 0 && !s.sneaky) emitNoise(sim, s.x, s.y, 16, 'walk');
      }
      break;
    }

    case 'investigate': {
      const target = s.noise ?? s.lastSeen;
      if (!target) {
        setState(s, 'patrol');
        break;
      }
      if (walkTo(sim, grid, s, target, dt, 0.9)) {
        setState(s, 'search', 4.5);
      }
      s.stateTimer -= dt;
      if (s.stateTimer <= 0 && s.stateTimer !== 0) setState(s, 'patrol');
      break;
    }

    case 'search': {
      s.stateTimer -= dt;
      s.angle += dt * 1.4;
      if (s.stateTimer <= 0) {
        s.noise = null;
        setState(s, 'patrol');
      }
      break;
    }

    case 'flee': {
      const threat = s.lastSeen ?? { x: p.x, y: p.y };
      if (s.archetype === 'avoidant' && s.fear > 62 && s.lastSeenAge > 1.2) {
        const locker = nearestLocker(sim, s);
        if (locker && Math.hypot(locker.x - s.x, locker.y - s.y) < 460) {
          setState(s, 'hide');
          s.pathGoal = null;
          break;
        }
      }
      if (shouldEscape) {
        setState(s, 'escape');
        break;
      }

      /* ---------------------- 逃跑时顺手放板 ---------------------- */
      // 原版最要紧的反制：被追的人跑过备用木板时把它拽下来，板横在路中间，
      // 杀手要么绕路、要么按 E 砸碎；要是贴得太近，还会被落板砸晕一下。
      if (!s.armed && distToKiller < 430 && p.stunned <= 0) {
        let board: Prop | null = null;
        let boardDist = 64;
        for (const prop of sim.world.props) {
          if (prop.kind !== 'pallet' || prop.broken || prop.down) continue;
          const d = Math.hypot(prop.x + prop.w / 2 - s.x, prop.y + prop.h / 2 - s.y);
          if (d < boardDist) {
            boardDist = d;
            board = prop;
          }
        }
        if (board) {
          const cx = board.x + board.w / 2;
          const cy = board.y + board.h / 2;
          // 人正好踩在板框里时先别放，否则下一帧自己会被自己放的板卡住
          const inBoard =
            s.x > board.x - s.r && s.x < board.x + board.w + s.r &&
            s.y > board.y - s.r && s.y < board.y + board.h + s.r;
          if (!inBoard) {
            board.down = true;
            sim.navDirty = true;
            sfxAt('palletDrop', sim, cx, cy, 0.9);
            emitNoise(sim, cx, cy, 96, 'pallet');
            sim.floats.push({ x: cx, y: cy - 14, text: '木板落地', life: 1.5, color: '#d9a05a' });

            const horizontal = board.w >= board.h;
            const across = horizontal
              ? (p.y - cy) * (s.y - cy) < 0
              : (p.x - cx) * (s.x - cx) < 0;
            const killerNear = Math.hypot(p.x - cx, p.y - cy) < 122;
            if (across && killerNear && !p.undetectable) {
              p.stunned = 1.5;
              p.attackCooldown = Math.max(p.attackCooldown, 1.5);
              sfxAt('palletStun', sim, cx, cy, 1);
              sim.floats.push({ x: p.x, y: p.y - 24, text: '被落板砸晕', life: 1.8, color: '#d76a5c' });
              scream(sim, s, '别过来！');
              pushSurvivorFeed(sim, `${s.name} 放下木板把你砸晕了`, 'bad');
            } else {
              pushSurvivorFeed(sim, `${s.name} 放下木板挡住了去路`, 'bad');
            }
            // 放下板就继续逃，别站在原地欣赏自己的作品
            s.path = [];
            s.repathTimer = 0;
          }
        }
      }

      // 逃跑的目标要「稳定」：别每 0.8 秒就换一间房，那样看起来就是毫无头绪地乱窜。
      // 重新规划只在两种情况发生——旧路线走完了，或者目标点其实离杀手很近（跑反了）。
      s.repathTimer -= dt;
      if (!s.path.length || s.repathTimer <= 0) {
        const away = pickRoomAway(sim, s);
        s.path = findPath(sim.world, grid, s, away, s.r + 2);
        s.pathGoal = away;
        // 规划一次多跑一会儿，别每帧改主意；走不动时则提前换一条逃生路线。
        s.repathTimer = 3.2;
      }
      while (s.path.length && Math.hypot(s.path[0].x - s.x, s.path[0].y - s.y) < 14) s.path.shift();
      if (s.path.length) {
        const next = s.path[0];
        const angle = Math.atan2(next.y - s.y, next.x - s.x);
        s.angle = angle;
        const before = { x: s.x, y: s.y };
        moveBody(sim.world, s, Math.cos(angle) * survivorSpeed(s) * dt, Math.sin(angle) * survivorSpeed(s) * dt);
        if (Math.hypot(s.x - before.x, s.y - before.y) < 0.4) {
          s.stuckTimer += dt;
          pushDoor(sim, s);
          if (s.stuckTimer >= 0.9) {
            s.path = [];
            s.pathGoal = null;
            s.repathTimer = 0;
            s.stuckTimer = 0;
          }
        } else {
          s.stuckTimer = 0;
        }
      } else {
        // 当前房间/走廊没有可用逃生路线时，快速重新选目的地，不原地站满数秒。
        s.stuckTimer += dt;
        if (s.stuckTimer >= 0.9) {
          s.path = [];
          s.pathGoal = null;
          s.repathTimer = 0;
          s.stuckTimer = 0;
        }
      }
      if (s.stateTimer > 0) s.stateTimer -= dt;
      // 跑到足够远就停下来，但不是立刻回巡逻：先回头「观察」一下，
      // 确认杀手没追来才松一口气。这比瞬间恢复散步更像一个真的被吓到的人。
      if (distToKiller > 560 && s.lastSeenAge > 3.5 && s.threatMemoryTimer <= 0) {
        s.noise = { x: threat.x, y: threat.y };
        setState(s, 'investigate', 4.5);
        s.dialogue = randomOf(['甩掉了吗？', '他应该没跟来……', '安全了……']);
        s.dialogueTimer = 2.4;
      }
      break;
    }

    case 'hide': {
      const locker = nearestLocker(sim, s);
      if (!locker) {
        setState(s, 'patrol');
        break;
      }
      const lx = locker.x + locker.w / 2;
      const ly = locker.y + locker.h / 2;
      if (walkTo(sim, grid, s, { x: lx, y: ly }, dt, 1)) {
        s.hidden = true;
        s.hidePropId = locker.id;
        s.x = lx;
        s.y = ly;
      }
      // 杀手走了就出来
      if (s.hidden && distToKiller > 320 && s.lastSeenAge > 3) {
        s.hidden = false;
        s.hidePropId = null;
        s.fear = Math.max(0, s.fear - 20);
        setState(s, 'patrol');
      }
      break;
    }

    case 'call': {
      const phone = nearestPhone(sim, s);
      if (!phone) {
        setState(s, 'patrol');
        break;
      }
      const target = { x: phone.x + phone.w / 2, y: phone.y + phone.h / 2 };
      if (walkTo(sim, grid, s, target, dt, 1)) {
        if (s.callProgress <= 0) sfxAt('phone', sim, s.x, s.y, 0.85);
        s.callProgress += dt;
        s.angle = Math.atan2(s.y - target.y, s.x - target.x);
        s.dialogue = `报警中 ${Math.floor((s.callProgress / 6) * 100)}%`;
        s.dialogueTimer = 0.4;
        if (s.callProgress >= 6) {
          sim.alarm = Math.max(sim.alarm, 75);
          sim.alarmHoldTimer = Math.max(sim.alarmHoldTimer, 90);
          sim.floats.push({ x: s.x, y: s.y, text: '报警成功 · 外部响应已启动', life: 2.8, color: '#e0b063' });
          pushSurvivorFeed(sim, s.name + ' 成功报警，附近人员开始撤离', 'bad');
          s.callProgress = 0;
          s.fear = Math.min(100, s.fear + 20);
          emitNoise(sim, s.x, s.y, 70, 'scream');
          setState(s, 'flee');
        }
      }
      break;
    }

    case 'armed': {
      const rack = nearestWeapon(sim, s);
      if (!rack) {
        setState(s, 'patrol');
        break;
      }
      const target = { x: rack.x + rack.w / 2, y: rack.y + rack.h / 2 };
      if (walkTo(sim, grid, s, target, dt, 1)) {
        s.armed = true;
        s.armedTimer = 26;
        s.dialogue = '手里有东西就不一样了。';
        s.dialogueTimer = 2.4;
        setState(s, 'flee');
      }
      break;
    }

    case 'loot': {
      const box = nearestItemBox(sim, s);
      if (!box) {
        s.lootCooldown = 20;
        setState(s, 'patrol');
        break;
      }
      const target = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
      if (walkTo(sim, grid, s, target, dt, 0.9)) {
        s.stateTimer -= dt;
        if (s.stateTimer <= 0) {
          const charges = box.charges ?? 0;
          if (charges > 0) {
            box.charges = charges - 1;
            // 翻到补给：回血 + 降恐惧
            s.hp = Math.min(SURVIVOR_MAX_HP, s.hp + 1);
            if (s.health === 'injured' && s.hp >= 2) s.health = 'healthy';
            s.fear = Math.max(0, s.fear - 25);
            s.lootCooldown = 25;
            sim.floats.push({ x: target.x, y: target.y - 16, text: '翻到补给', life: 1.6, color: '#b8d0a8' });
            s.dialogue = '总算有点东西能用了。';
            s.dialogueTimer = 2;
          } else {
            box.broken = true;
            s.lootCooldown = 30;
          }
          setState(s, 'patrol');
        }
      }
      break;
    }

    case 'escape': {
      if (walkTo(sim, grid, s, { x: exitGate.x + exitGate.w / 2, y: exitGate.y + exitGate.h / 2 }, dt, 1)) {
        s.escapeProgress += dt;
        if (s.escapeProgress >= 5) {
          s.health = 'dead';
          s.state = 'dead';
          sim.escaped += 1;
          sim.floats.push({ x: s.x, y: s.y, text: '逃离成功', life: 2.2, color: '#7fb0c9' });
          checkContract(sim);
        }
      }
      break;
    }

    case 'rescue': {
      const target = sim.survivors.find(
        (o) => o.id !== s.id && o.health === 'downed' && Math.hypot(o.x - s.x, o.y - s.y) < 500,
      );
      if (!target) {
        setState(s, 'patrol');
        break;
      }
      if (walkTo(sim, grid, s, { x: target.x, y: target.y }, dt, 1)) {
        target.rescueProgress += dt;
        s.angle = Math.atan2(target.y - s.y, target.x - s.x);
        if (target.rescueProgress >= 3.5) {
          target.health = 'injured';
          target.hp = 2;
          target.bleedout = 0;
          target.state = 'flee';
          target.stunTimer = 0;
          sim.floats.push({ x: target.x, y: target.y, text: '被救起', life: 1.8, color: '#8fbf8a' });
          setState(s, 'flee');
        }
      }
      break;
    }

    default:
      setState(s, 'patrol');
      break;
  }

  /* ---------------------- 勇敢的人会反扑 ---------------------- */
  if (s.armed && s.armedTimer > 0 && distToKiller < 74 && p.stunned <= 0 && !p.undetectable) {
    s.armedTimer -= dt;
    if (s.armedTimer <= 0) {
      s.armed = false;
      p.stunned = 0.9;
      sim.player.attackCooldown = Math.max(sim.player.attackCooldown, 0.9);
      // 旧版「照明压制杀戮欲望」：被反扑/压制会压下杀戮值。
      sim.frenzy = Math.max(0, sim.frenzy - 8);
      sim.floats.push({ x: p.x, y: p.y, text: '被击晕', life: 1.4, color: '#d76a5c' });
      emitNoise(sim, s.x, s.y, 80, 'pallet');
      scream(sim, s, '滚开！');
      setState(s, 'flee');
    }
  }

  // 救援倒地同伴：谨慎型和逃避型会去拉人
  if (
    (s.archetype === 'steady' || s.archetype === 'avoidant') &&
    (s.state === 'patrol' || s.state === 'investigate') &&
    sim.survivors.some((o) => o.health === 'downed' && Math.hypot(o.x - s.x, o.y - s.y) < 300) &&
    !sees
  ) {
    setState(s, 'rescue');
  }

  if (s.flashTimer > 0) s.flashTimer -= dt;
}

/** 被打：受伤 / 倒地。 */
export function downSurvivor(sim: Sim, s: Survivor) {
  s.health = 'downed';
  s.state = 'downed';
  s.hp = 0;
  s.bleedout = 30;
  s.hidden = false;
  s.hidePropId = null;
  s.path = [];
  s.stunTimer = 0;
  sim.floats.push({ x: s.x, y: s.y, text: '倒地', life: 1.4, color: '#c66a52' });
  scream(sim, s, '不……不要……');
  checkContract(sim);
}

export function damageSurvivor(sim: Sim, s: Survivor, amount: number) {
  if (s.health === 'dead' || s.health === 'downed') return;
  s.hp = Math.max(0, s.hp - amount);
  s.flashTimer = 0.35;
  s.sprintBurst = 1.2;
  if (s.hp <= 0) {
    downSurvivor(sim, s);
    return;
  }
  if (s.hp <= 2) s.health = 'injured';
  scream(sim, s, randomOf(['呃啊！', '好痛！', '救我……']));
  s.lastSeen = { x: sim.player.x, y: sim.player.y };
  s.lastSeenAge = 0;
  s.threatMemoryTimer = Math.max(s.threatMemoryTimer, 26);
  s.path = [];
  s.pathGoal = null;
  s.repathTimer = 0;
  s.recoveryTarget = null;
  setState(s, 'flee');
  s.fear = Math.min(100, s.fear + 25);
  s.alert = 100;
}

export function checkContract(sim: Sim) {
  const c = sim.contract;
  if (c.kind === 'kill_count') c.progress = sim.kills;
  if (c.kind === 'executions') c.progress = sim.executions;
  if (c.kind === 'marked_kill') c.progress = sim.survivors.some((s) => s.marked && s.health === 'dead') ? 1 : 0;
  if (sim.status !== 'playing') return;
  if (c.progress >= c.target) {
    sim.exitOpen = true;
    sim.hint = '契约完成 · 前往出口撤离';
  }
  const alive = sim.survivors.filter((s) => s.health !== 'dead').length;
  if (alive === 0) {
    sim.status = 'won';
    sim.bloodPoints += 1500;
  }
  if (sim.escaped >= Math.max(2, Math.ceil(sim.survivors.length * 0.5))) {
    sim.status = 'lost';
    sim.loseReason = '太多人跑掉了';
    sim.alarm = 100;
  }
}

export function emitKillerNoise(sim: Sim, power: number, source: NoiseEvent['source']) {
  emitNoise(sim, sim.player.x, sim.player.y, power, source);
  if (blockedAt(sim.world, sim.player.x, sim.player.y, 1)) return;
}
