import './realtime.css';
import { buildLayout } from '../game/rooms';
import { HUNTING_GROUNDS, applyHuntingGround } from '../game/maps';
import { loadSave, writeSave } from '../game/save';
import { isMuted, playSfx, toggleMute, unlockAudio } from '../ui/audio';
import { killerConfigs, createSim } from './entities';
import { cardImage, uiIcon } from '../game/assetMap';
import { artSrc, preloadArt } from './art';
import { buildWorld, sightBlocked, type World } from './world';
import { buildNav, type NavGrid } from './nav';
import { Renderer } from './render';
import { emptyInput, step, type InputState } from './sim';
import { abilitiesFor, type RealtimeAbility } from './abilities';
import type { KillerConfig, Sim } from './types';
import {
  createSoundDirector,
  playMenuMusic,
  startHuntMusic,
  stopMusic,
  updateSound,
  type SoundDirector,
} from './sound';

/**
 * 实时猎杀模式入口。
 *
 * 大厅 → 选杀手 / 选地图 / 配四张牌 → 进入猎场。
 * 操作是参考实现那一套：WASD 走、鼠标转向、Shift 冲刺、Ctrl 蹲、左键挥刀、
 * F 力量、Q 大招、E 互动、1–4 出牌。
 */

type Screen = 'menu' | 'play' | 'result';

interface AppState {
  screen: Screen;
  killer: KillerConfig;
  groundIndex: number;
  deck: string[];
  sim: Sim | null;
  world: World | null;
  grid: NavGrid | null;
  abilities: RealtimeAbility[];
  input: InputState;
  renderer: Renderer;
  sound: SoundDirector;
  lastTime: number;
  credits: number;
  wins: number;
  paused: boolean;
}

const KILLERS = killerConfigs();

const app = document.getElementById('rt-app');
if (!app) throw new Error('缺少 #rt-app 容器');

