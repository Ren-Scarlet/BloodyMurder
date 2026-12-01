import { random, randomOf } from '../game/random';
import { angleDiff, blockedAt, sightBlocked } from './world';
import { damageSurvivor, scream } from './ai';
import type { Sim, Survivor } from './types';
import { sfx, sfxAt } from './sound';

/**
 * 六名杀手的力量，在实时里重写。
 *
 * 原作的力量是回合制指令（+1 行动点 / 本回合无视相邻限制），在连续时间里
 * 没有对应物，所以这里按「这个杀手在别的游戏里怎么玩」重做动词：
 * 放夹子、穿墙闪现、扔飞斧、盯着人攒恶意、电视传送、潜行背刺。
 */

export const TRAP_RADIUS = 26;

function toast(sim: Sim, text: string) {
  sim.toast = text;
  sim.toastTimer = 2;
}

function nearestVisible(sim: Sim, maxDist: number): Survivor | null {
  const p = sim.player;
  let best: Survivor | null = null;
  let bestDist = Infinity;
  for (const s of sim.survivors) {
    if (s.health === 'dead' || s.health === 'downed' || s.hidden) continue;
    const d = Math.hypot(s.x - p.x, s.y - p.y);
    if (d > maxDist || d >= bestDist) continue;
    if (!sightBlocked(sim.world, p.x, p.y, s.x, s.y)) {
      best = s;
      bestDist = d;
    }
  }
  return best;
}

function blinkTo(sim: Sim, aim: { x: number; y: number }, maxRange: number) {
  const p = sim.player;
  const dx = aim.x - p.x;
  const dy = aim.y - p.y;
  const dist = Math.hypot(dx, dy) || 1;
  const range = Math.min(maxRange, dist);
  const ux = dx / dist;
  const uy = dy / dist;

  // 沿射线找最远的可站立点：这就是「穿过墙停在墙那边」的效果。
  let last = { x: p.x, y: p.y };
  for (let step = 12; step <= range; step += 12) {
    const x = p.x + ux * step;
    const y = p.y + uy * step;
    if (blockedAt(sim.world, x, y, p.r)) break;
    last = { x, y };
  }
  if (Math.hypot(last.x - p.x, last.y - p.y) < 20) {
    toast(sim, '前方没有可以落脚的地方');
    return false;
  }
  p.x = last.x;
  p.y = last.y;
  p.powerActive = 0.25;
  return true;
}

/** F：主力量。 */
export function usePower(sim: Sim, aim: { x: number; y: number }) {
  const p = sim.player;
  if (sim.status !== 'playing' || p.stunned > 0 || p.executeTimer > 0) return;
  if (sim.powerCooldown > 0) return;

  switch (sim.killer.powerId) {
    case 'trapper_trap': {
      if (p.powerCharges <= 0) {
        toast(sim, '没有夹子了');
        return;
      }
      p.powerCharges -= 1;
      sim.traps.push({
        id: `trap${sim.time.toFixed(2)}`,
        x: p.x,
        y: p.y,
        armed: false,
        triggeredBy: null,
      });
      sim.powerCooldown = sim.powerCooldownMax = 0.9;
      sfxAt('trapSet', sim, p.x, p.y, 0.9);
      toast(sim, `布设捕兽夹（剩 ${p.powerCharges}）`);
      break;
    }

    case 'nurse_blink': {
      if (!blinkTo(sim, aim, p.ultTimer > 0 ? 420 : 330)) {
        sim.powerCooldown = sim.powerCooldownMax = 0.25;
        return;
      }
      sim.powerCooldown = sim.powerCooldownMax = p.ultTimer > 0 ? 0.28 : 2.6;
      p.stunned = p.ultTimer > 0 ? 0.08 : 0.34;
      sfxAt('nurseBlink', sim, p.x, p.y, 0.95);
      break;
    }

    case 'huntress_axe': {
      if (p.powerCharges <= 0) {
        toast(sim, '斧头用完了，正在回收');
        return;
      }
      p.powerCharges -= 1;
      const dist = Math.hypot(aim.x - p.x, aim.y - p.y) || 1;
      const speed = 760;
      sim.hatchets.push({
        id: `axe${sim.time.toFixed(2)}:${random().toFixed(3)}`,
        x: p.x + Math.cos(p.angle) * 22,
        y: p.y + Math.sin(p.angle) * 22,
        vx: ((aim.x - p.x) / dist) * speed,
        vy: ((aim.y - p.y) / dist) * speed,
        spin: 0,
        life: 1.5,
      });
      sim.powerCooldown = sim.powerCooldownMax = p.ultTimer > 0 ? 0.12 : 1.15;
      sfxAt('huntressAxe', sim, p.x, p.y, 0.95);
      break;
    }

    case 'myers_stalk': {
      // 按住才累积：这里按住时由 updatePowers 处理，按下不做瞬间动作。
      break;
    }

    case 'sadako_teleport': {
      const rooms = sim.world.rooms.filter(
        (room) => Math.hypot(room.cx - p.x, room.cy - p.y) > 330,
      );
      const target = rooms.length ? randomOf(rooms) : randomOf(sim.world.rooms);
      p.x = target.cx;
      p.y = target.cy;
      p.powerActive = 0.5;
      sim.powerCooldown = sim.powerCooldownMax = 7.5;
      sfx('sadakoTv', 0.95);
      for (const s of sim.survivors) {
        if (s.health === 'dead' || s.health === 'downed') continue;
        if (Math.hypot(s.x - p.x, s.y - p.y) < 420) {
          s.alert = Math.min(100, s.alert + 25);
          s.dialogue = '……信号怎么断了？';
          s.dialogueTimer = 2;
        }
      }
      toast(sim, '你从屏幕里走了出来');
      break;
    }

    case 'ghost_stalk': {
      p.stealth = !p.stealth;
      p.undetectable = p.stealth;
      sim.powerCooldown = sim.powerCooldownMax = 0.4;
      sfx('wraithPower', 0.85);
      toast(sim, p.stealth ? '夜幕：你已经不在他们的视野里' : '你从阴影里走了出来');
      break;
    }
  }
}

