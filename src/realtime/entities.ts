import { random, randomOf, shuffle } from '../game/random';
import { KILLERS } from '../game/data/killers';
import { SURVIVORS, SURVIVOR_MAP, SPECIAL_SURVIVORS } from '../game/survivors';
import { createSurvivorArchetypeRoster } from '../game/npc/ai/archetypes';
import { ESCAPE_ROOMS, SURVIVOR_INJURED_HP, SURVIVOR_MAX_HP } from '../game/constants';
import { blockedAt, type World, type WorldRoom } from './world';
import type { KillerConfig, PowerId, Sim, Survivor } from './types';
import { randomPointIn } from './nav';

/**
 * 实时模式的角色表。
 *
 * 身份、立绘、称号全部来自原作的 KILLERS / SURVIVORS 数据；
 * 「能力怎么在实时里表现」写在下面这张表里——回合制的 ops 指令（+1 行动点、
 * 抽两张牌）在连续时间里没有意义，所以能力必须有一套实时语义。
 */
const KILLER_RT: Record<
  string,
  {
    powerId: PowerId;
    speed: number;
    terror: number;
    powerName: string;
    powerHint: string;
  }
> = {
  设陷者: {
    powerId: 'trapper_trap',
    speed: 152,
    terror: 300,
    powerName: '捕兽夹',
    powerHint: 'F 在脚下布设捕兽夹，最多 2 个；踩中的人受伤并被钉住',
  },
  护士: {
    powerId: 'nurse_blink',
    speed: 146,
    terror: 320,
    powerName: '斯宾塞的濒死之息',
    powerHint: 'F 朝准星方向瞬移，可以穿过墙',
  },
  女猎手: {
    powerId: 'huntress_axe',
    speed: 150,
    terror: 280,
    powerName: '狩猎飞斧',
    powerHint: 'F 朝准星投出飞斧，命中造成 1 点伤害并减速',
  },
  迈克尔·迈尔斯: {
    powerId: 'myers_stalk',
    speed: 150,
    terror: 240,
    powerName: '尾随',
    powerHint: '按住 F 盯着视野里的人累积恶意，恶意越高移动越快',
  },
  贞子: {
    powerId: 'sadako_teleport',
    speed: 147,
    terror: 300,
    powerName: '恐惧洪流',
    powerHint: 'F 化入电视信号，随机出现在远处的房间',
  },
  鬼面: {
    powerId: 'ghost_stalk',
    speed: 150,
    terror: 0,
    powerName: '夜幕',
    powerHint: 'F 切换潜行：蹲下移动、没有恐惧半径，但速度降低',
  },
};

export function killerConfigs(): KillerConfig[] {
  return KILLERS.filter((k) => KILLER_RT[k.owner]).map((k) => {
    const rt = KILLER_RT[k.owner];
    return {
      name: k.owner,
      title: k.title,
      icon: k.icon,
      portrait: k.portrait ?? k.icon,
      school: k.school,
      powerId: rt.powerId,
      speed: rt.speed,
      terror: rt.terror,
      powerName: rt.powerName,
      powerHint: rt.powerHint,
    };
  });
}

/** 找一个没被墙和家具占住的落点。 */
function freeSpot(world: World, room: WorldRoom, radius: number, seed: number): { x: number; y: number } {
  for (let attempt = 0; attempt < 26; attempt += 1) {
    const point = randomPointIn(room, seed + attempt * 37);
    if (!blockedAt(world, point.x, point.y, radius + 4)) return point;
  }
  return { x: room.cx, y: room.cy };
}

export function spawnSurvivors(world: World, count = 6, markedCount = 1): Survivor[] {
  const featured = shuffle(SPECIAL_SURVIVORS).slice(0, Math.min(2, count));
  const rest = shuffle(SURVIVORS.filter((s) => !featured.some((f) => f.id === s.id)));
  const cast = [...featured, ...rest].slice(0, count);
  const archetypes = createSurvivorArchetypeRoster(count);

  const spawnRooms = world.rooms.filter(
    (room) => room.id !== 'hall' && !ESCAPE_ROOMS.includes(room.id) && room.id !== world.exit.id,
  );
  const pool = shuffle(spawnRooms.length >= count ? spawnRooms : world.rooms);

  const flashlightHolder = count > 0 ? Math.floor(random() * count) : -1;
  return cast.map((seed, index) => {
    const room = pool[index % pool.length];
    const spot = freeSpot(world, room, 13, index * 131 + 7);
    const archetype = archetypes[index] ?? 'steady';
    const health: Survivor['health'] = 'healthy';
    const patrol: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 3; i += 1) {
      const p = freeSpot(world, room, 14, index * 97 + i * 53 + 11);
      patrol.push(p);
    }
    return {
      id: seed.id,
      name: seed.name,
      gender: seed.gender,
      portrait: seed.portrait,
      archetype,
      threat: seed.threat,
      x: spot.x,
      y: spot.y,
      r: 13,
      angle: random() * Math.PI * 2,
      hp: SURVIVOR_MAX_HP,
      health,
      alert: 0,
      fear: 0,
      state: 'patrol',
      stateTimer: 0,
      path: [],
      pathGoal: null,
      pathTimer: 0,
      repathTimer: 0,
      room,
      patrol,
      patrolIndex: 0,
      waitTimer: random() * 2,
      routineRoomId: room.id,
      routineSeed: Math.floor(random() * 100000),
      routinePhase: '',
      routineActivity: '',
      friendId: index % 2 === 0 ? cast[index + 1]?.id ?? null : cast[index - 1]?.id ?? null,
      socialCooldown: 5 + random() * 8,
      noticedCorpses: [],
      lastAnomaly: null,
      lastAnomalyAge: 999,
      noise: null,
      lastSeen: null,
      lastSeenAge: 99,
      threatMemoryTimer: 0,
      stuckTimer: 0,
      recoveryTarget: null,
      callProgress: 0,
      escapeProgress: 0,
      bleedout: 0,
      rescueProgress: 0,
      hidden: false,
      hidePropId: null,
      armed: false,
      armedTimer: 0,
      lootCooldown: 0,
      marked: index < markedCount,
      highValue: false,
      bloodSacrifice: false,
      sneaky: Boolean(SURVIVOR_MAP[seed.id]?.threat) || random() < 0.28,
      slowTimer: 0,
      stunTimer: 0,
      bleedTimer: 0,
      screamCooldown: 0,
      dialogue: randomOf(['今晚吃什么？', '这里还挺安静的。', '等会儿要不要看电影？', '我有点饿了。']),
      dialogueTimer: 3,
      footstep: 0,
      flashTimer: 0,
      sprintBurst: 0,
      flashlightUses: index === flashlightHolder ? 2 : 0,
      flashlightCooldown: 0,
    } satisfies Survivor;
  });
}