app.innerHTML = `
  <canvas id="rt-canvas"></canvas>

  <div id="hud" class="rt-hud" hidden>
    <div class="rt-topline">
      <div class="rt-brand">
        <span class="rt-brand-sigil">†</span>
        <div><strong>暗 夜 杀 机</strong><small>NIGHT HUNT · THE HUNT BEGINS</small></div>
      </div>
      <div class="rt-topbar">
        <div class="rt-hud-killer">
          <i class="rt-hud-face" id="hud-killer-face"></i>
          <div class="rt-hud-killer-copy">
            <b id="hud-killer">杀手</b>
            <span id="hud-killer-title">称号</span>
            <em id="hud-contract">契约</em>
          </div>
        </div>
        <div class="rt-hud-center">
          <div class="rt-threat">
            <span id="hud-detect">未被发现</span>
            <b><i id="hud-alarm">0</i><small>/100 警报</small></b>
          </div>
          <div class="rt-alarmbar"><i id="hud-alarm-bar"></i></div>
          <div class="rt-objective"><span id="hud-progress">0 / 0</span><span id="hud-clock">00:00</span><em id="hud-stance">正常</em></div>
        </div>
        <button class="rt-mute" id="hud-mute" title="开关音效与背景音乐">音效 开</button>
      </div>
    </div>

    <div class="rt-objective-summary" data-hud-action="toggle-task-drawer" role="button" tabindex="0" aria-label="展开任务详情">
      <i class="rt-objective-dot"></i>
      <div><b id="hud-summary-task">本局契约</b><span><strong id="hud-summary-alive">6</strong> 名幸存者仍在猎场 · <span id="hud-summary-progress">0 / 0</span></span></div>
      <span class="rt-summary-open">任务详情⌄</span>
    </div>

    <nav class="rt-right-tools" aria-label="猎场情报面板">
      <button type="button" data-hud-action="toggle-task-drawer" aria-controls="task-drawer"><span>☷</span><em>任务</em></button>
      <button type="button" data-hud-action="toggle-map-event-feed" aria-controls="hud-event-panel"><span>◷</span><em>现场动态</em></button>
      <button type="button" data-hud-action="toggle-survivor-roster" aria-controls="hud-roster-panel"><span>♟</span><em>幸存者列表</em></button>
      <button type="button" data-hud-action="toggle-person-dossier" aria-controls="hud-dossier-panel"><span>▤</span><em>人物详情</em></button>
    </nav>

    <aside class="rt-hunt-sidebar" id="hud-intel-drawer" hidden aria-label="猎场情报抽屉">
      <section class="rt-intel-panel rt-task-drawer" id="task-drawer" hidden aria-label="任务详情">
        <header><b>当前任务 / OBJECTIVE</b><button type="button" data-hud-action="close-intel-drawer" aria-label="关闭">×</button></header>
        <strong id="hud-task-name">任务目标</strong>
        <p id="hud-task-desc">完成契约目标，阻止幸存者逃离</p>
        <div class="rt-task-track"><i id="hud-task-fill"></i></div>
        <div class="rt-task-stats"><span id="hud-task-progress">0 / 0</span><span id="hud-task-kills">击杀 0 · 处决 0</span></div>
        <div class="rt-task-alarm"><span>警报</span><b id="hud-task-alarm">0 / 100</b><span id="hud-task-clock">00:00</span></div>
      </section>
      <section class="rt-intel-panel rt-event-panel" id="hud-event-panel" hidden>
        <header><b>现场动态 · 即时情报</b><button type="button" data-hud-action="close-intel-drawer" aria-label="关闭">×</button></header>
        <div class="rt-feed" id="hud-feed"><div class="rt-feed-line">等待猎场动静……</div></div>
      </section>
      <section class="rt-intel-panel rt-roster-panel" id="hud-roster-panel" hidden>
        <header><b>幸存者列表</b><span><i id="hud-alive-count">6</i> 人仍在猎场</span><button type="button" data-hud-action="close-intel-drawer" aria-label="关闭">×</button></header>
        <div class="rt-roster-list" id="hud-alive"></div>
      </section>
      <section class="rt-intel-panel rt-dossier-panel" id="hud-dossier-panel" hidden>
        <div id="hud-survivor-detail">
          <header><b>人物详情</b><span>选择幸存者查看</span><button type="button" data-hud-action="close-intel-drawer" aria-label="关闭">×</button></header>
          <div class="rt-detail-empty">点击幸存者档案，查看当前状态</div>
        </div>
      </section>
    </aside>

    <div class="rt-bottom">
      <div class="rt-skills"><div class="rt-slots" id="hud-slots"></div></div>

      <div class="rt-keys">WASD移动 · 鼠标转向 · 左键挥刀 · 右键普通处决 · Space QTE · Q切换地点设施 · E互动/搬运 · G放下 · F力量 · 1–4出牌</div>
    </div>

    <div class="rt-interact" id="hud-interact" hidden></div>
    <div class="rt-toast" id="hud-toast"></div>
    <div class="rt-channel" id="hud-channel" hidden><i></i><div class="rt-qte-track" id="hud-qte-track" hidden><b></b><em id="hud-qte-marker"></em></div><span>处决中</span></div>
    <div class="rt-crosshair" id="hud-crosshair"></div>
    <div class="rt-execution-caption" id="hud-execution-caption" hidden>
      <b id="exec-title"></b>
      <span id="exec-line"></span>
      <p id="exec-desc"></p>
    </div>
    <div class="rt-global-hint" id="hud-global-hint" hidden>
      <em>全局俯瞰 · Tab 返回</em>
    </div>

    <div class="rt-killer-panel" id="killer-panel">
      <div class="rt-kp-portrait">
        <i class="rt-kp-face" id="kp-face"></i>
        <b id="kp-name">杀手</b>
        <div class="rt-kp-addons" id="kp-addons">
          <span class="rt-kp-addon empty" title="空配件槽">＋</span>
          <span class="rt-kp-addon empty" title="空配件槽">＋</span>
        </div>
      </div>
      <div class="rt-kp-abilities">
        <div class="rt-kp-grid">
          <div class="rt-kp-power" id="kp-power">
            <i class="rt-kp-icon" id="kp-power-icon"></i>
            <b>F</b>
            <em id="kp-power-name">力量</em>
          </div>
        </div>
      </div>
      <div class="rt-kp-resources">
        <div class="rt-kp-frenzy">
          <div class="rt-kp-res-line"><i class="rt-kp-res-icon" id="kp-frenzy-icon"></i><span>杀戮值：</span><b id="kp-frenzy-val">0/100</b></div>
          <div class="rt-kp-frenzy-track"><i id="kp-frenzy-fill"></i></div>
        </div>
        <div class="rt-kp-ap">
          <i class="rt-kp-res-icon" id="kp-ap-icon"></i>
          <span>体力：</span><b id="kp-ap-val">100</b>
        </div>
      </div>
    </div>
    <div class="rt-pause-screen" id="pause-screen" hidden>
      <div class="rt-pause-card">
        <div class="rt-pause-kicker">PAUSED · 暂停</div>
        <h2>猎杀暂歇</h2>
        <p>猎场时间已停止。准备好后继续你的狩猎。</p>
        <button id="resume-btn" class="rt-primary">继续游戏</button>
        <button id="pause-menu-btn" class="rt-ghost">返回主界面</button>
        <small>按 ESC 也可以继续游戏</small>
      </div>
    </div>
  </div>

  <div id="menu" class="rt-overlay">
    <div class="rt-menu">
      <header>
        <h1>暗夜杀机 <span>· 实时猎杀</span></h1>
        <p>你只有一圈视野。听声音，跟着血走，在他们跑出去之前结束这一切。</p>
      </header>

      <section>
        <h2>选择杀手</h2>
        <div class="rt-killer-grid" id="killer-grid"></div>
      </section>

      <section>
        <h2>选择猎场</h2>
        <div class="rt-map-grid" id="map-grid"></div>
      </section>

      <section>
        <h2>携带卡牌 <small>卡牌在实时里是冷却技能，按 1–4 使用</small></h2>
        <div class="rt-deck" id="deck-grid"></div>
      </section>

      <footer>
        <div class="rt-blood">血点 <b id="menu-credits">0</b></div>
        <button id="start-btn" class="rt-primary">进入猎场</button>
      </footer>
    </div>
  </div>

  <div id="result" class="rt-overlay rt-result" hidden>
    <div class="rt-menu rt-narrow">
      <h1 id="result-title">任务完成</h1>
      <p id="result-text"></p>
      <ul id="result-stats"></ul>
      <footer>
        <button id="again-btn" class="rt-primary">再来一局</button>
        <button id="menu-btn" class="rt-ghost">返回大厅</button>
      </footer>
    </div>
  </div>
`;

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`缺少元素 #${id}`);
  return el as T;
};

