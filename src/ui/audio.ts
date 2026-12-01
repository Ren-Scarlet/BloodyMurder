/**
 * 当前版本只引用 public/assets/audio 中的新素材，路径相对音频根目录。
 * 子目录路径由 scripts/check.mjs 递归核对，不再引用旧版英文文件名。
 * 杀手脚步只使用「杀手相关/杀手脚步声.ogg」；所有地图共用环境底噪。
 * 特殊处决提示音在处决文本真正显示时触发。
 */
const SFX_FILES = {
  click: '界面相关/大厅选择按钮.ogg',
  step: '杀手相关/杀手脚步声.ogg',
  attack: '幸存者受到攻击音效.ogg',
  kill: '幸存者被杀死音效.ogg',
  wipe: '杀手相关/擦刀音效.ogg',
  pickup: '血网升级后获得配件音效.ogg',
  crow: '地图相关/乌鸦叫声.ogg',
  start: '地图相关/游戏开始时音效（进入地图时）.ogg',
  possess: '杀手相关/迈尔斯使用恶魔附身音乐.ogg',
  survivorFound: '地图相关/地图重要信息提示音.ogg',
  huntressAxe: '杀手相关/女猎手扔飞斧音效.ogg',
  survivorImpact: '幸存者被攻击命中音效.ogg',
  wraithPower: '杀手相关/幽灵使用能力声音.ogg',
  nurseAttack: '杀手相关/护士攻击音效.ogg',
  nurseBlink: '杀手相关/护士瞬移音效.ogg',
  trapTrigger: '幸存者踩到陷阱，同时播放受到攻击音效.ogg',
  trapSet: '杀手相关/设陷者放陷阱.ogg',
  myersAttack: '杀手相关/迈尔斯攻击音效.ogg',
  win: '界面相关/游戏胜利.ogg',
  lose: '界面相关/游戏失败.ogg',
  heartbeat: '地图相关/显示气场音效，需循环4次.ogg',
  gate: '地图相关/逃生大门开启时音效.ogg',
  stage: '血网界面点击消耗血点.ogg',
  ready: '界面相关/点击准备完成时音效.ogg',
  menuButton: '界面相关/大厅选择按钮.ogg',
  killerPick: '界面相关/选择角色框.ogg',
  enterMap: '地图相关/进入地图（准备完成）时播放的，不是地图场景音乐.ogg',
  objective: '地图相关/地图重要信息提示音.ogg',
  breaker: '地图相关/破坏电闸音效.ogg',
  voiceFHurt: '女幸存者受伤叫声.ogg',
  voiceFHit: '女幸存者受伤叫声.ogg',
  voiceFScream: '女幸存者尖叫声.ogg',
  voiceFStartle: '女幸存者尖叫声.ogg',
  voiceMHurt: '男幸存者受伤叫声.ogg',
  voiceMHit: '男幸存者受伤叫声.ogg',
  voiceMScream: '男幸存者尖叫声.ogg',
  voiceMStartle: '男幸存者尖叫声.ogg',
  execute: '杀手相关/处决声音.ogg',
  spark: '地图相关/电流火花声（灯熄灭了）.ogg',
  smash: '杀手相关/破坏木板音效.ogg',
  cabinet: '地图相关/柜子互动音效1.ogg',
  phone: '地图相关/幸存者打电话报警.ogg',
  palletDrop: '幸存者放下木板挡路音效.ogg',
  palletStun: '幸存者用木板击晕屠夫音效.ogg',
  executionSite: '点击地图中执行特殊数据的音效.ogg',
  barricadeSmash: '杀手相关/破坏木板音效.ogg',
  curse7: '杀手相关/贞子处决以及诅咒7层死亡音效.ogg',
  turnWarning: '地图相关/回合倒计时第提示音.ogg',
  cabinetAfter: '地图相关/柜子互动音效2.ogg',
  bloodwebUp: '血网升级后获得配件音效.ogg',
  sadakoTv: '杀手相关/贞子传送电视机音效.ogg',
  sadakoAttack: '杀手相关/贞子攻击音效.ogg',
  sadakoReveal: '杀手相关/贞子现形.ogg',
} as const;

export type SfxName = keyof typeof SFX_FILES;

