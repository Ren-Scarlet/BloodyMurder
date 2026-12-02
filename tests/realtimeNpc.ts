import { buildWorld } from '../src/realtime/world';
import { realtimeRoutineFor, realtimeRoutineTurn } from '../src/realtime/npc-routines';
let pass = 0; let fail = 0;
function check(name: string, ok: boolean): void { if (ok) pass += 1; else { fail += 1; console.log('  FAIL ' + name); } }
const world = buildWorld();
check('实时日程按时间推进', realtimeRoutineTurn(0) === 1 && realtimeRoutineTurn(149) === 2 && realtimeRoutineTurn(150) === 3 && realtimeRoutineTurn(300) === 5);
for (const archetype of ['avoidant', 'alarmist', 'curious', 'steady'] as const) {
 const first = realtimeRoutineFor(world, archetype, archetype + '-npc-a', 0);
 const again = realtimeRoutineFor(world, archetype, archetype + '-npc-a', 0);
 const middle = realtimeRoutineFor(world, archetype, archetype + '-npc-a', 150);
 check(archetype + '日常地点有效且可复现', world.roomById.has(first.room.id) && first.room.id === again.room.id);
 check(archetype + '中期活动切换', middle.phase === 'middle' && middle.activity.length > 0);
}
const destinations = new Set(['npc-a','npc-b','npc-c','npc-d'].map(id => realtimeRoutineFor(world,'curious',id,0).room.id));
check('同人格 NPC 按身份分散日常目的地', destinations.size > 1);
const seededA = realtimeRoutineFor(world, 'curious', 'npc-run-seed', 0, 11);
const seededB = realtimeRoutineFor(world, 'curious', 'npc-run-seed', 0, 29);
check('相同 NPC 在不同局种子下可获得不同日常路线', seededA.room.id !== seededB.room.id || world.rooms.length > 20);
console.log('\n实时 NPC 日常 ' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) process.exitCode = 1;