const canvas = $<HTMLCanvasElement>('rt-canvas');
const save = loadSave();

const state: AppState = {
  screen: 'menu',
  killer: KILLERS[0],
  groundIndex: 0,
  deck: (save.deck ?? []).slice(0, 8),
  sim: null,
  world: null,
  grid: null,
  abilities: [],
  input: emptyInput(),
  renderer: new Renderer(canvas),
  sound: createSoundDirector(),
  lastTime: performance.now(),
  credits: save.credits ?? 0,
  wins: save.wins ?? 0,
  paused: false,
};

let selectedSurvivorId: string | null = null;

// 调试钩子：仅用于本地冒烟测试读状态，不参与游戏逻辑。
(window as unknown as { __rt: AppState }).__rt = state;

/* ------------------------------- 大厅渲染 ------------------------------- */

function renderMenu() {
  $('menu-credits').textContent = String(Math.round(state.credits));

  // 菜单也要用真美术：杀手立绘、猎场缩略图、卡牌图标。
  // 只有文字的卡片和游戏里的实景完全是两个世界，进来第一眼就不像同一个游戏。
  const killerGrid = $('killer-grid');
  killerGrid.innerHTML = KILLERS.map(
    (k, i) => `
    <button class="rt-card rt-killer ${k.name === state.killer.name ? 'is-on' : ''}" data-killer="${i}">
      <i class="rt-killer-art" style="background-image:url('${artSrc(k.portrait)}')"></i>
      <span class="rt-killer-body">
        <b>${k.name}</b>
        <span>${k.title}</span>
        <em>${k.powerName}</em>
      </span>
    </button>`,
  ).join('');

  const mapGrid = $('map-grid');
  mapGrid.innerHTML = HUNTING_GROUNDS.map(
    (g, i) => `
    <button class="rt-card rt-map ${i === state.groundIndex ? 'is-on' : ''}" data-map="${i}">
      <i class="rt-map-art" style="background-image:url('${artSrc(`assets/maps/${g.file}`)}')"></i>
      <span class="rt-map-body">
        <b>${g.name}</b>
        <span>${g.ruleName}</span>
      </span>
    </button>`,
  ).join('');

  const pool = [...new Set(state.deck)];
  const deckGrid = $('deck-grid');
  deckGrid.innerHTML = pool
    .slice(0, 12)
    .map(
      (id) => {
        const icon = cardImage(id);
        return `<button class="rt-chip ${state.deck.indexOf(id) < 4 ? 'is-on' : ''}" data-card="${id}">
        ${icon ? `<img src="${artSrc(icon)}" alt="" onerror="this.remove()">` : ''}${cardName(id)}
      </button>`;
      },
    )
    .join('');
}

function cardName(id: string): string {
  const map: Record<string, string> = {};
  for (const ability of abilitiesFor([id])) map[id] = ability.name;
  return map[id] ?? id;
}

app.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const killerBtn = target.closest<HTMLElement>('[data-killer]');
  if (killerBtn) {
    state.killer = KILLERS[Number(killerBtn.dataset.killer)];
    playSfx('killerPick');
    renderMenu();
    return;
  }
  const mapBtn = target.closest<HTMLElement>('[data-map]');
  if (mapBtn) {
    state.groundIndex = Number(mapBtn.dataset.map);
    playSfx('click');
    renderMenu();
    return;
  }
  const cardBtn = target.closest<HTMLElement>('[data-card]');
  if (cardBtn) {
    const id = cardBtn.dataset.card!;
    const at = state.deck.indexOf(id);
    if (at >= 0 && at < 4) state.deck.splice(at, 1);
    else if (at >= 0) {
      state.deck.splice(at, 1);
      state.deck.unshift(id);
    } else {
      state.deck.unshift(id);
    }
    playSfx('click');
    renderMenu();
  }
});

/* ------------------------------- 开局 ------------------------------- */