/** Q：大招。 */
export function useUlt(sim: Sim) {
  const p = sim.player;
  if (sim.status !== 'playing' || sim.ultCooldown > 0 || p.stunned > 0) return;

  switch (sim.killer.powerId) {
    case 'trapper_trap': {
      sim.traps = [];
      p.powerCharges = 2;
      sim.ultCooldown = sim.ultCooldownMax = 22;
      sfx('trapSet', 0.8);
      toast(sim, '夹子全部收回');
      break;
    }
    case 'nurse_blink': {
      p.ultTimer = 5;
      sim.ultCooldown = sim.ultCooldownMax = 26;
      sfx('nurseBlink', 0.9);
      toast(sim, '三重喘息：5 秒内瞬移无冷却');
      break;
    }
    case 'huntress_axe': {
      p.powerCharges = 8;
      p.ultTimer = 8;
      sim.ultCooldown = sim.ultCooldownMax = 28;
      sfx('huntressAxe', 1);
      toast(sim, '斧雨：8 秒内投掷无冷却');
      break;
    }
    case 'myers_stalk': {
      if (p.stalkMeter < 100) {
        toast(sim, '恶意不足，先盯住他们');
        return;
      }
      p.ultTimer = 12;
      p.stalkMeter = 0;
      sim.ultCooldown = sim.ultCooldownMax = 40;
      sfx('possess', 0.9);
      toast(sim, '恶魔附身：下一刀直接击倒');
      break;
    }
    case 'sadako_teleport': {
      for (const s of sim.survivors) {
        if (s.health === 'dead' || s.health === 'downed' || s.hidden) continue;
        s.fear = Math.min(100, s.fear + 45);
        s.alert = 100;
        s.flashTimer = 6;
        scream(sim, s, '不要看那盘带子……');
      }
      sim.alarm = Math.min(100, sim.alarm + 12);
      sim.ultCooldown = sim.ultCooldownMax = 30;
      sfx('curse7', 0.9);
      toast(sim, '咒怨扩散：所有人暴露 6 秒');
      break;
    }
    case 'ghost_stalk': {
      const target = nearestVisible(sim, 300);
      if (!target) {
        toast(sim, '没有可以标记的人');
        return;
      }
      target.marked = true;
      target.flashTimer = 20;
      target.fear = Math.min(100, target.fear + 30);
      target.dialogue = '……你在看什么？';
      target.dialogueTimer = 2.5;
      sim.ultCooldown = sim.ultCooldownMax = 24;
      sfxAt('survivorFound', sim, target.x, target.y, 0.9);
      toast(sim, `${target.name} 被标记：一刀即倒`);
      break;
    }
  }
}

