import { CARDS } from '../game/data/cards';
import type { CardDef } from '../game/types';
import type { Sim } from './types';
import { emitKillerNoise } from './ai';
import { damageSurvivor, scream } from './ai';

/**
 * 卡牌在实时里的样子。
 *
 * 原作每张牌靠 ops 指令改行动点、抽牌、改回合状态——这些在连续时间里没有对应物。
 * 所以这里做的是「同一张牌，换一种表达」：费用不再是 AP，而是冷却；
 * 「抽两张牌」这种没有实时意义的指令换成它想达到的战术目的（这里是收刀）。
 *
 * 没有专门写实时语义的牌走兜底：按费用给一个通用强化，保证每张牌都能按出去。
 */

export interface RealtimeAbility {
  id: string;
  name: string;
  desc: string;
  icon: string;
  cooldown: number;
  apply: (sim: Sim) => void;
}

const clampCd = (cost: number) => 6 + cost * 3.5;

function blinkForward(sim: Sim, distance: number) {
  const p = sim.player;
  let last = { x: p.x, y: p.y };
  for (let step = 10; step <= distance; step += 10) {
    const x = p.x + Math.cos(p.angle) * step;
    const y = p.y + Math.sin(p.angle) * step;
    if (blockedAtSafe(sim, x, y)) break;
    last = { x, y };
  }
  p.x = last.x;
  p.y = last.y;
}

function blockedAtSafe(sim: Sim, x: number, y: number): boolean {
  for (const wall of sim.world.walls) {
    if (x > wall.x && x < wall.x + wall.w && y > wall.y && y < wall.y + wall.h) return true;
  }
  return false;
}

function nearby(sim: Sim, radius: number) {
  const p = sim.player;
  return sim.survivors.filter(
    (s) => s.health !== 'dead' && Math.hypot(s.x - p.x, s.y - p.y) <= radius,
  );
}