function startGame() {
  const ground = HUNTING_GROUNDS[state.groundIndex];
  buildLayout(ground.layoutStyle, ground.id);
  // 套用猎场主题：房间名、环境描述都换成这张地图专属的（旧版地图规则）。
  applyHuntingGround(ground.id);
  const world = buildWorld();
  const grid = buildNav(world);
  const sim = createSim(world, state.killer);
  const deck = (state.deck.length ? state.deck : ['unbreakable', 'hell', 'relentless', 'dark_eyes']).slice(0, 4);

  // 立绘 + 可互动物品素材先预热：不然进对局的头半秒全是占位圆，像没加载完
  preloadArt([
    sim.killer.portrait,
    ...sim.survivors.map((s) => s.portrait),
    uiIcon('totem'),
    uiIcon('itemBox'),
    uiIcon('generator'),
  ]);

  state.world = world;
  state.grid = grid;
  state.sim = sim;
  state.abilities = abilitiesFor(deck);
  state.input = emptyInput();
  state.screen = 'play';

  $('menu').hidden = true;
  $('result').hidden = true;
  $('hud').hidden = false;
  state.renderer.resetMemory();
  state.renderer.snapCamera(sim);

  $('hud-contract').textContent = sim.contract.label;
  $('hud-killer').textContent = sim.killer.name;
  // 有些杀手的称号本来就叫「捕兽夹 / 夜幕」，和力量名一模一样，别拼两遍
  $('hud-killer-title').textContent = sim.killer.title === sim.killer.powerName
    ? `${sim.killer.title} · ${sim.killer.school === 'supernatural' ? '超自然系' : '实体系'}`
    : `${sim.killer.title} · ${sim.killer.powerName}`;
  const face = $('hud-killer-face');
  face.style.backgroundImage = `url('${artSrc(sim.killer.portrait)}')`;
  // 左下角杀手能力面板：旧版 killer-ability-panel 的信息层级——
  // 立绘 + 名字 + 配件槽 / 力量·大招图标 / 杀戮值进度条 + 体力。
  $('kp-name').textContent = sim.killer.name;
  $('kp-power-name').textContent = sim.killer.powerName;
  $('kp-face').style.backgroundImage = `url('${artSrc(sim.killer.portrait)}')`;
  // 旧版开放杀手每人只有一个主动能力图标；实时版仍由 F 触发。
  const powerIcon = artSrc(sim.killer.icon);
  $('kp-power-icon').style.backgroundImage = `url('${powerIcon}')`;
  // 杀戮值 / 体力资源图标：复用旧版 UI 素材。
  $('kp-frenzy-icon').style.backgroundImage = `url('${artSrc(uiIcon('statusKill'))}')`;
  $('kp-ap-icon').style.backgroundImage = `url('${artSrc(uiIcon('trail'))}')`;
  $('hud-slots').innerHTML = state.abilities
    .map(
      (a, i) => `<div class="rt-slot" data-slot="${i}" title="${a.name}：${a.desc}">
        <b>${i + 1}</b><span>${a.name}</span><i class="rt-cd"></i>
      </div>`,
    )
    .join('');
  selectedSurvivorId = sim.survivors.find((s) => s.health !== 'dead')?.id ?? sim.survivors[0]?.id ?? null;
  $('hud-alive').innerHTML = '';
  updateIntelHud(sim);
  $('hud-feed').innerHTML = '';
  $('hud-mute').textContent = isMuted() ? '音效 关' : '音效 开';

  unlockAudio();
  state.sound = createSoundDirector();
  startHuntMusic(sim, state.sound);
  playSfx('enterMap');
}

function endGame(won: boolean) {
  const sim = state.sim;
  if (!sim) return;
  $('result').hidden = false;
  $('result-title').textContent = won ? '猎杀完成' : '任务失败';
  $('result-text').textContent = won
    ? '你走出那扇门时，屋子里已经安静了。'
    : sim.loseReason || '太多人跑掉了，剩下的夜晚不再属于你。';
  // 先把血点写进存档，再渲染结算——否则「血浆总量」显示的是上一局的数字。
  const next = loadSave();
  next.credits = Math.round((next.credits ?? 0) + sim.bloodPoints);
  if (won) next.wins = (next.wins ?? 0) + 1;
  writeSave(next);
  state.credits = next.credits;

  $('result-stats').innerHTML = `
    <li>血点 <b>+${Math.round(sim.bloodPoints)}</b></li>
    <li>击杀 <b>${sim.kills}</b> · 处决 <b>${sim.executions}</b></li>
    <li>逃离 <b>${sim.escaped}</b> · 用时 <b>${Math.round(sim.time)}s</b></li>
    <li>血浆总量 <b>${Math.round(state.credits)}</b></li>
  `;
  state.screen = 'result';
  state.paused = true;
  stopMusic();
  playSfx(won ? 'win' : 'lose');
}

$<HTMLButtonElement>('start-btn').addEventListener('click', startGame);
$<HTMLButtonElement>('again-btn').addEventListener('click', () => {
  $('result').hidden = true;
  state.paused = false;
  startGame();
});
$<HTMLButtonElement>('menu-btn').addEventListener('click', returnToMainMenu);

function setPaused(paused: boolean) {
  if (state.screen !== 'play') return;
  state.paused = paused;
  $('pause-screen').hidden = !paused;
  keys.clear();
  pressed.clear();
  attackPressed = false;
}

function returnToMainMenu() {
  $('pause-screen').hidden = true;
  $('result').hidden = true;
  $('hud').hidden = true;
  $('menu').hidden = false;
  state.screen = 'menu';
  state.paused = false;
  state.sim = null;
  state.world = null;
  state.grid = null;
  keys.clear();
  pressed.clear();
  attackPressed = false;
  stopMusic();
  playMenuMusic();
  renderMenu();
}

