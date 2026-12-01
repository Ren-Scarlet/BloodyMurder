/**
 * 幸存者的行为决策：给定"他现在的处境"，选出这一回合做的一件事。
 *
 * 纯函数：不读全局、不写状态、不掷随机（需要概率时由外部传入 roll）。
 * 警戒/恐惧决定生存能力，人格只改变少数关键行为的优先级。
 */
import { type AlertBand, type FearBand, alertBand, fearBand } from './model';
import { type ChaseState, canFlee } from './chase';
import type { RoomId } from '../../types';
import type { SurvivorArchetypeId } from '../../types';

export type ActionKind =
  | 'idle'
  | 'observe'
  | 'move'
  | 'flee'
  | 'hide'
  | 'seek_hide'
  | 'seek_phone'
  | 'investigate'
  | 'lock'
  | 'barricade'
  | 'call'
  | 'repair'
  | 'totem'
  | 'tv'
  | 'rescue'
  | 'heal'
  | 'escape'
  | 'shout';

export interface DecisionContext {
  alert: number;
  fear: number;
  archetypeId?: SurvivorArchetypeId;
  currentRoom?: RoomId;
  hideTargetRoom?: RoomId | null;
  phoneTargetRoom?: RoomId | null;
  investigateRoom?: RoomId | null;
  /** 控制状态：不是 normal 就什么都不做 */
  control: 'normal' | 'stunned' | 'downed' | 'carried' | 'pinned';
  /** 玩家就在同一间屋 */
  sameRoomKiller: boolean;
  /** 这一瞬间刚被攻击 */
  justAttacked: boolean;
  /** 刚被惊动、还没反应过来 */
  startled: boolean;
  /** 正在被追 */
  chased: boolean;
  phoneHere: boolean;
  repairAvailable?: boolean;
  totemHere: boolean;
  tvHere: boolean;
  allyDownedHere: boolean;
  allyInjuredHere: boolean;
  gateOpen: boolean;
  atExit: boolean;
  canHideHere: boolean;
  canBarricadeHere: boolean;
  canLockHere: boolean;
  chase: ChaseState;
}

export interface Decision {
  kind: ActionKind;
  reason: string;
}

/**
 * 各警戒档允许的动作（单调：后一档包含前一档）。
 * 注意这里只有"允许"，具体做不做得成由恐惧档决定。
 */
export const CAPABILITIES: Record<AlertBand, ActionKind[]> = {
  unaware: ['idle', 'move', 'rescue', 'heal', 'repair'],
  suspicious: ['idle', 'move', 'rescue', 'heal', 'observe', 'repair', 'totem', 'tv', 'seek_phone', 'investigate'],
  alert: ['idle', 'move', 'rescue', 'heal', 'observe', 'repair', 'totem', 'tv', 'flee', 'lock', 'call', 'barricade', 'hide', 'seek_hide', 'seek_phone', 'investigate', 'escape'],
  panicked: ['idle', 'move', 'rescue', 'heal', 'observe', 'repair', 'totem', 'tv', 'flee', 'lock', 'call', 'barricade', 'hide', 'seek_hide', 'seek_phone', 'investigate', 'escape', 'shout'],
};

/**
 * 恐惧对"执行质量"的影响：
 *   - 恐惧：锁门、放板失效（会去试，但做不成；这里直接判定为不可用）。
 *   - 崩溃：报警与躲藏也失效，逃跑有概率原地不动。
 */
export function actionAllowed(kind: ActionKind, fear: FearBand): boolean {
  if (fear === 'afraid') return kind !== 'lock' && kind !== 'barricade';
  if (fear === 'broken') {
    return kind !== 'lock' && kind !== 'barricade' && kind !== 'call' && kind !== 'hide' && kind !== 'seek_hide' && kind !== 'seek_phone';
  }
  return true;
}

/** 崩溃时逃跑失败的默认概率 */
export const BROKEN_FREEZE_CHANCE = 0.3;

function can(ctx: DecisionContext, band: AlertBand, fear: FearBand, kind: ActionKind): boolean {
  return CAPABILITIES[band].includes(kind) && actionAllowed(kind, fear);
}

/**
 * 选一个动作。
 * roll 只在"崩溃时逃跑"这一个地方使用，方便测试与回放。
 */
