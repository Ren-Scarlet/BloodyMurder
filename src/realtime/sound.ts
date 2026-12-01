import { playSfx, playSfxAt, setMusic, type MusicTrack, type SfxName } from '../ui/audio';
import type { Sim } from './types';

/**
 * 实时模式的音效层。
 *
 * 素材就是原作 public/assets/audio 里那一套（中文文件名，`src/ui/audio.ts` 里已映射）。
 * 实时版要补的是**位置感**：同样一声尖叫，隔两堵墙和贴脸听到的必须是两回事。
 * 所以这里所有世界内事件都走 `sfxAt`，按到杀手的距离衰减音量。
 *
 * 这个模块可以在没有 DOM 的环境里被 import（类型检查 / 冒烟脚本），
 * 所有播放都被 HAS_AUDIO 挡住。
 */
const HAS_AUDIO = typeof window !== 'undefined' && typeof Audio !== 'undefined';

/** 超过这个距离就听不见了。 */
const EARSHOT = 1500;

export function sfx(name: SfxName, scale = 1): void {
  if (!HAS_AUDIO) return;
  playSfxAt(name, scale);
}

/** 世界坐标里的一声响：越远越轻。 */
export function sfxAt(name: SfxName, sim: Sim, x: number, y: number, scale = 1): void {
  if (!HAS_AUDIO) return;
  const d = Math.hypot(x - sim.player.x, y - sim.player.y);
  const fall = 1 - d / EARSHOT;
  if (fall <= 0) return;
  // 底噪不压到 0：远处的一声门响也应该有一点点存在感
  playSfxAt(name, scale * (0.12 + 0.88 * fall));
}

const CHASE_TRACK: Record<string, MusicTrack> = {
  护士: 'nurseChase',
  迈克尔·迈尔斯: 'myersChase',
  贞子: 'sadakoChase',
  鬼面: 'ghostfaceChase',
};

export interface SoundDirector {
  music: MusicTrack | null;
  stepTimer: number;
  heartTimer: number;
  chase: boolean;
  detected: boolean;
  exitOpen: boolean;
  alarmStage: number;
}

export function createSoundDirector(): SoundDirector {
  return {
    music: null,
    stepTimer: 0,
    heartTimer: 0,
    chase: false,
    detected: false,
    exitOpen: false,
    alarmStage: 0,
  };
}

export function playMenuMusic(): void {
  if (!HAS_AUDIO) return;
  setMusic('menu');
}

export function stopMusic(): void {
  if (!HAS_AUDIO) return;
  setMusic(null);
}

export function startHuntMusic(sim: Sim, d: SoundDirector): void {
  if (!HAS_AUDIO) return;
  d.music = 'bgm';
  d.chase = false;
  setMusic('bgm');
  void sim;
}

/**
 * 每帧的声音导演：脚步、心跳、追击音乐、状态切换的一次性提示音。
 * 世界内的事件（挥刀、中刀、夹子、门）由发生地直接调用，不在这里轮询。
 */
export function updateSound(sim: Sim, d: SoundDirector, dt: number): void {
  if (!HAS_AUDIO) return;
  const p = sim.player;
  const running = sim.status === 'playing';

  /* 杀手脚步：节奏跟着姿态走，蹲下几乎没有声 */
  if (running && p.moving && p.stunned <= 0 && p.executeTimer <= 0) {
    d.stepTimer -= dt;
    if (d.stepTimer <= 0) {
      d.stepTimer = p.crouching ? 0.78 : p.sprinting ? 0.3 : 0.44;
      playSfxAt('step', p.crouching ? 0.3 : p.sprinting ? 0.9 : 0.62);
    }
  } else {
    d.stepTimer = Math.min(d.stepTimer, 0.06);
  }

  /* 心跳：有人进入恐惧半径才响，越近越密 */
  let nearest = Infinity;
  for (const s of sim.survivors) {
    if (s.health === 'dead' || s.hidden) continue;
    nearest = Math.min(nearest, Math.hypot(s.x - p.x, s.y - p.y));
  }
  const terror = Math.max(220, sim.killer.terror);
  if (running && nearest < terror) {
    d.heartTimer -= dt;
    if (d.heartTimer <= 0) {
      d.heartTimer = 0.62 + (nearest / terror) * 1.1;
      playSfxAt('heartbeat', 0.55 + (1 - nearest / terror) * 0.45);
    }
  } else {
    d.heartTimer = 0;
  }

  /* 追击音乐：被发现 / 有人在逃，换成该杀手的追逐曲 */
  const chase = sim.detected || sim.alarm >= 45 || nearest < terror * 0.8;
  if (chase !== d.chase) {
    d.chase = chase;
    setMusic(chase ? CHASE_TRACK[sim.killer.name] ?? 'bgm' : 'bgm');
    if (chase) playSfxAt('survivorFound', 0.8);
  }

  /* 状态切换的一次性提示 */
  if (sim.detected && !d.detected) playSfxAt('objective', 0.5);
  d.detected = sim.detected;

  if (sim.exitOpen && !d.exitOpen) playSfxAt('gate', 0.9);
  d.exitOpen = sim.exitOpen;

  const stage = sim.alarm >= 90 ? 2 : sim.alarm >= 60 ? 1 : 0;
  if (stage > d.alarmStage) playSfxAt('turnWarning', 0.7);
  d.alarmStage = stage;
}