/** 每帧的力量状态：夹子、飞斧、尾随、潜行、冷却。 */
export function updatePowers(sim: Sim, dt: number) {
  const p = sim.player;
  sim.powerCooldown = Math.max(0, sim.powerCooldown - dt);
  sim.ultCooldown = Math.max(0, sim.ultCooldown - dt);
  p.ultTimer = Math.max(0, p.ultTimer - dt);
  p.powerActive = Math.max(0, p.powerActive - dt);
  // 鬼面潜行：站着不动更隐蔽，移动声音更小
  if (sim.killer.powerId === 'ghost_stalk') {
    p.undetectable = p.stealth;
  } else if (p.undetectable && p.ultTimer <= 0) {
    p.undetectable = false;
  }

  /* ------------------------------ 捕兽夹 ------------------------------ */
  for (const trap of sim.traps) {
    if (!trap.armed) {
      trap.armed = true;
      continue;
    }
    for (const s of sim.survivors) {
      if (s.health === 'dead' || s.health === 'downed' || s.hidden) continue;
      if (Math.hypot(s.x - trap.x, s.y - trap.y) > TRAP_RADIUS) continue;
      trap.triggeredBy = s.id;
      s.stunTimer = 2.6;
      s.slowTimer = 3.2;
      damageSurvivor(sim, s, 2);
      scream(sim, s, '我的腿！');
      sim.floats.push({ x: s.x, y: s.y - 18, text: '踩中夹子', life: 1.6, color: '#d9805a' });
      sfxAt('trapTrigger', sim, trap.x, trap.y, 1);
      sim.traps = sim.traps.filter((t) => t.id !== trap.id);
      p.powerCharges = Math.min(3, p.powerCharges + 1);
      break;
    }
  }

  /* ------------------------------ 飞斧 ------------------------------ */
  for (const axe of sim.hatchets) {
    axe.spin += dt * 18;
    axe.life -= dt;
    const steps = 3;
    for (let i = 0; i < steps; i += 1) {
      const nx = axe.x + (axe.vx * dt) / steps;
      const ny = axe.y + (axe.vy * dt) / steps;
      if (blockedAt(sim.world, nx, ny, 6, 'sight')) {
        axe.life = 0;
        break;
      }
      axe.x = nx;
      axe.y = ny;
      let hit = false;
      for (const s of sim.survivors) {
        if (s.health === 'dead' || s.health === 'downed' || s.hidden) continue;
        if (Math.hypot(s.x - axe.x, s.y - axe.y) < s.r + 12) {
          damageSurvivor(sim, s, 1);
          s.slowTimer = Math.max(s.slowTimer, 2.4);
          sim.floats.push({ x: s.x, y: s.y - 16, text: '斧头命中', life: 1.2, color: '#d9a05a' });
          axe.life = 0;
          hit = true;
          break;
        }
      }
      if (hit) break;
    }
  }
  sim.hatchets = sim.hatchets.filter((a) => a.life > 0);

  if (sim.killer.powerId === 'huntress_axe' && p.powerCharges <= 0 && p.ultTimer <= 0) {
    p.hideTimer += dt;
    if (p.hideTimer > 6) {
      p.powerCharges = 4;
      p.hideTimer = 0;
      toast(sim, '回收了飞斧');
    }
  }

  /* ------------------------------ 迈尔斯尾随 ------------------------------ */
  if (sim.killer.powerId === 'myers_stalk') {
    const target = nearestVisible(sim, 540);
    if (p.powerHold && target && p.ultTimer <= 0) {
      const facing = Math.abs(angleDiff(Math.atan2(target.y - p.y, target.x - p.x), p.angle)) < 0.7;
      if (facing) {
        p.stalkMeter = Math.min(100, p.stalkMeter + 22 * dt);
        target.fear = Math.min(100, target.fear + 10 * dt);
      }
    }
    if (p.stalkMeter >= 100 && sim.ultCooldown <= 0) {
      toast(sim, '恶意已满 · 可以恶魔附身');
      sim.toastTimer = 0.4;
    }
  }

  /* ------------------------------ 鬼面 ------------------------------ */
  // 鬼面不用「按住盯人」：F 是潜行开关，按住 F 会来回切状态，很别扭。
  // 标记交给 Q（见 useUlt），潜行状态下走过去一刀即倒。
  p.holdTimer = Math.max(0, p.holdTimer - dt * 2);
}

/** 迈尔斯的移速加成来自恶意值。 */
export function powerSpeedBonus(sim: Sim): number {
  const p = sim.player;
  if (sim.killer.powerId !== 'myers_stalk') return 1;
  if (p.ultTimer > 0) return 1.14;
  if (p.stalkMeter >= 66) return 1.1;
  if (p.stalkMeter >= 33) return 1.05;
  return 1;
}

/** 力量是否处于「按住持续」型，用于 UI 提示。 */
export const isHoldPower = (sim: Sim) => sim.killer.powerId === 'myers_stalk';