$('resume-btn').addEventListener('click', () => setPaused(false));
$('pause-menu-btn').addEventListener('click', returnToMainMenu);

$('hud-alive').addEventListener('click', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-sid]');
  if (!target) return;
  selectedSurvivorId = target.dataset.sid ?? null;
  if (state.sim) updateIntelHud(state.sim);
});

function openIntelPanel(panelId: string | null) {
  const drawer = $('hud-intel-drawer');
  const panelIds = ['task-drawer', 'hud-event-panel', 'hud-roster-panel', 'hud-dossier-panel'];
  const currentOpen = panelIds.find((id) => !$(id).hidden) ?? null;
  const next = panelId === 'close' ? null : panelId === currentOpen ? null : panelId;
  for (const id of panelIds) $(id).hidden = id !== next;
  drawer.hidden = next === null;
  document.querySelectorAll<HTMLElement>('.rt-right-tools [data-hud-action]').forEach((button) => {
    button.classList.toggle('active', button.dataset.hudAction === ({
      'task-drawer': 'toggle-task-drawer',
      'hud-event-panel': 'toggle-map-event-feed',
      'hud-roster-panel': 'toggle-survivor-roster',
      'hud-dossier-panel': 'toggle-person-dossier',
    } as Record<string, string>)[next ?? '']);
  });
}

$('hud').addEventListener('click', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>('[data-hud-action]');
  if (!target) return;
  const action = target.dataset.hudAction;
  const actionToPanel: Record<string, string> = {
    'toggle-task-drawer': 'task-drawer',
    'toggle-map-event-feed': 'hud-event-panel',
    'toggle-survivor-roster': 'hud-roster-panel',
    'toggle-person-dossier': 'hud-dossier-panel',
  };
  if (action && actionToPanel[action]) {
    openIntelPanel(actionToPanel[action]);
  } else if (action === 'close-intel-drawer') {
    openIntelPanel('close');
  }
});
$('hud').addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement;
  if ((event.key === 'Enter' || event.key === ' ') && target.dataset.hudAction === 'toggle-task-drawer') {
    event.preventDefault();
    openIntelPanel('task-drawer');
  }
});

$<HTMLButtonElement>('hud-mute').addEventListener('click', () => {
  const muted = toggleMute();
  $('hud-mute').textContent = muted ? '音效 关' : '音效 开';
  if (!muted) playSfx('click');
});

// 浏览器要求先有一次用户交互才允许播放声音；第一次点哪儿都算。
window.addEventListener('pointerdown', () => unlockAudio(), { once: true });

/* ------------------------------- 输入 ------------------------------- */

const keys = new Set<string>();
const pressed = new Set<string>();
let mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
let attackPressed = false;
let executePressed = false;

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (key === 'escape' && state.screen === 'play') {
    event.preventDefault();
    setPaused(!state.paused);
    return;
  }
  if (state.paused) return;
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) event.preventDefault();
  if (state.screen === 'play' && ['w', 'a', 's', 'd'].includes(key)) event.preventDefault();
  if (!keys.has(key)) pressed.add(key);
  keys.add(key);
  if (key === 'r' && state.screen === 'play') {
    state.paused = false;
    $('result').hidden = true;
    startGame();
  }
  if (key === 'tab' && state.screen === 'play') {
    event.preventDefault();
    toggleGlobalView();
  }
});

window.addEventListener('keyup', (event) => {
  keys.delete(event.key.toLowerCase());
});

window.addEventListener('blur', () => {
  keys.clear();
  pressed.clear();
});

canvas.addEventListener('mousemove', (event) => {
  mouse = { x: event.clientX, y: event.clientY };
  const cross = document.getElementById('hud-crosshair');
  if (cross) cross.style.transform = `translate(${mouse.x}px, ${mouse.y}px)`;
});

canvas.addEventListener('mousedown', (event) => {
  if (event.button === 0) attackPressed = true;
  if (event.button === 2) executePressed = true;
  mouse = { x: event.clientX, y: event.clientY };
});
canvas.addEventListener('contextmenu', (event) => event.preventDefault());

function readInput(): InputState {
  const input = state.input;
  const aim = state.renderer.toWorld(mouse.x, mouse.y);
  input.up = keys.has('w') || keys.has('arrowup');
  input.down = keys.has('s') || keys.has('arrowdown');
  input.left = keys.has('a') || keys.has('arrowleft');
  input.right = keys.has('d') || keys.has('arrowright');
  input.sprint = keys.has('shift');
  input.crouch = keys.has('control');
  input.aimX = aim.x;
  input.aimY = aim.y;
  input.attack = attackPressed;
  input.power = pressed.has('f');
  input.powerHeld = keys.has('f');
  input.interact = pressed.has('e');
  input.execute = executePressed;
  input.cycleExecutionSite = pressed.has('q');
  input.drop = pressed.has('g');
  input.qte = pressed.has(' ');
  executePressed = false;
  input.cards = [
    pressed.has('1'),
    pressed.has('2'),
    pressed.has('3'),
    pressed.has('4'),
  ];
  attackPressed = false;
  pressed.clear();
  return input;
}