const VOLUME: Partial<Record<SfxName, number>> = {
  click: 0.22,
  step: 0.3,
  attack: 0.7,
  kill: 0.85,
  wipe: 0.5,
  pickup: 0.6,
  crow: 0.5,
  start: 0.7,
  possess: 0.8,
  survivorFound: 0.68,
  huntressAxe: 0.82,
  survivorImpact: 0.9,
  wraithPower: 0.76,
  nurseAttack: 0.82,
  nurseBlink: 0.78,
  trapTrigger: 0.88,
  trapSet: 0.72,
  myersAttack: 0.86,
  win: 0.8,
  lose: 0.8,
  heartbeat: 0.45,
  gate: 0.7,
  stage: 0.6,
  ready: 0.35,
  menuButton: 0.3,
  killerPick: 0.4,
  enterMap: 0.5,
  objective: 0.6,
  breaker: 0.65,
  turnWarning: 0.35,
  execute: 0.85,
  spark: 0.6,
  smash: 0.7,
  cabinet: 0.6,
  phone: 0.55,
  palletDrop: 0.8,
  palletStun: 0.85,
  executionSite: 0.5,
  barricadeSmash: 0.75,
};

/* ---------- 背景音乐：菜单一首、对局一首，按界面自动切换 ---------- */
export type MusicTrack = 'menu' | 'bgm' | 'nurseChase' | 'myersChase' | 'sadakoChase' | 'ghostfaceChase';
const MUSIC_FILES: Record<MusicTrack, string> = {
  menu: '界面相关/选择角色界面.mp3',
  bgm: '地图相关/环境底噪1.ogg',
  nurseChase: '杀手追逐音乐/护士追逐bgm.ogg',
  myersChase: '杀手追逐音乐/迈尔斯追逐bgm.ogg',
  sadakoChase: '杀手追逐音乐/贞子追逐bgm.ogg',
  ghostfaceChase: '杀手追逐音乐/鬼面追逐bgm.ogg',
};
const MUSIC_VOLUME: Record<MusicTrack, number> = {
  menu: 0.4, bgm: 0.22, nurseChase: 0.32, myersChase: 0.32, sadakoChase: 0.42, ghostfaceChase: 0.32,
};

const BASE =
  ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL) || './';
const src = (file: string) => `${BASE}assets/audio/${file}`;

const MUTE_KEY = 'th-audio-muted';
let muted = typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1';
let music: HTMLAudioElement | null = null;
let musicTrack: MusicTrack | null = null;
const musicMissing = new Set<MusicTrack>();
let audioUnlocked = false;
const missing = new Set<SfxName>();
let lastHeartbeatAt = 0;

/** 预加载用的静音 Audio 元素；只负责把浏览器缓存预热，不参与播放。 */
const preloadedSfx: HTMLAudioElement[] = [];
const MUSIC_ELEMENTS: Partial<Record<MusicTrack, HTMLAudioElement>> = {};
let preloadStarted = false;

function createMusicElement(track: MusicTrack): HTMLAudioElement {
  const el = new Audio(src(MUSIC_FILES[track]));
  el.loop = true;
  el.preload = 'auto';
  el.volume = MUSIC_VOLUME[track];
  el.addEventListener('ended', () => {
    // loop 在大多数浏览器中会自动处理；此处兜底防止循环边界偶发停止。
    if (music === el && musicTrack === track && !muted) {
      el.currentTime = 0;
      void el.play().catch(() => {});
    }
  });
  el.addEventListener('error', () => {
    musicMissing.add(track);
    delete MUSIC_ELEMENTS[track];
    if (music === el) {
      music = null;
      if (musicTrack === track) musicTrack = null;
    }
  }, { once: true });
  MUSIC_ELEMENTS[track] = el;
  return el;
}

/**
 * 启动时预加载所有音效与两条背景音乐。
 * 之前每次 playSfx() 都 new Audio()，第一次播放要等网络请求，于是出现
 * “玩着玩着声音突然有了”。预先 load() 一次后，后续播放直接命中缓存。
 */
export function preloadAudio(): void {
  if (preloadStarted) return;
  preloadStarted = true;
  Object.entries(SFX_FILES).forEach(([name, file]) => {
    const el = new Audio(src(file));
    el.preload = 'auto';
    el.addEventListener('error', () => missing.add(name as SfxName), { once: true });
    el.load();
    preloadedSfx.push(el);
  });
  (Object.keys(MUSIC_FILES) as MusicTrack[]).forEach((track) => {
    createMusicElement(track).load();
  });
}


/** 地图会频繁重绘；仅在幸存者与杀手同处一室时限频播放心跳。 */
export function playHeartbeat(): void {
  const now = Date.now();
  if (now - lastHeartbeatAt < 7000) return;
  lastHeartbeatAt = now;
  playSfxRepeat('heartbeat', 4, 0.42);
}

/** 幸存者被命中时同时播放物理打击声与受伤叫喊，形成明确的双层反馈。 */
export function playSurvivorHit(gender: 'female' | 'male'): void {
  playSfx('survivorImpact', 0.9);
  playSfx(gender === 'female' ? 'voiceFHurt' : 'voiceMHurt', 0.76);
}