export function decide(ctx: DecisionContext, roll: () => number = () => 0.5): Decision {
  if (ctx.control !== 'normal') return { kind: 'idle', reason: 'control' };
  if (ctx.startled && !ctx.justAttacked && !ctx.sameRoomKiller && !ctx.chased) return { kind: 'observe', reason: 'startled' };

  const band = alertBand(ctx.alert);
  const fear = fearBand(ctx.fear);
  const canDo = (kind: ActionKind) => can(ctx, band, fear, kind);
  const archetype = ctx.archetypeId ?? 'steady';

  // 已经站在逃生点、门也开着：先跑
  if (ctx.atExit && ctx.gateOpen) {
    return { kind: 'escape', reason: 'gate_open' };
  }

  // 刚被攻击：立刻跑（崩溃时可能腿软）
  if (ctx.justAttacked && canDo('flee')) {
    if (fear === 'broken' && roll() < BROKEN_FREEZE_CHANCE) {
      return { kind: 'idle', reason: 'broken_freeze' };
    }
    if (canFlee(ctx.chase)) return { kind: 'flee', reason: 'attacked' };
    return { kind: 'idle', reason: 'out_of_stamina' };
  }

  // 玩家贴脸：所有人格都会先处理眼前的直接威胁。
  if (ctx.sameRoomKiller) {
    if (fear === 'broken' && roll() < BROKEN_FREEZE_CHANCE) {
      return { kind: 'idle', reason: 'broken_freeze' };
    }
    if (canFlee(ctx.chase)) return { kind: 'flee', reason: 'killer_same_room' };
    if (ctx.canHideHere && canDo('hide')) return { kind: 'hide', reason: 'killer_same_room' };
    if (ctx.canBarricadeHere && canDo('barricade')) return { kind: 'barricade', reason: 'killer_same_room' };
    return { kind: 'flee', reason: 'cornered' };
  }

  // 大门开启后，逃生成为全体幸存者的共同目标，不再要求警戒达到某一档。
  if (ctx.gateOpen) return { kind: 'escape', reason: 'gate_open' };

  // 救援/治疗仍是全体幸存者的共同底线，不会被人格偏好覆盖。
  if (ctx.allyDownedHere && canDo('rescue')) return { kind: 'rescue', reason: 'ally_downed' };
  if (ctx.allyInjuredHere && canDo('heal')) return { kind: 'heal', reason: 'ally_injured' };

  // 逃避型：恐惧达到 60 后，躲藏会成为本能反应，即使已经接近崩溃也优先寻找柜子。
  // 若所有柜子都不可用，才交回通用的崩溃/逃跑规则。
  if (archetype === 'avoidant' && ctx.fear >= 60) {
    if (ctx.canHideHere && canDo('hide')) return { kind: 'hide', reason: 'avoidant_fear_hide' };
    if (ctx.hideTargetRoom && canDo('seek_hide')) return { kind: 'seek_hide', reason: 'avoidant_seek_cabinet' };
  }

  // 崩溃：不一定还认得路，但会本能地想跑；也可能当场腿软。
  if (fear === 'broken') {
    if (roll() < BROKEN_FREEZE_CHANCE) return { kind: 'idle', reason: 'broken_freeze' };
    if (canDo('flee') && canFlee(ctx.chase)) return { kind: 'flee', reason: 'broken' };
    return { kind: 'idle', reason: 'broken_freeze' };
  }

  // 被追：先放板/锁门/躲，再考虑硬跑。
  if (ctx.chased) {
    if (ctx.canBarricadeHere && canDo('barricade')) return { kind: 'barricade', reason: 'chased' };
    if (ctx.canLockHere && canDo('lock')) return { kind: 'lock', reason: 'chased' };
    if (ctx.canHideHere && canDo('hide')) return { kind: 'hide', reason: 'chased' };
    if (canDo('flee') && canFlee(ctx.chase)) return { kind: 'flee', reason: 'chased' };
    return { kind: 'idle', reason: 'chased_no_escape' };
  }

  // 报警型：警戒进入"怀疑"后，就会主动找电话，不必等到完全确认杀手。
  if (archetype === 'alarmist' && band !== 'unaware') {
    if (ctx.phoneHere && canDo('call')) return { kind: 'call', reason: 'alarmist_call' };
    if (ctx.phoneTargetRoom && canDo('seek_phone')) return { kind: 'seek_phone', reason: 'alarmist_seek_phone' };
  }

  // 好奇型：察觉异常后调查最近的动静；绝不主动走进杀手所在房间。
  if (archetype === 'curious' && band !== 'unaware' && ctx.investigateRoom && canDo('investigate')) {
    return { kind: 'investigate', reason: 'curious_investigate_noise' };
  }

  // 未被追逐且恐惧未失控时，负责修电闸的幸存者会优先赶去恢复供电。
  if (ctx.repairAvailable && !ctx.chased && ctx.fear < 60 && canDo('repair')) return { kind: 'repair', reason: 'repair_breaker' };

  // 通用报警：警觉以上、且人就在电话旁。
  if (ctx.phoneHere && canDo('call')) return { kind: 'call', reason: 'phone' };

  if (ctx.totemHere && canDo('totem')) return { kind: 'totem', reason: 'totem' };
  if (ctx.tvHere && canDo('tv')) return { kind: 'tv', reason: 'tv' };

  if (ctx.gateOpen && canDo('escape')) return { kind: 'escape', reason: 'gate_open' };
  if (band === 'suspicious') return { kind: 'observe', reason: 'suspicious' };
  if (band === 'panicked') return { kind: 'shout', reason: 'panicked' };

  return { kind: 'move', reason: 'daily' };
}
