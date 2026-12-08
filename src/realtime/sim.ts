import {
  angleDiff,
  doorSlab,
  moveBody,
  nearestDoor,
  roomAtPoint,
  type Door,
  type PowerCircuit,
  type Prop,
  type World,
} from './world';
import { findPath, lineClear, type NavGrid } from './nav';
import { damageSurvivor, downSurvivor, updateSurvivor, checkContract, emitKillerNoise } from './ai';
import { powerSpeedBonus, updatePowers, usePower } from './powers';
import { executionMethodsAtRoom, type ExecutionMethod } from '../game/execution/sites';
import { resolveExecutionText } from '../game/execution/resolve';
import type { CorpseMarker, Sim, Survivor } from './types';
import type { RealtimeAbility } from './abilities';
import { sfx, sfxAt } from './sound';
import { random } from '../game/random';

export interface InputState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  sprint: boolean;
  crouch: boolean;
  /** 鼠标在世界坐标里的位置。 */
  aimX: number;
  aimY: number;
  attack: boolean;
  power: boolean;
  powerHeld: boolean;
  interact: boolean;
  execute: boolean;
  cycleExecutionSite: boolean;
  drop: boolean;
  qte: boolean;
  cards: boolean[];
}

export const emptyInput = (): InputState => ({
  up: false,
  down: false,
  left: false,
  right: false,
  sprint: false,
  crouch: false,
  aimX: 0,
  aimY: 0,
  attack: false,
  power: false,
  powerHeld: false,
  interact: false,
  execute: false,
  cycleExecutionSite: false,
  drop: false,
  qte: false,
  cards: [false, false, false, false],
});

const ATTACK_RANGE = 74;
const ATTACK_ARC = 0.85;
const EXECUTE_TIME = 2.3;

/** 现场动态：一条带时间的文字，让「刚才怎么了」有地方交代。 */
let feedSeq = 0;
export function pushFeed(sim: Sim, text: string, kind: 'info' | 'good' | 'bad' = 'info') {
  feedSeq += 1;
  sim.feed.unshift({ id: feedSeq, text, kind, life: 11 });
  if (sim.feed.length > 6) sim.feed.length = 6;
}

const roomNameOf = (world: World, id: string) => world.roomById.get(id as never)?.name ?? '隔壁';

/* ------------------------------ 门 ------------------------------ */

/** 玩家正对、够得着的那扇门。挥刀破门和 E 开门都用它选目标。 */
export function doorInFront(sim: Sim, range = 88, arc = 1.05): Door | null {
  const p = sim.player;
  let best: Door | null = null;
  let bestScore = Infinity;
  for (const door of sim.world.doors) {
    if (door.state === 'broken' || (door.a.startsWith('street') || door.b.startsWith('street'))) continue;
    const d = Math.hypot(door.x + door.w / 2 - p.x, door.y + door.h / 2 - p.y);
    if (d > range) continue;
    const to = Math.atan2(door.y + door.h / 2 - p.y, door.x + door.w / 2 - p.x);
    const off = Math.abs(angleDiff(to, p.angle));
    if (off > arc) continue;
    const score = off * 40 + d;
    if (score < bestScore) {
      bestScore = score;
      best = door;
    }
  }
  return best;
}

export function doorLabel(door: Door): string {
  if (door.state === 'locked') return door.circuit ? '电子门锁' : '反锁木门';
  if (door.state === 'closed') return door.hp < door.maxHp ? '破损的木门' : '关着的木门';
  return '敞开的门';
}

/** 挥刀劈门：木门两刀、带电子锁的三刀（第一刀劈的是锁）。 */
function hitDoor(sim: Sim, door: Door) {
  const cx = door.x + door.w / 2;
  const cy = door.y + door.h / 2;
  sfxAt('smash', sim, cx, cy, 0.9);
  emitKillerNoise(sim, 92, 'pallet');
  door.hp -= 1;
  if (door.state === 'locked') {
    // 第一刀只是把锁劈坏，门还立着；但「锁着」在寻路里是硬障碍，得重算
    door.state = 'closed';
    door.circuit = null;
    sim.navDirty = true;
    sim.floats.push({ x: cx, y: cy - 12, text: '门锁被劈坏', life: 1.4, color: '#d9a05a' });
    if (door.hp <= 0) door.hp = 1;
    return;
  }
  if (door.hp > 0) return;
  door.state = 'broken';
  door.closed = 0;
  sim.bloodPoints += 130;
  sim.floats.push({ x: cx, y: cy - 12, text: '门被劈开 +130', life: 1.6, color: '#c9a35c' });
  pushFeed(sim, `你劈开了通往「${roomNameOf(sim.world, door.a === sim.player.room.id ? door.b : door.a)}」的门`, 'good');
}

/** 杀手按 E：开门 / 关门。关着的门是挺好的战术——但推开会响。 */
function toggleDoor(sim: Sim, door: Door) {
  const cx = door.x + door.w / 2;
  const cy = door.y + door.h / 2;
  if (door.state === 'locked') {
    sim.toast = door.circuit ? '电子门锁锁着：劈开它，或者去砸掉对应的电闸' : '幸存者反锁了木门：劈开门锁才能通过';
    sim.toastTimer = 2;
    return;
  }
  if (door.state === 'closed') {
    door.state = 'open';
    door.closed = 0;
    sfxAt('cabinet', sim, cx, cy, 0.7);
    emitKillerNoise(sim, 46, 'walk');
  } else {
    door.state = 'closed';
    door.closed = 1;
    sfxAt('click', sim, cx, cy, 0.8);
  }
}