/** 捕兽夹命中时播放被夹住者对应性别的尖叫。 */
export function playTrapScream(gender: 'female' | 'male'): void {
  playSfx(gender === 'female' ? 'voiceFScream' : 'voiceMScream', 0.9);
}

/** 幸存者首次被发现时播放对应性别的受惊声。 */
export function playSurvivorStartle(gender: 'female' | 'male'): void {
  playSfx(gender === 'female' ? 'voiceFStartle' : 'voiceMStartle', 0.86);
}

/** 幸存者死亡时播放死亡提示与对应性别的尖叫。 */
export function playSurvivorDeath(gender: 'female' | 'male'): void {
  playSfx('kill', 0.9);
  playSfx(gender === 'female' ? 'voiceFScream' : 'voiceMScream', 0.96);
}

export function isMuted(): boolean {
  return muted;
}

export function setMuted(value: boolean): void {
  muted = value;
  if (typeof localStorage !== 'undefined') localStorage.setItem(MUTE_KEY, value ? '1' : '0');
  if (value) {
    music?.pause();
  } else {
    unlockAudio();
  }
}

export function toggleMute(): boolean {
  setMuted(!muted);
  return muted;
}

/** 第一次用户交互后调用：把当前该放的音乐真正响起来 */
export function unlockAudio(): void {
  audioUnlocked = true;
  if (muted) return;
  if (music && music.paused) void music.play().catch(() => {});
}

/** 主界面放角色选择的音乐，对局里换另一首。幂等：同一轨不会重播 */
export function setMusic(track: MusicTrack | null): void {
  if (track === musicTrack) {
    unlockAudio();
    return;
  }
  // 先停止上一首，再判断新曲目是否存在；否则缺失 bgm.mp3 时会提前返回，
  // 让 menu.mp3 在主界面切入游戏后继续播放。
  musicTrack = track;
  if (music) {
    music.pause();
    music.currentTime = 0;
    music = null;
  }
  if (!track || musicMissing.has(track)) return;
  const el = MUSIC_ELEMENTS[track] ?? createMusicElement(track);
  el.volume = MUSIC_VOLUME[track];
  el.currentTime = 0;
  music = el;
  if (audioUnlocked && !muted) void el.play().catch(() => {});
}

/** 播一个音效；同名音效可以重叠（连点、连砍不会互相打断） */
export function playSfx(name: SfxName, volume?: number): void {
  if (muted || missing.has(name)) return;
  const a = new Audio(src(SFX_FILES[name]));
  a.volume = volume ?? VOLUME[name] ?? 0.65;
  a.addEventListener('error', () => missing.add(name), { once: true });
  void a.play().catch(() => {});
}

/**
 * 按默认音量乘一个倍率播放。
 * 实时模式要按「离杀手多远」衰减同一段素材，所以需要这个入口，
 * 而不是每个调用点自己猜一个绝对音量。
 */
export function playSfxAt(name: SfxName, scale = 1): void {
  const base = VOLUME[name] ?? 0.65;
  playSfx(name, Math.max(0, Math.min(1, base * scale)));
}

/** 柜子搜索的两段音效严格串行：先开柜，再在第一段结束后播放翻找声。 */
export function playCabinetSearch(): void {
  if (muted) return;
  const playPart = (name: 'cabinet' | 'cabinetAfter', after?: () => void): void => {
    if (muted) return;
    const audio = new Audio(src(SFX_FILES[name]));
    audio.volume = VOLUME[name] ?? 0.65;
    let advanced = false;
    const advance = (): void => { if (advanced) return; advanced = true; after?.(); };
    if (after) audio.addEventListener('ended', advance, { once: true });
    audio.addEventListener('error', () => { missing.add(name); advance(); }, { once: true });
    void audio.play().catch(() => advance());
  };
  playPart('cabinet', () => playPart('cabinetAfter'));
}

/** 杀手移动只播放作者指定的单一脚步录音，不轮换其他版本。 */
export function playStep(): void {
  playSfx('step', 0.3);
}

/**
 * 串行重复播放：心跳这类「一次事件里循环 3~4 次」的音效。
 * 上一播完才播下一遍，不会叠成一团；同名事件重复触发时各自独立计时。
 */
export function playSfxRepeat(name: SfxName, times: number, volume?: number): void {
  if (muted || missing.has(name)) return;
  let left = Math.max(1, times);
  const playOne = (): void => {
    if (left <= 0) return;
    const a = new Audio(src(SFX_FILES[name]));
    a.volume = volume ?? VOLUME[name] ?? 0.65;
    a.addEventListener('error', () => {
      missing.add(name);
      left = 0;
    }, { once: true });
    a.addEventListener('ended', () => {
      left -= 1;
      if (left > 0) playOne();
    }, { once: true });
    void a.play().catch(() => {});
  };
  playOne();
}