export function createSim(world: World, killer: KillerConfig): Sim {
  const spawn = freeSpot(world, world.entry, 15, 3);
  const survivors = spawnSurvivors(world, 6, 1);
  // 随机一名高价值目标：击杀后额外血点。
  const highValue = survivors.length ? survivors[Math.floor(random() * survivors.length)] : null;
  if (highValue) highValue.highValue = true;
  const sacrifice = survivors.length ? survivors[Math.floor(random() * survivors.length)] : null;
  if (sacrifice) sacrifice.bloodSacrifice = true;

  const target = survivors.find((survivor) => survivor.marked) ?? survivors[0] ?? null;
  const contract = {
    kind: 'marked_kill' as const,
    target: 1,
    label: '猎杀名单：找到并处理指定目标',
    clue: target ? `最后目击线索：${target.name} 最近在「${target.room.name}」附近活动；目标可能已经离开。` : '目标情报暂不可用。',
  };

  return {
    world,
    killer,
    player: {
      x: spawn.x,
      y: spawn.y,
      r: 15,
      angle: -Math.PI / 2,
      speed: killer.speed,
      stamina: 100,
      footstep: 0,
      sprinting: false,
      crouching: false,
      moving: false,
      attackTimer: 0,
      attackCooldown: 0,
      swingTimer: 0,
      swingDir: 0,
      swingHit: false,
      damageBonus: 0,
      powerTimer: 0,
      powerCharges: killer.powerId === 'trapper_trap' ? 2 : killer.powerId === 'huntress_axe' ? 5 : 0,
      powerActive: 0,
      ultTimer: 0,
      stunned: 0,
      executeTimer: 0,
      executeTarget: null,
      carryId: null,
      carryDistanceRooms: 0,
      carriedCorpseId: null,
      executeKind: 'normal',
      executeSiteId: null,
      qteSuccess: false,
      stealth: false,
      undetectable: false,
      stalkMeter: 0,
      exposedReady: 0,
      speedBuff: 0,
      visionBuff: 0,
      revealAll: 0,
      bloodSight: 0,
      powerHold: false,
      holdTimer: 0,
      holdTarget: null,
      hideTimer: 0,
      room: world.entry,
    },
    survivors,
    corpses: [],
    executionSiteUses: {},
    selectedExecutionMethodId: null,
    traps: [],
    hatchets: [],
    noises: [],
    blood: [],
    floats: [],
    feed: [],
    time: 0,
    alarm: 0,
    alarmHoldTimer: 0,
    detected: false,
    contract: { ...contract, progress: 0 },
    kills: 0,
    executions: 0,
    bloodPoints: 0,
    bpHits: 0,
    bpKills: 0,
    bpExecutions: 0,
    escaped: 0,
    status: 'playing',
    loseReason: '',
    resultShown: 0,
    powerCooldown: 0,
    powerCooldownMax: 1,
    frenzy: 0,
    powerLabel: killer.powerName,
    toast: '',
    toastTimer: 0,
    exitOpen: false,
    hint: '',
    interactHint: '',
    navDirty: false,
    cardCooldowns: [0, 0, 0, 0],
    shakeTimer: 0,
    flashTimer: 0,
    executionScene: null,
    executionSceneSeq: 0,
  };
}

/** 幸存者当前移动速度：受伤、减速、逃生爆发都算进去。 */
export function survivorSpeed(s: Survivor): number {
  if (s.health === 'downed' || s.health === 'dead') return 0;
  let base = s.health === 'injured' ? 96 : 114;
  if (s.state === 'flee' || s.state === 'escape') base = 168;
  if (s.sprintBurst > 0) base *= 1.3;
  if (s.slowTimer > 0) base *= 0.62;
  if (s.armed) base *= 1.02;
  return base;
}

export const HEALTH_RATIO = SURVIVOR_INJURED_HP / SURVIVOR_MAX_HP;