/* ------------------------------ 电闸 ------------------------------ */

function nearestBreaker(sim: Sim, maxDist = 92): PowerCircuit | null {
  const p = sim.player;
  let best: PowerCircuit | null = null;
  let bestDist = maxDist;
  for (const circuit of sim.world.circuits) {
    if (circuit.broken) continue;
    const cx = circuit.breaker.x + circuit.breaker.w / 2;
    const cy = circuit.breaker.y + circuit.breaker.h / 2;
    const d = Math.hypot(cx - p.x, cy - p.y);
    if (d < bestDist) {
      bestDist = d;
      best = circuit;
    }
  }
  return best;
}

/** 砸电闸：这一片的电子锁全部失效，灯也黑了。 */
function sabotageBreaker(sim: Sim, circuit: PowerCircuit) {
  circuit.broken = true;
  sim.bloodPoints += 200;
  sim.navDirty = true;
  for (const door of sim.world.doors) {
    if (door.circuit !== circuit.id) continue;
    door.circuit = null;
    if (door.state === 'locked') door.state = 'closed';
  }
  sfx('breaker', 0.9);
  sfxAt('spark', sim, circuit.breaker.x, circuit.breaker.y, 0.9);
  emitKillerNoise(sim, 100, 'power');
  sim.floats.push({
    x: circuit.breaker.x + 13,
    y: circuit.breaker.y - 8,
    text: '电闸已毁 · 门锁解除 +200',
    life: 2.4,
    color: '#8fbf8a',
  });
  pushFeed(sim, `${circuit.name}被砸毁：${circuit.rooms.map((r) => roomNameOf(sim.world, r)).join('、')} 断电，电子锁失效`, 'good');
}

/* ------------------------------ 互动 ------------------------------ */

export type Interaction =
  | { kind: 'exit' | 'none' }
  | { kind: 'downed'; target: Survivor }
  | { kind: 'corpse'; corpse: CorpseMarker }
  | { kind: 'special'; method: ExecutionMethod; prop: Prop }
  | { kind: 'breaker'; circuit: PowerCircuit }
  | { kind: 'door'; door: Door }
  | { kind: 'locker'; prop: Prop; inside: Survivor | null }
  | { kind: 'pallet'; prop: Prop }
  | { kind: 'totem'; prop: Prop }
  | { kind: 'itemBox'; prop: Prop }
  | { kind: 'generator'; prop: Prop }
  | { kind: 'phone'; prop: Prop };

/** 当前按 E 会做什么。HUD 的提示条和真正的交互共用这一份判断，不会说一套做一套。 */
export function nearestInteraction(sim: Sim): Interaction {
  const p = sim.player;
  if(p.carriedCorpseId){const locker=sim.world.props.filter(v=>v.kind==='locker'&&!v.broken).map(prop=>({prop,d:Math.hypot(prop.x+prop.w/2-p.x,prop.y+prop.h/2-p.y)})).filter(v=>v.d<90).sort((a,b)=>a.d-b.d)[0];return locker?{kind:'locker',prop:locker.prop,inside:null}:{kind:'none'};}
  if(p.carryId){const facilities=sim.world.props.filter(v=>v.kind==='executionSite'&&!v.broken&&v.room===p.room.id&&v.executionMethodId&&(sim.executionSiteUses[v.executionMethodId]??0)<3).map(prop=>({prop,d:Math.hypot(prop.x+prop.w/2-p.x,prop.y+prop.h/2-p.y)})).filter(v=>v.d<86).sort((a,b)=>a.d-b.d);const chosen=facilities.find(v=>v.prop.executionMethodId===sim.selectedExecutionMethodId)??facilities[0];if(chosen){const method=executionMethodsAtRoom(p.room.id as never).find(m=>m.id===chosen.prop.executionMethodId);if(method)return {kind:'special',method,prop:chosen.prop};}return {kind:'none'};}

  if (sim.exitOpen) {
    const gate = sim.world.gate;
    if (p.x > gate.x && p.x < gate.x + gate.w && p.y > gate.y && p.y < gate.y + gate.h) {
      return { kind: 'exit' };
    }
  }

  const corpse=sim.corpses.filter(v=>!v.hidden&&!v.carried).map(body=>({body,d:Math.hypot(body.x-p.x,body.y-p.y)})).filter(v=>v.d<76).sort((a,b)=>a.d-b.d)[0];
  if(corpse)return {kind:'corpse',corpse:corpse.body};
  const downed = sim.survivors
    .filter((s) => s.health === 'downed' && s.id !== p.carryId)
    .map((s) => ({ s, d: Math.hypot(s.x - p.x, s.y - p.y) }))
    .filter((item) => item.d < 82)
    .sort((a, b) => a.d - b.d)[0];
  if (downed) return { kind: 'downed', target: downed.s };

  /**
   * 其它互动不再按「柜子 > 木板 > 门」的固定优先级挑，而是**谁近又谁正对着**：
   * 门旁边就是衣柜的房间里，如果按优先级来，玩家永远开不了那扇门。
   */
  let best: Interaction = { kind: 'none' };
  let bestScore = Infinity;
  const consider = (kind: Interaction, x: number, y: number, limit: number) => {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d > limit) return;
    const to = Math.atan2(y - p.y, x - p.x);
    // 正对着的东西算近一点：站在柜子前面就别去开背后的门
    const score = d * (1 - 0.3 * Math.cos(angleDiff(to, p.angle)));
    if (score < bestScore) {
      bestScore = score;
      best = kind;
    }
  };

  for (const circuit of sim.world.circuits) {
    if (circuit.broken) continue;
    consider(
      { kind: 'breaker', circuit },
      circuit.breaker.x + circuit.breaker.w / 2,
      circuit.breaker.y + circuit.breaker.h / 2,
      92,
    );
  }

  for (const prop of sim.world.props) {
    if (prop.broken) continue;
    if (prop.kind === 'locker') {
      const inside = sim.survivors.find((s) => s.hidden && s.hidePropId === prop.id) ?? null;
      consider({ kind: 'locker', prop, inside }, prop.x + prop.w / 2, prop.y + prop.h / 2, 90);
    } else if (prop.kind === 'pallet' && prop.down) {
      // 立着的备用板不挡路，也砸不着——只有被人放下来之后才算障碍
      consider({ kind: 'pallet', prop }, prop.x + prop.w / 2, prop.y + prop.h / 2, 90);
    } else if (prop.kind === 'totem') {
      consider({ kind: 'totem', prop }, prop.x + prop.w / 2, prop.y + prop.h / 2, 90);
    } else if (prop.kind === 'itemBox') {
      consider({ kind: 'itemBox', prop }, prop.x + prop.w / 2, prop.y + prop.h / 2, 90);
    } else if (prop.kind === 'generator') {
      consider({ kind: 'generator', prop }, prop.x + prop.w / 2, prop.y + prop.h / 2, 90);
    } else if (prop.kind === 'phone') {
      consider({ kind: 'phone', prop }, prop.x + prop.w / 2, prop.y + prop.h / 2, 90);
    }
  }

  for (const door of sim.world.doors) {
    if (door.state === 'broken' || (door.a.startsWith('street') || door.b.startsWith('street'))) continue;
    consider({ kind: 'door', door }, door.x + door.w / 2, door.y + door.h / 2, 100);
  }

  return best;
}