/* ------------------------------- 主循环 ------------------------------- */

function escapeRt(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch] ?? ch);
}

function survivorHealthLabel(health: Sim['survivors'][number]['health']): string {
  return health === 'healthy' ? '健康' : health === 'injured' ? '受伤' : health === 'downed' ? '倒地' : '死亡';
}

function survivorStateLabel(stateName: Sim['survivors'][number]['state']): string {
  const labels: Record<Sim['survivors'][number]['state'], string> = {
    idle: '待命', patrol: '巡逻', investigate: '调查动静', search: '搜索',
    chase: '追逐中', flee: '逃跑中', hide: '躲藏中', call: '正在报警',
    armed: '持有武器', loot: '搜寻补给', escape: '正在逃离',
    rescue: '救援中', downed: '倒地', dead: '死亡',
  };
  return labels[stateName] ?? '行动中';
}

function updateIntelHud(sim: Sim) {
  const progress = Math.min(sim.contract.progress, sim.contract.target);
  $('hud-task-name').textContent = sim.contract.label;
  $('hud-summary-task').textContent = sim.contract.label;
  $('hud-summary-progress').textContent = `${progress} / ${sim.contract.target}`;
  $('hud-task-desc').textContent = sim.contract.clue;
  $('hud-task-progress').textContent = `${progress} / ${sim.contract.target}`;
  $('hud-task-fill').style.width = `${Math.round(progress / Math.max(1, sim.contract.target) * 100)}%`;
  $('hud-task-clock').textContent = `${String(Math.floor(sim.time / 60)).padStart(2, '0')}:${String(Math.floor(sim.time % 60)).padStart(2, '0')}`;
  $('hud-task-kills').textContent = `击杀 ${sim.kills} · 处决 ${sim.executions}`;
  $('hud-task-alarm').textContent = `${Math.round(sim.alarm)} / 100`;

  const rosterOpen = !$('hud-roster-panel').hidden;
  const dossierOpen = !$('hud-dossier-panel').hidden;
  if (!rosterOpen && !dossierOpen) return;

  if (dossierOpen && !sim.survivors.some((s) => s.id === selectedSurvivorId)) {
    selectedSurvivorId = sim.survivors.find((s) => s.health !== 'dead')?.id ?? sim.survivors[0]?.id ?? null;
  }

  const isKnown = (survivor: Sim['survivors'][number]) => {
    const distance = Math.hypot(survivor.x - sim.player.x, survivor.y - sim.player.y);
    return !survivor.hidden && distance <= 390 && !sightBlocked(sim.world, sim.player.x, sim.player.y, survivor.x, survivor.y);
  };
  if (rosterOpen) {
    const list = $('hud-alive');
    list.innerHTML = sim.survivors.map((s) => {
      const selected = s.id === selectedSurvivorId;
      const known = isKnown(s);
      const stateClass = known ? (s.health === 'dead' ? 'is-dead' : s.health === 'downed' ? 'is-down' : s.health === 'injured' ? 'is-hurt' : '') : '';
      const tags = [s.marked ? '指定目标' : ''].filter(Boolean).join(' · ');
      return `<button type="button" class="rt-survivor-row ${stateClass} ${selected ? 'is-selected' : ''}" data-sid="${escapeRt(s.id)}" aria-pressed="${selected}">
        <img src="${escapeRt(s.portrait)}" alt="" onerror="this.style.display='none'">
        <span class="rt-survivor-copy"><b>${escapeRt(s.name)}</b><small>${known ? survivorHealthLabel(s.health) + ' · ' + survivorStateLabel(s.state) : (s.marked ? '目标行踪未确认' : '位置未知')}</small>${tags ? `<em>${escapeRt(tags)}</em>` : ''}</span>
        <i class="rt-survivor-health">${known ? (s.health === 'dead' ? '✕' : s.health === 'downed' ? '倒地' : s.health === 'injured' ? '受伤' : '存活') : '未知'}</i>
      </button>`;
    }).join('');
  }
  if (!dossierOpen) return;

  const selected = sim.survivors.find((s) => s.id === selectedSurvivorId);
  const detail = $('hud-survivor-detail');
  if (!selected) {
    detail.innerHTML = '<header><b>幸存者信息</b><span>暂无目标</span></header><div class="rt-detail-empty">当前没有可查看的幸存者</div>';
    return;
  }
  const selectedKnown = isKnown(selected);
  const flags = [
    selected.marked ? '契约指定目标' : '',
    selected.highValue ? '高价值目标' : '',
    selected.bloodSacrifice ? '血祭目标' : '',
    selected.armed ? '持有武器' : '',
    selected.flashlightUses > 0 ? '手电筒 ×' + selected.flashlightUses : '',
    selected.hidden ? '藏匿中' : '',
  ].filter(Boolean);
  detail.innerHTML = `
    <header><b>幸存者信息</b><span>${selectedKnown ? escapeRt(selected.room.name) : '位置未知'}</span></header>
    <div class="rt-detail-person">
      <img src="${escapeRt(selected.portrait)}" alt="">
      <div><strong>${escapeRt(selected.name)}</strong><small>${selectedKnown ? survivorHealthLabel(selected.health) + ' · ' + survivorStateLabel(selected.state) : '尚未目击，无法确认状态'}</small></div>
    </div>
    ${selectedKnown ? `<div class="rt-detail-vitals"><span>生命 <b>${Math.max(0, Math.round(selected.hp))}</b></span><span>警戒 <b>${Math.round(selected.alert)}%</b></span><span>恐惧 <b>${Math.round(selected.fear)}%</b></span></div>
    <div class="rt-detail-bars">
      <div><span>警戒值</span><i><b style="width:${Math.max(0, Math.min(100, selected.alert))}%"></b></i></div>
      <div><span>恐惧值</span><i><b class="fear" style="width:${Math.max(0, Math.min(100, selected.fear))}%"></b></i></div>
    </div>` : '<div class="rt-detail-empty">目标位置尚未确认。观察日常路线、调查线索，或利用杀手专属能力寻找目标。</div>'}
    <div class="rt-detail-flags">${flags.length ? flags.map((flag) => `<span>${escapeRt(flag)}</span>`).join('') : '<span>暂无特殊状态</span>'}</div>
  `;
}

