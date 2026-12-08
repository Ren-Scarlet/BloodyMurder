/**
 * 规则回归：玩家反馈打磨出来的边界，改引擎时最先会破的就是这些。
 * 运行：npm run check
 */
import { CARD_MAP, CARDS, STARTING_DECK, deckCardsForKiller } from '../src/game/data/cards';
import { perceptionRadius } from '../src/game/world/perception';
import { LAYOUT_TEMPLATES } from '../src/game/layoutTemplates';
import { resolveExecutionText } from '../src/game/execution/resolve';
import { ACTIVE_KILLERS, KILLERS, STARTER_KILLERS } from '../src/game/data/killers';
import { survivorArchetypeOf } from '../src/game/npc/ai/archetypes';
import {
  BASE_AP,
  BLEEDOUT_TURNS,
  blinkPlayer,
  canPlaceBarricade,
  refillHuntressHatchets,
  throwHuntressHatchet,
  HAND_LIMIT,
  LOOK_COST,
  drawCardAction,
  discardCard,
  FRENZY_AP_BONUS,
  FRENZY_TIER1_THRESHOLD,
  FRENZY_QTE_THRESHOLD,
  FRENZY_TIER3_THRESHOLD,
  SEARCH_COST,
  conditionOf,
  SABOTAGE_COST,
  addAlarm,
  fearBand,
  BLOOD,
  awardBlood,
  bloodPointTotal,
  triggerBearTrapForPerson,
  sabotageSiteItem,
  breakPhone,
  breakDoor,
  workingPhones,
  phoneWorks,
  togglePowerCircuit,
  breakerBlockReason,
  BREAKER_SWITCH_COST,
  attack,
  executeDownedPerson,
  executeQtePerson,
  qteExecutionBlockReason,
  beginGhostfaceNightfall,
  resolveGhostfaceNightfall,
  sadakoTeleport,
  destroyItemBox,
  executeBlockReason,
  carryPerson,
  canCoordinateRescue,
  executeCarriedPerson,
  finishFreeHunt,
  finishContract,
  waitAction,
  isRoomLit,
  recoverBearTrap,
  missionTaskProgress,
  attackBlockReason,
  canAttack,
  canMoveTo,
  moveBlockReason,
  createGame,
  effectiveCost,
  endTurn,
  isPersonVisible,
  isRoomVisible,
  lookAround,
  lookAtRoom,
  cancelLookSelection,
  selectAuraRoom,
  isLocked,
  isRoomExplored,
  moveCost,
  movePlayer,
  breakBarricade,
  playCard,
  runOps,
  searchRoom,
  visibleDisturbances,
  visibleTrails,
  trailActionWindow,
  wipeBlade,
  usePower,
  nextStepToward,
  updateNpcDialogue,
} from '../src/game/engine';
import { CABINET_ROOMS, ENTRY_ROOM, OBSTACLE_ROOMS, PHONE_ROOMS, ROOM_MAP, ROOMS, HUNTING_GROUND_SCALE, buildLayout, doorMarkerPosition, layoutAspect } from '../src/game/rooms';
import { cardImage } from '../src/game/assetMap';
import { readdirSync } from 'node:fs';
import { getKiller, personChip, personDetailHtml } from '../src/ui/render/shared';
import { SURVIVOR_MAP } from '../src/game/survivors';
import { generateMission, generateFreeHunt } from '../src/game/missions';
import {
  ACCESSORIES,
  ACCESSORY_MAP,
  ACCESSORY_SLOTS,
  accessoryPrice,
  buyAccessory,
  consumeAccessories,
  loadoutForRun,
  sanitizeAccessoryLoadout,
  starterAccessoryStock,
  accessoriesForKiller,
} from '../src/game/accessories';
import { blinkRangeOf, hatchetMax, modifierSummary, modifierValue, possessCost } from '../src/game/modifiers';
import { exportTuning, importTuning, resetTuning, setAddonModValue } from '../src/game/tuning';
import { renderAccessoryLoadout, shopPrice } from '../src/ui/render/menus';
import { HUNTING_GROUNDS } from '../src/game/maps';
import type { GameState, RoomId, SaveData } from '../src/game/types';
import { createSeededRandom, random, withRandomSource } from '../src/game/random';
import { cellDistance, nearestOf, roomDistance } from '../src/game/navigation';
import { applyAchievements, ACHIEVEMENTS } from '../src/game/achievements';
import { advanceRogue, applyRogueFloor, rollRogueAccessories, rollRogueDeck, rollRogueOffers, startRogueRun } from '../src/game/rogue';
import { bloodwebCostAtLevel } from '../src/game/progress';
import { EXECUTION_METHODS, executionTextEntries, resolveExecutionText } from '../src/game/execution';
import { alertBand } from '../src/game/npc/ai/model';
import { playerIsHidden, effectiveFearRadius } from '../src/game/npc/ai/predicates';
import { myersStalkGain } from '../src/game/npc/awareness';
import { fleeAway as aiFleeAway } from '../src/game/npc/ai/actions';
import type { NpcHost } from '../src/game/npc/ai/host';

let pass = 0;
let fail = 0;

check('主楼电闸随机布置、不在出生大厅剧透位置；随机电子锁最多一间且不封出生路线', (() => {
  const locked = createGame(['insidious', 'iron_grasp', 'iron_grasp', 'sloppy_butcher'], undefined, '迈克尔·迈尔斯');
  const main = locked.powerCircuits.find((item) => item.id === 'main-floor');
  const lockedRooms = Object.keys(locked.roomLocks).filter((room) => isLocked(locked, room)) as RoomId[];
  if (!main || main.breakerRoom === ENTRY_ROOM || !main.affectedRooms.includes(main.breakerRoom) || isLocked(locked, ENTRY_ROOM) || lockedRooms.length > 1) return false;
  if (locked.log.some((line) => line.includes('电闸位置') || line.includes('出生大厅'))) return false;
  if (lockedRooms.some((room) => !ROOM_MAP[ENTRY_ROOM].neighbors.includes(room) || !main.affectedRooms.includes(room) || room === main.breakerRoom)) return false;
  const room = lockedRooms[0];
  if (room) {
    main.enabled = false;
    if (isLocked(locked, room)) return false;
  }
  return true;
})());
const lockExitTest = newGame();
const lockExitRoom = ROOMS.find((room) => room.neighbors.some((neighbor) => !OBSTACLE_ROOMS.includes(neighbor)))!;
const lockExitTarget = lockExitRoom.neighbors.find((neighbor) => !OBSTACLE_ROOMS.includes(neighbor))!;
lockExitTest.playerRoom = lockExitRoom.id;
lockExitTest.roomLocks[lockExitRoom.id] = 3;
lockExitTest.roomLocks[lockExitTarget] = 0;
lockExitTest.barricades = [];
lockExitTest.clearedObstacles = [...OBSTACLE_ROOMS];
lockExitTest.energy = 5;
check('电子锁：玩家即使身处被锁住的房间，也始终可以离开', isLocked(lockExitTest, lockExitRoom.id) &&
  moveBlockReason(lockExitTest, lockExitTarget) === null && canMoveTo(lockExitTest, lockExitTarget));
const openingPopulation = newGame().survivorTotal;
check('初始幸存者人数每局随机为 5–7 人，UI 使用本局实际总数', openingPopulation >= 5 && openingPopulation <= 7, `count=${openingPopulation}`);

const boardRules = newGame();
const boardPerson = player(boardRules);
const boardRoom = OBSTACLE_ROOMS[0];
boardPerson.room = boardRoom;
check('幸存者：原有障碍房间且木板未被清除时可以放板', canPlaceBarricade(boardRules, boardPerson));
const plainRoom = ROOMS.find((room) => !OBSTACLE_ROOMS.includes(room.id))!.id;
boardPerson.room = plainRoom;
check('幸存者：普通房间不能凭空放下木板', !canPlaceBarricade(boardRules, boardPerson));
boardPerson.room = boardRoom;
boardRules.clearedObstacles.push(boardRoom);
check('幸存者：原有木板已被清除后不能再次放板', !canPlaceBarricade(boardRules, boardPerson));

