import type { RoomId, SurvivorArchetypeId } from '../game/types';
import type { World, WorldRoom } from './world';

export type Health = 'healthy' | 'injured' | 'downed' | 'dead';

export type SurvivorState =
  | 'idle'
  | 'patrol'
  | 'investigate'
  | 'search'
  | 'chase'
  | 'flee'
  | 'hide'
  | 'call'
  | 'armed'
  | 'loot'
  | 'escape'
  | 'rescue'
  | 'downed'
  | 'dead';

export interface Vec {
  x: number;
  y: number;
}

export interface Survivor {
  id: string;
  name: string;
  gender: 'female' | 'male';
  portrait: string;
  archetype: SurvivorArchetypeId;
  threat?: string;

  x: number;
  y: number;
  r: number;
  angle: number;

  hp: number;
  health: Health;
  alert: number;
  fear: number;

  state: SurvivorState;
  stateTimer: number;
  path: Vec[];
  pathGoal: Vec | null;
  pathTimer: number;
  repathTimer: number;

  room: WorldRoom;
  patrol: Vec[];
  patrolIndex: number;
  waitTimer: number;
  routineRoomId: RoomId | null;
  routineSeed: number;
  routinePhase: string;
  routineActivity: string;
  friendId: string | null;
  socialCooldown: number;
  noticedCorpses: string[];
  lastAnomaly: Vec | null;
  lastAnomalyAge: number;

  noise: Vec | null;
  lastSeen: Vec | null;
  lastSeenAge: number;
  /** 被攻击/目击搬运等危险记忆；归零前不会恢复日常。 */
  threatMemoryTimer: number;
  /** 寻路受阻时短暂改走安全脱困点。 */
  stuckTimer: number;
  recoveryTarget: Vec | null;

  callProgress: number;
  escapeProgress: number;
  bleedout: number;
  rescueProgress: number;

  hidden: boolean;
  hidePropId: string | null;
  armed: boolean;
  armedTimer: number;
  /** 搜道具箱的冷却，避免反复去翻同一个空箱。 */
  lootCooldown: number;

  marked: boolean;
  highValue: boolean;
  bloodSacrifice: boolean;
  sneaky: boolean;

  slowTimer: number;
  stunTimer: number;
  bleedTimer: number;
  screamCooldown: number;
  dialogue: string;
  dialogueTimer: number;
  footstep: number;
  flashTimer: number;
  sprintBurst: number;
  flashlightUses: number;
  flashlightCooldown: number;
}

export type PowerId =
  | 'trapper_trap'
  | 'nurse_blink'
  | 'huntress_axe'
  | 'myers_stalk'
  | 'sadako_teleport'
  | 'ghost_stalk';

export interface KillerConfig {
  name: string;
  title: string;
  icon: string;
  portrait: string;
  school: 'supernatural' | 'grounded';
  powerId: PowerId;
  powerName: string;
  powerHint: string;
  speed: number;
  /** 恐惧半径（px）。 */
  terror: number;
}

export interface Player {
  x: number;
  y: number;
  r: number;
  angle: number;
  speed: number;

  stamina: number;
  footstep: number;
  sprinting: boolean;
  crouching: boolean;
  moving: boolean;

  attackTimer: number;
  attackCooldown: number;
  swingTimer: number;
  swingDir: number;
  swingHit: boolean;
  damageBonus: number;

  powerTimer: number;
  powerCharges: number;
  powerActive: number;
  ultTimer: number;

  stunned: number;
  executeTimer: number;
  executeTarget: string | null;
  carryId: string | null;
  /** 已搬运跨越的房间数；前三间安全，之后按旧版 D6≥4 检定。 */
  carryDistanceRooms: number;
  carriedCorpseId: string | null;
  executeKind: 'normal' | 'special' | 'qte';
  qteSuccess: boolean;
  executeSiteId: string | null;