/** HUD 用的一行提示。 */
export function interactionHint(sim: Sim): string {
  if(sim.player.carriedCorpseId)return 'E 放下尸体 / 靠近衣柜可藏匿';
  if(sim.player.carryId){const near=nearestInteraction(sim);return near.kind==='special'?'E 在'+near.method.name+'前执行地点处决 · Q切换 · G放下目标':'把目标带到房间里的处决设施旁 · Q切换设施 · G放下';}
  const it = nearestInteraction(sim);
  switch (it.kind) {
    case 'exit':
      return 'E 撤离';
    case 'downed': return 'E 抱起 '+it.target.name+' · 右键普通处决 · Space QTE（杀戮值50解锁）';
    case 'corpse': return 'E 搬运尸体：'+it.corpse.name;
    case 'special': return 'E 地点处决：'+it.method.name+' · Q切换';
    case 'breaker':
      return it.circuit.broken ? '' : 'E 砸毁电闸 · 解除电子锁';
    case 'door':
      return it.door.state === 'locked' ? (it.door.circuit ? '左键 劈开电子锁' : '左键 劈开反锁') : `E ${it.door.state === 'closed' ? '开门' : '关门'}`;
    case 'locker':
      return it.inside ? 'E 打开衣柜 · 里面有人' : 'E 打开衣柜';
    case 'pallet':
      return 'E 砸碎木板';
    case 'totem':
      return 'E 汲取图腾力量';
    case 'itemBox':
      return 'E 搜刮道具箱';
    case 'generator':
      return 'E 砸毁发电机';
    case 'phone':
      return 'E 砸毁电话 · 阻止报警';
    default:
      return '';
  }
}

