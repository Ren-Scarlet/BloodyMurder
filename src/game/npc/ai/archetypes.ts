/**
 * 本局幸存者人格：固定分配、有限类型、可预测的行为偏好。
 *
 * 人格不是随机台词或数值标签，而是影响决策优先级的规则配置。
 * 每局按权重抽取一组，再固定到每名幸存者身上；本局内不会重抽。
 */
import type { Person, RoomId, SurvivorArchetypeId } from '../../types';
import { shuffle } from '../../random';

export interface SurvivorArchetype {
  id: SurvivorArchetypeId;
  name: string;
  description: string;
}

export const SURVIVOR_ARCHETYPES: Record<SurvivorArchetypeId, SurvivorArchetype> = {
  avoidant: {
    id: 'avoidant',
    name: '逃避型',
    description: '恐惧达到 60 后，会优先寻找柜子躲藏；柜子被占用或无法抵达时才改走其他路线。',
  },
  alarmist: {
    id: 'alarmist',
    name: '报警型',
    description: '警戒达到怀疑档后，会优先寻找可用电话并尝试报警。',
  },
  curious: {
    id: 'curious',
    name: '好奇型',
    description: '察觉异常后，会主动调查最近的动静来源；不会明知杀手就在目标房间仍前往调查。',
  },
  steady: {
    id: 'steady',
    name: '谨慎型',
    description: '没有特殊偏好，按通用生存优先级行动。',
  },
};

/** 5–7 人局从同一权重池抽取人格，人数变化时自然调整各类型数量。 */
const ARCHETYPE_WEIGHTED_POOL: SurvivorArchetypeId[] = [
  'avoidant', 'avoidant', 'avoidant',
  'alarmist', 'alarmist',
  'curious', 'curious',
  'steady', 'steady', 'steady',
];

export function createSurvivorArchetypeRoster(count: number): SurvivorArchetypeId[] {
  if (count <= 0) return [];
  const pool: SurvivorArchetypeId[] = [];
  while (pool.length < count) pool.push(...shuffle(ARCHETYPE_WEIGHTED_POOL));
  return pool.slice(0, count);
}

export function assignSurvivorArchetype(person: Person, archetypeId: SurvivorArchetypeId): void {
  person.archetypeId = archetypeId;
}

export function survivorArchetypeOf(person: Person): SurvivorArchetypeId {
  const legacyId = person.archetypeId as string | undefined;
  return legacyId && Object.prototype.hasOwnProperty.call(SURVIVOR_ARCHETYPES, legacyId)
    ? legacyId as SurvivorArchetypeId
    : 'steady';
}

export function nearestRoom(from: RoomId, rooms: readonly RoomId[], distance: (a: RoomId, b: RoomId) => number): RoomId | null {
  const candidates = rooms.filter((room) => room !== from);
  candidates.sort((a, b) => distance(from, a) - distance(from, b) || a.localeCompare(b));
  return candidates[0] ?? null;
}