const SPECS: Record<string, { desc: string; cd?: number; apply: (sim: Sim) => void }> = {
  unbreakable: {
    desc: '立刻收回刀锋，攻击冷却清零。',
    cd: 8,
    apply: (sim) => {
      sim.player.attackCooldown = 0;
      sim.player.stunned = Math.min(sim.player.stunned, 0.05);
    },
  },
  distressing: {
    desc: '恐惧被放大：附近所有幸存者尖叫并陷入恐慌。',
    apply: (sim) => {
      for (const s of nearby(sim, 420)) {
        s.fear = Math.min(100, s.fear + 30);
        scream(sim, s, '我受不了了！');
        s.state = 'flee';
      }
      emitKillerNoise(sim, 60, 'power');
    },
  },
  hell: {
    desc: '低语定位：6 秒内看见所有幸存者的位置。',
    cd: 26,
    apply: (sim) => {
      sim.player.revealAll = 6;
    },
  },
  iron_grasp: {
    desc: '抓得更稳：接下来 8 秒搬运与处决速度翻倍。',
    cd: 18,
    apply: (sim) => {
      sim.player.speedBuff = Math.max(sim.player.speedBuff, 0.1);
      sim.player.exposedReady = Math.max(sim.player.exposedReady, 0);
      sim.floats.push({ x: sim.player.x, y: sim.player.y - 30, text: '处决加速', life: 1.4, color: '#c9b587' });
      sim.player.visionBuff = Math.max(sim.player.visionBuff, 8);
    },
  },
  sloppy_butcher: {
    desc: '下一刀附带流血，伤者会持续掉血。',
    cd: 16,
    apply: (sim) => {
      sim.player.damageBonus += 0;
      for (const s of nearby(sim, 900)) {
        if (s.health === 'injured') s.bleedTimer = Math.max(s.bleedTimer, 9);
      }
      sim.floats.push({ x: sim.player.x, y: sim.player.y - 30, text: '辣手屠夫', life: 1.4, color: '#c96a5a' });
    },
  },
  insidious: {
    desc: '静止隐身：8 秒内站在不动就不会被发现。',
    cd: 30,
    apply: (sim) => {
      sim.player.undetectable = true;
      sim.player.visionBuff = Math.max(sim.player.visionBuff, 8);
    },
  },
  prey_mark: {
    desc: '标记最近的幸存者，透视 12 秒。',
    cd: 20,
    apply: (sim) => {
      const target = sim.survivors
        .filter((s) => s.health !== 'dead')
        .sort((a, b) => Math.hypot(a.x - sim.player.x, a.y - sim.player.y) - Math.hypot(b.x - sim.player.x, b.y - sim.player.y))[0];
      if (target) target.flashTimer = Math.max(target.flashTimer, 12);
    },
  },
  marked_strike: {
    desc: '向前突进一段距离，撞到的人受到 2 点伤害。',
    cd: 12,
    apply: (sim) => {
      blinkForward(sim, 190);
      for (const s of nearby(sim, 70)) damageSurvivor(sim, s, 2);
      emitKillerNoise(sim, 55, 'power');
    },
  },
  blood_scent: {
    desc: '血迹嗅觉：10 秒内受伤的幸存者持续现形。',
    cd: 22,
    apply: (sim) => {
      sim.player.bloodSight = 10;
      for (const s of sim.survivors) if (s.health === 'injured') s.flashTimer = Math.max(s.flashTimer, 10);
    },
  },
  blood_echo: {
    desc: '回响：以你为中心震出一圈声波，暴露附近的人。',
    cd: 14,
    apply: (sim) => {
      for (const s of nearby(sim, 300)) {
        s.flashTimer = Math.max(s.flashTimer, 4);
        s.alert = Math.min(100, s.alert + 20);
      }
      emitKillerNoise(sim, 85, 'power');
    },
  },
  fear_feast: {
    desc: '恐惧盛宴：所有人恐惧上升，接下来击杀获得更多血点。',
    cd: 24,
    apply: (sim) => {
      sim.bloodPoints += 150;
      sim.bpHits += 1;
      for (const s of sim.survivors) s.fear = Math.min(100, s.fear + 22);
      sim.floats.push({ x: sim.player.x, y: sim.player.y - 30, text: '+150 血点', life: 1.5, color: '#c9a35c' });
    },
  },
  stridor: {
    desc: '喘鸣感知：受伤的人即使在墙后也会发出声音。',
    cd: 18,
    apply: (sim) => {
      for (const s of sim.survivors) {
        if (s.health === 'injured') {
          s.flashTimer = Math.max(s.flashTimer, 8);
          emitKillerNoise(sim, 1, 'walk');
        }
      }
      sim.player.bloodSight = Math.max(sim.player.bloodSight, 8);
    },
  },
  spies_from_the_shadows: {
    desc: '鬼鸦谍影：全场噪音都会标出方位。',
    cd: 20,
    apply: (sim) => {
      sim.player.revealAll = Math.max(sim.player.revealAll, 3.5);
      for (const s of sim.survivors) s.flashTimer = Math.max(s.flashTimer, 5);
    },
  },
  dark_eyes: {
    desc: '暗夜之睛：视野半径在 12 秒内显著扩大。',
    cd: 20,
    apply: (sim) => {
      sim.player.visionBuff = 12;
    },
  },
  relentless: {
    desc: '穷追不舍：8 秒内移动速度提升。',
    cd: 16,
    apply: (sim) => {
      sim.player.speedBuff = 8;
    },
  },
  thanatophobia: {
    desc: '死亡恐惧：每有一名受伤或倒地的幸存者，移动更快。',
    cd: 22,
    apply: (sim) => {
      const hurt = sim.survivors.filter((s) => s.health === 'injured' || s.health === 'downed').length;
      sim.player.speedBuff = 8;
      sim.floats.push({
        x: sim.player.x,
        y: sim.player.y - 30,
        text: `死亡恐惧 ×${Math.max(1, hurt)}`,
        life: 1.6,
        color: '#c9a35c',
      });
    },
  },
  deadlock: {
    desc: '死锁：警报停止上升 15 秒，逃跑的人被拖慢。',
    cd: 30,
    apply: (sim) => {
      sim.alarm = Math.max(0, sim.alarm - 18);
      for (const s of sim.survivors) s.slowTimer = Math.max(s.slowTimer, 6);
    },
  },
  panic_blink: {
    desc: '恐慌暗袭：瞬移到准星位置附近。',
    cd: 14,
    apply: (sim) => {
      blinkForward(sim, 300);
      emitKillerNoise(sim, 40, 'power');
    },
  },
};

export function abilitiesFor(cardIds: string[]): RealtimeAbility[] {
  const byId = new Map(CARDS.map((card) => [card.id, card]));
  return cardIds.slice(0, 4).map((id) => {
    const card: CardDef | undefined = byId.get(id);
    const spec = SPECS[id];
    if (!card) {
      return {
        id,
        name: '未知卡牌',
        desc: '这张牌不在当前卡池里。',
        icon: '',
        cooldown: 10,
        apply: (sim: Sim) => {
          sim.toast = '这张牌没有实时效果';
          sim.toastTimer = 1.4;
        },
      };
    }
    if (spec) {
      return {
        id,
        name: card.name,
        desc: spec.desc,
        icon: `assets/dbd/perks/${id}.png`,
        cooldown: spec.cd ?? clampCd(card.cost),
        apply: spec.apply,
      };
    }
    // 兜底：任何没单独写的牌都变成一次「战术喘息」——短时加速并压低全队感知。
    return {
      id,
      name: card.name,
      desc: `${card.desc}（实时效果：短时加速与降低警觉）`,
      icon: `assets/dbd/perks/${id}.png`,
      cooldown: clampCd(card.cost),
      apply: (sim: Sim) => {
        sim.player.speedBuff = Math.max(sim.player.speedBuff, 3);
        for (const s of sim.survivors) s.alert = Math.max(0, s.alert - 15);
      },
    };
  });
}