function interact(sim: Sim, forceDrop = false) {
  const p = sim.player;

  // 正在处决：E 不再做别的
  if (p.executeTimer > 0) return;
  if(p.carriedCorpseId){const body=sim.corpses.find(v=>v.id===p.carriedCorpseId);const locker=sim.world.props.filter(v=>v.kind==='locker'&&!v.broken).map(prop=>({prop,d:Math.hypot(prop.x+prop.w/2-p.x,prop.y+prop.h/2-p.y)})).filter(v=>v.d<90).sort((a,b)=>a.d-b.d)[0];if(body&&locker&&!forceDrop){body.carried=false;body.hidden=true;body.x=locker.prop.x+locker.prop.w/2;body.y=locker.prop.y+locker.prop.h/2;body.room=sim.world.roomById.get(locker.prop.room as never)??p.room;p.carriedCorpseId=null;pushFeed(sim,'你把 '+body.name+' 的尸体藏进衣柜','good');sfxAt('cabinet',sim,body.x,body.y,0.8);return;}if(body){body.carried=false;body.x=p.x+Math.cos(p.angle)*30;body.y=p.y+Math.sin(p.angle)*30;body.room=roomAtPoint(sim.world,body.x,body.y)??p.room;}p.carriedCorpseId=null;pushFeed(sim,'你放下了搬运的尸体','info');return;}
  if (p.carryId) {
    const carried=sim.survivors.find(s=>s.id===p.carryId);
    const site=nearestInteraction(sim);
    if(!forceDrop&&site.kind==='special'&&carried&&carried.health==='downed'){const method=site.method;p.executeTimer=EXECUTE_TIME;p.executeTarget=carried.id;p.executeKind='special';p.executeSiteId=method.id;sim.selectedExecutionMethodId=method.id;sfxAt('execute',sim,carried.x,carried.y,1);pushFeed(sim,'在'+method.name+'前开始地点处决','bad');return;}
    if(!forceDrop){sim.toast='请把幸存者带到对应处决设施旁，再按 E';sim.toastTimer=1.5;return;}
    if(carried&&carried.health==='downed'){const x=p.x+Math.cos(p.angle)*30,y=p.y+Math.sin(p.angle)*30;carried.x=x;carried.y=y;carried.room=roomAtPoint(sim.world,x,y)??p.room;carried.path=[];carried.pathGoal=null;carried.repathTimer=0;pushFeed(sim,'你把 '+carried.name+' 放回地面','info');sim.floats.push({x,y:y-18,text:'已放下',life:1.2,color:'#d9b06a'});}
    p.carryId=null;p.carryDistanceRooms=0;return;
  }
  const near=nearestInteraction(sim);if(near.kind==='corpse'){near.corpse.carried=true;p.carriedCorpseId=near.corpse.id;pushFeed(sim,'你抱起了 '+near.corpse.name+' 的尸体','info');sfxAt('pickup',sim,p.x,p.y,0.8);return;}
  const downed=sim.survivors.filter(s=>s.health==='downed').map(s=>({s,d:Math.hypot(s.x-p.x,s.y-p.y)})).filter(v=>v.d<82).sort((a,b)=>a.d-b.d)[0];
  if(downed){p.carryId=downed.s.id;p.carryDistanceRooms=0;downed.s.path=[];downed.s.pathGoal=null;
    pushFeed(sim,`你抱起了倒地的 ${downed.s.name}`,'good');
    sim.floats.push({x:p.x,y:p.y-24,text:`抱起 ${downed.s.name}`,life:1.5,color:'#d9b06a'});
    sfxAt('pickup',sim,p.x,p.y,0.8);return;
  }

  const it = nearestInteraction(sim);
  switch (it.kind) {
    case 'exit': {
      sim.status = 'won';
      sim.bloodPoints += 1200;
      return;
    }
    case 'breaker': {
      sabotageBreaker(sim, it.circuit);
      return;
    }
    case 'door': {
      toggleDoor(sim, it.door);
      return;
    }
    case 'locker': {
      const cx = it.prop.x + it.prop.w / 2;
      const cy = it.prop.y + it.prop.h / 2;
      if (it.inside) {
        const inside = it.inside;
        inside.hidden = false;
        inside.hidePropId = null;
        inside.state = 'flee';
        inside.stunTimer = 1.2;
        sim.bloodPoints += 180;
        sim.floats.push({ x: cx, y: cy - 20, text: '找到人了 +180', life: 1.6, color: '#d9b06a' });
        sfxAt('cabinet', sim, cx, cy, 0.9);
        sfxAt('survivorFound', sim, cx, cy, 0.9);
        emitKillerNoise(sim, 80, 'power');
        pushFeed(sim, `${inside.name} 从衣柜里被揪了出来`, 'good');
      } else {
        sim.toast = '柜子是空的';
        sim.toastTimer = 1.2;
        sfxAt('cabinet', sim, cx, cy, 0.6);
      }
      return;
    }
    case 'pallet': {
      const cx = it.prop.x + it.prop.w / 2;
      const cy = it.prop.y + it.prop.h / 2;
      it.prop.broken = true;
      sim.navDirty = true; // 障碍没了，寻路网格要重算
      sim.bloodPoints += 80;
      sim.floats.push({ x: cx, y: cy, text: '木板被砸碎 +80', life: 1.4, color: '#c9a35c' });
      sfxAt('barricadeSmash', sim, cx, cy, 0.9);
      emitKillerNoise(sim, 95, 'pallet');
      pushFeed(sim, '你砸碎了挡路的木板', 'good');
      return;
    }
    case 'totem': {
      const cx = it.prop.x + it.prop.w / 2;
      const cy = it.prop.y + it.prop.h / 2;
      it.prop.broken = true;
      // 旧版语义：图腾是给杀手的奖励点（抽卡 / 加行动点二选一），
      // 与贞子的诅咒无关。实时版翻译成两种即时增益，随机给一种。
      const roll = Math.random();
      if (roll < 0.5) {
        // 抽卡：立刻刷新所有卡牌冷却
        sim.cardCooldowns = sim.cardCooldowns.map(() => 0);
        sim.bloodPoints += 100;
        sim.floats.push({ x: cx, y: cy - 20, text: '汲取图腾 · 卡牌刷新', life: 1.8, color: '#c9a35c' });
        pushFeed(sim, '你从图腾余烬中获得力量，卡牌冷却全部重置', 'good');
      } else {
        // 加行动点：回满体力 + 力量充能
        sim.player.stamina = 100;
        sim.player.powerCharges = 2;
        sim.bloodPoints += 100;
        sim.floats.push({ x: cx, y: cy - 20, text: '汲取图腾 · 体力/力量恢复', life: 1.8, color: '#c9a35c' });
        pushFeed(sim, '你汲取图腾的力量，体力与力量恢复', 'good');
      }
      sfxAt('breaker', sim, cx, cy, 0.8);
      emitKillerNoise(sim, 60, 'power');
      return;
    }
    case 'itemBox': {
      const cx = it.prop.x + it.prop.w / 2;
      const cy = it.prop.y + it.prop.h / 2;
      const charges = it.prop.charges ?? 0;
      if (charges > 0) {
        it.prop.charges = charges - 1;
        sim.bloodPoints += 120;
        sim.floats.push({ x: cx, y: cy - 20, text: '搜到补给 +120', life: 1.6, color: '#b8d0a8' });
        sfxAt('pickup', sim, cx, cy, 0.7);
        pushFeed(sim, '你搜刮了道具箱，拿到补给', 'good');
      } else {
        it.prop.broken = true;
        sim.floats.push({ x: cx, y: cy - 20, text: '道具箱空了', life: 1.4, color: '#9a9a9a' });
        pushFeed(sim, '道具箱已经空了', 'info');
      }
      return;
    }
    case 'phone': {
      const cx = it.prop.x + it.prop.w / 2;
      const cy = it.prop.y + it.prop.h / 2;
      it.prop.broken = true;
      sim.bloodPoints += 100;
      sim.floats.push({ x: cx, y: cy - 18, text: '电话已损坏 +100', life: 1.5, color: '#c9a35c' });
      sfxAt('smash', sim, cx, cy, 0.9);
      emitKillerNoise(sim, 85, 'power');
      pushFeed(sim, '你砸毁了电话，幸存者无法再通过这里报警', 'good');
      return;
    }
    case 'generator': {
      const cx = it.prop.x + it.prop.w / 2;
      const cy = it.prop.y + it.prop.h / 2;
      it.prop.broken = true;
      sim.bloodPoints += 150;
      sim.floats.push({ x: cx, y: cy - 20, text: '发电机已毁 +150', life: 1.6, color: '#c9a35c' });
      sfxAt('breaker', sim, cx, cy, 0.95);
      // 发电机被砸毁会发出巨响，暴露杀手位置
      emitKillerNoise(sim, 120, 'power');
      pushFeed(sim, '你砸毁了发电机，巨响暴露了你的位置', 'bad');
      return;
    }
    default: {
      sim.toast = sim.exitOpen ? '站到出口大门里按 E 撤离' : '这里没有可以互动的东西';
      sim.toastTimer = 1.4;
    }
  }
}