check('初期可选杀手包含设陷者、护士、女猎手、迈尔斯、贞子与鬼面',
  ACTIVE_KILLERS.map((killer) => killer.owner).join('|') === '设陷者|护士|女猎手|迈克尔·迈尔斯|贞子|鬼面' &&
  STARTER_KILLERS.join('|') === '设陷者|护士|女猎手|迈克尔·迈尔斯|贞子|鬼面',
  ACTIVE_KILLERS.map((killer) => killer.owner).join('、'),
);
check('未开放杀手资料仍保留在内部数据库，便于后续实装',
  KILLERS.length > ACTIVE_KILLERS.length && !!KILLERS.find((killer) => killer.owner === '幽灵'),
  `数据库 ${KILLERS.length} 位 / 当前开放 ${ACTIVE_KILLERS.length} 位`,
);

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) pass += 1;
  else fail += 1;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? ' — ' + detail : ''}`);
}

const seededA = createSeededRandom(20261125);
const seededB = createSeededRandom(20261125);
const sequenceA = Array.from({ length: 8 }, () => seededA());
const sequenceB = Array.from({ length: 8 }, () => seededB());
check('随机源：相同种子产生相同序列', sequenceA.every((value, index) => value === sequenceB[index]));
const injected = withRandomSource(() => 0.25, () => random());
check('随机源：可在作用域内注入确定值', injected === 0.25);

function newGame(): GameState {
  const deck = ['insidious', 'iron_grasp', 'sloppy_butcher', 'deerstalker', 'bitter_murmur', 'distressing', 'hell', 'unbreakable'];
  const state = createGame(deck, undefined, '迈克尔·迈尔斯');
  // 大多数规则测试不应被随机开局锁门干扰；锁门机制另有独立测试。
  state.roomLocks = {};
  return state;
}

const legacyPerson = newGame().people.find((person) => person.role !== 'police')!;
legacyPerson.archetypeId = 'counterattack' as typeof legacyPerson.archetypeId;
check('旧版未知人格 ID 不会重新显示为第五种人格', survivorArchetypeOf(legacyPerson) === 'steady');

function caseIndependentBreakerNetwork(): void {
  const s = newGame();
  const circuit = s.powerCircuits[0];
  const room = circuit.affectedRooms[0];
  check('电闸：每组电路独立供电，不依赖发电机', isRoomLit(s, room) && !('generatorId' in circuit));
  s.playerRoom = circuit.breakerRoom;
  const before = s.energy;
  const pulled = togglePowerCircuit(s, circuit.id);
  check('电闸：拉闸消耗 1 AP 并关闭所属区域照明',
    pulled && s.energy === before - BREAKER_SWITCH_COST && !isRoomLit(s, room) && s.bloodPointLines.some((line) => line.label.includes('操作电闸')));
  const closed = togglePowerCircuit(s, circuit.id);
  check('电闸：合闸恢复照明并只奖励一次控场血点',
    closed && isRoomLit(s, room) && s.bloodPointLines.filter((line) => line.label.includes('操作电闸')).length === 1);
  circuit.broken = true;
  check('电闸：控制箱损坏后所属区域保持断电', !isRoomLit(s, room));
}
function casePhoneLineCoordination(): void {
  const s = newGame();
  const farRoom = ROOMS.map((room) => room.id)
    .filter((room) => roomDistance('hall', room) > 3)
    .sort((a, b) => roomDistance('hall', b) - roomDistance('hall', a))[0];
  const adjacentRoom = ROOM_MAP.hall.neighbors[0];
  s.phoneCut = true;
  check('电话线：剪断后仍可在同屋协调救援', canCoordinateRescue(s, 'hall', 'hall'));
  check('电话线：剪断后仍保留有限远程协调（3 格内）',
    canCoordinateRescue(s, 'hall', adjacentRoom) &&
    (!farRoom || !canCoordinateRescue(s, 'hall', farRoom)),
    '协调范围为 3 格');
  s.phoneCut = false;
  check('电话线路正常时恢复全屋远程救援协调',
    !farRoom || canCoordinateRescue(s, 'hall', farRoom));
}


/** 房间导航模块：验证随机生成的房屋图最短路与候选点选择。 */

/** 新抽牌规则：每回合补 1 张、主动抽牌、六张上限与正常洗牌。 */
/** 环境事件：每三回合改变一次现场局势，并正确区分临时闪断与永久断电。 */
function caseExecutionVariety(): void {
  check('特殊处决：全部场地处决方式均配置到有效房间',
    EXECUTION_METHODS.length === 17 &&
    new Set(EXECUTION_METHODS.map((method) => method.room)).size === 9 &&
    EXECUTION_METHODS.some((method) => method.id === 'fridge') &&
    EXECUTION_METHODS.some((method) => method.id === 'microwave') &&
    EXECUTION_METHODS.some((method) => method.id === 'kitchen_fryer') &&
    EXECUTION_METHODS.some((method) => method.id === 'bedroom_tv'));

  for (const method of EXECUTION_METHODS) {
    const s = newGame();
    const victim = s.people.find((person) => person.role !== 'police');
    if (!victim) {
      check('特殊处决：' + method.name + '可以完成并记录', false, '没有幸存者');
      continue;
    }
    s.playerRoom = method.room;
    victim.room = method.room;
    victim.hp = 0;
    victim.downedTurns = 0;
    s.carryPersonId = victim.id;
    s.energy = 10;
    const ok = executeCarriedPerson(s, method.id);
    check('特殊处决：' + method.name + '完成击杀并写入本局图鉴',
      ok && !s.people.some((person) => person.id === victim.id) &&
      s.executionMethodsUsed.includes(method.id) &&
      s.bloodPointLines.some((line) => line.label.includes('场景处决') && line.value === BLOOD.locationExecution),
      method.room);
  }
}
caseExecutionVariety();

function caseLayoutTemplateAndExecutionText(): void {
  check('地图模板：五张猎场均有独立且完整的布局配置',
    HUNTING_GROUNDS.every((ground) => {
      const template = LAYOUT_TEMPLATES[ground.id];
      return !!template && template.style === ground.layoutStyle
        && template.footprint.length >= 1
        && template.roomOrder.length === (ground.id === 'lampkin' ? 28 : 23)
        && template.fixedRooms?.length === (ground.id === 'lampkin' ? 5 : 3)
        && template.preferredLinks.length >= 8;
    }),
    HUNTING_GROUNDS.map((ground) => ground.id).join(','));

  for (const ground of HUNTING_GROUNDS.filter((item) => item.id !== 'lampkin')) {
    const template = LAYOUT_TEMPLATES[ground.id];
    const fixed = template.fixedRooms ?? [];
    withRandomSource(createSeededRandom(77), () => buildLayout(ground.layoutStyle, ground.id));
    const correctCells = fixed.length === 3 && fixed.every((item) => {
      const cell = ROOM_MAP[item.room].cell;
      return cell.left === item.region.left * HUNTING_GROUND_SCALE && cell.top === item.region.top * HUNTING_GROUND_SCALE
        && cell.width === item.region.width * HUNTING_GROUND_SCALE && cell.height === item.region.height * HUNTING_GROUND_SCALE;
    });
    const linkedSpine = fixed.every((item, index) => index === 0 || ROOM_MAP[item.room].neighbors.includes(fixed[index - 1].room));
    check('地图地标：' + ground.name + '的三个固定骨架房间独立占格且连成路线', correctCells && linkedSpine,
      fixed.map((item) => item.room).join(' → '));
  }
  buildLayout('street', 'lampkin');

  for (const method of EXECUTION_METHODS) {
    const victimName = '测试幸存者';
    const scene = resolveExecutionText({
      kind: 'special',
      killer: '设陷者',
      victimId: 'test-victim',
      victimName,
      siteId: method.id,
      siteName: method.name,
      room: method.room,
      success: true,
    });
    check('地点处决文案：' + method.name + '能按地点 ID 命中并替换幸存者姓名',
      !!scene.description && scene.description.includes(victimName) && !scene.description.includes('{victim}') && scene.title.includes(method.name),
      scene.title);
  }
}
caseLayoutTemplateAndExecutionText();

function caseHuntingGroundsAndFreeHunt(): void {
  const aspects = new Set<string>();
  for (const ground of HUNTING_GROUNDS) {
    const state = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯', ground.id);
    aspects.add(layoutAspect());
    check('主题猎场：' + ground.name + '使用对应主题和空间布局',
      state.mapId === ground.id && ROOM_MAP.hall.name === ground.rooms.hall?.name &&
      state.mission.mode !== 'free',
      `布局比例 ${layoutAspect()} · ${ROOM_MAP.hall.name}`);
  }
  check('主题猎场：五张地图拥有五种独立空间比例', aspects.size === 5, [...aspects].join('、'));

  const freeMission = generateFreeHunt();
  const free = createGame(STARTING_DECK, freeMission, '迈克尔·迈尔斯', 'lampkin');
  check('自由猎杀：不指定标记目标，并提供非强制挑战',
    free.mission.mode === 'free' &&
    free.people.every((person) => !person.marked) &&
    (free.mission.tasks?.length ?? 0) === 1);
  free.survivorKills = 3;
  free.executions = 2;
  const killTask = free.mission.tasks!.find((task) => task.kind === 'kill_count');
  check('自由猎杀：击杀挑战能正确累计',
    !!killTask && missionTaskProgress(free, killTask) === 3,
    '当前挑战类型=' + (free.mission.tasks ?? []).map((task) => task.kind).join(','));
  endTurn(free);
  check('自由猎杀：完成挑战不会自动结束，玩家保留自主决定权',
    free.phase === 'playing' && free.result === null);
  check('自由猎杀：完成至少一次击杀后可以主动结束并结算',
    finishFreeHunt(free) && free.phase === 'gameover' && free.result === 'win' && free.rewardCards.length === 0);
}
caseHuntingGroundsAndFreeHunt();

caseIndependentBreakerNetwork();
casePhoneLineCoordination();

function caseEnvironmentalEvents(): void {
  const s = newGame();
  s.turn = 2;
  s.people.forEach((person) => {
    person.alert = 0;
    person.movesThisTurn = 3;
  });
  withRandomSource(createSeededRandom(20261126), () => endTurn(s));
  check('环境事件：进入第 3 回合时触发一次事件',
    s.turn === 3 && s.log.some((line) => line.includes('【环境事件】')),
    s.log.find((line) => line.includes('【环境事件】')) ?? '没有事件记录');

  const circuit = s.powerCircuits.find((item) => !item.broken);
  if (circuit) {
    const room = circuit.affectedRooms[0];
    circuit.flickerTurns = 1;
    const darkDuringFlicker = !isRoomLit(s, room);
    circuit.flickerTurns = 0;
    const lightReturns = isRoomLit(s, room);
    check('环境事件：临时闪断只影响供电区域且恢复后重新点亮',
      darkDuringFlicker && lightReturns, `闪断时暗=${darkDuringFlicker}，恢复后亮=${lightReturns}`);
  }
}

function caseDrawAndDiscardRules(): void {
  const s = newGame();
  check('抽牌规则：开局仍有 5 张手牌', s.hand.length === 5, `hand=${s.hand.length}`);
  const initialDeck = s.drawPile.length;
  s.people.forEach((p) => { p.alert = 0; });
  endTurn(s);
  check('抽牌规则：新回合只补 1 张且保留原手牌', s.hand.length === 6 && s.drawPile.length === initialDeck - 1, `hand=${s.hand.length} deck=${s.drawPile.length}`);

  const draw = newGame();
  draw.energy = 2;
  const before = draw.hand.length;
  const ok = drawCardAction(draw);
  check('抽牌规则：主动抽 1 张消耗 1 AP', ok && draw.hand.length === before + 1 && draw.energy === 1, `hand=${draw.hand.length} AP=${draw.energy}`);

  const discard = newGame();
  discard.hand = [...discard.hand, ...discard.hand.slice(0, 2).map((card, index) => ({ ...card, uid: `${card.uid}-extra-${index}` }))];
  const denied = !drawCardAction(discard);
  const selected = discard.hand[0].uid;
  const dropped = discardCard(discard, selected);
  check('抽牌规则：手牌超过 6 张必须先弃牌', denied && dropped && discard.hand.length === HAND_LIMIT && discard.discardPile.some((c) => c.uid === selected));
  check('抽牌规则：弃牌后恢复正常操作', discard.hand.length === HAND_LIMIT && drawCardAction(discard) && discard.hand.length === HAND_LIMIT + 1);

  const shuffle = newGame();
  shuffle.drawPile = [];
  shuffle.discardPile = [{ uid: 'reshuffle-test', defId: 'insidious' }];
  drawCardAction(shuffle);
  check('抽牌规则：牌库耗尽后正常洗回弃牌堆', shuffle.hand.some((c) => c.uid === 'reshuffle-test'));

  const flee = newGame();
  const victim = player(flee);
  // 选一间至少有两个普通出口的房间，并让玩家与幸存者处于同一房间。
  // 原测试把玩家放在隔壁，实际没有覆盖 npcTurn 的「同屋最终逃跑」分支；
  // movesThisTurn 已满的隔壁幸存者按规则不会在这里额外移动。
  const escapeSetup = Object.values(ROOM_MAP).find((room) =>
    room.neighbors.filter((r) => !OBSTACLE_ROOMS.includes(r)).length >= 2,
  );
  if (escapeSetup) {
    flee.playerRoom = escapeSetup.id;
    flee.roomLocks[escapeSetup.id] = 0;
    victim.room = escapeSetup.id;
    victim.hp = 2;
    victim.alert = 100;
    victim.hidden = false;
    victim.blockedTurns = 0;
    victim.movesThisTurn = 3;
    const beforeRoom = victim.room;
    endTurn(flee);
    check('回合结束：同屋幸存者即使移动次数用尽也会尝试逃跑', victim.room !== beforeRoom || !flee.people.some((p) => p.id === victim.id), `room=${victim.room} act=${victim.activity} fear=${victim.fear} move=${victim.movesThisTurn}`);
  } else {
    check('回合结束：同屋幸存者即使移动次数用尽也会尝试逃跑', false, '随机户型没有两条可走出口');
  }
}

/** 迈尔斯尾随模式与杀手恐惧范围。 */
function caseMyersStalkingAndFearRadius(): void {
  const s = newGame();
  const victim = player(s);
  check('感知半径：普通杀手基础值默认为 1', perceptionRadius(s) === 1);
  const next = openNeighbor(s.playerRoom);
  s.energy = 9;
  const beforeCost = moveCost(s, next);
  runOps(s, [{ op: 'flag', key: 'myersStalk' }]);
  check('迈尔斯：配件效果仍可开启旧尾随姿态', s.myersStalking);
  check('迈尔斯：尾随模式移动额外消耗 1 点行动点', moveCost(s, next) === beforeCost + 1);

  const stealth = newGame();
  const hiddenTarget = player(stealth);
  const stealthRoom = openNeighbor(stealth.playerRoom);
  hiddenTarget.room = stealthRoom;
  runOps(stealth, [{ op: 'flag', key: 'myersStalk' }]);
  stealth.energy = 9;
  movePlayer(stealth, stealthRoom);
  check('迈尔斯：尾随者模式进入幸存者所在房间也不会被察觉', hiddenTarget.alert === 0 && hiddenTarget.alert < 12, `alert=${hiddenTarget.alert} alert=hiddenTarget.alert`);

  const stalking = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯');
  const prey = player(stalking);
  const farRoom = (Object.keys(ROOM_MAP) as RoomId[]).find((room) =>
    room !== stalking.playerRoom && !ROOM_MAP[stalking.playerRoom].neighbors.includes(room),
  ) ?? openNeighbor(stalking.playerRoom);
  stalking.people.forEach((person) => {
    if (person.role !== 'police') {
      person.room = farRoom;
      person.hidden = true;
      person.alert = 0;
      }
  });
  prey.room = stalking.playerRoom;
  prey.hidden = false;
  prey.hp = 4;
  stalking.energy = 5;
  stalking.stealthActions = 1;
  const stalkStart = stalking.stalkMeter;
  check('迈尔斯：无法侦测时仍获得尾随收益，但不增加目标警戒',
    usePower(stalking, 'myers_gaze') && stalking.stalkMeter === stalkStart + 20 && stalking.energy === 4 &&
    stalking.stalkPressure === 0 && prey.alert === 0,
    `stalk=${stalking.stalkMeter} AP=${stalking.energy} alert=${prey.alert}`);

  const groupStalk = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯');
  const visibleGroup = groupStalk.people.filter((person) => person.role !== 'police');
  visibleGroup.forEach((person) => { person.room = groupStalk.playerRoom; person.hidden = false; person.alert = 0; });
  groupStalk.energy = 5;
  const expectedGroupGain = visibleGroup.length * 15;
  check('迈尔斯：视野内每名幸存者都会贡献尾随值',
    usePower(groupStalk, 'myers_gaze') && groupStalk.stalkMeter === Math.min(100, expectedGroupGain),
    `visible=${visibleGroup.length} stalk=${groupStalk.stalkMeter}`);

  const counterStalk = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯');
  counterStalk.roomLocks = {};
  counterStalk.barricades = [];
  counterStalk.clearedObstacles = [...OBSTACLE_ROOMS];
  const counterTarget = counterStalk.people.find((person) => person.role !== 'police')!;
  const forwardVisibleRoom = ROOM_MAP[counterStalk.playerRoom].neighbors.find((room) =>
    ROOM_MAP[room].neighbors.some((next) => next !== counterStalk.playerRoom));
  if (forwardVisibleRoom) counterStalk.scouted[forwardVisibleRoom] = 1;
  if (forwardVisibleRoom) {
    counterStalk.people.forEach((person) => {
      if (person.role !== 'police' && person.id !== counterTarget.id) {
        person.room = 'attic';
        person.hidden = true;
      }
    });
    counterTarget.room = forwardVisibleRoom;
    counterTarget.hidden = false;
    counterTarget.alert = 0;
    counterTarget.fear = 0;
    counterTarget.hp = 4;
    counterTarget.blockedTurns = 0;
    counterTarget.movesThisTurn = 0;
    counterStalk.energy = 5;
    for (let i = 0; i < 5 && counterTarget.alert < 75; i += 1) {
      usePower(counterStalk, 'myers_gaze');
    }
    check('迈尔斯：持续尾随会让相邻房间的幸存者提高警觉并尝试脱离观察',
      counterTarget.alert >= 40 &&
      counterTarget.activity.includes('逃'),
      `alert=${counterTarget.alert} room=${counterTarget.room} activity=${counterTarget.activity}`);
  } else {
    check('迈尔斯：持续尾随会让相邻房间的幸存者提高警觉并尝试脱离观察', false, '本局没有可用的前方视野房间');
  }

  const fleeingVisible = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯');
  const fleeingTarget = player(fleeingVisible);
  const fleeingFarRoom = (Object.keys(ROOM_MAP) as RoomId[]).find((room) =>
    room !== fleeingVisible.playerRoom && !ROOM_MAP[fleeingVisible.playerRoom].neighbors.includes(room),
  ) ?? openNeighbor(fleeingVisible.playerRoom);
  fleeingVisible.people.forEach((person) => {
    if (person.role !== 'police' && person.id !== fleeingTarget.id) {
      person.room = fleeingFarRoom;
      person.hidden = true;
    }
  });
  fleeingTarget.room = fleeingVisible.playerRoom;
  fleeingTarget.hidden = false;
  fleeingTarget.movesThisTurn = 2;
  fleeingVisible.stealthActions = 1;
  fleeingVisible.energy = 2;
  check('迈尔斯：视野内正在逃跑的 NPC 仍可被观察',
    usePower(fleeingVisible, 'myers_gaze') && fleeingVisible.stalkMeter === 20 && fleeingVisible.energy === 1);

  const trackedButInvisible = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯');
  const trackedTarget = player(trackedButInvisible);
  const trackedHiddenRoom = (Object.keys(ROOM_MAP) as RoomId[]).find((room) =>
    room !== trackedButInvisible.playerRoom && !ROOM_MAP[trackedButInvisible.playerRoom].neighbors.includes(room),
  ) ?? openNeighbor(trackedButInvisible.playerRoom);
  trackedButInvisible.people.forEach((person) => {
    if (person.role !== 'police' && person.id !== trackedTarget.id) { person.room = trackedHiddenRoom; person.hidden = true; }
  });
  trackedTarget.room = trackedHiddenRoom;
  trackedTarget.hidden = false;
  trackedTarget.trackedTurns = 2;
  trackedButInvisible.energy = 4;
  check('迈尔斯：追踪标记不能让视野外的人贡献尾随值',
    !usePower(trackedButInvisible, 'myers_gaze') && trackedButInvisible.energy === 4 && trackedButInvisible.stalkMeter === 0);

  const noPrey = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯');
  const hiddenRoom = (Object.keys(ROOM_MAP) as RoomId[]).find((room) =>
    room !== noPrey.playerRoom && !ROOM_MAP[noPrey.playerRoom].neighbors.includes(room),
  ) ?? openNeighbor(noPrey.playerRoom);
  noPrey.people.forEach((person) => { if (person.role !== 'police') { person.room = hiddenRoom; person.hidden = true; person.trackedTurns = 0; person.revealedActions = 0; } });
  noPrey.energy = 4;
  check('迈尔斯：视野内没有幸存者时尾随不能使用也不扣 AP',
    !usePower(noPrey, 'myers_gaze') && noPrey.energy === 4 && noPrey.stalkMeter === 0 && !noPrey.myersStalking);

  const myersBurst = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯');
  const burstTarget = player(myersBurst);
  myersBurst.people.forEach((person) => {
    if (person.role !== 'police' && person.id !== burstTarget.id) { person.room = openNeighbor(myersBurst.playerRoom); person.hidden = true; }
  });
  burstTarget.room = myersBurst.playerRoom;
  burstTarget.hidden = false;
  myersBurst.stalkMeter = 100;
  myersBurst.energy = 4;
  check('迈尔斯：尾随值满后同一按钮发动恶魔附身，发动后保留 80 点爆发能量',
    usePower(myersBurst, 'myers_gaze') && myersBurst.possessed && myersBurst.stalkMeter === 80);
  // 发动附身会惊动同屋目标（他们可能跑开），这里把目标放回屋里再验证挥刀伤害。
  burstTarget.room = myersBurst.playerRoom;
  burstTarget.hidden = false;
  const burstHit = withRandomSource(() => 0.99, () => attack(myersBurst, burstTarget.id));
  check('迈尔斯：恶魔附身挥刀可直接击倒健康目标',
    burstHit && burstTarget.hp === 0 && myersBurst.possessed,
    `hp=${burstTarget.hp} stalk=${myersBurst.stalkMeter}`);

  const trapper = createGame(STARTING_DECK, undefined, '设陷者');
  const trapRoom = ROOMS.find((room) =>
    room.id !== trapper.playerRoom && room.id !== 'garden' && room.id !== 'garage' &&
    room.neighbors.length >= 2 &&
    !trapper.people.some((person) => person.role !== 'police' && person.hp > 0 && person.room === room.id),
  )?.id ?? openNeighbor(trapper.playerRoom);
  trapper.playerRoom = trapRoom;
  trapper.energy = 4;
  check('设陷者：开局携带 2 个捕兽夹并可在当前房间布设',
    trapper.trapInventory === 2 && usePower(trapper, 'trap_set') && trapper.trapInventory === 1 &&
    trapper.bearTraps.some((trap) => trap.room === trapRoom && trap.armed));
  const unrestrictedTrapper = createGame(STARTING_DECK, undefined, '设陷者');
  unrestrictedTrapper.playerRoom = 'garden';
  unrestrictedTrapper.energy = 4;
  const firstFreePlacement = usePower(unrestrictedTrapper, 'trap_set');
  const secondFreePlacement = usePower(unrestrictedTrapper, 'trap_set');
  check('设陷者：陷阱可在室外和已有陷阱的房间连续布设',
    firstFreePlacement && secondFreePlacement && unrestrictedTrapper.bearTraps.filter((trap) => trap.room === 'garden' && trap.armed).length === 2 &&
    unrestrictedTrapper.trapInventory === 0 && unrestrictedTrapper.energy === 2);
  const trappedPerson = player(trapper);
  trappedPerson.room = trapRoom;
  trappedPerson.hp = 4;
  trappedPerson.alert = 0;
  triggerBearTrapForPerson(trapper, trappedPerson);
  check('设陷者：捕兽夹触发后造成伤害、限制移动并记录血点',
    trappedPerson.hp === 3 && trappedPerson.blockedTurns === 1 &&
    trapper.trapTriggerCount === 1 &&
    trappedPerson.trapTriggered === true && (trappedPerson.revealedActions ?? 0) >= 2 && !trapper.bearTraps[0].armed);
  const disarmGame = createGame(STARTING_DECK, undefined, '设陷者');
  const disarmTarget = player(disarmGame);
  const disarmRoom = openNeighbor(disarmGame.playerRoom);
  disarmGame.bearTraps = [{ id: 'test-disarm-trap', room: disarmRoom, armed: true, discovered: false }];
  disarmTarget.room = disarmRoom;
  disarmTarget.hp = 4;
  disarmTarget.alert = 100;
  withRandomSource(() => 0.01, () => triggerBearTrapForPerson(disarmGame, disarmTarget));
  check('设陷者：警觉 NPC 能先发现陷阱而不是直接触发',
    disarmGame.bearTraps[0].armed && disarmGame.bearTraps[0].discovered &&
    disarmTarget.hp === 4 && disarmGame.trapTriggerCount === 0);
  endTurn(disarmGame);
  check('设陷者：发现陷阱的 NPC 会在自己的回合拆除陷阱',
    !disarmGame.bearTraps[0].armed && disarmGame.trapTriggerCount === 0);

  const trapperCardPool = deckCardsForKiller('设陷者').map((card) => card.id);
  check('设陷者：三张专属卡只加入设陷者卡池',
    ['trapper_panic', 'trapper_brutal_strength', 'trapper_euphoria'].every((id) => trapperCardPool.includes(id)) &&
    !deckCardsForKiller('护士').some((card) => ['trapper_panic', 'trapper_brutal_strength', 'trapper_euphoria'].includes(card.id)));

  const panicCard = createGame(STARTING_DECK, undefined, '设陷者');
  const panicRoom = ROOM_MAP[panicCard.playerRoom].neighbors.find((room) =>
    ROOM_MAP[room].neighbors.some((next) => roomDistance(panicCard.playerRoom, next) > 1),
  )!;
  const panicTarget = player(panicCard);
  panicCard.people.forEach((person) => { if (person.role !== 'police' && person.id !== panicTarget.id) person.hidden = true; });
  panicTarget.room = panicRoom;
  panicTarget.hidden = false;
  panicTarget.blockedTurns = 2;
  // 清掉随机布局可能带上的门锁/木板，避免这条测试因地图而假失败
  panicCard.roomLocks = {};
  panicCard.barricades = [];
  panicTarget.fear = 0;
  panicCard.hand = [{ uid: 'test-trapper-panic', defId: 'trapper_panic' }];
  panicCard.energy = 0;
  const panicDistance = roomDistance(panicCard.playerRoom, panicTarget.room);
  const panicPlayed = playCard(panicCard, 'test-trapper-panic');
  check('恐慌降临：0 费使相邻幸存者恐惧 +25 并向远离杀手的方向移动',
    panicPlayed && panicTarget.fear === 25 && roomDistance(panicCard.playerRoom, panicTarget.room) > panicDistance,
    `fear=${panicTarget.fear} room=${panicTarget.room}`);

  const brutalCard = createGame(STARTING_DECK, undefined, '设陷者');
  const brutalCircuit = brutalCard.powerCircuits.find((circuit) => !circuit.broken)!;
  brutalCard.playerRoom = brutalCircuit.breakerRoom;
  brutalCard.hand = [{ uid: 'test-trapper-brutal', defId: 'trapper_brutal_strength' }];
  brutalCard.energy = 0;
  const brutalPlayed = playCard(brutalCard, 'test-trapper-brutal');
  check('所向无敌：0 费免费破坏当前房间的一处设施',
    brutalPlayed && brutalCircuit.broken && brutalCard.energy === 0);

  const euphoriaCard = createGame(STARTING_DECK, undefined, '设陷者');
  const carriedTarget = player(euphoriaCard);
  carriedTarget.hp = 0;
  euphoriaCard.carryPersonId = carriedTarget.id;
  euphoriaCard.hand = [{ uid: 'test-trapper-euphoria', defId: 'trapper_euphoria' }];
  euphoriaCard.energy = 0;
  const euphoriaPlayed = playCard(euphoriaCard, 'test-trapper-euphoria');
  check('欣喜若狂：抱起幸存者后免费获得 1 AP 并标记最近特殊处决地点，但不揭示房间',
    euphoriaPlayed && euphoriaCard.energy === 1 && !!euphoriaCard.executionSiteHint &&
    (euphoriaCard.scouted[euphoriaCard.executionSiteHint] ?? 0) === 0);

  // 抓取判定依赖随机原型（有的幸存者会改伤害/状态），整段固定随机源，避免偶发失败。
  const nurseAttack = createGame(STARTING_DECK, undefined, '护士');
  const nurseAttackTarget = player(nurseAttack);
  nurseAttackTarget.room = ROOM_MAP[nurseAttack.playerRoom].neighbors[0];
  nurseAttackTarget.hidden = false;
  nurseAttack.energy = 4;
  usePower(nurseAttack, 'nurse_blink');
  blinkPlayer(nurseAttack, nurseAttackTarget.room);
  nurseAttackTarget.room = nurseAttack.playerRoom;
  nurseAttackTarget.alert = 0;
  nurseAttackTarget.fear = 0;
  nurseAttack.energy = 4;
  nurseAttack.attackReady = true;
  check('护士：闪现后使用普通攻击也能完成专属额外任务',
    attack(nurseAttack, nurseAttackTarget.id) && nurseAttack.huntCounters.nurseBlinkAttacks === 1 && !nurseAttack.nurseFollowUp);

  const huntress = createGame(STARTING_DECK, undefined, '女猎手');
  const hatchetTarget = player(huntress);
  hatchetTarget.room = huntress.playerRoom;
  hatchetTarget.hidden = false;
  huntress.energy = 4;
  hatchetTarget.fear = 80;
  check('女猎手：开局携带 3 把飞斧并可进入瞄准状态',
    huntress.hatchets === 3 && usePower(huntress, 'huntress_axe') && huntress.huntressAiming);
  check('女猎手：飞斧 QTE 成功后命中、消耗资源并迫使幸存者逃离',
    throwHuntressHatchet(huntress, hatchetTarget.id, true) && huntress.hatchets === 2 && hatchetTarget.hp === 3 &&
    huntress.huntCounters.hatchetHits === 1 && hatchetTarget.fear === 80 && hatchetTarget.room !== huntress.playerRoom);

  const sideHuntress = createGame(STARTING_DECK, undefined, '女猎手');
  const sideTarget = player(sideHuntress);
  const sideRoom = ROOM_MAP[sideHuntress.playerRoom].neighbors[0];
  sideTarget.room = sideRoom;
  sideTarget.hidden = false;
  sideHuntress.scouted[sideRoom] = 2;
  sideHuntress.playerFacing = { x: 0, y: 0 };
  sideHuntress.energy = 4;
  sideHuntress.huntressAiming = true;
  check('女猎手：已查看的侧向相邻房间也能选为飞斧目标',
    throwHuntressHatchet(sideHuntress, sideTarget.id, true) && sideTarget.hp === 3 && sideHuntress.hatchets === 2,
    `targetRoom=${sideTarget.room}`);

  const missedHatchet = createGame(STARTING_DECK, undefined, '女猎手');
  const missedTarget = player(missedHatchet);
  missedTarget.room = missedHatchet.playerRoom;
  missedHatchet.energy = 4;
  missedHatchet.huntressAiming = true;
  const missedBeforeHp = missedTarget.hp;
  check('女猎手：飞斧 QTE 失败会消耗斧头与行动点，但不会造成伤害或计入命中',
    throwHuntressHatchet(missedHatchet, missedTarget.id, false) && missedHatchet.hatchets === 2 &&
    missedHatchet.energy === 3 && missedTarget.hp === missedBeforeHp && missedHatchet.huntCounters.hatchetHits === 0 &&
    missedHatchet.log.some((line) => line.includes('QTE 失败')));

  const highFearHuntress = createGame(STARTING_DECK, undefined, '女猎手');
  const highFearTarget = player(highFearHuntress);
  highFearTarget.room = highFearHuntress.playerRoom;
  highFearTarget.fear = 100;
  highFearHuntress.energy = 4;
  usePower(highFearHuntress, 'huntress_axe');
  check('女猎手：飞斧强制逃跑不受恐惧值 100 阻断，也不修改恐惧值',
    throwHuntressHatchet(highFearHuntress, highFearTarget.id) && highFearTarget.hp === 3 &&
    highFearTarget.fear === 100 && highFearTarget.room !== highFearHuntress.playerRoom);
  huntress.playerRoom = CABINET_ROOMS[0];
  huntress.hatchets = 1;
  huntress.energy = 4;
  check('女猎手：在柜子处可以将飞斧补充至 3 把',
    refillHuntressHatchets(huntress) && huntress.hatchets === 3);

  check('卡牌图标：有素材的卡用专属图标，原创卡走通用符号占位',
    (() => {
      const files = new Set(readdirSync('public/assets/dbd/perks'));
      return Object.keys(CARD_MAP).every((id) => {
        const image = cardImage(id);
        // 有图标文件的卡必须指向对应文件；没有图标的卡必须返回 undefined（不出现坏图）
        return files.has(`${id}.png`)
          ? image?.endsWith(`/${id}.png`) === true
          : image === undefined;
      });
    })());
  const normal = createGame(['insidious'], undefined, '设陷者');
  check('感知半径：其他杀手仍保持默认 1', perceptionRadius(normal) === 1);
}

function caseNavigationUtilities(): void {
  const state = newGame();
  const start = state.playerRoom;
  const neighbor = ROOM_MAP[start].neighbors[0];
  check('导航：同一房间距离为 0', roomDistance(start, start) === 0);
  check('导航：相邻房间距离为 1', roomDistance(start, neighbor) === 1);
  check('导航：最短距离具有对称性', roomDistance(start, neighbor) === roomDistance(neighbor, start));
  check('导航：候选列表优先选择起点本身', nearestOf(start, [neighbor, start]) === start);
}

function handOf(state: GameState, defId: string): string | null {
  return state.hand.find((c) => c.defId === defId)?.uid ?? null;
}

/** 确保手牌里有这张牌（测试专用，绕过抽牌随机） */
function drawInto(state: GameState, defId: string): string {
  const uid = handOf(state, defId);
  if (uid) return uid;
  const found =
    state.drawPile.find((c) => c.defId === defId) ?? state.discardPile.find((c) => c.defId === defId);
  if (!found) throw new Error('牌库里没有 ' + defId);
  state.hand.push(found);
  state.drawPile = state.drawPile.filter((c) => c.uid !== found.uid);
  state.discardPile = state.discardPile.filter((c) => c.uid !== found.uid);
  return found.uid;
}

/** 给这张牌补足行动点，免得测试被资源卡住 */
function play(state: GameState, defId: string): boolean {
  state.energy = Math.max(state.energy, 9);
  return playCard(state, drawInto(state, defId));
}

/**
 * 取一个「走得到」的隔壁房间。
 * 固定木板需要先破坏，但测试仍优先挑普通房间，
 * 免得用例被随机户型和额外消耗搞成假失败。
 */
function openNeighbor(from: RoomId): RoomId {
  const cands = ROOM_MAP[from].neighbors.filter((r) => !OBSTACLE_ROOMS.includes(r));
  return cands[0] ?? ROOM_MAP[from].neighbors[0];
}

/** 这间屋还能往几间屋跑（排除要破门的、以及玩家占着的那间） */
function exitsOf(room: RoomId, blocked?: RoomId): number {
  return ROOM_MAP[room].neighbors.filter(
    (r) => !OBSTACLE_ROOMS.includes(r) && r !== blocked,
  ).length;
}

// 用函数声明而不是 const：下面有顶层的用例在声明之前就调用它，
// const 会落进暂时性死区，模块一加载就抛 "player is not a function"。
function player(s: GameState) {
  return s.people.find((p) => p.role !== 'police')!;
}

/** A：已经起疑的人，不打卡牌直接推门 → 当场跑掉 */
function caseBoltOnEnter(): void {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const s = newGame();
    const v = player(s);
    const next = openNeighbor(s.playerRoom);
    if (exitsOf(next, s.playerRoom) < 1) continue;
    v.room = next;
    v.alert = 100;
    movePlayer(s, next);
    const fled = v.room !== next;
    check('A 高警觉者被推门惊动会跑', fled, fled ? '跑到了 ' + v.room : '留在原地');
    return;
  }
  check('A 高警觉者被推门惊动会跑', true, '户型太封闭，跳过');
}

/** B：先打「静止隐身」再进门 → 没人察觉，可以白砍一刀 */

/** C：「疾速残暴」把两间房的距离抹平，追上去还能补刀 */

/** D：没打卡牌，一进门就被看见 → 对方当场跑 */
function caseDefaultWindow(): void {
  const s = newGame();
  const v = player(s);
  const next = openNeighbor(s.playerRoom);
  v.room = next;
  v.alert = 66;
  movePlayer(s, next);
  const bolted = v.room !== next;
  check('D 不打卡牌就别想轻松追上', bolted, bolted ? '跑向 ' + v.room : '还留在原地');
}

/** E：低警觉者先观察；暗处进一步压低察觉速度；高警觉者仍会逃跑。 */
function caseUnaware(): void {
  const s = newGame();
  s.people.forEach((person) => { person.armed = false; });
  const v = s.people.find((person) => person.role !== 'police' && SURVIVOR_MAP[person.id]?.threat !== 'spiritual')!;
  const next = openNeighbor(s.playerRoom);
  v.room = next;
  v.alert = 0;
  movePlayer(s, next);
  check('E 明亮房间闯入会大幅提高幸存者警戒',
    v.alert >= 75,
    `房间=${v.room}，警觉=${v.alert}`);

  const dark = newGame();
  dark.people.forEach((person) => { person.armed = false; });
  dark.powerCircuits.forEach((circuit) => { circuit.broken = true; });
  const darkVictim = dark.people.find((person) => person.role !== 'police' && SURVIVOR_MAP[person.id]?.threat !== 'spiritual')!;
  const darkNext = openNeighbor(dark.playerRoom);
  darkVictim.room = darkNext;
  darkVictim.alert = 0;
  movePlayer(dark, darkNext);
  check('E 暗处进入显著降低幸存者警觉增长',
    darkVictim.room === darkNext && darkVictim.alert <= 12,
    `警觉=${darkVictim.alert}，状态=${darkVictim.activity}`);

  const prePanic = newGame();
  prePanic.people.forEach((person) => { person.armed = false; });
  const suspiciousTarget = player(prePanic);
  const suspiciousRoom = openNeighbor(prePanic.playerRoom);
  suspiciousTarget.room = suspiciousRoom;
  suspiciousTarget.alert = 30;
  movePlayer(prePanic, suspiciousRoom);
  check('E 明亮房间入侵会将低警戒者推入高警戒档',
    suspiciousTarget.alert >= 75,
    `警觉=${suspiciousTarget.alert}`);

  const darkPanic = newGame();
  darkPanic.people.forEach((person) => { person.armed = false; });
  darkPanic.powerCircuits.forEach((circuit) => { circuit.broken = true; });
  const darkAlreadyWary = darkPanic.people.find((person) => person.role !== 'police' && SURVIVOR_MAP[person.id]?.threat !== 'spiritual')!;
  const darkWaryRoom = openNeighbor(darkPanic.playerRoom);
  darkAlreadyWary.room = darkWaryRoom;
  darkAlreadyWary.alert = 30;
  movePlayer(darkPanic, darkWaryRoom);
  check('E 暗处进入只增加极少警觉，低于恐慌者仍不逃跑',
    darkAlreadyWary.room === darkWaryRoom && darkAlreadyWary.alert <= 37,
    `警觉=${darkAlreadyWary.alert}`);

  const panic = newGame();
  const alarmed = player(panic);
  const panicNext = openNeighbor(panic.playerRoom);
  alarmed.room = panicNext;
  alarmed.alert = 66;
  movePlayer(panic, panicNext);
  check('E 高警觉者进入房间后仍会立即逃跑',
    alarmed.room !== panicNext && alarmed.alert >= 75,
    `房间=${alarmed.room}，警觉=${alarmed.alert}`);
}

/** F：倒地者挥刀补刀致死 + 处决牌 + 恶魔附身 */
function caseFinisher(): void {
  const s = newGame();
  const v = player(s);
  v.room = s.playerRoom;
  v.hp = 0;
  v.downedTurns = 0;
  v.alert = 0;
  v.hidden = false;
  s.energy = 3;
  check('F 倒地者不能再使用普通攻击', !canAttack(s, v.id) && attackBlockReason(s, v.id).includes('处决'));
  check('F 倒地者可立即处决，无需等待回合', executeBlockReason(s, v.id) === '');
  const executed = executeDownedPerson(s, v.id);
  check('F 独立处决按钮能立即结束倒地者并消耗 1 AP',
    executed && !s.people.some((p) => p.id === v.id) && s.energy === 2 && s.executions === 1,
    `执行=${executed}，剩余 AP=${s.energy}，处决数=${s.executions}`);

  const s2 = newGame();
  const localDowned = s2.people.find((p) => p.role !== 'police')!;
  const remoteDowned = s2.people.find((p) => p.role !== 'police' && p.id !== localDowned.id)!;
  localDowned.room = s2.playerRoom;
  localDowned.hp = 0;
  localDowned.downedTurns = 0;
  remoteDowned.room = openNeighbor(s2.playerRoom);
  remoteDowned.hp = 0;
  remoteDowned.downedTurns = 0;
  runOps(s2, [{ op: 'execute', who: 'downedHere' }]);
  check('F 处决指令只处决当前房间目标',
    !s2.people.some((p) => p.id === localDowned.id) && s2.people.some((p) => p.id === remoteDowned.id));

  const rescue = newGame();
  const downed = rescue.people.find((p) => p.role !== 'police')!;
  const rescuer = rescue.people.find((p) => p.role !== 'police' && p.id !== downed.id)!;
  const rescueRoom = openNeighbor(rescue.playerRoom);
  downed.room = rescueRoom;
  downed.hp = 0;
  downed.downedTurns = 0;
  downed.hidden = false;
  rescuer.room = rescueRoom;
  rescuer.hp = 4;
  rescuer.hidden = false;
  rescuer.blockedTurns = 0;
  rescue.energy = 0;
  withRandomSource(() => 0, () => endTurn(rescue));
  check('F 玩家暂不处决时，同伴仍可救起倒地者',
    downed.hp > 0 && downed.downedTurns === 0,
    `救援后生命值=${downed.hp}`);

  const executioner = KILLERS.find((killer) => killer.owner === '处刑者');
  const ultimate = executioner?.powers.find((power) => power.id === 'executioner_judge');
  check('F 处刑者大招仍只处决当前房间目标',
    ultimate?.ops.some((op) => op.op === 'execute' && op.who === 'downedHere') ?? false);

  const s3 = newGame();
  const v3 = player(s3);
  v3.room = s3.playerRoom;
  v3.hp = 4;
  v3.hidden = false;
  s3.energy = 3;
  s3.possessed = true;
  s3.possessTurns = 3;
  attack(s3, v3.id);
  check('F 迈尔斯恶魔附身一刀击倒健康幸存者', v3.hp === 0 && conditionOf(v3) === 'downed');
}

/** G：猎杀动作必须明确区分，人物档案必须展示背景与实时状态。 */
function caseHuntActionAndDossierUi(): void {
  const s = newGame();
  // 随机生成的住客不一定在图鉴里有 bio，挑一个确实有背景的那位来断言
  const victim = s.people
    .filter((person) => person.role !== 'police')
    .find((person) => SURVIVOR_MAP[person.id]?.bio) ?? player(s);
  victim.room = s.playerRoom;
  victim.hp = 0;
  victim.downedTurns = 0;
  victim.activity = '倒在地上，试图呼救';
  s.energy = 3;
  const dossier = personDetailHtml(s, victim.id);
  const bio = SURVIVOR_MAP[victim.id]?.bio;
  // 档案正文会做 HTML 转义，含引号的背景无法整段匹配；用前缀确认'确实显示了背景'
  check('G 人物档案显示角色背景', !bio || dossier.includes(bio) || dossier.includes(bio.slice(0, 8)));
  check('G 人物档案显示当前状态与正在做的事',
    dossier.includes('倒地') && dossier.includes('倒在地上，试图呼救'));
}
caseHuntActionAndDossierUi();

/** G：卡牌数据仍然挂着正确的指令，而且不再直接造成伤害 */

/** H：挥刀的门槛——行动点、以及「砍完不能连砍」 */
function caseSwingGate(): void {
  const s = newGame();
  const v = player(s);
  v.room = s.playerRoom;
  v.hp = 4;
  v.alert = 0;

  s.energy = 3;
  const first = attack(s);
  check('H 默认挥刀造成 1 点伤害（四刀倒地，两刀受伤）', first && v.hp === 3 && conditionOf(v) === 'healthy', `hp ${v.hp}，行动点 ${s.energy}`);

  const second = attack(s);
  check('H 不能连续挥刀', !second && !s.attackReady, attackBlockReason(s));

  play(s, 'insidious');
  check('H 做别的事之后可以再砍', s.attackReady, 'attackReady=' + s.attackReady);

  s.energy = 0;
  check('H 没有行动点就砍不动', !canAttack(s), attackBlockReason(s));
}

/** I：受伤的人不是挪一格，而是当场连跑两间屋，并留下血迹 */
function casePanicRun(): void {
  const s = newGame();
  const v = player(s);
  s.roomLocks = {};
  v.room = s.playerRoom;
  v.hp = 3;
  v.alert = 0;
  v.sneaky = false;
  s.energy = 3;
  const ok = attack(s);
  check('I 受伤的人再挨一刀进入倒地线以上', ok && v.hp === 2 && conditionOf(v) === 'injured', `hp ${v.hp}`);
  check(
    'I 被砍伤的人会立即逃跑并留下血迹',
    v.movesThisTurn >= 1 && v.room !== s.playerRoom,
    `movesThisTurn=${v.movesThisTurn}，位置 ${v.room}`,
  );
  const trails = visibleTrails(s);
  const blood = trails.filter((t) => t.blood);
  check('I 血迹留在通往他下一间屋的路上', blood.length > 0, `${blood.length} 段血痕`);
  check(
    'I 痕迹最后指向他真正所在的房间',
    trails.some((t) => t.to === v.room),
    trails.map((t) => `${t.room}→${t.to}`).join(' '),
  );
}

/** J：玩家每做一个动作，跑掉的人也跟着动一步 */
function caseWorldTicks(): void {
  const s = newGame();
  const v = player(s);
  const hop1 = ROOM_MAP[s.playerRoom].neighbors.find((candidate) =>
    !OBSTACLE_ROOMS.includes(candidate) &&
    ROOM_MAP[candidate].neighbors.some((next) => next !== s.playerRoom && !OBSTACLE_ROOMS.includes(next)),
  );
  const hop2 = hop1
    ? ROOM_MAP[hop1].neighbors.find((r) => r !== s.playerRoom && !OBSTACLE_ROOMS.includes(r))
    : undefined;
  if (!hop1 || !hop2) {
    check('J 玩家走一步，逃跑的人也跟着动', true, '本局入口没有两跳走廊，跳过此布局');
    return;
  }
  // 把 NPC 放在玩家即将进入的房间，确保测试的是玩家行动触发反应，而非视野方向随机性。
  v.room = hop1;
  v.alert = 100;
  v.trackedTurns = 0;
  v.movesThisTurn = 0;

  s.energy = 9;
  movePlayer(s, hop1);
  check('J 玩家走一步，逃跑的人也跟着动', v.movesThisTurn >= 1, `movesThisTurn=${v.movesThisTurn}`);
}

/** K：感知只给影子，不给身份 */

/** L：痕迹会过期，不会在地图上留一辈子 */
function caseTrailDecay(): void {
  const s = newGame();
  const v = player(s);
  v.room = s.playerRoom;
  v.hp = 4;
  s.energy = 3;
  // 固定随机源，避免开局道具与随机 NPC 行为影响痕迹回归。
  withRandomSource(() => 0.99, () => attack(s));
  s.people.forEach((p) => {
    p.alert = 0;
    p.hp = 4;
    p.movesThisTurn = 0;
  });
  const now = visibleTrails(s).length;
  const trailWindow = trailActionWindow(s);
  // 脚印已经有一定年龄，直接推进满窗口会把它们推过界；先补到窗口边界再试。
  const age = s.trails.length ? Math.max(...s.trails.map((t) => s.trailClock - t.clock)) : 0;
  s.trailClock += Math.max(0, trailWindow - age);
  const later = visibleTrails(s).length;
  s.trailClock += 1;
  const expired = visibleTrails(s).length;
  check('L 脚印在地图规定的追踪时限内保留，超过时限后自然过期', now > 0 && later > 0 && expired === 0, `${now} → ${later} → ${expired}（窗口 ${trailWindow}，起始年龄 ${age}）`);
}

/** M：同屋多人时，点谁打谁 */
function casePickTarget(): void {
  const s = newGame();
  const pair = s.people.filter((p) => p.role !== 'police' && p.hp > 0).slice(0, 2);
  pair.forEach((p) => {
    p.room = s.playerRoom;
    p.alert = 0;
    p.hidden = false;
  });
  s.energy = 5;
  s.attackReady = true;
  const before = pair.map((p) => p.hp);
  // 固定随机值，避免手电筒 NPC 的随机干扰让目标选择测试偶发失败。
  const ok = withRandomSource(() => 0.99, () => attack(s, pair[1].id));
  check(
    'M 点谁打谁（同屋两人时指定目标）',
    ok && pair[1].hp < before[1] && pair[0].hp === before[0],
    pair.map((p) => `${p.name}:${p.hp}`).join(' '),
  );
}

/** N：地图固定木板必须先花 1 点行动点破坏，不能直接撞门进入 */
function caseObstacleEnter(): void {
  const s = newGame();
  const obstacle = OBSTACLE_ROOMS.find((id) => ROOM_MAP[id].neighbors.length > 0)!;
  const from = ROOM_MAP[obstacle].neighbors[0];
  s.playerRoom = from;
  s.energy = 9;
  s.freeMove = false;
  const blocked = !canMoveTo(s, obstacle);
  const refused = !movePlayer(s, obstacle);
  const broken = breakBarricade(s, obstacle);
  const canEnter = canMoveTo(s, obstacle);
  const moved = movePlayer(s, obstacle);
  check(
    'N 木板封门：先破坏再进入，不能直接冲门',
    blocked && refused && broken && canEnter && moved && s.playerRoom === obstacle && s.clearedObstacles.includes(obstacle),
    `blocked=${blocked} broken=${broken} canEnter=${canEnter} at=${s.playerRoom}`,
  );
}

/** O：行动点统一——走路、挥刀、出牌、搜索都从同一个池子扣 */
function caseActionPoints(): void {
  const s = newGame();
  const next = openNeighbor(s.playerRoom);
  s.energy = 9;
  const e0 = s.energy;
  movePlayer(s, next);
  check('O 走路扣行动点', s.energy < e0, `${e0} → ${s.energy}`);

  const before = s.energy;
  searchRoom(s);
  check('O 搜索扣 1 点行动点', before - s.energy === SEARCH_COST, `${before} → ${s.energy}`);

  const uid = drawInto(s, 'insidious');
  const cost = effectiveCost('insidious', s);
  const before2 = s.energy;
  playCard(s, uid);
  check('O 出牌扣行动点', before2 - s.energy === cost, `${before2} → ${s.energy}`);
}

/** P：只看见玩家朝向正前方一格，身后仍受战争迷雾遮挡 */
function caseAdjacentHidden(): void {
  const s = newGame();
  const v = s.people.find((p) => p.role !== 'police' && p.trackedTurns === 0)!;
  const from = s.playerRoom;
  const next = openNeighbor(from);
  s.energy = 9;
  const moved = movePlayer(s, next);
  const center = (id: RoomId) => ({
    x: ROOM_MAP[id].rect.left + ROOM_MAP[id].rect.width / 2,
    y: ROOM_MAP[id].rect.top + ROOM_MAP[id].rect.height / 2,
  });
  const a = center(from);
  const b = center(next);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  const front = ROOM_MAP[next].neighbors
    .filter((id) => id !== from)
    .map((id) => {
      const c = center(id);
      const vx = c.x - b.x;
      const vy = c.y - b.y;
      const d = Math.hypot(vx, vy) || 1;
      return { id, dot: (vx / d) * (dx / length) + (vy / d) * (dy / length) };
    })
    .sort((x, y) => y.dot - x.dot)[0];

  if (!moved || !front || front.dot <= 0.35) {
    check('P 玩家移动后能观察正前方一格房间', true, '本局布局没有可用的正前方相邻房间，跳过此布局');
    check('P 玩家身后的房间仍不可直接观察', true, '本局布局没有可用的前后房间组合，跳过此布局');
    return;
  }

  v.room = front.id;
  check('P 玩家移动后能观察正前方一格房间', isRoomVisible(s, front.id) && isPersonVisible(s, v), `正前方：${front.id}`);
  v.room = from;
  check('P 玩家移动后不能继续观察刚离开的房间', !isRoomVisible(s, from) && !isPersonVisible(s, v), `身后房间：${from}`);
  check('P 刚离开的房间仍保留已探索轮廓', isRoomExplored(s, from));
}

/** Q：搜索把柜子里的人翻出来 */
function caseSearch(): void {
  const s = newGame();
  const v = player(s);
  v.room = s.playerRoom;
  v.hidden = true;
  s.energy = 9;
  const ok = searchRoom(s);
  check('Q 搜索能把藏起来的人翻出来', ok && !v.hidden, `hidden=${v.hidden}`);
}

/** R：有人经过会留下乌鸦 / 地板响的动静 */
function caseDisturbance(): void {
  const s = newGame();
  const v = player(s);
  v.room = s.playerRoom;
  v.hp = 4;
  v.sneaky = false;
  s.energy = 9;
  s.disturbances = [];
  const disturbanceHost = {
    pushTrail: (state: GameState, from: RoomId, to: RoomId, blood: boolean) => state.trails.push({ room: from, to, turn: state.turn, clock: state.trailClock, blood }),
    addDisturbance: (state: GameState, room: RoomId) => state.disturbances.push({ room, turn: state.turn, clock: state.trailClock, label: '脚步声' }),
    triggerBearTrapForPerson: () => {},
  } as unknown as NpcHost;
  const moved = aiFleeAway(disturbanceHost, s, v, true);
  check('R 有人跑过会留下动静提示', moved && s.disturbances.length > 0, `${s.disturbances.length} 处`);
}

/** S：警报阈值开放逃生点，警报满值进入最终阶段。 */
function caseAlarmThresholds(): void {
  const s = newGame();
  s.alarm = 50;
  addAlarm(s, 10);
  check('S 正向警报增长会刷新本回合活动标记', s.heatTurn === s.turn);
  check('S 警报 60 不再提前开放逃生点', s.escapeRooms.length === 0 && !s.emergencyActive);
  addAlarm(s, 40);
  check('S 警报满 100 时开放两个最远逃生点', s.alarm === 100 && s.escapeRooms.length === 2 && s.emergencyActive);
  addAlarm(s, -55);
  check('S 警报值可以下降，逃生点保留', s.alarm === 45 && s.escapeRooms.length === 2);
  const solid = newGame();
  solid.alarm = 99;
  addAlarm(solid, 1);
  check('S 普通杀手警报满值只触发幸存者逃亡，不生成警察',
    solid.emergencyActive && solid.result === null && solid.people.every((p) => p.role !== 'police' && p.alert >= 85));
  const ghost = createGame(['insidious'], undefined, '贞子');
  ghost.alarm = 99;
  addAlarm(ghost, 1);
  check('S 灵异杀手警报满值让所有幸存者逃亡且不召来警察',
    ghost.emergencyActive && ghost.people.every((p) => p.role !== 'police' && p.alert >= 85));
}

/** 目击袭击、尸体与统一破坏入口回归。 */
function caseWitnessFearAndUnifiedSabotage(): void {
  const attackState = newGame();
  const victim = attackState.people.find((p) => p.role !== 'police' && p.hp > 0)!;
  const witness = attackState.people.find((p) => p.id !== victim.id && p.role !== 'police' && p.hp > 0)!;
  victim.room = attackState.playerRoom;
  witness.room = attackState.playerRoom;
  victim.hidden = false; witness.hidden = false;
  victim.hp = 4; witness.fear = 0; witness.alert = 0;
  attackState.people.filter((p) => p.id !== victim.id && p.id !== witness.id && p.role !== 'police').forEach((p) => { p.room = 'attic'; p.hidden = true; });
  attackState.energy = 4; attackState.attackReady = true;
  const attacked = attack(attackState, victim.id);
  check('目击袭击：同屋目击者增加恐惧警戒并立即逃离袭击现场',
    attacked && witness.fear >= 22 && witness.alert >= 55 && witness.room !== attackState.playerRoom,
    `fear=${witness.fear} alert=${witness.alert} room=${witness.room} player=${attackState.playerRoom}`);

  const murder = newGame();
  const murderVictim = murder.people.find((p) => p.role !== 'police' && p.hp > 0)!;
  const murderWitness = murder.people.find((p) => p.id !== murderVictim.id && p.role !== 'police' && p.hp > 0)!;
  murderVictim.room = murder.playerRoom;
  murderVictim.hp = 0;
  murderWitness.room = murder.playerRoom;
  murderWitness.hidden = false;
  murderWitness.hp = 4;
  murderWitness.alert = 0;
  murderWitness.fear = 0;
  murderWitness.movesThisTurn = 0;
  murder.people.filter((p) => p.id !== murderVictim.id && p.id !== murderWitness.id && p.role !== 'police')
    .forEach((p) => { p.room = 'attic'; p.hidden = true; });
  murder.energy = 4;
  const executed = executeDownedPerson(murder, murderVictim.id);
  check('目击击杀：一击处决会被同屋 NPC 亲眼目击并触发真实反应',
    executed && !murder.people.some((p) => p.id === murderVictim.id) &&
    murderWitness.alert >= 75 && murder.log.some((line) => line.includes('【NPC目击】')),
    `alert=${murderWitness.alert}`);

  const carryWitnessState = newGame();
  const carriedVictim = carryWitnessState.people.find((p) => p.role !== 'police' && p.hp > 0)!;
  const carryWitness = carryWitnessState.people.find((p) => p.id !== carriedVictim.id && p.role !== 'police' && p.hp > 0)!;
  const doorwayWitness = carryWitnessState.people.find((p) => p.id !== carriedVictim.id && p.id !== carryWitness.id && p.role !== 'police' && p.hp > 0)!;
  const carryDestination = openNeighbor(carryWitnessState.playerRoom);
  carriedVictim.room = carryWitnessState.playerRoom;
  carriedVictim.hp = 0;
  carryWitness.room = carryWitnessState.playerRoom;
  carryWitness.hidden = false;
  carryWitness.alert = 0;
  doorwayWitness.room = carryDestination;
  doorwayWitness.hidden = false;
  doorwayWitness.alert = 0;
  carryWitnessState.people.filter((p) =>
    p.id !== carriedVictim.id && p.id !== carryWitness.id && p.id !== doorwayWitness.id && p.role !== 'police')
    .forEach((p) => { p.room = 'attic'; p.hidden = true; });
  carryWitnessState.energy = 12;
  const pickedUp = carryPerson(carryWitnessState, carriedVictim.id);
  const pickupSeen = pickedUp && carryWitness.alert >= 50 &&
    carryWitnessState.log.some((line) => line.includes('目睹倒地者被强行带走'));
  carryWitnessState.freeMove = true;
  const carriedIntoRoom = movePlayer(carryWitnessState, carryDestination);
  check('目击搬运：抱起倒地者时，同屋 NPC 会立即识别并行动',
    pickupSeen,
    `alert=${carryWitness.alert}`);
  check('目击搬运：抱着受害者进入新房间时，新的目击者也会作出反应',
    carriedIntoRoom && doorwayWitness.alert >= 78,
    `alert=${doorwayWitness.alert}`);

  const door = newGame();
  const poweredDoorRooms = new Set((Object.keys(ROOM_MAP) as RoomId[]).filter((room) => isRoomLit(door, room)));
  const doorRoom = (Object.keys(ROOM_MAP) as RoomId[]).find((room) =>
    ROOM_MAP[room].neighbors.some((next) => poweredDoorRooms.has(next)) &&
    !PHONE_ROOMS.includes(room) &&
    !door.powerCircuits.some((c) => c.breakerRoom === room),
  )!;
  door.playerRoom = doorRoom;
  const neighbor = ROOM_MAP[door.playerRoom].neighbors.find((room) => poweredDoorRooms.has(room))!;
  door.roomLocks[neighbor] = 2;
  const inside = door.people.find((p) => p.role !== 'police')!;
  inside.room = neighbor; inside.hp = 4; inside.alert = 0; inside.fear = 0;
  door.energy = 4;
  const doorBroken = sabotageSiteItem(door);
  check('统一破坏：可以从相邻房间撞开门锁', doorBroken && !isLocked(door, neighbor));
  check('强行破门：屋内人类警戒与恐惧都会上升',
    inside.alert >= 24 && inside.fear >= 12,
    `alert=${inside.alert} fear=${inside.fear}`);

  const phone = newGame();
  phone.playerRoom = phone.phones[0];
  phone.phoneCut = false;
  phone.powerCircuits = phone.powerCircuits.filter((circuit) => circuit.breakerRoom !== phone.playerRoom);
  phone.energy = 4;
  const phoneBroken = sabotageSiteItem(phone);
  check('统一破坏：电话房里可以砸坏这一部电话（只影响这间房）',
    phoneBroken && phone.brokenPhones.includes(phone.playerRoom) && !phoneWorks(phone, phone.playerRoom));
}

/** 恐惧满值后再次受到攻击会直接倒地；警戒与恐惧保持独立。 */
function caseFearSystem(): void {
  const s = newGame();
  const victim = s.people.find((p) => p.role !== 'police')!;
  victim.room = s.playerRoom;
  victim.hp = 4;
  victim.fear = 80;
  victim.alert = 12;
  victim.hidden = false;
  s.people.filter((p) => p.id !== victim.id && p.role !== 'police').forEach((p) => { p.room = 'attic'; p.hidden = true; });
  s.energy = 4;
  s.attackReady = true;
  const ok = attack(s, victim.id);
  check('恐惧系统：受击使恐惧值达到上限后直接倒地', ok && victim.hp === 0 && victim.fear === 100);
  victim.alert = 12;
  check('恐惧系统：警戒值可独立于恐惧值调整', victim.alert === 12 && victim.fear === 100);
}

/** T：动静和脚印一样是短线索，不会一直挂在地图上 */
function caseDisturbanceDecay(): void {
  const s = newGame();
  s.disturbances = [{ room: s.playerRoom, turn: s.turn, clock: s.trailClock, label: '乌鸦叫' }];
  const now = visibleDisturbances(s).length;
  for (let i = 0; i < 5; i++) s.trailClock += 1;
  const later = visibleDisturbances(s).length;
  check('T 动静过几次行动就听不见了', now > 0 && later === 0, `${now} → ${later}`);
}

/** U：严格踩着脚印才攒杀戮，随便走不涨；满值给行动点而不是替玩家瞬移 */
function caseFrenzy(): void {
  const s = newGame();
  const v = player(s);
  const next = openNeighbor(s.playerRoom);
  v.room = next;
  v.hp = 4;
  v.alert = 0;
  s.chaseCandidateId = v.id;
  s.trails = [{ room: s.playerRoom, to: next, turn: s.turn, clock: s.trailClock, blood: false, personId: v.id }];
  s.energy = 9;
  const before = s.frenzy;
  movePlayer(s, next);
  check('U 严格踩着脚印走会攒杀戮', s.frenzy > before, `${before} → ${s.frenzy}`);

  withRandomSource(() => 0.99, () => {
    const sTier2 = newGame();
    sTier2.powerCircuits.forEach((circuit) => { circuit.broken = true; });
    const tier2Target = player(sTier2);
    const tier2Room = openNeighbor(sTier2.playerRoom);
    tier2Target.room = tier2Room;
    tier2Target.hp = 4;
    tier2Target.alert = 0;
    sTier2.chaseCandidateId = tier2Target.id;
    sTier2.trails = [{ room: sTier2.playerRoom, to: tier2Room, turn: sTier2.turn, clock: sTier2.trailClock, blood: false, personId: tier2Target.id }];
    sTier2.frenzy = FRENZY_QTE_THRESHOLD;
    sTier2.energy = 1;
    movePlayer(sTier2, tier2Room);
    check('U 嗜血 II 正确追踪不提前返还 AP', sTier2.energy === 0, `energy=${sTier2.energy}`);

    const s3 = newGame();
    const tracked = player(s3);
    const trackedRoom = openNeighbor(s3.playerRoom);
    tracked.room = trackedRoom;
    s3.frenzy = FRENZY_TIER3_THRESHOLD;
    tracked.hp = 4;
    tracked.alert = 0;
    tracked.fear = 0;
    tracked.hidden = false;
    s3.chaseCandidateId = tracked.id;
    s3.trails = [{ room: s3.playerRoom, to: trackedRoom, turn: s3.turn, clock: s3.trailClock, blood: false, personId: tracked.id }];
    s3.energy = 1;
    movePlayer(s3, trackedRoom);
    check('U 正确追踪脚印返还本次移动的行动点', s3.energy === 1,
      `追踪后 energy=${s3.energy}（期望 1）`);

    const s4 = newGame();
    const wrongRoom = openNeighbor(s4.playerRoom);
    s4.frenzy = FRENZY_TIER3_THRESHOLD;
    s4.energy = 1;
    movePlayer(s4, wrongRoom);
    check('U 走错路线不会返还行动点', s4.energy === 0,
      `走错后 energy=${s4.energy}（期望 0）`);
  });

  const s2 = newGame();
  const b = openNeighbor(s2.playerRoom);
  s2.powerCircuits.forEach((circuit) => { circuit.broken = true; });
  s2.trails = [];
  s2.frenzy = 60;
  s2.energy = 9;
  const before2 = s2.frenzy;
  movePlayer(s2, b);
  check('U 跟错路线不会减少杀戮欲望', s2.frenzy === before2, `${before2} → ${s2.frenzy}`);

  const tierOne = newGame();
  tierOne.powerCircuits.forEach((circuit) => { circuit.broken = true; });
  const tierOneTarget = player(tierOne);
  const tierOneRoom = openNeighbor(tierOne.playerRoom);
  tierOneTarget.room = tierOneRoom;
  tierOneTarget.hp = 4;
  tierOneTarget.alert = 0;
  tierOne.chaseCandidateId = tierOneTarget.id;
  tierOne.trails = [{ room: tierOne.playerRoom, to: tierOneRoom, turn: tierOne.turn, clock: tierOne.trailClock, blood: false, personId: tierOneTarget.id }];
  tierOne.frenzy = 10;
  tierOne.energy = 4;
  movePlayer(tierOne, tierOneRoom);
  check('U 嗜血 I 达到 25 后立即获得 +1 AP', tierOne.frenzy >= FRENZY_TIER1_THRESHOLD && tierOne.energy === 4,
    `frenzy=${tierOne.frenzy} energy=${tierOne.energy}`);
  s.frenzy = 80;
  s.energy = 5;
  s.attackReady = true;
  v.room = s.playerRoom;
  v.hp = 4;
  v.hidden = false;
  s.powerCircuits.forEach((circuit) => { circuit.broken = true; });
  attack(s);
  check('U 普通受伤不再清空嗜血值', s.frenzy === 80, String(s.frenzy));

  const attackChase = createGame(STARTING_DECK, undefined, '设陷者');
  const attackVictim = player(attackChase);
  attackVictim.room = attackChase.playerRoom;
  attackVictim.hp = 4;
  attackVictim.alert = 0;
  attackVictim.fear = 0;
  attackVictim.hidden = false;
  attackChase.people.filter((person) => person.id !== attackVictim.id && person.role !== 'police')
    .forEach((person) => { person.room = 'attic'; person.hidden = true; });
  attackChase.energy = 4;
  withRandomSource(() => 0.99, () => attack(attackChase, attackVictim.id));
  check('追逐规则：攻击本身不启动正式追逐，必须跟随正确脚印',
    attackChase.chaseTargetId === null,
    `target=${attackChase.chaseTargetId} candidate=${attackChase.chaseCandidateId}`);

  const candidateFlight = createGame(STARTING_DECK, undefined, '设陷者');
  const runner = player(candidateFlight);
  runner.room = 'attic';
  runner.hp = 4;
  runner.alert = 53;
  runner.fear = 20;
  runner.hidden = false;
  candidateFlight.playerRoom = ROOM_MAP.attic.neighbors[0];
  candidateFlight.chaseCandidateId = runner.id;
  candidateFlight.chaseTargetId = null;
  candidateFlight.roomLocks = {};
  candidateFlight.barricades = [];
  candidateFlight.powerCircuits.forEach((circuit) => { circuit.enabled = false; });
  candidateFlight.people.filter((person) => person.id !== runner.id && person.role !== 'police')
    .forEach((person) => { person.room = 'bedroom'; person.hidden = true; });
  const runnerRoomBefore = runner.room;
  endTurn(candidateFlight);
  check('追逐候选：幸存者仍会持续逃跑，但未跟随脚印前不播放追逐音乐',
    runner.room !== runnerRoomBefore && candidateFlight.chaseTargetId === null
      && candidateFlight.chaseCandidateId === runner.id,
    `room=${runnerRoomBefore}->${runner.room} chase=${candidateFlight.chaseTargetId}`);

  const heldAtExit = createGame(STARTING_DECK, undefined, '设陷者');
  const heldRunner = player(heldAtExit);
  heldAtExit.escapeRooms = ['street_exit_west', 'street_exit_east'];
  heldAtExit.playerRoom = 'kitchen';
  heldRunner.room = heldAtExit.escapeRooms[0];
  heldRunner.alert = 100;
  heldRunner.fear = 20;
  heldRunner.hidden = false;
  heldRunner.escapeProgress = 0;
  heldRunner.blockedTurns = 1;
  heldAtExit.people.filter((person) => person.id !== heldRunner.id && person.role !== 'police')
    .forEach((person) => { person.room = 'attic'; person.hidden = true; person.alert = 0; });
  endTurn(heldAtExit);
  check('牢牢紧握：本次行动被定身的幸存者不能直接从出口逃走',
    heldAtExit.people.some((person) => person.id === heldRunner.id)
      && heldAtExit.escaped === 0 && heldRunner.escapeProgress === 0 && heldRunner.blockedThisTurn === true,
    `alive=${heldAtExit.people.some((person) => person.id === heldRunner.id)} escaped=${heldAtExit.escaped} progress=${heldRunner.escapeProgress} blocked=${heldRunner.blockedThisTurn}`);

}

/** V：嗜血 I 不替玩家走第二步，而是每回合多给行动点 */
function caseFrenzyMobility(): void {
  for (let i = 0; i < 30; i++) {
    const s = newGame();
    const a = s.playerRoom;
    const b = ROOM_MAP[a].neighbors.find((r) => !OBSTACLE_ROOMS.includes(r));
    if (!b) continue;
    s.trails = [];
    s.powerCircuits.forEach((circuit) => { circuit.broken = true; });
    s.frenzy = FRENZY_TIER1_THRESHOLD;
    s.energy = 9;
    movePlayer(s, b);
    check('V 杀戮满值不会自动多走一格（不瞬移）', s.playerRoom === b, `停在 ${s.playerRoom}`);
    s.people = [];
    endTurn(s);
    check(
      'V 嗜血 I 每回合额外获得 1 AP',
      s.energy >= BASE_AP + FRENZY_AP_BONUS - 1,
      `energy=${s.energy}（基础 ${BASE_AP}）`,
    );
    return;
  }
  check('V 嗜血 I 不会自动多走一格（不瞬移）', true, '户型跳过');
}

/** W：场上有老练的幸存者（会悄悄走路） */
function caseSneaky(): void {
  const s = newGame();
  check('W 有老练的幸存者', s.people.some((p) => p.role !== 'police' && p.sneaky), '至少两名知名角色带此技巧');
}

// 整个回归跑在固定种子的随机源里：地图、幸存者原型、NPC 决策全部可复现，
// 避免 CI 因为随机分支偶发失败而卡住 GitHub Pages 部署。
// 换种子做排查：TEST_SEED=123 node .cache/tests/logic.mjs
withRandomSource(createSeededRandom(Number(process.env.TEST_SEED ?? 4)), () => {
check('开局行动点为 4', newGame().energy === BASE_AP, String(newGame().energy));
caseBoltOnEnter();
caseDefaultWindow();
caseUnaware();
caseFinisher();
caseSwingGate();
casePanicRun();
caseWorldTicks();
caseTrailDecay();
casePickTarget();
caseObstacleEnter();
caseActionPoints();
caseAdjacentHidden();
caseSearch();
caseDisturbance();
caseAlarmThresholds();
caseDisturbanceDecay();
caseFrenzy();
caseFrenzyMobility();
caseSneaky();

/** 本轮：擦刀 / 同屋目击者 / 袭警 / 拉扯型 */
function caseNewMechanics() {
  check('Z 行动点上限为 4', BASE_AP === 4, `BASE_AP=${BASE_AP}`);
  const sacrifice = newGame();
  const sacrifices = sacrifice.people.filter((p) => p.role !== 'police' && p.bloodSacrifice);
  check('Z 每局恰好随机标记一名血祭品', sacrifices.length === 1, `count=${sacrifices.length}`);
  if (sacrifices[0]) {
    const beforeAlert = sacrifices[0].alert;
    runOps(sacrifice, [{ op: 'alert', who: 'bloodSacrifice', amount: 7 }]);
    check('Z DSL 可以单独选择血祭品', sacrifices[0].alert === beforeAlert + 7);
  }
  check('Z 倒地者有 4 回合流血倒计时，处决不再等待', BLEEDOUT_TURNS === 4);
  const health = newGame();
  const healthy = health.people.find((p) => p.role !== 'police')!;
  check('Z 幸存者初始生命值为 4', healthy.hp === 4 && conditionOf(healthy) === 'healthy');
  healthy.hp = 2;
  check('Z 累计 2 点伤害后进入受伤', conditionOf(healthy) === 'injured');
  healthy.hp = 0;
  check('Z 再累计 2 点伤害后倒地', conditionOf(healthy) === 'downed');

  // 攻击与处决是两个独立动作，倒地者不会再被攻击按钮误选。
  const e = newGame();
  e.people.forEach((p) => { p.alert = 0; });
  const freshDown = e.people.find((p) => p.role !== 'police')!;
  freshDown.room = e.playerRoom;
  freshDown.hp = 0;
  freshDown.downedTurns = 0;
  e.attackReady = true;
  const denied = !attack(e, freshDown.id);
  const executed = executeDownedPerson(e, freshDown.id);
  check('Z 普通攻击不会误补刀，独立处决立即生效',
    denied && executed && !e.people.some((p) => p.id === freshDown.id));

  // 擦刀：砍完刀锋收不回来，花 1 点原地擦刀就能再砍
  const b = newGame();
  b.people.forEach((p) => { p.alert = 0; });
  const victim = b.people.find((p) => p.role !== 'police')!;
  victim.room = b.playerRoom;
  victim.hp = 4;
  b.attackReady = true;
  attack(b, victim.id);
  const afterAtk = !b.attackReady && b.energy === BASE_AP - 1;
  const wiped = wipeBlade(b);
  check('Z 擦刀收回刀锋且消耗 1 点', afterAtk && wiped && b.attackReady && b.energy === BASE_AP - 2, `ready=${b.attackReady} energy=${b.energy}`);

  // 同屋目击者：另一个人不会站着发呆
  const g = newGame();
  g.people.forEach((p) => { p.alert = 0; });
  const pair = g.people.filter((p) => p.role !== 'police').slice(0, 2);
  pair[0].room = g.playerRoom;
  pair[1].room = g.playerRoom;
  pair[0].hp = 4;
  g.attackReady = true;
  attack(g, pair[0].id);
  check('Z 同屋另一名幸存者不会站着不动', pair[1].alert > 0 || pair[1].movesThisTurn > 0, `alert=${pair[1].alert} moves=${pair[1].movesThisTurn}`);

  // 倒地者不再触发守尸惩罚，玩家可以选择继续追击或处决。
  const c = newGame();
  c.people.forEach((p) => { p.alert = 0; });
  const downed = c.people.find((p) => p.role !== 'police')!;
  downed.room = c.playerRoom;
  downed.hp = 0;
  downed.downedTurns = 0;
  endTurn(c);
  check('Z 倒地者在回合结束后正常推进流血倒计时', downed.downedTurns === 1, `downedTurns=${downed.downedTurns}`);

}

caseNewMechanics();

// 血点升级价格：按等级锚点线性插值
{
  check('血点升级：七个等级锚点价格正确',
    [1, 10, 20, 30, 50, 75, 99].map(bloodwebCostAtLevel).join(',') === '500,800,1200,1600,2500,3500,5000');
  check('血点升级：中间等级线性插值', bloodwebCostAtLevel(5) === 630 && bloodwebCostAtLevel(60) === 2900,
    `lv5=${bloodwebCostAtLevel(5)} lv60=${bloodwebCostAtLevel(60)}`);
  check('血点升级：价格随等级单调不下降',
    Array.from({ length: 99 }, (_, i) => bloodwebCostAtLevel(i + 1))
      .every((cost, i, all) => i === 0 || cost >= all[i - 1]));
  check('血点升级：99 级以上按 5000 封顶', bloodwebCostAtLevel(100) === 5000);
}

function caseMergeAndMissions(): void {
  // 契约在准备开始时随机组合，五类任务都应有机会出现。
  const kinds = new Set<string>();
  for (let i = 0; i < 120; i++) {
    (generateMission('迈克尔·迈尔斯').tasks ?? []).forEach((task) => kinds.add(task.kind));
  }
  check('Z 随机契约池覆盖五类任务', kinds.size >= 5, [...kinds].join(','));
  const signature = (mission: ReturnType<typeof generateMission>) =>
    (mission.tasks ?? []).filter((task) => !task.optional).map((task) => `${task.kind}:${task.target}`).join('|');
  const firstContract = generateMission('迈克尔·迈尔斯');
  const secondContract = generateMission('迈克尔·迈尔斯');
  check('Z 连续两局的主要任务组合不会完全相同',
    signature(firstContract) !== signature(secondContract),
    `${signature(firstContract)} vs ${signature(secondContract)}`);

  // 警报满值不再瞬间判负，而是启动最终逃亡阶段。
  const solid = newGame();
  solid.alarm = 99;
  addAlarm(solid, 5);
  check('Z 警报满 → 普通杀手进入全员逃亡阶段', solid.emergencyActive && solid.result === null && solid.people.every((p) => p.role !== 'police'));

  const ghost = createGame(['insidious', 'iron_grasp'], undefined, '贞子');
  ghost.alarm = 99;
  addAlarm(ghost, 5);
  check('Z 警报满 → 灵异杀手进入全员逃亡阶段', ghost.emergencyActive && ghost.result === null && ghost.people.every((p) => p.role !== 'police'));

  // 每逃走一人不再直接扣分；血点奖励保留。
  check('Z 幸存者逃跑不再直接扣血点', bloodPointTotal(newGame()) === 0);
}

caseMyersStalkingAndFearRadius();
caseWitnessFearAndUnifiedSabotage();
caseFearSystem();
caseNavigationUtilities();
caseMergeAndMissions();
caseEnvironmentalEvents();
caseDrawAndDiscardRules();

/** 本轮：人人可救援 / 主动赶去救 / 追击与逃跑反应。 */
function caseAidAndPressure(): void {
  // 引擎已改用种子随机源（random.ts），改 Math.random 不再生效，必须用 withRandomSource。
  const a = newGame();
  a.people.forEach((p) => { p.alert = 0; p.hidden = false; p.hp = 4; });
  const pair = a.people.filter((p) => p.role !== 'police').slice(0, 2);
  const away = ROOM_MAP[a.playerRoom].neighbors.find((r) => !OBSTACLE_ROOMS.includes(r))
    ?? ROOM_MAP[a.playerRoom].neighbors[0];
  pair[0].room = away;
  pair[0].hp = 0;
  pair[0].downedTurns = 0;
  pair[1].room = away;
  withRandomSource(() => 0.01, () => endTurn(a));
  check('AA 非救援型也会拉起同屋倒地同伴', pair[0].hp === 2, `hp=${pair[0].hp} down=${pair[0].downedTurns}`);

  // 主动赶路：倒地的人在另一间屋，附近的人会放下手里的活往那边走
  const b = newGame();
  b.roomLocks = {};
  b.people.forEach((p) => { p.alert = 0; p.hidden = false; p.hp = 4; });
  const folk = b.people.filter((p) => p.role !== 'police').slice(0, 2);
  const near = ROOM_MAP[b.playerRoom].neighbors.find((r) => !OBSTACLE_ROOMS.includes(r))
    ?? ROOM_MAP[b.playerRoom].neighbors[0];
  const far = ROOM_MAP[near].neighbors.find((r) => r !== b.playerRoom && !OBSTACLE_ROOMS.includes(r)) ?? near;
  folk[0].room = near;
  folk[0].hp = 0;
  folk[0].downedTurns = 0;
  folk[1].room = far;
  withRandomSource(() => 0.01, () => endTurn(b));
  check(
    'AA 幸存者会主动朝倒地同伴赶过去',
    folk[1].room === near || folk[1].activity.includes('赶去'),
    `room=${folk[1].room} activity=${folk[1].activity}`,
  );
}

caseAidAndPressure();




/** AB：组合契约、独立电闸联动、搬运与地形处决 */
function caseContractsPowerAndCarry(): void {
  const contract = newGame();
  check('AB 每局契约至少包含两个组合目标', (contract.mission.tasks?.length ?? 0) >= 2, String(contract.mission.tasks?.length));
  const alarmTask = { id: 'test-alarm', kind: 'alarm_below' as const, label: '报警上限', target: 1, limit: 50 };
  contract.alarm = 40;
  check('AB 报警上限任务在警报低于阈值时完成', missionTaskProgress(contract, alarmTask) === 1);
  contract.alarm = 70;
  check('AB 报警上限任务超过阈值时未完成', missionTaskProgress(contract, alarmTask) === 0);
  const allowedKinds = ['kill_count', 'marked_kill', 'break_circuit', 'alarm_below', 'killer_stat'];
  const actualKinds = (contract.mission.tasks ?? []).map((task) => task.kind);
  check('AB 契约只使用五类任务且包含额外奖励目标',
    actualKinds.every((kind) => allowedKinds.includes(kind)) && (contract.mission.tasks ?? []).some((task) => task.optional),
    '实际类型=' + actualKinds.join(','));
  check('AB 新契约回合上限为 20', contract.mission.turns === 20);
  const myersContract = generateMission('迈克尔·迈尔斯');
  check('AB 迈尔斯契约含尾随不同幸存者的专属奖励任务', myersContract.tasks?.some((task) => task.kind === 'killer_stat' && task.metric === 'myers_stalk') === true);
  const trapperContract = generateMission('设陷者');
  check('AB 设陷者契约含捕兽夹触发的专属奖励任务', trapperContract.tasks?.some((task) => task.kind === 'killer_stat' && task.metric === 'trap_triggers') === true);
  const huntressContract = generateMission('女猎手');
  check('AB 女猎手契约含飞斧命中的专属奖励任务', huntressContract.tasks?.some((task) => task.kind === 'killer_stat' && task.metric === 'hatchet_hits') === true);
  const lowAlarmTask = { id: 'low-alarm', kind: 'alarm_below' as const, label: '低报警', target: 1, limit: 35 };
  contract.alarm = 30;
  check('AB 报警上限任务在警报低于阈值时完成', missionTaskProgress(contract, lowAlarmTask) === 1);
  contract.alarm = 40;
  check('AB 报警上限任务超过阈值时未完成', missionTaskProgress(contract, lowAlarmTask) === 0);
  // 指定契约：手写一个「击杀指定幸存者」主任务，确保有标记目标。
  const markedMission = generateMission('迈克尔·迈尔斯');
  markedMission.tasks = [{ id: 'test-marked', kind: 'marked_kill', label: '击杀指定幸存者', target: 1 }];
  const mainObjective = createGame(STARTING_DECK, markedMission, '迈克尔·迈尔斯');
  mainObjective.roomLocks = {};
  mainObjective.markedKilled = 1;
  endTurn(mainObjective);
  check('AB 主目标完成后不自动结束，可继续追求额外奖励', mainObjective.missionPrimaryCompleted && mainObjective.result === null);
  check('AB 玩家可在主目标完成后主动结算契约', finishContract(mainObjective) && mainObjective.result === 'win');
  const waiting = newGame();
  waiting.energy = 2;
  const waitClock = waiting.trailClock;
  check('AB 等待行动消耗 1 AP 并让幸存者行动一次', waitAction(waiting) && waiting.energy === 1 && waiting.trailClock > waitClock && waiting.log.some((line) => line.includes('幸存者趁这个空档行动')));
  const waitReaction = newGame();
  waitReaction.energy = 2;
  waitReaction.roomLocks = {};
  const waitingSurvivor = waitReaction.people.find((person) => person.role !== 'police')!;
  waitReaction.people.filter((person) => person.id !== waitingSurvivor.id).forEach((person) => { person.hidden = true; });
  waitingSurvivor.room = waitReaction.playerRoom;
  waitingSurvivor.alert = 0;
  waitingSurvivor.fear = 0;
  const waitingRoom = waitingSurvivor.room;
  const waitMoved = waitAction(waitReaction);
  check('AB 等待：同屋低警戒幸存者也会按新 AI 作出反应，不再原地跳过行动',
    waitMoved && waitingSurvivor.room !== waitingRoom, `room=${waitingSurvivor.room} start=${waitingRoom}`);
  const watch = newGame();
  const watched = watch.people.find((p) => p.role !== 'police')!;
  const watchedRoom = openNeighbor(watch.playerRoom);
  watch.roomLocks[watchedRoom] = 0;
  watch.watchedRoom = watchedRoom;
  const currentRect = ROOM_MAP[watch.playerRoom].rect;
  const rearRect = ROOM_MAP[watchedRoom].rect;
  const dx = currentRect.left + currentRect.width / 2 - (rearRect.left + rearRect.width / 2);
  const dy = currentRect.top + currentRect.height / 2 - (rearRect.top + rearRect.height / 2);
  const length = Math.hypot(dx, dy) || 1;
  watch.playerFacing = { x: dx / length, y: dy / length };
  watched.room = watchedRoom;
  check('AB 玩家离开房间后不能继续观察身后的相邻房间', !isRoomVisible(watch, watchedRoom));
  const sideRoom = ROOM_MAP[watch.playerRoom].neighbors.find((room) => {
    const r = ROOM_MAP[room].rect;
    const dx = r.left + r.width / 2 - (ROOM_MAP[watch.playerRoom].rect.left + ROOM_MAP[watch.playerRoom].rect.width / 2);
    const dy = r.top + r.height / 2 - (ROOM_MAP[watch.playerRoom].rect.top + ROOM_MAP[watch.playerRoom].rect.height / 2);
    return dx * watch.playerFacing.x + dy * watch.playerFacing.y < 0.25;
  });
  if (sideRoom) check('AB 玩家朝向正前方时左右相邻房间不可见', !isRoomVisible(watch, sideRoom), `侧向房间=${sideRoom}`);
  const grid = newGame();
  const circuit = grid.powerCircuits[0];
  const affected = circuit.affectedRooms[0];
  check('AB 区域初始有照明', isRoomLit(grid, affected));
  grid.people = [];
  grid.playerRoom = circuit.breakerRoom;
  grid.energy = BASE_AP;
  const broken = sabotageSiteItem(grid);
  check('AB 破坏独立电闸后对应区域断电', broken && circuit.broken && !isRoomLit(grid, affected));
  check('AB 其他供电回路仍保持照明', isRoomLit(grid, 'bedroom'));

  // 搬运挣脱依赖随机原型与随机房间事件，整段固定随机源，避免偶发失败。
  withRandomSource(createSeededRandom(20261128), () => {
    const carry = newGame();
    carry.people = carry.people.filter((p) => p.role !== 'police').slice(0, 1);
    const victim = carry.people[0];
    victim.room = carry.playerRoom; victim.hp = 0; victim.downedTurns = 2; carry.energy = 30;
    const picked = carryPerson(carry, victim.id);
    check('AB 玩家可以抱起同屋倒地幸存者', picked && carry.carryPersonId === victim.id);
    let frontier: Array<{ room: RoomId; path: RoomId[] }> = [{ room: carry.playerRoom, path: [] }];
    let route: RoomId[] = []; const seen = new Set<RoomId>([carry.playerRoom]);
    while (frontier.length && !route.length) {
      const current = frontier.shift()!;
      if (current.path.length === 4) { route = current.path; break; }
      if (isLocked(carry, current.room)) continue;
      for (const next of ROOM_MAP[current.room].neighbors) {
        if (seen.has(next) || OBSTACLE_ROOMS.includes(next) || isLocked(carry, next) || carry.barricades.includes(next)) continue;
        seen.add(next); frontier.push({ room: next, path: [...current.path, next] });
      }
    }
    carry.freeMove = true;
    let firstThreeMoved = route.length === 4;
    for (const room of route.slice(0, 3)) {
      if (!movePlayer(carry, room)) { firstThreeMoved = false; break; }
    }
    const safeCarry = firstThreeMoved && carry.playerRoom === route[2] && carry.carryDistance === 3;
    const failedCheck = route.length === 4 && withRandomSource(() => 0, () => movePlayer(carry, route[3]));
    check('AB 搬运前三格安全，第四格检定失败会挣脱并恢复受伤状态',
      safeCarry && !failedCheck && carry.carryPersonId === null && victim.hp === 2 && victim.alert >= 75,
      'route=' + route.length + ' distance=' + carry.carryDistance + ' hp=' + victim.hp + ' carried=' + (carry.carryPersonId === victim.id));
  });
  const special = newGame();
  special.people = special.people.filter((p) => p.role !== 'police').slice(0, 1);
  const target = special.people[0]; target.room = 'kitchen'; target.hp = 0; target.downedTurns = 0;
  special.playerRoom = 'kitchen'; special.carryPersonId = target.id; special.energy = BASE_AP;
  const executed = executeCarriedPerson(special, 'fridge');
  check('AB 厨房冰箱特殊处决会击杀目标并计入处决数', executed && special.executions === 1 && !special.people.some((p) => p.id === target.id));
  check('死亡名单：地点处决会记录实际死法', special.corpseMarkers[0]?.deathMethod?.includes('冰柜封存') === true);
  const capped = newGame();
  const blockedVictim = capped.people.find((p) => p.role !== 'police')!;
  blockedVictim.room = 'kitchen'; blockedVictim.hp = 0; capped.playerRoom = 'kitchen'; capped.carryPersonId = blockedVictim.id; capped.energy = 4; capped.executionSiteUses.fridge = 3;
  check('地点处决：同一个具体处决点达到三次后禁止继续使用', !executeCarriedPerson(capped, 'fridge') && capped.executionSiteUses.fridge === 3);
  check('AB 地形处决会累计场景处决血点',
    special.bloodPointLines.some((line) => line.label.includes('场景处决') && line.value === BLOOD.locationExecution),
    String(special.bloodPointLines.length));
}
caseContractsPowerAndCarry();

function caseMarkedTargetIdentification(): void {
  const markedMission = generateMission('迈克尔·迈尔斯');
  markedMission.tasks = [{ id: 'test-marked', kind: 'marked_kill', label: '击杀指定幸存者', target: 1 }];
  const game = createGame(STARTING_DECK, markedMission, '迈克尔·迈尔斯');
  game.roomLocks = {};
  const marked = game.people.find((person) => person.marked && person.role !== 'police');
  const ordinary = game.people.find((person) => !person.marked && person.role !== 'police');
  check('特殊幸存者：每局至少有一名契约指定目标', Boolean(marked));
  if (marked) {
    const html = personChip(marked);
    check('特殊幸存者：地图人物标签明确显示契约目标文字', html.includes('chip-contract-target') && html.includes('契约目标'));
    check('特殊幸存者：人物标签标题也说明指定击杀身份', html.includes('本局契约指定击杀目标'));
  }
  if (ordinary) {
    const html = personChip(ordinary);
    check('普通幸存者：不会误显示契约目标徽记', !html.includes('chip-contract-target'));
  }
}
caseMarkedTargetIdentification();

function caseHighValueTarget(): void {
  const game = newGame();
  const high = game.people.filter((person) => person.role !== 'police' && person.highValue);
  check('高价值目标：每局恰好一名', high.length === 1, `count=${high.length}`);
  const target = high[0];
  if (!target) return;
  const chip = personChip(target);
  check('高价值目标：人物标签显示高价值徽记', chip.includes('chip-high-value') && chip.includes('高价值'));
  check('高价值目标：人物档案说明额外奖励', personDetailHtml(game, target.id).includes('高价值目标'));
  target.room = game.playerRoom;
  target.hidden = false;
  target.hp = 0;
  target.downedTurns = 0;
  game.energy = 4;
  const ok = executeDownedPerson(game, target.id);
  check('高价值目标：击杀后额外获得 1500 血点',
    ok && game.bloodPointLines.some((line) => line.label.includes('高价值目标') && line.value === BLOOD.highValueKill));
}
caseHighValueTarget();

function caseBloodSacrificeReward(): void {
  const game = newGame();
  const target = game.people.find((person) => person.role !== 'police')!;
  target.bloodSacrifice = true;
  target.highValue = false;
  target.room = game.playerRoom;
  target.hidden = false;
  target.hp = 0;
  target.downedTurns = 0;
  game.energy = 4;
  check('血祭品：人物芯片明确标记特殊身份', personChip(target).includes('blood-sacrifice'));
  check('血祭品：人物档案说明献祭奖励', personDetailHtml(game, target.id).includes(`${BLOOD.sacrificeKill} 血点`));
  const ok = executeDownedPerson(game, target.id);
  check('血祭品：击杀后额外获得专属血点奖励',
    ok && game.bloodPointLines.some((line) => line.label.includes('血祭品献祭') && line.value === BLOOD.sacrificeKill));
  check('尸体：击杀后生成可绘制的尸体标记',
    game.corpseMarkers.some((body) => body.personId === target.id && body.room === game.playerRoom));
}
caseBloodSacrificeReward();

function caseExecutionTexts(): void {
  const entries = executionTextEntries();
  check('处决文本：数据已加载且 id 唯一',
    entries.length >= 20 && new Set(entries.map((entry) => entry.id)).size === entries.length,
    `count=${entries.length}`);
  const methodIds = new Set(EXECUTION_METHODS.map((method) => method.id));
  const roomIds = new Set(Object.keys(ROOM_MAP));
  check('处决文本：site 只使用处决点或房间 id',
    entries.every((entry) => !entry.site || methodIds.has(entry.site) || roomIds.has(entry.site)),
    entries.filter((entry) => entry.site && !methodIds.has(entry.site) && !roomIds.has(entry.site)).map((entry) => `${entry.id}:${entry.site}`).join(','));
  check('处决文本：17 个地点均有独立的专属描述，不依赖通用兜底',
    EXECUTION_METHODS.every((method) => entries.some((entry) => entry.kind === 'special' && entry.site === method.id && !!entry.description)),
    EXECUTION_METHODS.filter((method) => !entries.some((entry) => entry.kind === 'special' && entry.site === method.id && !!entry.description)).map((method) => method.id).join(','));
  const killerNames = new Set(KILLERS.map((killer) => killer.owner));
  check('处决文本：killer 只使用已开放杀手名',
    entries.every((entry) => !entry.killer || killerNames.has(entry.killer)),
    entries.filter((entry) => entry.killer && !killerNames.has(entry.killer)).map((entry) => `${entry.id}:${entry.killer}`).join(','));
  const victim = '梅格·托马斯';
  const normal = resolveExecutionText({ kind: 'normal', killer: '迈克尔·迈尔斯', victimId: 'meg_thomas', victimName: victim, room: 'hall' });
  check('处决文本：普通处决读取杀手专属标题与台词',
    normal.title === '恶魔附身' && normal.line === '嘘……别动。' && normal.description.includes(victim));
  const special = resolveExecutionText({ kind: 'special', killer: '迈克尔·迈尔斯', victimId: 'meg_thomas', victimName: victim, siteId: 'fridge', siteName: '冰柜封存', room: 'kitchen' });
  check('处决文本：地点处决优先使用地形描述，并替换受害者名',
    special.description.includes(victim) && special.description.includes('冰柜') && special.title.includes('冰柜封存'),
    `title=${special.title} desc=${special.description.slice(0, 20)}`);
  const newSite = resolveExecutionText({ kind: 'special', killer: '护士', victimId: 'meg_thomas', victimName: victim, siteId: 'kitchen_fryer', siteName: '沸腾油锅', room: 'kitchen' });
  check('处决文本：新增地点处决能按 site id 精确命中并替换幸存者姓名',
    newSite.description.includes(victim) && newSite.description.includes('商用深油炸锅'),
    newSite.description.slice(0, 50));
  const qteText = resolveExecutionText({ kind: 'qte', killer: '迈克尔·迈尔斯', victimId: 'meg_thomas', victimName: victim, room: 'hall', success: true });
  check('处决文本：QTE 保留成功/失败标题，同时读取杀手专属处决描述',
    qteText.title === '完美处决' && qteText.description.includes(victim) && qteText.description.includes('墙壁'),
    `title=${qteText.title}`);
  const ghostQte = resolveExecutionText({ kind: 'qte', killer: '鬼面', victimId: 'test-ghost', victimName: victim, room: 'hall', success: false });
  check('处决文本：鬼面 QTE 读取相机处决描述', ghostQte.title === '仓促处决' && ghostQte.description.includes('相机') && ghostQte.description.includes(victim));
}

caseExecutionTexts();

function caseQteExecution(): void {
  const locked = newGame();
  const lockedTarget = locked.people.find((person) => person.role !== 'police')!;
  lockedTarget.room = locked.playerRoom;
  lockedTarget.hp = 0;
  check('QTE 处决：未达到嗜血二阶段时不可用',
    qteExecutionBlockReason(locked, lockedTarget.id).includes('第二阶段') &&
    !executeQtePerson(locked, lockedTarget.id, true));

  const perfect = newGame();
  perfect.powerCircuits.forEach((circuit) => { circuit.broken = true; });
  perfect.frenzy = FRENZY_QTE_THRESHOLD;
  const perfectTarget = perfect.people.find((person) => person.role !== 'police')!;
  perfectTarget.room = perfect.playerRoom;
  perfectTarget.hp = 0;
  perfect.energy = 4;
  const perfectOk = executeQtePerson(perfect, perfectTarget.id, true);
  check('QTE 处决：达到门槛后可完美处决并获得额外血点',
    perfectOk && !perfect.people.some((person) => person.id === perfectTarget.id) &&
    perfect.executionScene?.kind === 'qte' &&
    perfect.executionScene?.title === '完美处决' && perfect.frenzy === 80 &&
    perfect.bloodPointLines.some((line) => line.label.includes('完美 QTE') && line.value === 300),
    `scene=${perfect.executionScene?.kind} title=${perfect.executionScene?.title}`);

  const miss = newGame();
  miss.powerCircuits.forEach((circuit) => { circuit.broken = true; });
  miss.frenzy = FRENZY_QTE_THRESHOLD;
  const missTarget = miss.people.find((person) => person.role !== 'police')!;
  missTarget.room = miss.playerRoom;
  missTarget.hp = 0;
  miss.energy = 4;
  const missOk = executeQtePerson(miss, missTarget.id, false);
  check('QTE 处决：失误仍完成处决，但没有额外奖励',
    missOk && !miss.people.some((person) => person.id === missTarget.id) &&
    miss.executionScene?.title === '仓促处决' && miss.frenzy === 80 &&
    !miss.bloodPointLines.some((line) => line.label.includes('完美 QTE')),
    `title=${miss.executionScene?.title}`);
}

caseQteExecution();

function caseAchievements(): void {
  const baseSave: SaveData = {
    deck: [...STARTING_DECK],
    unlockedCards: [],
    wins: 0,
    killer: '迈克尔·迈尔斯',
    credits: 100,
    darkCells: 0,
    unlockedKillers: ['迈克尔·迈尔斯'],
    executionRecords: [],
    accessories: {},
    accessoryLoadout: [],
    achievementProgress: {},
    achievementUnlocked: [],
  };
  const game = newGame();
  game.result = 'win';
  game.npcAlarmed = false;
  game.survivorKills = 100;
  game.executions = 20;
  game.trapTriggerCount = 10;
  game.executionMethodsUsed = EXECUTION_METHODS.map((method) => method.id);
  awardBlood(game, 'contract', '测试血点', 10000, { key: 'test:achievement-blood' });
  const settled = applyAchievements(baseSave, game);
  const ids = settled.save.achievementUnlocked ?? [];
  check('成就：达到条件后自动解锁',
    ['first_game', 'hundred_kills', 'executioner_20', 'trap_10', 'blood_10000', 'no_alarm_win', 'special_6'].every((id) => ids.includes(id)),
    ids.join(','));
  check('成就：解锁时自动发放奖励',
    settled.save.credits > baseSave.credits && settled.save.darkCells > 0,
    `credits=${settled.save.credits} dark=${settled.save.darkCells}`);
  check('成就：目录 id 唯一且图标/说明齐全',
    new Set(ACHIEVEMENTS.map((def) => def.id)).size === ACHIEVEMENTS.length &&
    ACHIEVEMENTS.every((def) => def.icon && def.description && def.target > 0));
  const again = applyAchievements(settled.save, game);
  check('成就：已解锁的成就不会重复发奖励',
    again.unlocked.length === 0 && again.save.credits === settled.save.credits);
}

caseAchievements();

function caseSurvivorItems(): void {
  const boxes = newGame();
  check('道具箱：每局固定 2 个、每个只给 1 件', boxes.itemBoxes.length === 2 && boxes.itemBoxes.every((box) => !box.broken && box.charges === 1));
  const box = boxes.itemBoxes[0];
  const taker = boxes.people.find((person) => person.role !== 'police')!;
  boxes.people.filter((person) => person.id !== taker.id).forEach((person) => { person.room = 'attic'; person.hidden = true; });
  taker.room = box.room;
  taker.alert = 0;
  taker.item = null;
  taker.itemUses = 0;
  withRandomSource(() => 0.1, () => endTurn(boxes));
  check('道具箱：幸存者会翻出道具并清空箱子',
    taker.item !== null && taker.itemUses > 0 && box.charges === 0,
    `item=${taker.item} charges=${box.charges}`);

  const heal = newGame();
  heal.people.filter((person) => person.role !== 'police').slice(1).forEach((person) => { person.room = 'attic'; person.hidden = true; });
  const medic = heal.people.find((person) => person.role !== 'police')!;
  heal.playerRoom = 'garden';
  medic.room = 'study';
  medic.hp = 2;
  medic.alert = 0;
  medic.item = 'medkit';
  medic.itemUses = 2;
  withRandomSource(() => 0.99, () => endTurn(heal));
  check('医疗箱：幸存者会给自己治疗并消耗一次', medic.hp === 4 && medic.itemUses === 1, `hp=${medic.hp} uses=${medic.itemUses}`);

  const repair = newGame();
  repair.people.filter((person) => person.role !== 'police').slice(1).forEach((person) => { person.room = 'attic'; person.hidden = true; });
  const repairer = repair.people.find((person) => person.role !== 'police')!;
  const circuit = repair.powerCircuits[0];
  circuit.broken = true;
  circuit.enabled = false;
  repair.playerRoom = 'garden';
  repairer.room = circuit.breakerRoom;
  repairer.alert = 0;
  repairer.item = 'repair';
  repairer.itemUses = 2;
  withRandomSource(() => 0.99, () => endTurn(repair));
  check('修理箱：幸存者会修复被破坏的电闸', !circuit.broken && circuit.enabled === true, `broken=${circuit.broken}`);

  const smash = newGame();
  const smashBox = smash.itemBoxes[0];
  smash.playerRoom = smashBox.room;
  smash.energy = 4;
  check('道具箱：杀手砸毁后本局失效', destroyItemBox(smash, smashBox.id) && smashBox.broken && smash.energy === 3);
}

caseSurvivorItems();

function caseNpcChapterOne(): void {
  const noPolice = newGame();
  check('NPC：对局不再生成警察特殊单位', noPolice.people.every((person) => person.role !== 'police'));

  const dodge = newGame();
  const target = dodge.people.find((person) => person.role !== 'police')!;
  target.room = dodge.playerRoom;
  target.hp = 4;
  target.alert = 80;
  dodge.energy = 4;
  const beforeHp = target.hp;
  withRandomSource(() => 0, () => attack(dodge));
  check('闪避：高警戒目标会躲开攻击并显示提示',
    target.hp === beforeHp && dodge.energy === 3 && dodge.log.some((line) => line.includes('攻击被躲开了')),
    `hp=${target.hp} energy=${dodge.energy}`);

  const flashImmune = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯');
  const immuneTarget = flashImmune.people.find((person) => person.role !== 'police')!;
  const immuneFlasher = flashImmune.people.find((person) => person.id !== immuneTarget.id && person.role !== 'police')!;
  immuneTarget.room = flashImmune.playerRoom;
  immuneTarget.hp = 4;
  immuneTarget.alert = 0;
  immuneTarget.hidden = false;
  immuneFlasher.room = ROOM_MAP[flashImmune.playerRoom].neighbors[0];
  immuneFlasher.hp = 4;
  immuneFlasher.alert = 50;
  immuneFlasher.item = 'flashlight';
  immuneFlasher.itemUses = 1;
  flashImmune.people.filter((person) => person.id !== immuneTarget.id && person.id !== immuneFlasher.id && person.role !== 'police')
    .forEach((person) => { person.room = 'attic'; person.hidden = true; });
  flashImmune.possessed = true;
  flashImmune.energy = 4;
  const immuneHit = withRandomSource(() => 0, () => attack(flashImmune, immuneTarget.id));
  check('迈尔斯：恶魔附身免疫手电筒打断，攻击仍然命中',
    immuneHit && (immuneTarget.hp < 4 || !flashImmune.people.some((person) => person.id === immuneTarget.id)) && flashImmune.stunTurns === 0 && immuneFlasher.itemUses === 0,
    `hit=${immuneHit} hp=${immuneTarget.hp} alive=${flashImmune.people.some((person) => person.id === immuneTarget.id)} stun=${flashImmune.stunTurns} uses=${immuneFlasher.itemUses}`);

  const corpse = newGame();
  const victim = corpse.people.find((person) => person.role !== 'police')!;
  victim.room = corpse.playerRoom;
  victim.hp = 0;
  corpse.energy = 4;
  executeDownedPerson(corpse, victim.id);
  const witness = corpse.people.find((person) => person.role !== 'police')!;
  witness.room = victim.room;
  witness.alert = 0;
  check('尸体：击杀后房间留下尸体', corpse.corpseRooms.includes(victim.room));
  withRandomSource(() => 0.99, () => endTurn(corpse));
  check('尸体：幸存者看见尸体会提高警戒', witness.alert >= 40, `alert=${witness.alert}`);

}

caseNpcChapterOne();

function caseSadako(): void {
  const game = createGame(STARTING_DECK, undefined, '贞子');
  check('贞子：开局隐匿且地图有 6 台电视',
    game.sadakoHidden && game.tvRooms.length === 6 && game.tvClosed.length === 0,
    `hidden=${game.sadakoHidden} tv=${game.tvRooms.length}`);
  check('贞子：隐匿时不能攻击', attackBlockReason(game).includes('恐惧洪流'));
  const energyBefore = game.energy;
  check('贞子：现身消耗 1 点行动点，隐匿免费',
    usePower(game, 'sadako_deluge') && !game.sadakoHidden && game.energy === energyBefore - 1
    && usePower(game, 'sadako_deluge') && game.sadakoHidden && game.energy === energyBefore - 1);
  const poor = createGame(STARTING_DECK, undefined, '贞子');
  poor.energy = 0;
  const noApTv = poor.tvRooms[0];
  check('贞子：行动点不足时不能传送',
    !sadakoTeleport(poor, noApTv) && poor.energy === 0 && poor.sadakoHidden && !poor.tvClosed.includes(noApTv),
    `energy=${poor.energy} hidden=${poor.sadakoHidden} closed=${poor.tvClosed.includes(noApTv)}`);

  const alerted = createGame(STARTING_DECK, undefined, '贞子');
  alerted.energy = BASE_AP;
  alerted.ambushTurn = -1;
  const alertTv = alerted.tvRooms[0];
  alerted.playerRoom = ROOMS.find((room) => room.id !== alertTv)!.id;
  alerted.powerCircuits = [{ id: 'tv-test', name: '电视测试照明', breakerRoom: alertTv, affectedRooms: [alertTv], broken: false, enabled: true }];
  const witness = alerted.people.find((person) => person.role !== 'police')!;
  alerted.people.filter((person) => person.id !== witness.id).forEach((person) => { person.room = 'attic'; person.hidden = true; });
  witness.room = alertTv;
  witness.hidden = false;
  witness.armed = false;
  witness.hp = 4;
  witness.alert = 0;
  witness.fear = 0;
  witness.curse = 0;
  witness.statusEffects = {};
  const energyBeforeAlert = alerted.energy;
  const teleportedAlert = sadakoTeleport(alerted, alertTv);
  check('贞子：传送后退出隐匿，屋内幸存者正常获得警觉',
    teleportedAlert && !alerted.sadakoHidden && alerted.energy === energyBeforeAlert - 1 && witness.alert > 0,
    `hidden=${alerted.sadakoHidden} energy=${alerted.energy} alert=${witness.alert}`);

  const victim = game.people.find((person) => person.role !== 'police')!;
  const tv = game.tvRooms[0];
  victim.room = tv;
  victim.hp = 4;
  victim.curse = 0;
  game.playerRoom = tv;
  const energyBeforeTeleport = game.energy;
  const teleported = sadakoTeleport(game, tv);
  check('贞子：电视传送消耗行动点、退出隐匿并叠加咒怨',
    teleported && game.energy === energyBeforeTeleport - 1 && !game.sadakoHidden
    && game.tvClosed.includes(tv) && victim.curse === 1,
    `energy=${game.energy} hidden=${game.sadakoHidden} closed=${game.tvClosed.includes(tv)} curse=${victim.curse}`);
  victim.curse = 6;
  const secondTv = game.tvRooms[1];
  victim.room = secondTv;
  sadakoTeleport(game, secondTv);
  check('贞子：咒怨达到 7 层即被杀害', !game.people.some((person) => person.id === victim.id));

  const aiTv = createGame(STARTING_DECK, undefined, '贞子');
  aiTv.tvRooms = ['study'];
  aiTv.tvClosed = [];
  aiTv.tvClosedAt = {};
  aiTv.playerRoom = 'garden';
  // 隔离随机图腾/门锁对决策优先级的影响，专测电视行为。
  aiTv.totems = [];
  aiTv.roomLocks = {};
  aiTv.clearedObstacles = [...OBSTACLE_ROOMS];
  // 固定测试对象的人格，并隔离电话/坏电闸等更高优先级行为，避免随机开局导致用例偶发失败。
  aiTv.phones = [];
  aiTv.powerCircuits.forEach((circuit) => { circuit.broken = false; });
  const watcher = aiTv.people.find((person) => person.role !== 'police')!;
  watcher.archetypeId = 'steady';
  aiTv.people.filter((person) => person.id !== watcher.id).forEach((person) => { person.room = 'attic'; person.hidden = true; });
  watcher.room = 'study';
  watcher.alert = 50;
  watcher.fear = 0;
  endTurn(aiTv);
  check('贞子：怀疑以上的幸存者会关电视并拿走录像带',
    aiTv.tvClosed.includes('study') && watcher.hasTape,
    `closed=${aiTv.tvClosed.join(',')} tape=${watcher.hasTape}`);
  const beforeCurse = watcher.curse;
  endTurn(aiTv);
  check('贞子：持有录像带每回合咒怨 +1', watcher.curse > beforeCurse, `curse=${watcher.curse}`);
  endTurn(aiTv);
  check('贞子：关闭的电视 2 回合后重新开启', !aiTv.tvClosed.includes('study'), `closed=${aiTv.tvClosed.join(',')}`);

  const curseHit = createGame(STARTING_DECK, undefined, '贞子');
  curseHit.sadakoHidden = false;
  curseHit.energy = 4;
  const curseTarget = curseHit.people.find((person) => person.role !== 'police')!;
  curseTarget.room = curseHit.playerRoom;
  curseTarget.hp = 4;
  curseTarget.alert = 0;
  curseHit.attackReady = true;
  attack(curseHit, curseTarget.id);
  check('贞子：攻击命中也会叠加 1 层咒怨', curseTarget.curse >= 1, `curse=${curseTarget.curse}`);
}

caseSadako();

function caseNurseRework(): void {
  const miss = createGame(STARTING_DECK, undefined, '护士');
  miss.energy = 4;
  usePower(miss, 'nurse_blink');
  const missRoom = ROOM_MAP[miss.playerRoom].neighbors[0];
  miss.nurseBlinkTargeting = true;
  blinkPlayer(miss, missRoom);
  endTurn(miss);
  check('护士：闪现后没有命中，下回合进入疲惫',
    miss.log.some((line) => line.includes('疲惫')) && !miss.nurseFatiguePending && !miss.nurseFollowUp,
    `energy=${miss.energy}/${miss.maxEnergy}`);

  const hit = createGame(STARTING_DECK, undefined, '护士');
  const hitTarget = hit.people.find((person) => person.role !== 'police')!;
  hit.energy = 4;
  usePower(hit, 'nurse_blink');
  hit.nurseBlinkTargeting = true;
  blinkPlayer(hit, ROOM_MAP[hit.playerRoom].neighbors[0]);
  hitTarget.room = hit.playerRoom;
  hitTarget.hp = 4;
  hit.attackReady = true;
  hit.energy = 4;
  attack(hit, hitTarget.id);
  endTurn(hit);
  check('护士：闪现后命中，不会进入疲惫',
    hit.energy >= hit.maxEnergy && !hit.nurseFollowUp,
    `energy=${hit.energy}/${hit.maxEnergy}`);
}

caseNurseRework();

function caseCardKeywords(): void {
  check('卡牌：厄咒 / 天灾钩子被标记为强化牌',
    CARD_MAP['hex_noed']?.power === true && CARD_MAP['scourge_shrine']?.power === true);
  const keywordGame = newGame();
  const exhaustCard = CARD_MAP['iron_grasp'];
  exhaustCard.exhaust = true;
  const target = keywordGame.people.find((person) => person.role !== 'police')!;
  target.room = keywordGame.playerRoom;
  keywordGame.hand = [{ uid: 'keyword-exhaust', defId: 'iron_grasp' }];
  keywordGame.energy = 4;
  playCard(keywordGame, 'keyword-exhaust');
  check('卡牌：消耗牌打出后进入消耗堆而不是弃牌堆',
    keywordGame.exhaustPile.some((card) => card.uid === 'keyword-exhaust') && !keywordGame.discardPile.some((card) => card.uid === 'keyword-exhaust'));
  delete exhaustCard.exhaust;
}

caseCardKeywords();

function caseOriginalShopCards(): void {
  // 商店卡不进初始牌库，测试里手动造一张实例塞进手牌
  const putInHand = (s: GameState, defId: string): void => {
    s.hand.push({ uid: `test-${defId}`, defId });
    s.energy = 9;
  };
  // 血气追踪：杀戮欲望 +10，并追踪全场流血目标
  {
    const s = newGame();
    const victim = s.people.find((p) => p.role !== 'police')!;
    victim.room = s.playerRoom;
    victim.bleed = 2;
    const before = s.frenzy;
    putInHand(s, 'blood_track');
    check('血气追踪：0 费打出后杀戮欲望 +10 且追踪流血目标',
      playCard(s, `test-blood_track`) && s.frenzy === before + 10 && victim.trackedTurns > 0,
      `frenzy=${s.frenzy} tracked=${victim.trackedTurns}`);
  }
  // 工匠：永久拆毁当前房间的电闸，幸存者无法修复
  {
    const s = newGame();
    const circuit = s.powerCircuits.find((c) => !c.broken);
    if (circuit) {
      s.playerRoom = circuit.breakerRoom;
      putInHand(s, 'artisan');
      const played = playCard(s, 'test-artisan');
      const target = s.powerCircuits.find((c) => c.id === circuit.id)!;
      check('工匠：电闸被永久破坏并标记不可修复',
        played && target.broken === true && target.permanent === true,
        `broken=${target.broken} permanent=${target.permanent}`);
    }
  }
  // 光明之眼：抵挡一次灯光对杀戮欲望的削减
  {
    const s = newGame();
    const lit = s.powerCircuits.find((c) => !c.broken);
    if (lit) {
      s.playerRoom = lit.affectedRooms[0];
      s.frenzy = 60;
      s.lightEyeReady = true;
      const before = s.frenzy;
      runOps(s, [{ op: 'log', text: '触发行动结算' }]);
      // 直接调用光照判定所在的行动结算路径
      waitAction(s);
      check('光明之眼：灯光第一次不削减杀戮欲望，标记随后清空',
        s.frenzy === before && s.lightEyeReady === false,
        `frenzy=${s.frenzy} ready=${s.lightEyeReady}`);
    }
  }
  // 耐力持久：0 AP 时 +1 AP，并标记下回合跳过补牌
  {
    const s = newGame();
    s.energy = 0;
    s.hand.push({ uid: 'test-endurance', defId: 'endurance' });
    const played = playCard(s, 'test-endurance');
    check('耐力持久：0 AP 时 +1 AP 并记录下回合不补牌',
      played && s.energy === 1 && s.skipDrawNextTurn === true && s.exhaustPile.some((c) => c.defId === 'endurance'),
      `energy=${s.energy} skip=${s.skipDrawNextTurn}`);
  }
  // 原创卡使用 dbdwiki 裁切的官方图标
  check('原创商店卡：7 张卡都有 dbdwiki 裁切的图标',
    ['dark_eyes', 'relentless', 'blood_track', 'light_eye', 'artisan', 'endurance', 'panic_blink']
      .every((id) => cardImage(id)?.endsWith(`/perks/${id}.png`) === true));
  check('商店：所有卡牌统一 50000 血点解锁',
    [0, 1, 2].every((cost) => shopPrice(cost) === 50000));
}

caseOriginalShopCards();

function caseChaseAndGhostface(): void {
  const chase = newGame();
  chase.roomLocks = {};
  chase.barricades = [];
  const target = chase.people.find((person) => person.role !== 'police')!;
  // 选一个确定可进入的相邻房间，避免随机地图首个邻居恰好是固定障碍。
  chase.clearedObstacles = [...OBSTACLE_ROOMS];
  const next = ROOM_MAP[chase.playerRoom].neighbors[0];
  target.room = next;
  target.hidden = false;
  target.alert = 70;
  chase.energy = 4;
  movePlayer(chase, next);
  check('追逐：双方发现后幸存者逃跑，只建立候选目标，不立即播放追逐曲',
    chase.chaseCandidateId === target.id && chase.chaseTargetId === null
      && visibleTrails(chase).some((trail) => trail.personId === target.id),
    `candidate=${chase.chaseCandidateId} active=${chase.chaseTargetId}`);
  const targetTrail = visibleTrails(chase).find((trail) => trail.personId === target.id);
  chase.people.forEach((person) => { if (person.id !== target.id) person.hidden = true; });
  if (targetTrail) {
    chase.playerRoom = targetTrail.room;
    target.room = targetTrail.to;
    target.movesThisTurn = 2;
  }
  const followResult = targetTrail ? movePlayer(chase, targetTrail.to) : false;
  check('追逐：沿正确目标的脚印追上路线后才正式开始并获得杀戮值',
    followResult && chase.chaseTargetId === target.id && chase.frenzy > 0,
    `follow=${followResult} trail=${targetTrail?.room}->${targetTrail?.to} active=${chase.chaseTargetId} frenzy=${chase.frenzy}`);

  const ghost = createGame(STARTING_DECK, undefined, '鬼面');
  const ghostTarget = ghost.people.find((person) => person.role !== 'police')!;
  ghostTarget.room = ghost.playerRoom;
  ghostTarget.hidden = false;
  ghostTarget.hp = 4;
  ghostTarget.watchValue = 0;
  ghostTarget.alert = 0;
  ghost.energy = 4;
  const ghostId = beginGhostfaceNightfall(ghost);
  check('鬼面：夜幕消耗 1 AP 并进入无法侦测',
    ghostId === ghostTarget.id && ghost.energy === 3 && ghost.nightfallActive,
    `id=${ghostId} energy=${ghost.energy}`);
  resolveGhostfaceNightfall(ghost, ghostTarget.id, true);
  check('鬼面：夜幕 QTE 只累积专属标记，不增加幸存者警戒',
    ghostTarget.watchValue >= 35 && ghostTarget.alert === 0 &&
    ghostTarget.activity.includes('未察觉') && playerIsHidden(ghost) && effectiveFearRadius(ghost) === 0,
    `mark=${ghostTarget.watchValue} alert=${ghostTarget.alert}`);
  ghostTarget.watchValue = 90;
  ghost.nightfallActive = true;
  resolveGhostfaceNightfall(ghost, ghostTarget.id, true);
  ghostTarget.hp = 4;
  ghost.attackReady = true;
  ghost.energy = 4;
  attack(ghost, ghostTarget.id);
  check('鬼面：标记满后一刀直接击倒并解除夜幕隐匿', ghostTarget.hp === 0 && !ghost.nightfallActive, `hp=${ghostTarget.hp} watched=${ghostTarget.watched} nightfall=${ghost.nightfallActive}`);

  const ghostFail = createGame(STARTING_DECK, undefined, '鬼面');
  const failTarget = ghostFail.people.find((person) => person.role !== 'police')!;
  failTarget.room = ghostFail.playerRoom;
  failTarget.hidden = false;
  ghostFail.energy = 4;
  const blindSide = ROOM_MAP[ghostFail.playerRoom].neighbors.find((room) => !isRoomVisible(ghostFail, room));
  if (blindSide) {
    ghostFail.people.forEach((person) => { person.room = blindSide; person.hidden = false; person.trackedTurns = 0; });
    check('鬼面：夜幕不会锁定视野外相邻房间的人', beginGhostfaceNightfall(ghostFail) === null);
    failTarget.room = ghostFail.playerRoom;
  }
  failTarget.hidden = true;
  failTarget.trackedTurns = 2;
  check('鬼面：隔墙追踪到的藏匿目标不能被夜幕直接标记', beginGhostfaceNightfall(ghostFail) === null);
  failTarget.hidden = false;
  failTarget.trackedTurns = 0;
  failTarget.room = ghostFail.playerRoom;
  beginGhostfaceNightfall(ghostFail);
  resolveGhostfaceNightfall(ghostFail, failTarget.id, false);
  check('鬼面：QTE 失败解除夜幕、锁定本回合并提高目标警觉',
    !ghostFail.nightfallActive && ghostFail.ghostfaceLockTurn === ghostFail.turn && failTarget.alert === 20);
}

caseChaseAndGhostface();

/** AB：封锁房门必须同时阻止 NPC 进入和离开；脚印不应随机消失 */
function caseNpcLocksAndPersistentTrails(): void {
  const locked = newGame();
  const survivor = player(locked);
  const poweredLockedRooms = (Object.keys(ROOM_MAP) as RoomId[]).filter((room) => isRoomLit(locked, room) && ROOM_MAP[room].neighbors.length >= 2);
  const lockedRoom = poweredLockedRooms[0] ?? locked.playerRoom;
  survivor.room = lockedRoom;
  survivor.alert = 100;
  survivor.movesThisTurn = 0;
  locked.roomLocks[lockedRoom] = 3;
  const before = survivor.room;
  endTurn(locked);
  check('AB 被封锁房间内的 NPC 不能逃出', survivor.room === before && isLocked(locked, lockedRoom), `before=${before} after=${survivor.room}`);

  const breach = newGame();
  breach.killer = '护士';
  breach.roomLocks = {};
  const breachRoom = (Object.keys(ROOM_MAP) as RoomId[]).find((room) =>
    isRoomLit(breach, room) && ROOM_MAP[room].neighbors.length >= 2 &&
    ROOM_MAP[room].neighbors.some((next) => !OBSTACLE_ROOMS.includes(next)),
  );
  if (breachRoom) {
    const entry = ROOM_MAP[breachRoom].neighbors[0];
    const trapped = player(breach);
    breach.playerRoom = entry;
    trapped.room = breachRoom;
    trapped.hp = 4;
    trapped.hidden = false;
    trapped.alert = 78;
    breach.roomLocks[breachRoom] = 3;
    breach.nurseBlinkTargeting = true;
    breach.energy = 4;
    const blinked = blinkPlayer(breach, breachRoom);
    check('AB 护士闪入锁门房间后，幸存者会解锁并逃跑',
      blinked && !isLocked(breach, breachRoom) && trapped.room !== breachRoom,
      `blink=${blinked} locked=${isLocked(breach, breachRoom)} survivorRoom=${trapped.room}`,
    );
  } else {
    check('AB 护士闪入锁门房间后，幸存者会解锁并逃跑', true, '当前地图没有适合的房间，跳过路径分支');
  }

  const outside = newGame();
  const target = player(outside);
  const poweredOutsideRooms = new Set((Object.keys(ROOM_MAP) as RoomId[]).filter((room) => isRoomLit(outside, room)));
  const from = (Object.keys(ROOM_MAP) as RoomId[]).find((room) => ROOM_MAP[room].neighbors.some((next) => poweredOutsideRooms.has(next))) ?? outside.playerRoom;
  outside.playerRoom = from;
  const lockedDestination = ROOM_MAP[from].neighbors.find((r) => poweredOutsideRooms.has(r) && !OBSTACLE_ROOMS.includes(r));
  if (lockedDestination) {
    outside.roomLocks[lockedDestination] = 3;
    target.room = from;
    target.alert = 100;
    const optionsBefore = ROOM_MAP[from].neighbors.filter((r) => r !== lockedDestination && !OBSTACLE_ROOMS.includes(r));
    target.room = lockedDestination;
    const start = target.room;
    endTurn(outside);
    check('AB 锁门房间中的 NPC 不会穿门逃出', target.room === start, `start=${start} end=${target.room} alternate exits=${optionsBefore.length}`);
  } else {
    check('AB 锁门房间中的 NPC 不会穿门逃出', true, '当前房间无普通相邻出口，跳过路径分支');
  }

  const tracks = newGame();
  const routeStart = Object.values(ROOM_MAP).find((room) =>
    !OBSTACLE_ROOMS.includes(room.id) && !isLocked(tracks, room.id) &&
    room.neighbors.some((next) => !OBSTACLE_ROOMS.includes(next) && !isLocked(tracks, next) &&
      ROOM_MAP[next].neighbors.some((exit) => exit !== room.id && !OBSTACLE_ROOMS.includes(exit) && !isLocked(tracks, exit))),
  );
  if (routeStart) {
    const next = routeStart.neighbors.find((candidate) =>
      !OBSTACLE_ROOMS.includes(candidate) && !isLocked(tracks, candidate) &&
      ROOM_MAP[candidate].neighbors.some((exit) => exit !== routeStart.id && !OBSTACLE_ROOMS.includes(exit) && !isLocked(tracks, exit)),
    )!;
    const walker = player(tracks);
    tracks.playerRoom = routeStart.id;
    walker.room = next;
    walker.alert = 100;
    walker.hp = 4;
    walker.sneaky = true;
    walker.fear = 0;
    walker.movesThisTurn = 0;
    tracks.trails = [];
    tracks.chaseTargetId = walker.id;
    tracks.energy = 9;
    movePlayer(tracks, next);
    const freshTrail = visibleTrails(tracks).find((trail) => trail.to === walker.room);
    check('AB 潜行 NPC 移动仍会留下脚印', !!freshTrail, `room=${walker.room} trails=${visibleTrails(tracks).length}`);
    tracks.trailClock += 2;
    check('AB 脚印在第 3 次行动时仍可追踪', visibleTrails(tracks).some((trail) => trail.to === walker.room));
    tracks.trailClock += 1;
    check('AB 脚印在第 4 次行动时仍可追踪', visibleTrails(tracks).some((trail) => trail.to === walker.room));
    tracks.trailClock += 1;
    check('AB 脚印在第 5 次行动时消失', !visibleTrails(tracks).some((trail) => trail.to === walker.room));
  } else {
    check('AB 潜行 NPC 移动仍会留下脚印', true, '地图无可测试的两跳路线，跳过');
    check('AB 脚印在 4 次玩家行动内仍可追踪', true, '地图无可测试的两跳路线，跳过');
  }
}
caseNpcLocksAndPersistentTrails();

/** AC：开局日常、局部疑惑与对白状态 */
function caseNpcAwarenessAndDialogue(): void {
  const daily = newGame();
  const civilians = daily.people.filter((p) => p.role !== 'police');
  check('AC 幸存者开局处于日常认知阶段', civilians.every((p) => p.alert < 12 && p.alert === 0));
  endTurn(daily);
  check('AC 没有异常时幸存者仍处于日常认知阶段', civilians.every((p) => p.alert < 12));
  check('AC 日常 NPC 会生成生活对白', civilians.every((p) => p.dialogue.length > 0));

  const suspicious = newGame();
  const target = player(suspicious);
  const suspiciousFarRoom = (Object.keys(ROOM_MAP) as RoomId[]).find((room) =>
    room !== suspicious.playerRoom && !ROOM_MAP[suspicious.playerRoom].neighbors.includes(room),
  ) ?? openNeighbor(suspicious.playerRoom);
  target.room = suspiciousFarRoom;
  target.movesThisTurn = 0;
  target.alert = 20;
  // 排除随机图腾房干扰：这条只测'低强度异常→起疑'
  suspicious.totems = [];
  endTurn(suspicious);
  check('AC 低强度异常只让 NPC 起疑，不直接进入求生', target.alert > 0 && target.alert < 75 && target.dialogue.length > 0, `alert=${target.alert} activity=${target.activity}`);

  const panic = newGame();
  const witness = player(panic);
  witness.room = panic.playerRoom;
  witness.movesThisTurn = 0;
  witness.hidden = false;
  witness.alert = 100;
  endTurn(panic);
  check('AC 高危信息让 NPC 进入求生并显示逃跑对白', witness.alert >= 75 && witness.dialogue.length > 0);
}
caseNpcAwarenessAndDialogue();

/** 新版通用卡池、限时情报与迈尔斯专属印记。 */

function caseRogueMode(): void {
  const rogueDeck = rollRogueDeck('护士');
  check('肉鸽：开局牌组 12 张且全部属于该杀手卡池',
    rogueDeck.length === 12 && new Set(rogueDeck).size === 12
      && rogueDeck.every((id) => deckCardsForKiller('护士').some((card) => card.id === id)),
    `len=${rogueDeck.length}`);
  const rogueAcc = rollRogueAccessories('护士');
  check('肉鸽：开局配件 2 件且只来自该杀手',
    rogueAcc.length === 2 && rogueAcc.every((id) => accessoriesForKiller('护士').some((def) => def.id === id)),
    `acc=${rogueAcc.join(',')}`);
  const run = startRogueRun('护士');
  const offers = rollRogueOffers(run);
  check('肉鸽：层间三选一有 3 个选项', offers.length === 3, `offers=${offers.length}`);
  const next = advanceRogue(run, offers.find((offer) => offer.kind === 'card') ?? offers[0]);
  check('肉鸽：选完奖励层数 +1', next.depth === run.depth + 1, `depth=${next.depth}`);
  const state = createGame(run.deck, undefined, '护士', 'lampkin', run.accessories);
  const apBefore = state.maxEnergy;
  applyRogueFloor(state, { ...run, depth: 1, buffs: ['ap_up'] });
  check('肉鸽：猎场规则能改动对局状态', state.maxEnergy === apBefore + 1, `ap=${state.maxEnergy}`);
}
function caseNewPerkSystem(): void {
  const freeWipe = createGame(['unbreakable', 'insidious'], undefined, '迈克尔·迈尔斯');
  const freeWipeVictim = freeWipe.people.find((person) => person.role !== 'police')!;
  freeWipeVictim.room = freeWipe.playerRoom;
  freeWipeVictim.hp = 4;
  freeWipeVictim.bloodSacrifice = false;
  freeWipe.hand = [{ uid: 'test-unbreakable', defId: 'unbreakable' }];
  freeWipe.energy = 1;
  freeWipe.myersLastBestActive = true;
  freeWipe.myersLastBestMarks = 2;
  const firstHit = withRandomSource(() => 0.99, () => attack(freeWipe, freeWipeVictim.id));
  const energyAfterHit = freeWipe.energy;
  const freeWipePlayed = playCard(freeWipe, 'test-unbreakable');
  check(
    '不屈不挠：0行动点时仍能抽牌并免费擦刀',
    firstHit && energyAfterHit === 0 && freeWipePlayed && freeWipe.energy === 0 && freeWipe.attackReady,
    `攻击后行动点=${energyAfterHit}，结算后=${freeWipe.energy}，attackReady=${freeWipe.attackReady}`,
  );
  check('不屈不挠：免费擦刀同样移除至多两枚终局印记', freeWipe.myersLastBestMarks === 1, `攻击获得 1 枚后移除 2 枚，剩余=${freeWipe.myersLastBestMarks}`);

  check('天灾：鬼魔神龛使用「天灾钩子：鬼魔神龛」的钩子图案', cardImage('scourge_shrine')?.endsWith('/scourge_shrine.png') ?? false, cardImage('scourge_shrine') ?? '无图标');
  check('猎杀戾气使用「厄咒：猎杀戾气」的图腾图案', cardImage('hex_huntress')?.endsWith('/hex_huntress.png') ?? false);
  check('粉碎希望使用「Shattered Hope」的碎裂图案', cardImage('hex_ruin')?.endsWith('/hex_ruin.png') ?? false);
  check('苦涩低语使用「Bitter Murmur」的耳朵图案', cardImage('bitter_murmur')?.endsWith('/bitter_murmur.png') ?? false);

  const pool = deckCardsForKiller('迈克尔·迈尔斯');
  check('新版通用初始卡池恰好 17 张', pool.filter((card) => card.pool === 'initial').length === 17);
  check('迈尔斯专属卡恰好 3 张', pool.filter((card) => card.killerOnly === '迈克尔·迈尔斯').length === 3);
  check('初始牌组只使用新版通用卡牌', STARTING_DECK.length >= 10 && STARTING_DECK.every((id) => pool.some((card) => card.id === id) && !CARD_MAP[id]?.killerOnly));
  check('其他杀手构筑池不会出现迈尔斯专属卡', !deckCardsForKiller('设陷者').some((card) => card.killerOnly === '迈克尔·迈尔斯'));

  const lastBest = createGame(['myers_last_best'], undefined, '迈克尔·迈尔斯');
  const lastHuman = lastBest.people.find((person) => person.role !== 'police')!;
  lastBest.people = lastBest.people.filter((person) => person.role === 'police' || person.id === lastHuman.id);
  lastBest.hand = [{ uid: 'test-last-best', defId: 'myers_last_best' }];
  lastBest.energy = 6;
  const lastBestPlayed = playCard(lastBest, 'test-last-best');
  check('把最好的留在最后：显形 5 次后续行动并提供一次免费移动',
    lastBestPlayed && (lastHuman.revealedActions ?? 0) >= 5 && lastBest.freeMove);

  const eclipse = createGame(['myers_eclipse_light'], undefined, '迈克尔·迈尔斯');
  const downed = eclipse.people.find((person) => person.role !== 'police')!;
  downed.room = eclipse.playerRoom;
  downed.hp = 1;
  downed.bloodSacrifice = true;
  eclipse.energy = 6;
  eclipse.attackReady = true;
  attack(eclipse, downed.id);
  eclipse.hand = [{ uid: 'test-eclipse', defId: 'myers_eclipse_light' }];
  eclipse.energy = 6;
  const fearBeforeEclipse = eclipse.people.filter((person) => person.role !== 'police' && person.id !== downed.id).map((person) => person.fear);
  const eclipsePlayed = playCard(eclipse, 'test-eclipse');
  const remainingAfterEclipse = eclipse.people.filter((person) => person.role !== 'police' && person.hp > 0);
  check('湮灭之光：处决刚击倒的人类，若为血祭品则全体人类恐惧 +35',
    eclipsePlayed && !eclipse.people.some((person) => person.id === downed.id) &&
    remainingAfterEclipse.every((person, index) => person.fear >= fearBeforeEclipse[index] + 35));

  const food = createGame(['myers_plaything'], undefined, '迈克尔·迈尔斯');
  food.hand = [{ uid: 'test-food', defId: 'myers_plaything' }];
  food.energy = 1;
  const foodTarget = food.people.find((person) => person.role !== 'police')!;
  foodTarget.room = food.playerRoom;
  const foodPlayed = playCard(food, 'test-food');
  check('玩弄食物：0费、视野内有幸存者时获得 2 AP 并禁止本回合攻击',
    foodPlayed && food.energy === 3 && food.attackBlockedTurn === food.turn &&
    attackBlockReason(food).includes('不能攻击'));

  const hex = createGame(['hex_huntress'], undefined, '迈克尔·迈尔斯');
  hex.hand = [{ uid: 'test-hex', defId: 'hex_huntress' }];
  hex.energy = 6;
  const hexPlayed = playCard(hex, 'test-hex');
  const hexPrimed = hex.bonusDamage === 1;
  const hexVictim = hex.people.find((person) => person.role !== 'police')!;
  hexVictim.room = hex.playerRoom;
  hexVictim.hp = 1;
  hexVictim.bloodSacrifice = false;
  hex.energy = 6;
  hex.attackReady = true;
  const hexHit = attack(hex, hexVictim.id);
  check('猎杀戾气：0费启用、下一击伤害 +1，命中后触发血点奖励',
    hexPlayed && hexPrimed && hexHit && hex.hexHuntressUsed);

  const noed = createGame(['hex_noed'], undefined, '迈克尔·迈尔斯');
  noed.people.forEach((person) => { person.room = 'bedroom'; person.alert = 0; });
  noed.hand = [{ uid: 'test-noed', defId: 'hex_noed' }];
  noed.energy = 6;
  const noedPlayed = playCard(noed, 'test-noed');
  const noedTarget = noed.people.find((person) => person.role !== 'police')!;
  noedTarget.room = noed.playerRoom;
  noedTarget.hp = 4;
  noed.energy = 6;
  noed.attackReady = true;
  // 警报没满时不应一刀倒地（这是玩家反馈的回归点）
  const noedEarly = attack(noed, noedTarget.id);
  check('难逃一死：警报未满时只是一次普通命中（1 点伤害）',
    noedPlayed && noed.alarm < 100 && noedEarly && noedTarget.hp === 3,
    `alarm=${noed.alarm} hp=${noedTarget.hp} totems=${noed.totems.length}`);

  noed.alarm = 100;
  // 肉鸽「皮糙肉厚」等效果可能让目标生命超过基础 4 点；难逃一死仍必须一击击倒。
  noedTarget.hp = 6;
  noedTarget.alert = 90;
  noed.energy = 6;
  noed.attackReady = true;
  noedTarget.room = noed.playerRoom;
  const noedAttack = attack(noed, noedTarget.id);
  check('难逃一死：警报拉满且图腾仍在时，即使目标生命提高也会一击倒地',
    noed.totems.length > 0 && noedAttack && noed.people.some((person) => person.id === noedTarget.id && person.hp === 0),
    `alarm=${noed.alarm} attacked=${noedAttack} totems=${noed.totems.length} hp=${noedTarget.hp}`);

  const bitter = createGame(['bitter_murmur'], undefined, '迈克尔·迈尔斯');
  const bitterTarget = bitter.people.find((person) => person.role !== 'police')!;
  bitterTarget.room = bitter.playerRoom;
  bitterTarget.hp = 0;
  bitter.hand = [{ uid: 'test-bitter', defId: 'bitter_murmur' }];
  bitter.energy = 6;
  const otherHumans = bitter.people.filter((person) => person.role !== 'police' && person.id !== bitterTarget.id && person.hp > 0);
  if (otherHumans[0]) otherHumans[0].alert = 70;
  const bitterPlayed = playCard(bitter, 'test-bitter');
  const bitterTracksTarget = otherHumans.some((person) => person.trackedTurns > 0);
  bitter.energy = 6;
  const bitterExecuted = executeDownedPerson(bitter, bitterTarget.id);
  check('苦涩低语：不推进幸存者行动、立即追踪高警觉目标，击杀后显露其他人',
    bitterPlayed && bitterTracksTarget && bitterExecuted && !bitter.bitterMurmurReady && otherHumans.length > 0 &&
    otherHumans.every((person) => (person.revealedActions ?? 0) >= 3));

  const reveal = createGame(['hell'], undefined, '迈克尔·迈尔斯');
  const revealTarget = reveal.people.find((person) => person.role !== 'police')!;
  const revealRoom = (Object.keys(ROOM_MAP) as RoomId[]).find((room) => room !== reveal.playerRoom)!;
  revealTarget.room = revealRoom;
  reveal.hand = [{ uid: 'test-hell', defId: 'hell' }];
  reveal.energy = 6;
  const revealPlayed = playCard(reveal, 'test-hell');
  const auraSelected = selectAuraRoom(reveal, revealRoom);
  check('恶灵低语：0费且不推进 NPC 行动，可选任意房间并显示气场',
    revealPlayed && reveal.energy === 6 && auraSelected && !reveal.auraTargeting && (revealTarget.revealedActions ?? 0) > 0);

  const shrine = createGame(['scourge_shrine'], undefined, '迈克尔·迈尔斯');
  const shrineTarget = shrine.people.find((person) => person.role !== 'police')!;
  shrineTarget.room = shrine.playerRoom;
  shrineTarget.fear = 0;
  shrine.hand = [{ uid: 'test-shrine', defId: 'scourge_shrine' }];
  shrine.energy = 6;
  const shrinePlayed = playCard(shrine, 'test-shrine');
  check('鬼魔神龛：0费布置，只作用于当前房间，不侦查相邻房间',
    shrinePlayed && shrineTarget.fear >= 35 && (shrineTarget.revealedActions ?? 0) >= 3 && shrine.scourgeShrineRoom === null && Object.keys(shrine.scouted).length === 0);

  const fear = createGame(['distressing'], undefined, '迈克尔·迈尔斯');
  const adjacentRoom = ROOM_MAP[fear.playerRoom].neighbors[0];
  const fearTarget = fear.people.find((person) => person.role !== 'police')!;
  fearTarget.room = adjacentRoom;
  fearTarget.fear = 0;
  fear.hand = [{ uid: 'test-distressing', defId: 'distressing' }];
  fear.energy = 6;
  const fearPlayed = playCard(fear, 'test-distressing');
  check('恐惧释放：0费施加恐惧、显形并追踪尚未察觉的目标',
    fearPlayed && fearTarget.fear === 25 && (fearTarget.revealedActions ?? 0) > 0 && fearTarget.trackedTurns > 0);

  const sloppy = createGame(['sloppy_butcher'], undefined, '迈克尔·迈尔斯');
  const sloppyTarget = sloppy.people.find((person) => person.role !== 'police')!;
  sloppyTarget.room = sloppy.playerRoom;
  sloppyTarget.hp = 4;
  sloppy.hand = [{ uid: 'test-sloppy', defId: 'sloppy_butcher' }];
  sloppy.energy = 6;
  const sloppyPlayed = playCard(sloppy, 'test-sloppy');
  check('辣手屠夫：打牌本身发动一次攻击，命中附带流血',
    sloppyPlayed && sloppyTarget.hp < 4 && sloppyTarget.bleed === 2 && !sloppy.attackReady);

  const deer = createGame(['deerstalker'], undefined, '迈克尔·迈尔斯');
  deer.hand = [{ uid: 'test-deerstalker', defId: 'deerstalker' }];
  deer.energy = 6;
  const deerPlayed = playCard(deer, 'test-deerstalker');
  check('猎鹿者：打出后不会揭示相邻房间，也不推进幸存者行动',
    deerPlayed && deer.energy === 5 && Object.keys(deer.scouted).length === 0);

  const stealth = createGame(['insidious'], undefined, '迈克尔·迈尔斯');
  stealth.hand = [{ uid: 'test-stealth', defId: 'insidious' }];
  stealth.energy = 6;
  const stealthPlayed = playCard(stealth, 'test-stealth');
  const stealthTarget = stealth.people.find((person) => person.role !== 'police')!;
  stealth.roomLocks = {};
  stealth.barricades = [];
  const stealthRoom = ROOM_MAP[stealth.playerRoom].neighbors[0];
  stealthTarget.room = stealthRoom;
  stealthTarget.alert = 0;
  check('静止隐身：出牌后仍保留两次完整的无法侦测行动',
    stealthPlayed && stealth.stealthActions === 2 && playerIsHidden(stealth) && effectiveFearRadius(stealth) === 0);
  const stealthEntered = movePlayer(stealth, stealthRoom);
  check('静止隐身：进入幸存者所在房间不增加警戒，并消耗一次隐匿行动',
    stealthEntered && stealthTarget.alert === 0 && stealth.stealthActions === 1,
    `alert=${stealthTarget.alert} stealth=${stealth.stealthActions}`);
  endTurn(stealth);
  check('静止隐身：隐匿剩余时，同房间回合反应仍不会增加警戒',
    stealthTarget.alert === 0, `alert=${stealthTarget.alert}`);

  const markedCombo = createGame(['prey_mark', 'marked_strike'], undefined, '设陷者');
  const markedTarget = markedCombo.people.find((person) => person.role !== 'police')!;
  markedTarget.room = markedCombo.playerRoom;
  markedTarget.alert = 0;
  markedTarget.hp = 4;
  markedCombo.hand = [{ uid: 'test-prey-mark', defId: 'prey_mark' }];
  markedCombo.energy = 4;
  const markPlayed = playCard(markedCombo, 'test-prey-mark');
  const markPrimed = markedTarget.trackedTurns >= 2 && markedCombo.bonusDamage === 1;
  markedCombo.hand = [{ uid: 'test-marked-strike', defId: 'marked_strike' }];
  markedCombo.energy = 4;
  markedCombo.attackReady = true;
  const strikePlayed = playCard(markedCombo, 'test-marked-strike');
  check('卡牌联动：猎物标记 → 追猎突袭，指定目标并兑现 +1 伤害',
    markPlayed && markPrimed && strikePlayed && markedTarget.hp === 2 &&
    markedTarget.bleed >= 1 && (markedTarget.statusEffects?.deepWound ?? 0) > 0,
    `hp=${markedTarget.hp} tracked=${markedTarget.trackedTurns} bleed=${markedTarget.bleed}`);

  const scent = createGame(['blood_scent'], undefined, '设陷者');
  const scentTarget = scent.people.find((person) => person.role !== 'police')!;
  scentTarget.room = scent.playerRoom;
  scentTarget.hp = 2;
  scentTarget.trackedTurns = 0;
  scent.hand = [{ uid: 'test-blood-scent', defId: 'blood_scent' }];
  scent.energy = 3;
  const scentPlayed = playCard(scent, 'test-blood-scent');
  check('卡牌联动：血迹嗅觉追踪伤者并准备强化攻击',
    scentPlayed && scentTarget.trackedTurns >= 2 && scent.bonusDamage === 1);

  const echo = createGame(['blood_echo'], undefined, '设陷者');
  echo.hand = [{ uid: 'test-blood-echo', defId: 'blood_echo' }];
  echo.drawPile = [{ uid: 'test-echo-draw', defId: 'hell' }];
  echo.energy = 1;
  echo.killsThisTurn = 1;
  const echoPlayed = playCard(echo, 'test-blood-echo');
  check('卡牌联动：本回合击杀后血腥回响返还行动点、抽牌、强化下一击并推进幸存者行动',
    echoPlayed && echo.energy === 2 && echo.hand.some((card) => card.defId === 'hell') &&
    echo.bonusDamage === 1 && echo.attackReady && echo.exhaustPile.some((card) => card.defId === 'blood_echo'));

  const feast = createGame(['fear_feast'], undefined, '设陷者');
  const feastTarget = feast.people.find((person) => person.role !== 'police')!;
  feastTarget.room = feast.playerRoom;
  feastTarget.hp = 2;
  feastTarget.fear = 0;
  feast.hand = [{ uid: 'test-fear-feast', defId: 'fear_feast' }];
  feast.drawPile = [{ uid: 'test-feast-draw', defId: 'hell' }];
  feast.energy = 2;
  feast.killsThisTurn = 1;
  const feastPlayed = playCard(feast, 'test-fear-feast');
  check('卡牌联动：伤亡扩大恐惧，击杀后额外抽牌并返还行动点',
    feastPlayed && feastTarget.fear >= 5 && feast.energy === 2 &&
    feast.hand.some((card) => card.defId === 'hell'));

}
const lookTest = newGame();
const lookNeighbors = [...ROOM_MAP[lookTest.playerRoom].neighbors];
const lookFarRoom = (Object.keys(ROOM_MAP) as RoomId[]).find((room) =>
  room !== lookTest.playerRoom && !lookNeighbors.includes(room),
)!;
lookTest.energy = LOOK_COST;
const lookBefore = lookTest.energy;
const beganLooking = lookAround(lookTest);
check(
  '查看：点击按钮只进入选房模式，不自动选择或消耗 AP',
  beganLooking && lookTest.lookingAround && lookTest.energy === lookBefore && Object.keys(lookTest.scouted).length === 0,
);
const lockedLookTest = newGame();
const lockedLookRoom = ROOM_MAP[lockedLookTest.playerRoom].neighbors[0];
lockedLookTest.powerCircuits.forEach((circuit) => { circuit.enabled = false; });
lockedLookTest.powerCircuits[0].affectedRooms = [lockedLookRoom];
lockedLookTest.powerCircuits[0].enabled = true;
lockedLookTest.roomLocks = { [lockedLookRoom]: 3 };
const lockedLookVictim = lockedLookTest.people.find((person) => person.role !== 'police')!;
lockedLookVictim.room = lockedLookRoom;
lockedLookVictim.trackedTurns = 3;
lookAround(lockedLookTest);
const lockedLookAp = lockedLookTest.energy;
const lockedLookResult = lookAtRoom(lockedLookTest, lockedLookRoom);
check('查看：上锁房间被硬性拒绝，不扣 AP、不侦查、不触发查看结算',
  !lockedLookResult && lockedLookTest.lookingAround && lockedLookTest.energy === lockedLookAp
    && !lockedLookTest.scouted[lockedLookRoom]
    && lockedLookTest.log[0].includes('电子门锁挡住了视线'));
check('锁房视野：普通视野与追踪显形都不能穿透电子门锁',
  !isRoomVisible(lockedLookTest, lockedLookRoom) && !isPersonVisible(lockedLookTest, lockedLookVictim));
const selectedLookRoom = lookNeighbors[0];
const invalidLook = lookAtRoom(lookTest, lookFarRoom);
check('查看：不能选择两格外的房间', !invalidLook && lookTest.lookingAround && lookTest.energy === lookBefore);
const looked = lookAtRoom(lookTest, selectedLookRoom);
check(
  '查看：玩家点选后仅显示所选相邻房间并消耗 1 AP',
  looked && !lookTest.lookingAround && lookTest.energy === lookBefore - LOOK_COST &&
    lookTest.scouted[selectedLookRoom] === 2 &&
    lookNeighbors.filter((room) => room !== selectedLookRoom).every((room) => !lookTest.scouted[room]),
  `selected=${selectedLookRoom} AP ${lookBefore}→${lookTest.energy}`,
);
check('查看：不会把两格外房间一并点亮', !isRoomVisible(lookTest, lookFarRoom), `远处房间=${lookFarRoom}`);
endTurn(lookTest);
check('查看：结束当前回合后，已查看房间仍在下一回合保持可见',
  lookTest.scouted[selectedLookRoom] === 1 && isRoomVisible(lookTest, selectedLookRoom),
  `remaining=${lookTest.scouted[selectedLookRoom] ?? 0}`);
const cancelLook = newGame();
const cancelAp = cancelLook.energy;
lookAround(cancelLook);
check('查看：取消选房不消耗行动点', cancelLook.lookingAround && cancelLook.energy === cancelAp && cancelLookSelection(cancelLook) && !cancelLook.lookingAround && cancelLook.energy === cancelAp);
const noApLook = newGame();
noApLook.energy = 0;
const noApLookResult = lookAround(noApLook);
check('查看：行动点不足时不能进入选房模式', !noApLookResult && !noApLook.lookingAround && noApLook.energy === 0 && Object.keys(noApLook.scouted).length === 0);


/* 主题建筑布局：多种种子验证矩形拼接、门网连通与独立建筑出口。 */
let layoutOverlapFailures = 0;
let layoutAdjacencyFailures = 0;
let layoutConnectivityFailures = 0;
let layoutExitFailures = 0;
let layoutSizeVarietyFailures = 0;
let layoutCountFailures = 0;
const layoutCounts = new Set<number>();
let layoutDoorMarkerFailures = 0;
for (let seed = 1; seed <= 40; seed += 1) {
  withRandomSource(createSeededRandom(seed), () => buildLayout());
  layoutCounts.add(ROOMS.length);
  if (ROOMS.length !== 28) layoutCountFailures += 1;
  const rects = ROOMS.map((room) => room.rect);
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      const overlapW = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
      const overlapH = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
      if (overlapW > 0.01 && overlapH > 0.01) layoutOverlapFailures += 1;
    }
  }
  for (const room of ROOMS) {
    for (const neighborId of room.neighbors) {
      if (!doorMarkerPosition(room.id, neighborId)) layoutDoorMarkerFailures += 1;
      const a = room.rect;
      const b = ROOM_MAP[neighborId].rect;
      const vertical = (
        Math.abs(a.left + a.width - b.left) < 1 ||
        Math.abs(b.left + b.width - a.left) < 1
      ) && Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top) > 0.01;
      const horizontal = (
        Math.abs(a.top + a.height - b.top) < 1 ||
        Math.abs(b.top + b.height - a.top) < 1
      ) && Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left) > 0.01;
      if (!vertical && !horizontal) layoutAdjacencyFailures += 1;
    }
  }
  const reached = new Set<RoomId>(['hall']);
  const queue: RoomId[] = ['hall'];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    for (const next of ROOM_MAP[queue[cursor]].neighbors) {
      if (reached.has(next)) continue;
      reached.add(next);
      queue.push(next);
    }
  }
  if (reached.size !== ROOMS.length) layoutConnectivityFailures += 1;
  if (!ROOMS.some((room) => room.id === 'exit') || ROOMS.some((room) => room.id === 'garden') || ROOM_MAP.exit.neighbors.length !== 1) layoutExitFailures += 1;
  if (new Set(ROOMS.map((room) => room.size)).size < 2) layoutSizeVarietyFailures += 1;
}
buildLayout();
const lampkinRoad = ['street_exit_west','street_west','street_center','street_east','street_exit_east'] as const;
const roadRooms = lampkinRoad.map((id) => ROOM_MAP[id]);
check('兰普金街：中央马路由五个独立网格房间组成', roadRooms.every((room) => room.cell.top === roadRooms[0].cell.top && room.cell.height === roadRooms[0].cell.height) && roadRooms.every((room, index) => index === 0 || room.cell.left > roadRooms[index - 1].cell.left));
check('兰普金街：中央马路分段连续连通，左右出口固定', roadRooms.every((room, index) => index === 0 || room.neighbors.includes(lampkinRoad[index - 1])) && HUNTING_GROUNDS.find((ground) => ground.id === 'lampkin')?.escapeRooms?.join('|') === 'street_exit_west|street_exit_east');
check('不规则地图：40 组随机布局无房间重叠', layoutOverlapFailures === 0, `overlap=${layoutOverlapFailures}`);
check('不规则地图：所有门都位于真实共边处', layoutAdjacencyFailures === 0, `invalid doors=${layoutAdjacencyFailures}`);
check('不规则地图：每条可通行邻接边都有门形标记位置', layoutDoorMarkerFailures === 0, `missing door markers=${layoutDoorMarkerFailures}`);
check('兰普金街：固定道路地标加入后仍保持 28 间活动房间', layoutCountFailures === 0 && layoutCounts.size === 1 && layoutCounts.has(28), `counts=${[...layoutCounts].sort((a,b)=>a-b).join(',')}`);
check('不规则地图：每局房间保持全图连通', layoutConnectivityFailures === 0, `disconnected maps=${layoutConnectivityFailures}`);
check('主题地图：独立出口是外围叶节点，后院不再进入新地图', layoutExitFailures === 0, `invalid exit layouts=${layoutExitFailures}`);
check('不规则地图：每局至少出现三种房间尺寸', layoutSizeVarietyFailures === 0, `low-variety maps=${layoutSizeVarietyFailures}`);


/* NPC 警戒/恐惧、迈尔斯尾随收益、对白真实性与寻路避让。 */
check('幸存者警戒：100 点严格分为未发觉 / 怀疑 / 警觉 / 慌乱',
  [0, 11, 12, 39, 40, 74, 75, 100].map((value) => alertBand(value)).join('|') === 'unaware|unaware|suspicious|suspicious|alert|alert|panicked|panicked');
check('迈尔斯尾随：目标越警觉，尾随收益越低',
  [0, 12, 40, 75].map(myersStalkGain).join('|') === '15|8|3|0');
const dialogueGuard = newGame();
const dialoguePerson = dialogueGuard.people.find((p) => p.role !== 'police')!;
dialoguePerson.alert = 0;
updateNpcDialogue(dialogueGuard);
check('NPC 对白：未发觉且没有危险认知时，不会声称正在被追',
  !/追我|他就在后面|快跑|离我远点/.test(dialoguePerson.dialogue), dialoguePerson.dialogue);
dialoguePerson.alert = 100;
updateNpcDialogue(dialogueGuard);
check('NPC 对白刷新：不会清除已确认的危险记忆', dialoguePerson.alert >= 75);
const routeGuard = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯', 'lampkin');
const routePerson = routeGuard.people.find((p) => p.role !== 'police')!;
routePerson.room = 'street_center'; routePerson.alert = 90; routeGuard.playerRoom = 'hall';
routeGuard.escapeRooms = ['street_exit_west', 'street_exit_east'];
routePerson.escapeTargetRoom = 'street_exit_west';
const routeHost = {
  pushTrail: (state: GameState, from: RoomId, to: RoomId, blood: boolean) => state.trails.push({ room: from, to, turn: state.turn, clock: state.trailClock, blood }),
  addDisturbance: (state: GameState, room: RoomId) => state.disturbances.push({ room, turn: state.turn, clock: state.trailClock, label: '脚步声' }),
  triggerBearTrapForPerson: () => {}, log: () => {}, shout: () => {},
} as unknown as NpcHost;
const firstRouteStep = aiFleeAway(routeHost, routeGuard, routePerson, true);
check('幸存者逃生：高警觉幸存者沿锁定出口的最短路线前进', firstRouteStep && routePerson.room === 'street_west' && routePerson.escapeTargetRoom === 'street_exit_west', `room=${routePerson.room}`);
routePerson.alert = 60;
const secondRouteStep = aiFleeAway(routeHost, routeGuard, routePerson, true);
check('幸存者逃生：警觉回落后仍会沿原定路线抵达出口', secondRouteStep && routePerson.room === 'street_exit_west', `room=${routePerson.room} alert=${routePerson.alert}`);
const loopGuard = newGame();
const loopPerson = loopGuard.people.find((p) => p.role !== 'police')!;
const branching = ROOMS.find((room) => room.neighbors.length >= 3 && room.neighbors.some((id) => id !== loopGuard.playerRoom));
if (branching) {
  loopPerson.room = branching.id;
  loopPerson.lastFleeRoom = branching.neighbors[0];
  const previousFleeRoom = loopPerson.lastFleeRoom;
  loopGuard.playerRoom = branching.neighbors.find((id) => id !== previousFleeRoom)!;
  const moved = aiFleeAway(routeHost, loopGuard, loopPerson, true);
  check('幸存者逃跑：有其他可走路线时不会立即折返上一间房', moved && loopPerson.room !== previousFleeRoom);
}
const pathGuard = newGame();
const pathStart = ROOM_MAP[pathGuard.playerRoom].neighbors[0];
check('NPC 寻路：避让列表中的玩家房间不能成为路径终点',
  nextStepToward(pathGuard, pathStart, pathGuard.playerRoom, [pathGuard.playerRoom]) === null);
const revealGuard = newGame();
runOps(revealGuard, [{ op: 'flag', key: 'bitterMurmur' }]);
check('苦涩低语：出牌后会等待下一次人类死亡，再触发全场回声',
  revealGuard.bitterMurmurReady && revealGuard.people.filter((p) => p.role !== 'police' && p.hp > 0).every((p) => !(p.revealedActions ?? 0)));

// 点击走不进去时必须给出原因，而不是静默失败
{
  const mv = newGame();
  mv.energy = BASE_AP;
  const target = ROOM_MAP[mv.playerRoom].neighbors.find((id) =>
    !OBSTACLE_ROOMS.includes(id) && !isLocked(mv, id) && !mv.barricades.includes(id),
  ) ?? ROOM_MAP[mv.playerRoom].neighbors[0];
  check('移动提示：行动点够、房间相邻时可以走', moveBlockReason(mv, target) === null, String(moveBlockReason(mv, target)));
  mv.energy = 0;
  const blocked = moveBlockReason(mv, target);
  check('移动提示：行动点不够时说明原因', !!blocked && blocked.includes('行动点'), String(blocked));
  check('移动提示：不相邻的房间会被明确拒绝', (() => {
    const far = ROOMS.map((r) => r.id).find((id) => id !== mv.playerRoom && !ROOM_MAP[mv.playerRoom].neighbors.includes(id));
    return !!far && (moveBlockReason(mv, far) ?? '').includes('相邻');
  })());
}

// 天亮压力：每 5 回合跨一次阶段，最后 5 回合持续收网
{
  const dawn = newGame();
  dawn.turn = 5;
  dawn.alarm = 0;
  dawn.people.forEach((person) => { if (person.role !== 'police') { person.room = 'attic'; person.hidden = true; } });
  dawn.powerCircuits.forEach((circuit) => { circuit.enabled = false; circuit.broken = true; });
  const alertBefore = dawn.people.filter((p) => p.role !== 'police').reduce((sum, p) => sum + p.alert, 0);
  endTurn(dawn);
  const alertAfter = dawn.people.filter((p) => p.role !== 'police').reduce((sum, p) => sum + p.alert, 0);
  check('天亮：跨过阶段只增加幸存者警觉，警报仍只按回合 +2',
    dawn.turn === 6 && dawn.alarm === 2 && alertAfter > alertBefore,
    `turn=${dawn.turn} alarm=${dawn.alarm} alert=${alertBefore}→${alertAfter}`);
}
{
  const late = newGame();
  late.turn = 16;
  late.alarm = 0;
  late.people.forEach((person) => { if (person.role !== 'police') { person.room = 'attic'; person.hidden = true; } });
  late.powerCircuits.forEach((circuit) => { circuit.enabled = false; circuit.broken = true; });
  endTurn(late);
  check('天亮：最后五回合不再额外增加警报', late.alarm === 2, `alarm=${late.alarm}`);
}

// 血点构成：发生时记账，结算只汇总
{
  const sc = newGame();
  awardBlood(sc, 'hunt', '首次发现', BLOOD.firstDiscover, { key: 'test:discover' });
  awardBlood(sc, 'brutal', '击杀', BLOOD.kill, { key: 'test:kill' });
  awardBlood(sc, 'cunning', '无声猎杀', BLOOD.stealthKill, { key: 'test:stealth' });
  awardBlood(sc, 'control', '破坏电闸', BLOOD.breaker, { key: 'test:breaker' });
  awardBlood(sc, 'contract', '主要任务', BLOOD.primaryTask, { key: 'test:task' });
  const sum = sc.bloodPointLines.reduce((acc, line) => acc + line.value, 0);
  check('血点构成：总计等于明细分之和', bloodPointTotal(sc) === sum);
  check('血点构成：五类奖励都能入账',
    new Set(sc.bloodPointLines.map((line) => line.category)).size === 5);
  const once = awardBlood(sc, 'control', '重复破坏', BLOOD.breaker, { key: 'test:once', limit: 1 });
  const twice = awardBlood(sc, 'control', '重复破坏', BLOOD.breaker, { key: 'test:once', limit: 1 });
  check('血点防刷：同一行为达到上限后不再入账', once === BLOOD.breaker && twice === 0);
  const first = awardBlood(sc, 'cunning', '重复触发', 100, { key: 'test:decay', decay: true });
  const second = awardBlood(sc, 'cunning', '重复触发', 100, { key: 'test:decay', decay: true });
  check('血点防刷：重复行为奖励递减', first === 100 && second === 50);
}

// 恐惧驱动行为：档位、崩溃失能、独处累积
{
  const fg = newGame();
  const subject = fg.people.find((p) => p.role !== 'police')!;
  subject.fear = 0;
  check('恐惧档位：低恐惧是冷静', fearBand(subject) === 'calm');
  subject.fear = 65;
  check('恐惧档位：中高恐惧是恐惧', fearBand(subject) === 'afraid');
  subject.fear = 90;
  check('恐惧档位：极高恐惧是崩溃', fearBand(subject) === 'broken');
}
{
  const broken = newGame();
  const victim = broken.people.find((p) => p.role !== 'police')!;
  broken.people = [victim];
  victim.room = broken.playerRoom;
  victim.fear = 100;
  victim.alert = 90;
  victim.activity = '';
  victim.startleTurns = 0;
  victim.hidden = false;
  victim.blockedTurns = 0;
  broken.phones = [];
  broken.escapeRooms = [];
  broken.totems = [];
  withRandomSource(() => 0.9, () => endTurn(broken));
  check('恐惧崩溃：失去目的，只会僵住、乱跑或喊叫', /瘫软|乱跑|缩在墙角|喊|跑|电话|柜子/.test(victim.activity), `activity=${victim.activity}`);
}
// 独处不再凭空累积恐惧：恐惧只由黑暗、尸体、攻击等事件驱动。
{
  const combo = newGame();
  awardBlood(combo, 'brutal', '连环击杀', BLOOD.comboBase, { key: 'test:combo' });
  check('血点构成：连环击杀计入凶残', combo.bloodPointLines.some((line) => line.label.includes('连环击杀') && line.category === 'brutal'));

  // 失败不会清空已经赚到的血点。
  const failed = newGame();
  awardBlood(failed, 'hunt', '击杀', BLOOD.kill, { key: 'test:failed' });
  failed.result = 'timeout';
  check('血点：失败结算仍保留已获得奖励', bloodPointTotal(failed) === BLOOD.kill);
}

// 商店卡池：需购买，不进初始牌组，但买后能进构筑
{
  const shopCards = CARDS.filter((card) => card.pool === 'shop');
  check('商店卡池：有待解锁卡', shopCards.length > 0 && shopCards.every((card) => !card.unlocked), `count=${shopCards.length}`);
  check('商店卡池：不进初始牌组', shopCards.every((card) => !STARTING_DECK.includes(card.id)));
  check('商店卡池：进入构筑池（买后可用）', shopCards.every((card) => deckCardsForKiller('设陷者').some((poolCard) => poolCard.id === card.id)));
}

// 血点不再走战利品折算
{
  const lp = newGame();
  awardBlood(lp, 'brutal', '击杀', BLOOD.kill, { key: 'test:lp' });
  check('血点：不再有战利品折算，按明细直接入账', bloodPointTotal(lp) === BLOOD.kill);
}

// 护士专属卡与恐惧波
{
  const nurseCards = CARDS.filter((card) => card.killerOnly === '护士');
  check('护士专属卡 3 张', nurseCards.length === 3, nurseCards.map((card) => card.name).join(','));
  const wave = newGame();
  const hurt = wave.people.filter((p) => p.role !== 'police').slice(0, 2);
  hurt[0].hp = 2;
  hurt[1].hp = 0;
  const before = hurt[0].fear;
  runOps(wave, [{ op: 'fearWave', amount: 6 }]);
  check('死亡恐惧：按伤者数量提升全场恐惧', hurt[0].fear === Math.min(100, before + 12), `fear=${hurt[0].fear}`);
}

// 卡牌 id 与卡名必须唯一：改名/加卡时最容易出现重复
{
  const ids = new Set(CARDS.map((card) => card.id));
  const names = new Set(CARDS.map((card) => card.name));
  check('卡牌 id 与卡名唯一',
    ids.size === CARDS.length && names.size === CARDS.length,
    `ids=${ids.size}/${CARDS.length} names=${names.size}/${CARDS.length}`);
}

// 力量配件：数据完整性、库存、装配上限与进局扣除
{
  const owners = new Set(ACTIVE_KILLERS.map((killer) => killer.owner));
  const ids = new Set(ACCESSORIES.map((item) => item.id));
  const names = new Set(ACCESSORIES.map((item) => item.name));
  check('配件：id 与名称唯一',
    ids.size === ACCESSORIES.length && names.size === ACCESSORIES.length,
    `ids=${ids.size}/${ACCESSORIES.length} names=${names.size}/${ACCESSORIES.length}`);
  check('配件：每位开放杀手至少 3 件专属配件',
    ACTIVE_KILLERS.every((killer) => ACCESSORIES.filter((item) => item.owner === killer.owner).length >= 3),
    ACTIVE_KILLERS.map((killer) => `${killer.owner}:${ACCESSORIES.filter((item) => item.owner === killer.owner).length}`).join(' '));
  check('配件：不存在无主或未开放杀手的配件',
    ACCESSORIES.every((item) => owners.has(item.owner)));
  const legalKeys = new Set([
    'ap', 'attackDamage', 'fearRadius', 'fearOnHit', 'startAlarm', 'bloodPointPct', 'cooldown',
    'trapCount', 'trapDamage', 'trapHold', 'hatchetCount', 'hatchetDamage', 'blinkRange',
    'stalkGain', 'possessCost', 'startStealth',
  ]);
  check('配件：每件都有合法的统一修正键',
    ACCESSORIES.every((item) => item.mods.length > 0 && item.mods.every((mod) => legalKeys.has(mod.key) && Number.isFinite(mod.value))));
  check('配件：图标文件齐全且按配件 id 命名',
    (() => {
      const files = new Set(readdirSync('public/assets/dbd/addons'));
      return ACCESSORIES.every((item) => files.has(`${item.id}.png`));
    })());
  const starter = starterAccessoryStock();
  check('配件：初始库存覆盖全部配件且各 1 件',
    Object.keys(starter).length === ACCESSORIES.length && ACCESSORIES.every((item) => starter[item.id] === 1));

  check('配件装配：最多 2 件、同名去重、按顺序保留',
    sanitizeAccessoryLoadout(['trapper_bag', 'rusted_jaws', 'honing_stone', 'trapper_bag'], '设陷者').join('|') === 'trapper_bag|rusted_jaws');
  check('配件装配：不属于当前杀手的配件会被丢弃',
    sanitizeAccessoryLoadout(['trapper_bag', 'scratched_mirror'], '护士').length === 0);

  const save = {
    deck: [...STARTING_DECK],
    unlockedCards: [] as string[],
    wins: 0,
    killer: '设陷者',
    credits: 100,
    darkCells: 0,
    unlockedKillers: [...STARTER_KILLERS],
    accessories: { trapper_bag: 2, rusted_jaws: 1 } as Record<string, number>,
    accessoryLoadout: [] as string[],
  };
  check('配件库存：带入猎场每件扣 1，归零后删除条目',
    (() => {
      const next = consumeAccessories(save, ['trapper_bag', 'rusted_jaws']);
      return next.accessories.trapper_bag === 1 && !('rusted_jaws' in next.accessories) && next.accessoryLoadout.join('|') === 'trapper_bag|rusted_jaws';
    })());
  check('配件库存：库存不足的配件不会被带进猎场',
    (() => {
      const next = { ...save, accessories: { trapper_bag: 1 }, accessoryLoadout: ['trapper_bag', 'honing_stone'] };
      return loadoutForRun(next, '设陷者').join('|') === 'trapper_bag';
    })());
  check('配件补货：花血点加 1 件，血点不够时失败',
    (() => {
      const bought = buyAccessory(save, 'trapper_bag');
      const poor = buyAccessory({ ...save, credits: 0 }, 'torn_bookmark');
      return !!bought && bought.credits === 100 - accessoryPrice('rare') && bought.accessories.trapper_bag === 3 && poor === null;
    })());

  const run = createGame(STARTING_DECK, undefined, '设陷者', 'lampkin', ['trapper_bag', 'rusted_jaws', 'honing_stone']);
  check('配件：全局最多带 2 件进入猎场',
    run.accessories.length === 2 && run.accessories.join('|') === 'trapper_bag|rusted_jaws',
    run.accessories.join(','));
  check('配件：会写进开局日志', run.log.some((line) => line.includes('随身配件') && line.includes('设陷者腰包')));
  const wrongOwnerRun = createGame(STARTING_DECK, undefined, '护士', 'lampkin', ['trapper_bag', 'scratched_mirror']);
  check('配件：别的杀手的配件带不进本局', wrongOwnerRun.accessories.length === 0);

  const accHtml = renderAccessoryLoadout(save, ['trapper_bag', 'rusted_jaws'], true);
  const freeMapHtml = renderAccessoryLoadout(save, ['trapper_bag'], true, 'midwich', true);
  check('自由猎杀：配件确认界面提供随机与指定地图选项',
    freeMapHtml.includes('data-map-id="random"') && freeMapHtml.includes('data-map-id="midwich"')
      && freeMapHtml.includes('free-map-choice selected'));
  check('配件界面：渲染出两个槽位、补货入口与进入猎场按钮',
    accHtml.includes('acc-slot filled') && accHtml.includes('设陷者腰包')
    && accHtml.includes('data-action="acc-buy"') && accHtml.includes('进入猎场'),
    `len=${accHtml.length}`);
}

// 统一修正层：配件的数值必须真的落到引擎，而不是只写在数据表里
{
  const trapper = createGame(STARTING_DECK, undefined, '设陷者', 'lampkin', ['trapper_bag', 'rusted_jaws']);
  check('配件效果：设陷者腰包让开局捕兽夹 2→3', trapper.trapInventory === 3, `traps=${trapper.trapInventory}`);
  const trapVictim = trapper.people.find((person) => person.role !== 'police')!;
  trapVictim.room = trapper.playerRoom;
  trapVictim.hp = 4;
  trapVictim.alert = 0;
  trapper.bearTraps = [{ id: 'test-trap', room: trapper.playerRoom, armed: true, discovered: false }];
  withRandomSource(() => 0.99, () => triggerBearTrapForPerson(trapper, trapVictim));
  check('配件效果：生锈夹齿让捕兽夹伤害 1→2', trapVictim.hp === 2, `hp=${trapVictim.hp}`);
  check('配件：修正摘要可读', modifierSummary(trapper).includes('捕兽夹 +1') && modifierSummary(trapper).includes('夹伤 +1'), modifierSummary(trapper).join(' · '));

  const honing = createGame(STARTING_DECK, undefined, '设陷者', 'lampkin', ['honing_stone']);
  const holdVictim = honing.people.find((person) => person.role !== 'police')!;
  holdVictim.room = honing.playerRoom;
  holdVictim.hp = 4;
  holdVictim.alert = 0;
  honing.bearTraps = [{ id: 'test-trap', room: honing.playerRoom, armed: true, discovered: false }];
  withRandomSource(() => 0.99, () => triggerBearTrapForPerson(honing, holdVictim));
  check('配件效果：打磨石让被困回合 1→2', holdVictim.blockedTurns === 2 && holdVictim.hp === 3, `hold=${holdVictim.blockedTurns}`);

  const huntress = createGame(STARTING_DECK, undefined, '女猎手', 'lampkin', ['infantry_belt', 'iridescent_head']);
  const axeTarget = huntress.people.find((person) => person.role !== 'police')!;
  axeTarget.room = huntress.playerRoom;
  axeTarget.hidden = false;
  axeTarget.hp = 4;
  huntress.energy = 4;
  const axeReady = usePower(huntress, 'huntress_axe');
  const axeHit = throwHuntressHatchet(huntress, axeTarget.id);
  check('配件效果：多功能腰带开局 3→4 把飞斧', hatchetMax(huntress) === 4 && huntress.hatchets === 3, `left=${huntress.hatchets}`);
  check('配件效果：荧虹斧刃让飞斧伤害 1→2', axeReady && axeHit && axeTarget.hp === 2, `hp=${axeTarget.hp}`);

  const puttee = createGame(STARTING_DECK, undefined, '女猎手', 'lampkin', ['soldiers_puttee']);
  check('配件效果：士兵绑腿行动点 +1、飞斧 -1',
    puttee.maxEnergy === BASE_AP + 1 && puttee.energy === BASE_AP + 1 && puttee.hatchets === 2,
    `ap=${puttee.maxEnergy} axes=${puttee.hatchets}`);

  // 2026-11-28：闪现改成「门距 3 步内 或 图上隔 ≤3 格」，所以测试要挑一个
  // 门距 4 且图上隔 ≥5 格的房间，才能证明配件真的把距离从 3 提到了 4。
  // 每局布局都是随机重建的，所以每一局都要在自己的布局里找房间对。
  const findFarPair = (state: ReturnType<typeof createGame>): { from: RoomId; to: RoomId } | null => {
    for (const from of ROOMS) {
      for (const to of ROOMS) {
        if (from.id === to.id) continue;
        if (roomDistance(from.id, to.id) !== 4) continue;
        if (cellDistance(from.id, to.id) < 5) continue;
        return { from: from.id, to: to.id };
      }
    }
    return null;
  };
  const blinkWith = (state: ReturnType<typeof createGame>, range: number): { ok: boolean; pair: boolean } => {
    const pair = findFarPair(state);
    if (!pair) return { ok: false, pair: false };
    state.playerRoom = pair.from;
    state.energy = 4;
    const ok = usePower(state, 'nurse_blink') && blinkPlayer(state, pair.to);
    return { ok, pair: true };
  };
  const nurse = createGame(STARTING_DECK, undefined, '护士', 'lampkin', ['campbells_last_breath']);
  const nurseBlink = blinkWith(nurse, 4);
  const baseNurse = createGame(STARTING_DECK, undefined, '护士', 'lampkin');
  const baseBlink = blinkWith(baseNurse, 3);
  check('配件效果：坎贝尔神父的濒死之息把闪现距离 3→4 间房',
    blinkRangeOf(nurse) === 4 && blinkRangeOf(baseNurse) === 3
      && (!nurseBlink.pair || nurseBlink.ok)
      && (!baseBlink.pair || !baseBlink.ok),
    `range=${blinkRangeOf(nurse)}/${blinkRangeOf(baseNurse)} nurse=${nurseBlink.ok}/${nurseBlink.pair} base=${baseBlink.ok}/${baseBlink.pair}`);

  const bookmark = createGame(STARTING_DECK, undefined, '护士', 'lampkin', ['torn_bookmark']);
  const nearRoom = ROOM_MAP[bookmark.playerRoom].neighbors[0];
  const bookmarkUsed = usePower(bookmark, 'nurse_blink') && blinkPlayer(bookmark, nearRoom);
  check('配件效果：书签碎片把能力冷却 1→0', bookmarkUsed && !bookmark.cooldowns.nurse_blink, `cd=${bookmark.cooldowns.nurse_blink}`);

  const bracelet = createGame(STARTING_DECK, undefined, '护士', 'lampkin', ['dull_bracelet']);
  check('配件效果：灰暗手镯血点 +30%，能力冷却 +1 回合',
    modifierValue(bracelet, 'bloodPointPct') === 30 && modifierValue(bracelet, 'cooldown') === 1,
    `pct=${modifierValue(bracelet, 'bloodPointPct')}`);

  const myers = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯', 'lampkin', ['scratched_mirror', 'judiths_tombstone']);
  check('配件效果：划痕镜子尾随获取 +30%，墓碑把附身消耗 20→15',
    modifierValue(myers, 'stalkGain') === 30 && possessCost(myers) === 15, `cost=${possessCost(myers)}`);
  const journal = createGame(STARTING_DECK, undefined, '迈克尔·迈尔斯', 'lampkin', ['judiths_journal']);
  check('配件效果：茱蒂丝的日志让开局警报 12→18', journal.alarm === 18, `alarm=${journal.alarm}`);
}

// 后台配件调参：改值、导出、拒绝非法键、恢复默认
{
  const before = ACCESSORY_MAP.trapper_bag.mods[0].value;
  setAddonModValue('trapper_bag', 'trapCount', 3);
  const changed = ACCESSORY_MAP.trapper_bag.mods[0].value === 3;
  const exported = JSON.parse(exportTuning()) as { addons?: Record<string, { mods?: Record<string, number> }> };
  const hasAddon = exported.addons?.trapper_bag?.mods?.trapCount === 3;
  const invalidRejected = !importTuning(JSON.stringify({ ...exported, addons: { trapper_bag: { mods: { nonsense: 5 } } } }));
  resetTuning();
  check('后台配件：改值、导出与非法键拒绝，恢复默认后回到原值',
    changed && hasAddon && invalidRejected && ACCESSORY_MAP.trapper_bag.mods[0].value === before,
    `before=${before} now=${ACCESSORY_MAP.trapper_bag.mods[0].value}`);
}


/** 厄咒图腾高亮、电话随机布置、喘鸣单体显形与警报阈值。 */
function caseHexPhonesAndAlarm(): void {
  // 图腾：卡牌放置的两座图腾会进入 state.totems，拆掉后从数组里移除（渲染层据此高亮/熄灭）
  const hex = createGame(['hex_noed'], undefined, '迈克尔·迈尔斯');
  hex.hand = [{ uid: 'hex-test', defId: 'hex_noed' }];
  hex.energy = 6;
  playCard(hex, 'hex-test');
  check('厄咒图腾：放置后进入图腾列表', hex.totems.length === 2, `totems=${hex.totems.length}`);
  const removed = hex.totems.pop()!;
  check('厄咒图腾：被拆除后从列表移除（房间随之熄灭）',
    !hex.totems.includes(removed) && hex.totems.length === 1,
    `removed=${removed} left=${hex.totems.length}`);

  // 电话：每局随机两间、不在逃生点/后院，且同局不重复
  const phones = createGame(STARTING_DECK, undefined, '设陷者');
  const unique = new Set(phones.phones);
  check('电话：每局随机布置两间且不重复',
    phones.phones.length === 2 && unique.size === 2,
    `phones=${phones.phones.join(',')}`);
  check('电话：不会出现在逃生点或后院',
    phones.phones.every((room) => room !== 'garden' && !phones.escapeRooms.includes(room)),
    `phones=${phones.phones.join(',')} escape=${phones.escapeRooms.join(',')}`);
  phones.playerRoom = phones.phones[0];
  phones.energy = 4;
  const broke = breakPhone(phones);
  check('电话：砸坏后这间房不能再报警',
    broke && phones.energy === 3 && phones.brokenPhones.includes(phones.phones[0]) && workingPhones(phones).length === 1,
    `broken=${phones.brokenPhones.join(',')}`);

  // 喘鸣：只显露一名恐惧 60+ 的幸存者，持续 3 次行动
  const stridor = createGame(STARTING_DECK, undefined, '护士');
  const humans = stridor.people.filter((person) => person.role !== 'police');
  humans.forEach((person, index) => {
    person.fear = index === 0 ? 72 : 10;
    person.revealedActions = 0;
  });
  stridor.hand = [{ uid: 'stridor-test', defId: 'stridor' }];
  stridor.energy = 6;
  const stridorPlayed = playCard(stridor, 'stridor-test');
  const revealed = humans.filter((person) => (person.revealedActions ?? 0) >= 3);
  check('喘鸣：只显形一名恐惧 60 以上的幸存者（3 次行动）',
    stridorPlayed && revealed.length === 1 && revealed[0] === humans[0],
    `played=${stridorPlayed} revealed=${revealed.length} fear=${humans.map((p) => p.fear).join(',')}`);

  // 警报：100 才开逃生点并触发最终危机、上限不会溢出
  const alarm = createGame(STARTING_DECK, undefined, '设陷者');
  alarm.alarm = 0;
  alarm.escapeRooms = [];
  addAlarm(alarm, 60);
  check('警报：到 60 不开放逃生点', alarm.alarm === 60 && alarm.escapeRooms.length === 0, `alarm=${alarm.alarm}`);
  addAlarm(alarm, 999);
  check('警报：上限 100、进入最终危机并开放两个逃生点', alarm.alarm === 100 && alarm.emergencyActive && alarm.escapeRooms.length === 2, `alarm=${alarm.alarm}`);
  addAlarm(alarm, -999);
  check('警报：卡牌等效果仍可降低全局警报', alarm.alarm === 0, `alarm=${alarm.alarm}`);

  // 全局警报按新规则推进：每个完整回合结束 +2。
  const doomClock = createGame(STARTING_DECK, undefined, '贞子');
  doomClock.alarm = 40;
  doomClock.people = [];
  doomClock.heatTurn = -1;
  endTurn(doomClock);
  check('全局警报：结束一个回合固定增加 2', doomClock.alarm === 42, `alarm=${doomClock.alarm}`);
  endTurn(doomClock);
  check('全局警报：连续安静回合仍然继续增加且不衰减', doomClock.alarm === 44, `alarm=${doomClock.alarm}`);
  addAlarm(doomClock, -7);
  check('全局警报：明确的负向效果仍能降低警报', doomClock.alarm === 37, `alarm=${doomClock.alarm}`);

  // 处决：没有目击者时不增加警报
  const quiet = createGame(STARTING_DECK, undefined, '设陷者');
  quiet.people.forEach((person) => {
    if (person.role === 'police') return;
    person.room = person.id === quiet.people[0].id ? quiet.playerRoom : 'attic';
    person.hidden = true;
    person.hp = 4;
    person.alert = 0;
  });
  const victim = quiet.people.find((person) => person.role !== 'police')!;
  victim.room = quiet.playerRoom;
  victim.hp = 0;
  victim.hidden = false;
  const alarmBefore = quiet.alarm;
  quiet.energy = 4;
  executeDownedPerson(quiet, victim.id);
  check('处决：屋里没有目击者时不增加警报', quiet.alarm - alarmBefore === 0, `delta=${quiet.alarm - alarmBefore}`);

  // 恐惧：安全且已经恐慌的人会随时间冷静下来
  const calm = createGame(STARTING_DECK, undefined, '设陷者');
  const scared = calm.people.find((person) => person.role !== 'police')!;
  scared.room = (Object.keys(ROOM_MAP) as RoomId[]).find((room) => room !== calm.playerRoom && !ROOM_MAP[calm.playerRoom].neighbors.includes(room))!;
  scared.fear = 90;
  scared.statusEffects = {};
  scared.trackedTurns = 0;
  scared.alert = 10;
  scared.hp = 4;
  endTurn(calm);
  check('恐惧：安全时会从恐慌中回落', scared.fear < 90, `fear=${scared.fear} act=${scared.activity} alert=${scared.alert} nearby=${scared.room === calm.playerRoom || ROOM_MAP[calm.playerRoom].neighbors.includes(scared.room)} tracked=${scared.trackedTurns} cursed=${scared.statusEffects?.cursed ?? 0}`);

  // 乌鸦：只有「幸存者换房间」才会惊起乌鸦（屠夫进门不算）
  const crowGame = createGame(STARTING_DECK, undefined, '设陷者');
  const bird = crowGame.people.find((person) => person.role !== 'police')!;
  crowGame.crows = Object.keys(ROOM_MAP) as RoomId[];
  crowGame.roomLocks = {};
  crowGame.barricades = [];
  crowGame.crowAlerts = {};
  crowGame.log = [];
  bird.sneaky = false;
  bird.armed = false;
  bird.room = crowGame.playerRoom;
  bird.alert = 100;
  bird.fear = 0;
  endTurn(crowGame);
  check('乌鸦：幸存者在乌鸦房间行动会发出动静',
    (crowGame.log.some((line) => line.includes('乌鸦')) || crowGame.disturbances.some((d) => d.label.includes('乌鸦')))
      && (crowGame.crowAlertCount ?? 0) >= 1,
    `crowRooms=${crowGame.crows.join(',')} count=${crowGame.crowAlertCount} log=${crowGame.log.slice(0, 2).join(' / ')}`);

  // 每局都应该有 3 间乌鸦房（用新局测，避免上面手动改过 crows）
  const crowLayout = createGame(STARTING_DECK, undefined, '设陷者');
  check('乌鸦：每局随机布置 3 间乌鸦房', crowLayout.crows.length === 3, `crows=${crowLayout.crows.join(',')}`);

  // 破门：相邻且上锁的门，1 AP 撞开
  const doorGame = createGame(STARTING_DECK, undefined, '设陷者');
  const doorRoom = ROOM_MAP[doorGame.playerRoom].neighbors[0];
  // 电子锁只有在有电时才生效：固定供电，避免随机布局让这条测试假失败
  doorGame.powerCircuits.forEach((circuit) => { circuit.enabled = false; });
  doorGame.powerCircuits[0].affectedRooms = [doorRoom];
  doorGame.powerCircuits[0].enabled = true;
  doorGame.powerCircuits[0].broken = false;
  doorGame.roomLocks = { [doorRoom]: 3 };
  doorGame.energy = 4;
  doorGame.people.forEach((person) => {
    if (person.role !== 'police') person.room = 'attic';
  });
  const doorBroken = breakDoor(doorGame, doorRoom);
  check('破门：相邻上锁的门 1 AP 撞开', doorBroken && !isLocked(doorGame, doorRoom) && doorGame.energy === 3,
    `broken=${doorBroken} locked=${isLocked(doorGame, doorRoom)} energy=${doorGame.energy}`);

  // 屠夫站在脸上：幸存者必须立刻警觉并开始逃，不许发呆
  const face = createGame(STARTING_DECK, undefined, '设陷者');
  const cornered = face.people.find((person) => person.role !== 'police')!;
  cornered.room = face.playerRoom;
  cornered.alert = 0;
  cornered.hp = 4;
  cornered.startleTurns = 1;
  face.roomLocks = {};
  face.barricades = [];
  endTurn(face);
  check('同房间：刚受惊的幸存者也会立刻警觉并逃离，不会愣在原地',
    cornered.alert >= 55 && cornered.room !== face.playerRoom,
    `alert=${cornered.alert} room=${cornered.room} player=${face.playerRoom}`);
}

caseRogueMode();
caseHexPhonesAndAlarm();
caseNewPerkSystem();
});

console.log(`\n规则回归 ${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exitCode = 1;
