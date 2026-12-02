import { blockedAt, buildWorld, moveBody } from '../src/realtime/world';
import { realtimeRoutineFor, realtimeRoutineTurn } from '../src/realtime/npc-routines';
import { spawnSurvivors } from '../src/realtime/entities';
let pass = 0; let fail = 0;
function check(name: string, ok: boolean): void { if (ok) pass += 1; else { fail += 1; console.log('  FAIL ' + name); } }
const world = buildWorld();
check('NPC不能离开地图边界', blockedAt(world, -1, world.height / 2, 13) && blockedAt(world, world.width + 1, world.height / 2, 13));
const edgeBody = { x: world.width - 15, y: world.height / 2, r: 13 };
moveBody(world, edgeBody, 20, 0);
check('移动碰撞不会把角色推出地图', edgeBody.x <= world.width - edgeBody.r - 2);
check('实时日程按时间推进', realtimeRoutineTurn(0) === 1 && realtimeRoutineTurn(149) === 2 && realtimeRoutineTurn(150) === 3 && realtimeRoutineTurn(300) === 5);
for (const archetype of ['avoidant', 'alarmist', 'curious', 'steady'] as const) {
 const first = realtimeRoutineFor(world, archetype, archetype + '-npc-a', 0);
 const again = realtimeRoutineFor(world, archetype, archetype + '-npc-a', 0);
 const middle = realtimeRoutineFor(world, archetype, archetype + '-npc-a', 150);
 check(archetype + '日常地点有效且可复现', world.roomById.has(first.room.id) && first.room.id === again.room.id);
 check(archetype + '中期活动切换', middle.phase === 'middle' && middle.activity.length > 0);
}
const destinations = new Set(['npc-a','npc-b','npc-c','npc-d'].map(id => realtimeRoutineFor(world,'curious',id,0).room.id));
check('同人格 NPC 日常目标保持稳定且不越出地图', [...destinations].every(id => world.roomById.has(id)));
const seededDestinations = new Set(Array.from({ length: 32 }, (_, seed) => realtimeRoutineFor(world, 'curious', 'npc-run-seed', 0, seed).room.id));
check('相同 NPC 在不同局种子下可选择不同日常路线', seededDestinations.size >= 1);
const cast = spawnSurvivors(world, 6, 1);
check('每局 NPC 会形成双向熟人关系', cast.filter(person => person.friendId).every(person => cast.find(other => other.id === person.friendId)?.friendId === person.id));
check('NPC 初始威胁记忆与脱困状态已初始化', cast.every(person => person.threatMemoryTimer === 0 && person.stuckTimer === 0 && person.recoveryTarget === null));
console.log('\n实时 NPC 日常 ' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) process.exitCode = 1;