function attack(sim: Sim) {
  const p = sim.player;
  if (p.attackCooldown > 0 || p.stunned > 0 || p.executeTimer > 0 || (sim.killer.powerId === 'sadako_teleport' && p.stealth)) return;
  p.attackCooldown = 0.6;
  p.swingTimer = 0.32;
  p.swingDir = p.angle;
  p.swingHit = false;

  let hitSomething = false;
  // 挥空也有声音：刀风本身就是给玩家的反馈
  sfxAt('wipe', sim, p.x, p.y, hitSomething ? 0.6 : 0.8);

  for (const s of sim.survivors) {
    if (s.health === 'dead' || s.health === 'downed' || s.hidden) continue;
    const dist = Math.hypot(s.x - p.x, s.y - p.y);
    if (dist > ATTACK_RANGE + s.r) continue;
    if (Math.abs(angleDiff(Math.atan2(s.y - p.y, s.x - p.x), p.angle)) > ATTACK_ARC) continue;
    hitSomething = true;
    sfxAt('survivorImpact', sim, s.x, s.y, 0.95);
    sfxAt(s.gender === 'female' ? 'voiceFHit' : 'voiceMHit', sim, s.x, s.y, 0.9);
    // 旧版攻击反馈：命中时全屏红光闪 + 屏幕震动（hit-red-flash / hit-screen-shake）。
    sim.shakeTimer = 0.22;
    sim.flashTimer = 0.42;
    // 杀戮值：旧版「杀戮欲望」——砍中人就会累积，越高越嗜血（解锁 QTE 处决）。
    sim.frenzy = Math.min(100, sim.frenzy + 15);

    const instaDown = sim.player.ultTimer > 0 || (s.marked && s.flashTimer > 0);
    if (instaDown) {
      s.marked = false;
      downSurvivor(sim, s);
      sim.floats.push({ x: s.x, y: s.y - 26, text: '一击倒地', life: 1.6, color: '#d9524a' });
      sim.bloodPoints += 400;
      sim.bpHits += 1;
      pushFeed(sim, `${s.name} 被一击击倒`, 'good');
      break;
    }

    damageSurvivor(sim, s, 2 + p.damageBonus);
    p.damageBonus = 0;
    sim.bloodPoints += 120;
    sim.bpHits += 1;
    break;
  }

  // 没砍到人，就看看刀前面是不是一扇门
  if (!hitSomething) {
    const door = doorInFront(sim);
    if (door) {
      hitSomething = true;
      hitDoor(sim, door);
    }
  }

  if (!hitSomething) p.attackCooldown = 0.72;
  emitKillerNoise(sim, hitSomething ? 70 : 34, 'attack');
  checkContract(sim);
}