  stealth: boolean;
  undetectable: boolean;
  stalkMeter: number;
  exposedReady: number;
  speedBuff: number;
  visionBuff: number;
  revealAll: number;
  bloodSight: number;
  /** 力量键是否按住：迈尔斯的尾随、鬼面的盯人都需要持续按键。 */
  powerHold: boolean;
  /** 计时类的引导（鬼面标记）。 */
  holdTimer: number;
  holdTarget: string | null;
  /** 飞斧回收计时。 */
  hideTimer: number;

  room: WorldRoom;
}

export interface Trap {
  id: string;
  x: number;
  y: number;
  armed: boolean;
  triggeredBy: string | null;
}

export interface Hatchet {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  life: number;
}

export interface NoiseEvent {
  x: number;
  y: number;
  power: number;
  life: number;
  source: 'walk' | 'sprint' | 'attack' | 'scream' | 'trap' | 'power' | 'pallet';
}

export interface BloodMark {
  x: number;
  y: number;
  life: number;
  max: number;
}

export interface FloatText {
  x: number;
  y: number;
  text: string;
  life: number;
  color: string;
}

/** 现场动态：原版右侧那条情报流，实时版用它替代「看不见就得猜」。 */
export interface FeedLine {
  id: number;
  text: string;
  kind: 'info' | 'good' | 'bad';
  life: number;
}

export type ContractKind = 'kill_count' | 'marked_kill' | 'executions';

export interface Contract {
  kind: ContractKind;
  target: number;
  progress: number;
  label: string;
  /** 开局掌握的最后目击线索；不等于目标当前坐标。 */
  clue: string;
}

export interface CorpseMarker {
  id: string; personId: string; name: string; portrait: string; gender: 'female' | 'male';
  x: number; y: number; room: WorldRoom; carried: boolean; hidden: boolean; deathMethod: string;
}

export interface Sim {
  world: World;
  killer: KillerConfig;
  player: Player;
  survivors: Survivor[];
  corpses: CorpseMarker[];
  executionSiteUses: Record<string, number>;
  selectedExecutionMethodId: string | null;
  traps: Trap[];
  hatchets: Hatchet[];
  noises: NoiseEvent[];
  blood: BloodMark[];
  floats: FloatText[];
  feed: FeedLine[];

  time: number;
  alarm: number;
  /** 报警成功后的持续响应窗口，期间警报不会因暂时失去视线而快速归零。 */
  alarmHoldTimer: number;
  detected: boolean;
  contract: Contract;
  kills: number;
  executions: number;
  bloodPoints: number;
  bpHits: number;
  bpKills: number;
  bpExecutions: number;
  escaped: number;

  status: 'playing' | 'won' | 'lost';
  loseReason: string;
  resultShown: number;

  powerCooldown: number;
  /** 本次力量冷却总时长，HUD 用它计算冷却遮罩。 */
  powerCooldownMax: number;
  /** 杀戮值 0–100：旧版「杀戮欲望」，攻击命中 +15、处决 +20、被手电照 -8；
   *  满 50 解锁 QTE 处决，满 75 进入嗜血阶段。HUD 左下角展示这条进度。 */
  frenzy: number;
  powerLabel: string;
  toast: string;
  toastTimer: number;
  exitOpen: boolean;
  hint: string;
  /** 当前能按 E 做的事：门 / 电闸 / 柜子 / 木板 / 处决 / 撤离。 */
  interactHint: string;
  /** 电子锁被解开后寻路需要重建。 */
  navDirty: boolean;
  /** 四张卡各自的冷却剩余。 */
  cardCooldowns: number[];
  /** 命中反馈：屏幕震动计时（旧版的 hit-screen-shake）。 */
  shakeTimer: number;
  /** 命中反馈：全屏红光闪计时（旧版的 hit-red-flash）。 */
  flashTimer: number;
  /** 处决演出字幕：处决完成时写入，HUD 显示标题 + 台词 + 描述。 */
  executionScene: {
    title: string;
    line: string;
    description: string;
    kind: 'normal' | 'special' | 'qte';
    seq: number;
  } | null;
  executionSceneSeq: number;
}
