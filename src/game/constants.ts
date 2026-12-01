import type { RoomId } from './types';

/** NPC 能逃出建筑的出口区域 */
export const ESCAPE_ROOMS: RoomId[] = ['exit'];

/** 幸存者生命：4 点健康，降至 2 点时受伤，降至 0 点时击倒。 */
export const SURVIVOR_MAX_HP = 4;
export const SURVIVOR_INJURED_HP = 2;

/** 每回合基础行动点。 */
export const BASE_AP = 4;
/** 砸掉场地设施的行动点成本。 */
export const SABOTAGE_COST = 1;

/** 恶魔附身的持续回合数。 */
export const POSSESS_TURNS = 3;

/**
 * 一个人一回合最多能跑几间屋（含被砍后夺路而逃的那两步）。
 * 玩家一回合 4 点行动点，这个数字必须比它能走的格数小，否则永远追不上；
 * 但它也不能太小，否则「警觉就跑得很远」只是一句台词。
 */
export const REACT_MOVE_CAP = 3;

/** 倒地后撑不过这么多回合就会自动流血而死 */
export const BLEEDOUT_TURNS = 4;

/** 暴露度上限：到 100 直接判负（实体杀手被捕，灵异鬼怪被驱散） */
export const ALARM_MAX = 100;

/** 手牌上限；超过时必须由玩家选择弃牌。 */
export const HAND_LIMIT = 6;

/** 嗜血三阶段：25 / 50 / 75。 */
export const FRENZY_TIER1_THRESHOLD = 25;
/** 一阶段：每个新回合额外获得 1 AP。 */
export const FRENZY_THRESHOLD = FRENZY_TIER1_THRESHOLD;
export const FRENZY_AP_BONUS = 1;
/** 二阶段：解锁 QTE 处决。 */
export const FRENZY_QTE_THRESHOLD = 50;
/** 三阶段：沿正确脚印追踪时返还本次移动 AP。 */
export const FRENZY_TIER3_THRESHOLD = 75;

/** 鬼面「夜幕」每回合累积的监视值 */
export const WATCH_GAIN = 34;

/** 搜索 / 查看各自消耗的行动点 */
export const SEARCH_COST = 1;
export const LOOK_COST = 1;

/** 贞子从电视机传送的行动点成本；传送会同时退出隐匿。 */
export const TV_TELEPORT_COST = 1;

/** 挥刀消耗的行动点：唯一的伤害来源，不能免费 */
export const ATTACK_COST = 1;

/** 特殊处决不再依赖评分门槛。 */

/** QTE 处决解锁门槛（本局血点）与完美奖励。 */
export const QTE_EXECUTION_THRESHOLD = 2000;
export const QTE_PERFECT_BONUS = 300;

/** 被砍伤后当场夺路而逃的步数：一刀下去，他会连着跑两间屋 */
export const PANIC_HOPS_ON_HIT = 2;