function addCorpse(sim: Sim,target: Survivor,deathMethod: string) {if(sim.corpses.some(body=>body.personId===target.id))return;sim.corpses.push({id:'corpse-'+target.id,personId:target.id,name:target.name,portrait:target.portrait,gender:target.gender,x:target.x,y:target.y,room:target.room,carried:false,hidden:false,deathMethod});}
function cycleExecutionSite(sim: Sim) {const p=sim.player;if(!p.carryId)return;const methods=sim.world.props.filter(v=>v.kind==='executionSite'&&!v.broken&&v.room===p.room.id&&v.executionMethodId&&(sim.executionSiteUses[v.executionMethodId]??0)<3).map(v=>executionMethodsAtRoom(p.room.id as never).find(m=>m.id===v.executionMethodId)).filter((m):m is ExecutionMethod=>Boolean(m));if(!methods.length){sim.toast='当前房间没有可用的实体处决设施';sim.toastTimer=1.4;return;}const i=methods.findIndex(m=>m.id===sim.selectedExecutionMethodId);const method=methods[(i+1+methods.length)%methods.length];sim.selectedExecutionMethodId=method.id;sim.toast='已选择设施：'+method.name+'（走到设施旁按 E）';sim.toastTimer=1.5;}
function startQteExecution(sim: Sim) {
  const p=sim.player;if(p.carryId||p.carriedCorpseId||sim.frenzy<50||p.executeTimer>0||p.stunned>0)return;
  const target=sim.survivors.filter(s=>s.health==='downed').map(s=>({s,d:Math.hypot(s.x-p.x,s.y-p.y)})).filter(v=>v.d<82).sort((a,b)=>a.d-b.d)[0]?.s;
  if(!target)return;p.executeTimer=1.15;p.executeTarget=target.id;p.executeKind='qte';p.executeSiteId=null;p.qteSuccess=false;sim.toast='QTE：移动指针进入中央区域时按空格';sim.toastTimer=1.3;sfxAt('execute',sim,target.x,target.y,0.85);
}
function startNormalExecution(sim: Sim) {
  const p=sim.player;if(p.carryId||p.executeTimer>0||p.stunned>0)return;
  const target=sim.survivors.filter(s=>s.health==='downed').map(s=>({s,d:Math.hypot(s.x-p.x,s.y-p.y)})).filter(v=>v.d<82).sort((a,b)=>a.d-b.d)[0]?.s;
  if(!target)return;p.executeTimer=EXECUTE_TIME;p.executeTarget=target.id;p.executeKind='normal';p.executeSiteId=null;sfxAt('execute',sim,target.x,target.y,0.9);
}

function updateExecute(sim: Sim, dt: number) {
  const p = sim.player;
  if (p.executeTimer <= 0) return;
  const target = sim.survivors.find((s) => s.id === p.executeTarget);
  if (!target || target.health !== 'downed') {
    p.executeTimer = 0;
    p.executeTarget = null;
    return;
  }
  if (Math.hypot(target.x - p.x, target.y - p.y) > 96) {
    p.executeTimer = 0;
    p.executeTarget = null;
    sim.toast = '处决被打断了';
    sim.toastTimer = 1.4;
    return;
  }
  p.executeTimer -= dt;
  if (p.executeTimer <= 0) {
    const kind=p.executeKind;const method=kind==='special'?executionMethodsAtRoom(target.room.id as never).find(v=>v.id===p.executeSiteId):undefined;target.health='dead';target.state='dead';addCorpse(sim,target,kind==='special'?'地点处决 · '+(method?.name??'设施'):kind==='qte'?'QTE处决':'普通处决');if(kind==='special'&&method)sim.executionSiteUses[method.id]=(sim.executionSiteUses[method.id]??0)+1;sim.executions += 1;
    sim.kills += 1;
    sim.bpExecutions += 1;
    sim.bpKills += 1;
    sim.bloodPoints += 900;
    // 处决是最直接的「杀戮」，比普通挥刀涨得更猛。
    sim.frenzy = Math.min(100, sim.frenzy + 20);
    sfxAt('kill', sim, target.x, target.y, 1);
    sfxAt(target.gender === 'female' ? 'voiceFScream' : 'voiceMScream', sim, target.x, target.y, 1);
    sim.floats.push({ x: target.x, y: target.y - 20, text: '处决 +900', life: 2, color: '#c2453c' });
    pushFeed(sim, `${target.name} 被处决`, 'good');
    const text=resolveExecutionText({kind,killer:sim.killer.name,victimId:target.id,victimName:target.name,siteId:method?.id,siteName:method?.name,room:target.room.id as never,success:kind==='qte'?p.qteSuccess:undefined});
    sim.executionSceneSeq += 1;
    sim.executionScene = {
      seq: sim.executionSceneSeq,
      title: text.title,
      line: text.line,
      description: text.description,
      kind,
    };
    if(kind==='qte'&&p.qteSuccess){sim.bloodPoints+=300;sim.floats.push({x:target.x,y:target.y-40,text:'完美QTE +300',life:2,color:'#d9a05a'});pushFeed(sim,'QTE时机完美，额外获得 300 血点','good');}
    p.executeTarget=null;p.executeSiteId=null;p.executeKind='normal';p.qteSuccess=false;checkContract(sim);
  }
  void dt;
}

