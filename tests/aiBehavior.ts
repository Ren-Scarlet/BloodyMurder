/**
 * 新决策核心的回归测试。
 *
 * 只测纯函数：能力表、恐惧对执行质量的影响、人格优先级、追逐体力。
 */
import {
  BROKEN_FREEZE_CHANCE,
  CAPABILITIES,
  actionAllowed,
  decide,
  type ActionKind,
  type DecisionContext,
} from '../src/game/npc/ai/behavior';
import {
  CHASE,
  afterFlee,
  canFlee,
  createChaseState,
  tickChase,
} from '../src/game/npc/ai/chase';
import { createSurvivorArchetypeRoster } from '../src/game/npc/ai/archetypes';
import { dailyRoutineFor, routinePhaseForTurn } from '../src/game/npc/ai/routines';
import type { RoomId } from '../src/game/types';

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}${detail ? `  — ${detail}` : ''}`);
  }
}

function ctx(over: Partial<DecisionContext> = {}): DecisionContext {
  return {
    alert: 0,
    fear: 0,
    control: 'normal',
    sameRoomKiller: false,
    justAttacked: false,
    startled: false,
    chased: false,
    phoneHere: false,
    totemHere: false,
    allyDownedHere: false,
    allyInjuredHere: false,
    gateOpen: false,
    atExit: false,
    canHideHere: false,
    canBarricadeHere: false,
    canLockHere: false,
    chase: createChaseState(),
    ...over,
  };
}

/* ---------------- 人格分配 ---------------- */

const roster = createSurvivorArchetypeRoster(10);
const rosterCounts = {
  avoidant: roster.filter((id) => id === 'avoidant').length,
  alarmist: roster.filter((id) => id === 'alarmist').length,
  curious: roster.filter((id) => id === 'curious').length,
  steady: roster.filter((id) => id === 'steady').length,
};
check('标准十人局按 3/2/2/3 分配四类人格',
  roster.length === 10
  && rosterCounts.avoidant === 3
  && rosterCounts.alarmist === 2
  && rosterCounts.curious === 2
  && rosterCounts.steady === 3);
check('人格只使用四种明确类型',
  roster.every((id) => ['avoidant', 'alarmist', 'curious', 'steady'].includes(id)));

/* ---------------- 日常剧本 ---------------- */

check('第 1–2 回合使用开局日常', routinePhaseForTurn(1) === 'opening' && routinePhaseForTurn(2) === 'opening');
check('第 3–4 回合进入局中日常', routinePhaseForTurn(3) === 'middle' && routinePhaseForTurn(4) === 'middle');
check('第 5 回合起进入后期日常', routinePhaseForTurn(5) === 'late' && routinePhaseForTurn(8) === 'late');
check('逃避型日常偏好卧室/洗衣房等私密地点',
  dailyRoutineFor('avoidant', 1).preferredRooms.some((room) => ['bedroom', 'nursery', 'laundry'].includes(room)));
check('报警型日常偏好电话附近区域',
  dailyRoutineFor('alarmist', 3).preferredRooms.some((room) => ['study', 'hall', 'foyer'].includes(room)));
check('好奇型日常偏好调查地点',
  dailyRoutineFor('curious', 3).preferredRooms.some((room) => ['conservatory', 'workshop', 'attic'].includes(room)));
check('谨慎型拥有独立的日常活动',
  dailyRoutineFor('steady', 1).activity !== dailyRoutineFor('curious', 1).activity);

/* ---------------- 能力表 ---------------- */

const order = ['unaware', 'suspicious', 'alert', 'panicked'] as const;
const monotonic = order.every((band, index) => {
  if (index === 0) return true;
  const prev = CAPABILITIES[order[index - 1]];
  return prev.every((action) => CAPABILITIES[band].includes(action));
});
check('能力表单调：高一档只多不少', monotonic);

check('未发觉不会主动逃', !CAPABILITIES.unaware.includes('flee'));
check('警觉才会报警/锁门/放板',
  CAPABILITIES.alert.includes('call') && CAPABILITIES.alert.includes('lock') && CAPABILITIES.alert.includes('barricade'));
check('怀疑阶段允许人格寻找电话和调查，但不能直接报警',
  CAPABILITIES.suspicious.includes('seek_phone') && CAPABILITIES.suspicious.includes('investigate') && !CAPABILITIES.suspicious.includes('call'));
check('警觉阶段才允许躲藏及寻找柜子',
  CAPABILITIES.alert.includes('hide') && CAPABILITIES.alert.includes('seek_hide'));
check('怀疑就会拆图腾', CAPABILITIES.suspicious.includes('totem'));
check('慌乱才会喊人', !CAPABILITIES.alert.includes('shout') && CAPABILITIES.panicked.includes('shout'));

/* ---------------- 恐惧只调质量 ---------------- */

check('恐惧：锁门和放板失效',
  !actionAllowed('lock', 'afraid') && !actionAllowed('barricade', 'afraid'));
check('恐惧：逃跑仍然可用', actionAllowed('flee', 'afraid'));
check('崩溃：报警与躲藏也失效',
  !actionAllowed('call', 'broken') && !actionAllowed('hide', 'broken'));
check('冷静/不安不限制动作',
  actionAllowed('barricade', 'calm') && actionAllowed('barricade', 'uneasy'));

/* ---------------- 人格行为 ---------------- */

check('逃避型：恐惧 60 后前往最近柜子',
  decide(ctx({ archetypeId: 'avoidant', alert: 40, fear: 60, hideTargetRoom: 'bedroom' as RoomId })).kind === 'seek_hide');
check('逃避型：已经在柜子房间就躲藏',
  decide(ctx({ archetypeId: 'avoidant', alert: 40, fear: 60, canHideHere: true })).kind === 'hide');
check('逃避型：崩溃时不能绕过恐惧档的躲藏限制',
  decide(ctx({ archetypeId: 'avoidant', alert: 100, fear: 100, hideTargetRoom: 'bedroom' as RoomId })).kind !== 'seek_hide');
check('逃避型：警戒不足时不能绕过能力表强行躲藏',
  decide(ctx({ archetypeId: 'avoidant', fear: 60, hideTargetRoom: 'bedroom' as RoomId })).kind !== 'seek_hide');
check('报警型：怀疑阶段会主动寻找电话',
  decide(ctx({ archetypeId: 'alarmist', alert: 12, phoneTargetRoom: 'kitchen' as RoomId })).kind === 'seek_phone');
check('报警型：电话就在身边时直接报警',
  decide(ctx({ archetypeId: 'alarmist', alert: 40, phoneHere: true })).kind === 'call');
check('报警型：怀疑阶段不能绕过能力表直接报警',
  decide(ctx({ archetypeId: 'alarmist', alert: 12, phoneHere: true })).kind !== 'call');
check('好奇型：怀疑阶段会调查可疑动静',
  decide(ctx({ archetypeId: 'curious', alert: 12, investigateRoom: 'kitchen' as RoomId })).kind === 'investigate');
check('报警型：正式逃跑时不再优先寻找电话',
  decide(ctx({ archetypeId: 'alarmist', alert: 80, chased: true, phoneHere: true, phoneTargetRoom: 'kitchen' as RoomId })).kind === 'flee');
check('好奇型：正式逃跑时不再转身调查噪音',
  decide(ctx({ archetypeId: 'curious', alert: 80, chased: true, investigateRoom: 'kitchen' as RoomId })).kind === 'flee');
check('谨慎型保留通用日常行为',
  decide(ctx({ archetypeId: 'steady' })).kind === 'move');
check('所有人格：玩家贴脸时优先逃命',
  decide(ctx({ archetypeId: 'avoidant', fear: 70, sameRoomKiller: true })).kind === 'flee');

/* ---------------- 追逐体力 ---------------- */

const chase = createChaseState();
check('追逐：初始能逃', canFlee(chase));
let spent = chase;
for (let i = 0; i < CHASE.maxStamina; i += 1) spent = afterFlee(spent);
check('追逐：体力耗尽后必须喘', !canFlee(spent) && spent.stamina === 0 && spent.stagger > 0);
const rested = tickChase(spent);
check('追逐：喘一回合后恢复一次', canFlee(rested) && rested.stamina === 1);

/* ---------------- 决策优先级 ---------------- */

check('被控时什么都不做',
  decide(ctx({ control: 'downed', justAttacked: true })).kind === 'idle');

check('被攻击：慌乱会逃',
  decide(ctx({ alert: 100, justAttacked: true })).kind === 'flee');

check('被攻击但体力耗尽：原地（可以被追上）',
  decide(ctx({ alert: 100, justAttacked: true, chase: { stamina: 0, stagger: 1 } })).kind === 'idle');

const frozen = decide(ctx({ alert: 100, fear: 100, justAttacked: true }), () => BROKEN_FREEZE_CHANCE - 0.01);
check('崩溃时逃跑有概率原地不动', frozen.kind === 'idle' && frozen.reason === 'broken_freeze');
const notFrozen = decide(ctx({ alert: 100, fear: 100, justAttacked: true }), () => BROKEN_FREEZE_CHANCE + 0.01);
check('崩溃但不是每次都会卡住', notFrozen.kind === 'flee');

check('玩家贴脸：警觉以上先跑',
  decide(ctx({ alert: 50, sameRoomKiller: true })).kind === 'flee');
check('刚受惊但杀手已在同屋：威胁反应优先于短暂观察',
  decide(ctx({ alert: 70, startled: true, sameRoomKiller: true })).kind === 'flee');
check('刚受惊且杀手不在同屋：仍可先观察环境',
  decide(ctx({ alert: 20, startled: true })).kind === 'observe');
check('玩家贴脸且跑不了：躲柜子',
  decide(ctx({ alert: 50, sameRoomKiller: true, canHideHere: true, chase: { stamina: 0, stagger: 1 } })).kind === 'hide');
check('玩家贴脸且体力见底：仍然尝试夺门而出',
  decide(ctx({ alert: 50, sameRoomKiller: true, chase: { stamina: 0, stagger: 1 } })).kind === 'flee');

check('有人倒地：任何档位都会去救',
  decide(ctx({ alert: 0, allyDownedHere: true })).kind === 'rescue');
check('有人受伤：先治疗', decide(ctx({ alert: 0, allyInjuredHere: true })).kind === 'heal');

check('被追且能放板：先放板',
  decide(ctx({ alert: 50, chased: true, canBarricadeHere: true })).kind === 'barricade');
check('恐惧时放不了板：改为躲或逃',
  decide(ctx({ alert: 50, fear: 70, chased: true, canBarricadeHere: true })).kind !== 'barricade');

check('警觉以上在电话旁：报警',
  decide(ctx({ alert: 50, phoneHere: true })).kind === 'call');
check('怀疑在图腾旁：拆图腾',
  decide(ctx({ alert: 20, totemHere: true })).kind === 'totem');

check('站在逃生点且门开着：低警戒也会逃出去',
  decide(ctx({ alert: 0, gateOpen: true, atExit: true })).kind === 'escape');
check('大门开启：不在出口的低警戒幸存者也会主动赶往出口',
  decide(ctx({ alert: 0, gateOpen: true, atExit: false })).kind === 'escape');
check('慌乱且没事做：喊人',
  decide(ctx({ alert: 80 })).kind === 'shout');
check('未发觉：继续日常',
  decide(ctx({ alert: 0 })).kind === 'move');

console.log(`\n新决策 ${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exitCode = 1;