function updateHud(sim: Sim) {
  $('hud-progress').textContent = `契约 ${Math.min(sim.contract.progress, sim.contract.target)} / ${sim.contract.target}`;
  const alarmBar = $('hud-alarm-bar');
  alarmBar.style.width = `${Math.round(sim.alarm)}%`;
  alarmBar.style.background = sim.alarm > 60 ? '#c2453c' : '#b08a52';
  $('hud-alarm').textContent = String(Math.round(sim.alarm));

  $('hud-detect').textContent = sim.detected ? '有人看见你了' : '未被发现';
  $('hud-detect').style.color = sim.detected ? '#e0755c' : '#cfd6cd';
  $('hud-stance').textContent = sim.player.executeTimer > 0
    ? '处决中'
    : sim.player.crouching
      ? '蹲伏'
      : sim.player.sprinting
        ? '冲刺'
        : sim.player.stealth
          ? '潜行'
          : sim.player.moving
            ? '行走'
            : '静止';
  // 旧 HUD 的体力条、血点/击杀/逃离独立计数器已随界面重做移除。
  // 当前资源统一显示在右下角杀手面板，不能再访问旧 DOM 节点。
  // 左下角杀手面板：杀戮值进度条 + 体力（对应旧版 杀戮值/行动点 资源行）。
  const frenzy = Math.round(sim.frenzy);
  $('kp-frenzy-val').textContent = `${frenzy}/100`;
  $('kp-frenzy-fill').style.width = `${frenzy}%`;
  $('killer-panel').classList.toggle('is-frenzy', frenzy >= 50);
  $('kp-ap-val').textContent = String(Math.round(sim.player.stamina));
  const alive = sim.survivors.filter((s) => s.health !== 'dead').length;
  $('hud-alive-count').textContent = String(alive);
  $('hud-summary-alive').textContent = String(alive);
  updateIntelHud(sim);

  const kpPower = $('kp-power');
  const powerUnavailable = sim.powerCooldown > 0 || ((sim.killer.powerId === 'trapper_trap' || sim.killer.powerId === 'huntress_axe') && sim.player.powerCharges <= 0);
  kpPower.classList.toggle('is-cool', powerUnavailable);
  kpPower.title = sim.killer.powerId === 'myers_stalk'
    ? (sim.player.stalkMeter >= 100 ? '恶意已满 · 再次按 F 发动恶魔附身' : `恶意值 ${Math.round(sim.player.stalkMeter)}%`)
    : sim.powerCooldown > 0 ? `冷却中 ${sim.powerCooldown.toFixed(1)} 秒` : sim.killer.powerHint;

  const mins = Math.floor(sim.time / 60);
  const secs = Math.floor(sim.time % 60);
  $('hud-clock').textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

  const slots = document.querySelectorAll<HTMLElement>('.rt-slot');
  slots.forEach((slot, i) => {
    const cd = sim.cardCooldowns[i] ?? 0;
    const fill = slot.querySelector<HTMLElement>('.rt-cd');
    if (fill) fill.style.height = `${Math.min(100, (cd / Math.max(1, state.abilities[i].cooldown)) * 100)}%`;
    slot.classList.toggle('is-ready', cd <= 0);
  });

  document.querySelectorAll<HTMLElement>('.rt-face').forEach((face) => {
    const s = sim.survivors.find((item) => item.id === face.dataset.sid);
    if (!s) return;
    face.classList.toggle('is-dead', s.health === 'dead');
    face.classList.toggle('is-down', s.health === 'downed');
    face.classList.toggle('is-hurt', s.health === 'injured');
    face.classList.toggle('is-mad', s.state === 'flee' && s.health !== 'dead');
    const near = Math.hypot(s.x - sim.player.x, s.y - sim.player.y) < 520 && s.health !== 'dead';
    face.classList.toggle('is-near', near);
  });

  const hint = $('hud-interact');
  if (sim.interactHint) {
    hint.hidden = false;
    hint.textContent = sim.interactHint;
  } else if (sim.exitOpen) {
    hint.hidden = false;
    hint.textContent = '出口已经打开 · 去大门撤离';
  } else {
    hint.hidden = true;
  }

  if (!$('hud-event-panel').hidden) {
    const feed = $('hud-feed');
    feed.innerHTML = sim.feed.length
      ? sim.feed
          .map((line) => `<div class="rt-feed-line ${line.kind}" style="opacity:${Math.min(1, line.life / 2.5)}">${line.text}</div>`)
          .join('')
      : '<div class="rt-feed-line">猎场暂时平静，尚未发现新的异常。</div><div class="rt-feed-line">现场动态会在幸存者行动、发现目标、报警、破坏设施和追逐时更新。</div>';
  }

  const toast = $('hud-toast');
  if (sim.toastTimer > 0) {
    toast.textContent = sim.toast;
    toast.style.opacity = '1';
  } else {
    toast.style.opacity = '0';
  }

  const channel = $('hud-channel');
  if (sim.player.executeTimer > 0) {
    channel.hidden = false;
    const label=channel.querySelector('span');
    const isQte = sim.player.executeKind === 'qte';
    if(label)label.textContent=isQte?'左右移动指针，进入中央亮区时按空格':sim.player.executeKind==='special'?'地点处决中':'普通处决中';
    const total=isQte?1.15:2.3;
    const bar = channel.querySelector(':scope > i') as HTMLElement | null;
    const track = $('hud-qte-track');
    track.hidden = !isQte;
    if (bar) bar.style.width = isQte ? '0%' : `${Math.round((1 - sim.player.executeTimer / total) * 100)}%`;
    if (isQte) {
      const progress = 1 - sim.player.executeTimer / 1.15;
      const marker = 50 + 44 * Math.sin(progress * Math.PI * 2 * 1.35);
      $('hud-qte-marker').style.left = `${marker}%`;
    }
  } else {
    channel.hidden = true;
  }

  // 处决字幕：新的处决演出写入后，显示标题 + 台词 + 描述，几秒后淡出。
  const caption = $('hud-execution-caption');
  if (sim.executionScene && sim.executionScene.seq !== lastShownExecSeq) {
    lastShownExecSeq = sim.executionScene.seq;
    $('exec-title').textContent = sim.executionScene.title;
    $('exec-line').textContent = sim.executionScene.line;
    $('exec-line').hidden = !sim.executionScene.line;
    $('exec-desc').textContent = sim.executionScene.description;
    caption.hidden = false;
    caption.classList.remove('show');
    void caption.offsetWidth;
    caption.classList.add('show');
    if (execCaptionTimer) window.clearTimeout(execCaptionTimer);
    execCaptionTimer = window.setTimeout(() => {
      caption.classList.remove('show');
      caption.hidden = true;
    }, 4600);
  }
}