function updatePlayer(sim: Sim, input: InputState, dt: number) {
  const p = sim.player;
  p.attackCooldown = Math.max(0, p.attackCooldown - dt);
  p.swingTimer = Math.max(0, p.swingTimer - dt);
  p.stunned = Math.max(0, p.stunned - dt);
  p.speedBuff = Math.max(0, p.speedBuff - dt);
  p.visionBuff = Math.max(0, p.visionBuff - dt);
  p.revealAll = Math.max(0, p.revealAll - dt);
  p.bloodSight = Math.max(0, p.bloodSight - dt);

  p.angle = Math.atan2(input.aimY - p.y, input.aimX - p.x);
  p.crouching = input.crouch;
  p.powerHold = input.powerHeld;

  if (p.executeTimer > 0) {
    if(p.executeKind==='qte'&&input.qte){const progress=1-p.executeTimer/1.15;const marker=50+44*Math.sin(progress*Math.PI*2*1.35);p.qteSuccess=marker>=42&&marker<=58;sim.toast=p.qteSuccess?'时机完美！':'时机偏差，处决仍会完成';sim.toastTimer=1.1;p.executeTimer=Math.min(p.executeTimer,0.3);}
    p.moving=false;return;
  }
  if (p.stunned > 0) {
    p.moving = false;
    return;
  }

  let dx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  let dy = (input.down ? 1 : 0) - (input.up ? 1 : 0);
  const mag = Math.hypot(dx, dy);
  if (mag > 0) {
    dx /= mag;
    dy /= mag;
  }
  p.moving = mag > 0;

  const canSprint = input.sprint && p.stamina > 4 && !p.crouching;
  p.sprinting = canSprint && p.moving;

  let speed = sim.killer.speed;
  speed *= powerSpeedBonus(sim);
  if(p.carryId||p.carriedCorpseId)speed*=0.72;
  if (p.crouching) speed *= 0.54;
  else if (p.sprinting) speed *= 1.62;
  if (p.speedBuff > 0) speed *= 1.12;

  if (p.moving) {
    moveBody(sim.world, p, dx * speed * dt, dy * speed * dt);
    p.footstep += dt * (p.sprinting ? 3.4 : p.crouching ? 1.1 : 2.1);
    const interval = p.crouching ? 0.7 : p.sprinting ? 0.32 : 0.46;
    if (p.footstep >= interval) {
      p.footstep = 0;
      const power = p.crouching ? 6 : p.sprinting ? 80 : 30;
      emitKillerNoise(sim, power, p.sprinting ? 'sprint' : 'walk');
    }
  }

  if (p.sprinting) p.stamina = Math.max(0, p.stamina - 26 * dt);
  else p.stamina = Math.min(100, p.stamina + 17 * dt);

  const room=roomAtPoint(sim.world,p.x,p.y);
  if(room&&room.id!==p.room.id){p.room=room;if(p.carryId&&++p.carryDistanceRooms>3){
    const roll=1+Math.floor(random()*6);
    if(roll<4){const s=sim.survivors.find(v=>v.id===p.carryId);if(s){s.health='injured';s.hp=2;s.state='flee';s.alert=100;s.fear=Math.max(s.fear,70);s.stunTimer=0;s.path=[];s.pathGoal=null;s.room=room;s.x=p.x-Math.cos(p.angle)*26;s.y=p.y-Math.sin(p.angle)*26;pushFeed(sim,`${s.name} 在远距离搬运检定中挣脱了（D6=${roll}，需要 4）`,'bad');sim.floats.push({x:s.x,y:s.y-18,text:'挣脱搬运！',life:1.8,color:'#d76a5c'});}p.carryId=null;p.carryDistanceRooms=0;}else pushFeed(sim,`远距离搬运检定成功（D6=${roll}）`,'info');}}

  sim.interactHint = interactionHint(sim);

  if(input.attack&&!p.carryId)attack(sim);
  if(input.power&&!p.carryId)usePower(sim,{x:input.aimX,y:input.aimY});
  if(input.execute)startNormalExecution(sim);
  if(input.qte)startQteExecution(sim);
  if(input.cycleExecutionSite)cycleExecutionSite(sim);
  if(input.drop)interact(sim,true);
  else if(input.interact)interact(sim);
}

/** 幸存者也不能一直叠在一个人身上。 */
function separate(sim: Sim) {
  for (let i = 0; i < sim.survivors.length; i += 1) {
    const a = sim.survivors[i];
    if (a.health === 'dead' || a.hidden) continue;
    for (let j = i + 1; j < sim.survivors.length; j += 1) {
      const b = sim.survivors[j];
      if (b.health === 'dead' || b.hidden) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = a.r + b.r;
      if (d > 0.001 && d < min) {
        const push = (min - d) / 2;
        const ux = dx / d;
        const uy = dy / d;
        a.x -= ux * push;
        a.y -= uy * push;
        b.x += ux * push;
        b.y += uy * push;
      }
    }
  }
}

