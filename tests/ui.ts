/**
 * 界面层回归：屏幕/面板状态机与动作注册表，不依赖浏览器。
 *
 * 这两块是「界面统一管理」的地基：
 *   - viewState 保证面板互斥、屏幕迁移会清理浮层；
 *   - ActionRegistry 保证动作不会重复注册、scope 语义稳定。
 * 运行：npm run check（与规则回归一起跑）
 */
import { ActionRegistry } from '../src/ui/actions';
import {
  closePanel,
  inGame,
  openPanel,
  setGuideOpen,
  showGame,
  showMenu,
  showResult,
  ui,
} from '../src/ui/viewState';
import { session } from '../src/ui/session';
import { timingHit } from '../src/ui/qte';
import { uiIcon } from '../src/game/assetMap';
import { createGame } from '../src/game/engine';
import { KILLER_MAP } from '../src/game/killers';
import { renderGame } from '../src/ui/render/game';

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fail += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

/* ---------------- UI 素材映射 ---------------- */

check('死亡标记使用用户上传的死亡图标1', uiIcon('death') === 'assets/ui/死亡图标1.webp');
check('受伤状态使用受伤状态专用图标', uiIcon('statusInjured') === 'assets/ui/受伤状态.webp');
check('无法侦测状态使用对应图标', uiIcon('statusUndetectable') === 'assets/ui/无法侦测.webp');


/* ---------------- 现场动态与重要事件 ---------------- */

const eventState = createGame(['hex_noed'], undefined, '迈克尔·迈尔斯');
eventState.log = [
  `[第 ${eventState.turn} 回合] 【图腾被拆】阁楼的图腾已被幸存者拆毁，地图上不再显示。剩余 1 座。`,
  `[第 ${eventState.turn} 回合] 克洛黛特 治疗完成，伤势已完全恢复（4/4）。`,
];
const eventMarkup = renderGame(eventState, KILLER_MAP[eventState.killer]);
check('现场动态：幸存者拆除图腾会进入醒目的重要事件栏',
  eventMarkup.includes('重要事件') && eventMarkup.includes('图腾已被幸存者拆毁') && eventMarkup.includes('map-event critical'));
check('现场动态：幸存者治疗完成会进入重要事件栏',
  eventMarkup.includes('治疗完成') && eventMarkup.includes('map-event critical'));
check('现场动态：面板使用可点击的原生收起/展开控件',
  eventMarkup.includes('<details class="map-event-feed" open') &&
    eventMarkup.includes('<summary class="map-event-feed-title">') &&
    eventMarkup.includes('map-event-feed-toggle'));

eventState.hexNoedActive = true;
eventState.alarm = 100;
eventState.totems = ['attic'];
const noedMarkup = renderGame(eventState, KILLER_MAP[eventState.killer]);
check('难逃一死 HUD：生效条件满足时显示明确的已生效状态',
  noedMarkup.includes('难逃一死 · 已生效'));

/* ---------------- 屏幕与面板 ---------------- */

showMenu();
check('初始：大厅，无面板，无浮层', ui().screen === 'menu' && ui().panel === null && ui().guide === false);

openPanel('deck');
check('打开牌组面板', ui().panel === 'deck');

openPanel('shop');
check('打开商店会顶掉牌组（面板互斥）', ui().panel === 'shop');

closePanel();
check('关闭面板回到大厅', ui().panel === null && ui().screen === 'menu');

setGuideOpen(true);
openPanel('admin');
check('打开面板不会顺手关掉引导浮层', ui().panel === 'admin' && ui().guide === true);
setGuideOpen(false);

showGame();
check('进入对局：清空面板与浮层', ui().screen === 'game' && ui().panel === null && ui().guide === false);
check('inGame()：对局且无面板', inGame() === true);

openPanel('deck');
check('对局中开面板后 inGame() 为假', inGame() === false);
closePanel();
check('关面板后 inGame() 恢复', inGame() === true);

showResult();
check('切结算不会丢掉对局屏幕', ui().screen === 'result');

showMenu();
check('回大厅：面板与浮层都清空', ui().screen === 'menu' && ui().panel === null && ui().guide === false);

/* ---------------- 动作注册表 ---------------- */

const registry = new ActionRegistry();
registry.register('测试用', {
  plain: () => {},
  inGame: { scope: 'game', run: () => {} },
});
check('注册后能取到处理器', typeof registry.get('plain')?.run === 'function');
check('scope 缺省视为 any', (registry.get('plain')?.scope ?? 'any') === 'any');
check('显式 scope 被保留', registry.get('inGame')?.scope === 'game');
check('未注册的动作返回 undefined', registry.get('not-registered') === undefined);

let duplicateThrew = false;
try {
  registry.register('重复注册', { plain: () => {} });
} catch {
  duplicateThrew = true;
}
check('同名动作重复注册会立刻抛错', duplicateThrew);

/* ---------------- 大厅会话草稿 ---------------- */

session.editorDeck = ['a', 'b'];
session.editorDeck.push('c');
check('牌组草稿支持就地追加', session.editorDeck.join(',') === 'a,b,c');

session.pendingRun = 'free';
check('出发模式可读写', session.pendingRun === 'free');
session.pendingRun = null;

check('QTE：timing 模式只在目标区内判定成功',
  timingHit(0.5, 0.4, 0.6) && timingHit(0.4, 0.4, 0.6) && !timingHit(0.61, 0.4, 0.6));

console.log(`\n界面状态 ${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exitCode = 1;