/* ---------------------------- 全局地图 ---------------------------- */

let lastShownExecSeq = -1;
let execCaptionTimer = 0;

/**
 * 全局俯瞰：旧版点「全局」按钮就是整张地图缩到能看见全貌，
 * 直接看到 scene 那张完整俯视图（庭院、马路、建筑、家具、地板纹理），
 * 套一层「探索记忆」战争迷雾。这里把同样的做法搬进实时版——
 * 相机缩到 fit，未探索的房间压黑，其余照常渲染。
 */
function toggleGlobalView() {
  state.renderer.globalView = !state.renderer.globalView;
  const hint = $('hud-global-hint');
  if (hint) {
    hint.hidden = !state.renderer.globalView;
  }
}

let hudRefreshTimer = 0;

function frame(now: number) {
  const dt = Math.min((now - state.lastTime) / 1000, 0.05);
  state.lastTime = now;

  if (state.screen === 'play' && state.sim && state.grid && !state.paused) {
    // 电闸被砸开后电子锁失效，寻路网格要跟着重算
    if (state.sim.navDirty) {
      state.grid = buildNav(state.sim.world);
      state.sim.navDirty = false;
    }
    const input = readInput();
    // 全局俯瞰时暂停游戏推进：旧版点「全局」就是停下来看地图，
    // 人不会一边看地图一边被幸存者跑掉。
    if (!state.renderer.globalView) {
      step(state.sim, state.grid, input, state.abilities, dt);
      updateSound(state.sim, state.sound, dt);
    }
    state.renderer.follow(state.sim, dt);
    state.renderer.draw(state.sim);

    // HUD 不需要跟随 60 FPS 重建 DOM；界面每秒刷新 5 次即可，
    // 角色移动与 Canvas 场景仍保持原来的逐帧更新。
    hudRefreshTimer += dt;
    if (hudRefreshTimer >= 0.2) {
      hudRefreshTimer %= 0.2;
      updateHud(state.sim);
    }

    if (state.sim.status !== 'playing' && state.sim.resultShown > 0.6) {
      endGame(state.sim.status === 'won');
    }
  }

  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  state.renderer.resize();
});

state.renderer.resize();
renderMenu();
playMenuMusic();
requestAnimationFrame(frame);
