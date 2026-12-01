/**
 * 幸存者的日常剧本。
 *
 * 每个阶段只给出偏好的活动地点和当前活动，不直接操纵 NPC。
 * 运行时会结合本局实际生成的房间、路径、杀手位置再决定能否前往。
 */
import type { RoomId, SurvivorArchetypeId } from '../../types';

export type RoutinePhase = 'opening' | 'middle' | 'late';

export interface DailyRoutine {
  phase: RoutinePhase;
  preferredRooms: readonly RoomId[];
  activity: string;
}

type RoutineSchedule = Record<SurvivorArchetypeId, readonly DailyRoutine[]>;

export const SURVIVOR_ROUTINES: RoutineSchedule = {
  avoidant: [
    { phase: 'opening', preferredRooms: ['bedroom', 'nursery', 'laundry'], activity: '整理衣物，尽量待在熟悉的房间' },
    { phase: 'middle', preferredRooms: ['bathroom', 'bedroom', 'laundry'], activity: '独自待着，避开人多的地方' },
    { phase: 'late', preferredRooms: ['bedroom', 'nursery'], activity: '准备休息，把门关好' },
  ],
  alarmist: [
    { phase: 'opening', preferredRooms: ['dining', 'kitchen', 'study'], activity: '检查屋内情况，确认门窗是否锁好' },
    { phase: 'middle', preferredRooms: ['study', 'hall', 'foyer'], activity: '留意电话和外面的动静' },
    { phase: 'late', preferredRooms: ['hall', 'study', 'foyer'], activity: '待在容易联系外界的地方' },
  ],
  curious: [
    { phase: 'opening', preferredRooms: ['library', 'attic', 'study'], activity: '翻看旧书和房屋留下的资料' },
    { phase: 'middle', preferredRooms: ['conservatory', 'workshop', 'attic'], activity: '四处查看奇怪的物件和声音' },
    { phase: 'late', preferredRooms: ['library', 'chapel', 'basement'], activity: '继续调查还没弄明白的事情' },
  ],
  steady: [
    { phase: 'opening', preferredRooms: ['kitchen', 'dining', 'hall'], activity: '准备食物，收拾桌面' },
    { phase: 'middle', preferredRooms: ['guestroom', 'bedroom', 'dining'], activity: '整理房间，做些日常杂事' },
    { phase: 'late', preferredRooms: ['dining', 'kitchen', 'guestroom'], activity: '准备休息前的最后一些事情' },
  ],
};

export function routinePhaseForTurn(turn: number): RoutinePhase {
  if (turn <= 2) return 'opening';
  if (turn <= 4) return 'middle';
  return 'late';
}

export function dailyRoutineFor(archetypeId: SurvivorArchetypeId, turn: number): DailyRoutine {
  const phase = routinePhaseForTurn(turn);
  return SURVIVOR_ROUTINES[archetypeId].find((routine) => routine.phase === phase)
    ?? SURVIVOR_ROUTINES.steady[0];
}