export function step(
  sim: Sim,
  grid: NavGrid,
  input: InputState,
  abilities: RealtimeAbility[],
  dt: number,
) {
  if (sim.status !== 'playing') {
    sim.resultShown += dt;
    return;
  }
  sim.time += dt;
  sim.detected = false;
  sim.shakeTimer = Math.max(0, sim.shakeTimer - dt);
  sim.flashTimer = Math.max(0, sim.flashTimer - dt);

  updatePlayer(sim,input,dt);
  if(sim.player.carryId&&sim.player.moving){for(const witness of sim.survivors){witness.flashlightCooldown=Math.max(0,witness.flashlightCooldown-dt);if(witness.health==='dead'||witness.health==='downed'||witness.hidden||witness.flashlightUses<=0||witness.alert<40||witness.flashlightCooldown>0||Math.hypot(witness.x-sim.player.x,witness.y-sim.player.y)>300)continue;if(random()<dt*0.95){const victim=sim.survivors.find(v=>v.id===sim.player.carryId);witness.flashlightUses--;witness.flashlightCooldown=8;if(victim){victim.x=sim.player.x-Math.cos(sim.player.angle)*28;victim.y=sim.player.y-Math.sin(sim.player.angle)*28;victim.room=sim.player.room;victim.path=[];victim.pathGoal=null;}sim.player.carryId=null;sim.player.carryDistanceRooms=0;sim.player.stunned=1.15;sim.player.attackCooldown=Math.max(sim.player.attackCooldown,1.15);sim.frenzy=Math.max(0,sim.frenzy-8);sim.flashTimer=0.38;pushFeed(sim,witness.name+' 用手电筒照晕了你，搬运被打断！','bad');sim.floats.push({x:sim.player.x,y:sim.player.y-30,text:'手电筒致盲！',life:1.5,color:'#e8e5c7'});break;}}}
  if(sim.player.carriedCorpseId){const body=sim.corpses.find(v=>v.id===sim.player.carriedCorpseId);if(body){body.x=sim.player.x-Math.cos(sim.player.angle)*26;body.y=sim.player.y-Math.sin(sim.player.angle)*26;body.room=sim.player.room;}else sim.player.carriedCorpseId=null;}
  if(sim.player.carryId){const s=sim.survivors.find(v=>v.id===sim.player.carryId);if(s&&s.health==='downed'){s.x=sim.player.x-Math.cos(sim.player.angle)*25;s.y=sim.player.y-Math.sin(sim.player.angle)*25;s.room=sim.player.room;}else{sim.player.carryId=null;sim.player.carryDistanceRooms=0;}}
  updatePowers(sim,dt);
  updateExecute(sim, dt);

  // 卡牌：按下就结算冷却
  for (let i = 0; i < abilities.length; i += 1) {
    sim.cardCooldowns[i] = Math.max(0, (sim.cardCooldowns[i] ?? 0) - dt);
    if (input.cards[i] && sim.cardCooldowns[i] <= 0) {
      abilities[i].apply(sim);
      sim.cardCooldowns[i] = abilities[i].cooldown;
      sim.toast = `${abilities[i].name}：${abilities[i].desc}`;
      sim.toastTimer = 2.4;
      sfx('pickup', 0.55);
      pushFeed(sim, `打出「${abilities[i].name}」`, 'good');
    }
  }

  for(const s of sim.survivors){if(sim.player.carryId===s.id)continue;updateSurvivor(sim,grid,s,dt);}
  separate(sim);

  // 噪音衰减
  for (const n of sim.noises) n.life -= dt;
  sim.noises = sim.noises.filter((n) => n.life > 0);

  // 血迹
  for (const s of sim.survivors) {
    if (s.health === 'injured' && Math.random() < dt * 3) {
      sim.blood.push({ x: s.x + (Math.random() - 0.5) * 12, y: s.y + (Math.random() - 0.5) * 12, life: 40, max: 40 });
      if (sim.blood.length > 260) sim.blood.shift();
    }
  }
  for (const b of sim.blood) b.life -= dt * 0.2;

  // 报警成功后进入持续响应窗口；不能因为玩家暂时离开视野，警报就立刻消失。
  sim.alarmHoldTimer = Math.max(0, sim.alarmHoldTimer - dt);
  if (!sim.detected && sim.alarmHoldTimer <= 0) sim.alarm = Math.max(0, sim.alarm - 2.6 * dt);

  // 漂浮字
  for (const f of sim.floats) {
    f.life -= dt;
    f.y -= dt * 18;
  }
  sim.floats = sim.floats.filter((f) => f.life > 0);

  // 现场动态：慢慢淡出，别一直占着屏幕
  for (const line of sim.feed) line.life -= dt;
  if (sim.feed.length && sim.feed[sim.feed.length - 1].life <= 0) {
    sim.feed = sim.feed.filter((line) => line.life > 0);
  }

  sim.toastTimer = Math.max(0, sim.toastTimer - dt);

  // 站在出口里的人会自己跑掉，这里只做全局收尾判定
  checkContract(sim);
  if (sim.status === 'playing' && sim.time > 480) {
    sim.status = 'lost';
    sim.loseReason = '天亮了';
  }
  if (
    sim.status === 'playing' &&
    sim.exitOpen &&
    sim.player.x > sim.world.gate.x &&
    sim.player.x < sim.world.gate.x + sim.world.gate.w &&
    sim.player.y > sim.world.gate.y &&
    sim.player.y < sim.world.gate.y + sim.world.gate.h
  ) {
    sim.hint = '按 E 撤离';
  }
}

export function nearestDowned(sim: Sim): Survivor | null {
  const p = sim.player;
  const list = sim.survivors
    .filter((s) => s.health === 'downed')
    .map((s) => ({ s, d: Math.hypot(s.x - p.x, s.y - p.y) }))
    .sort((a, b) => a.d - b.d);
  return list.length && list[0].d < 100 ? list[0].s : null;
}

export function pathPreview(sim: Sim, grid: NavGrid, target: { x: number; y: number }) {
  return findPath(sim.world, grid, sim.player, target, sim.player.r + 2);
}

export const clearSight = (sim: Sim, a: { x: number; y: number }, b: { x: number; y: number }) =>
  lineClear(sim.world as World, a.x, a.y, b.x, b.y, 1);
