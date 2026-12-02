import type { SurvivorArchetypeId } from '../game/types';
import { dailyRoutineFor, routinePhaseForTurn } from '../game/npc/ai/routines';
import type { World, WorldRoom } from './world';

export interface RealtimeRoutine { phase: string; room: WorldRoom; activity: string; }

/** 实时局以 75 秒为一个生活时段，约 6 分钟能经历完整的一天。 */
export function realtimeRoutineTurn(time: number): number {
  return Math.max(1, Math.floor(Math.max(0, time) / 75) + 1);
}

/** 将既有日常剧本映射到本局真实房间，并按 NPC 身份稳定分流。 */
export function realtimeRoutineFor(world: World, archetype: SurvivorArchetypeId, survivorId: string, time: number, runSeed = 0): RealtimeRoutine {
  const turn = realtimeRoutineTurn(time);
  const routine = dailyRoutineFor(archetype, turn);
  const available = routine.preferredRooms.map((id) => world.roomById.get(id)).filter((room): room is WorldRoom => Boolean(room));
  const candidates = available.length ? available : world.rooms;
  let hash = 2166136261;
  for (let i = 0; i < survivorId.length; i += 1) { hash ^= survivorId.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  hash ^= runSeed;
  hash = Math.imul(hash, 16777619);
  const room = candidates[(hash >>> 0) % candidates.length] ?? world.rooms[0];
  return { phase: routinePhaseForTurn(turn), room, activity: routine.activity };
}
