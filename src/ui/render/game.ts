import { CARD_MAP } from '../../game/cards';
import { ALERT_LABEL, FEAR_LABEL, alertBand, fearBand } from '../../game/npc/ai/model';
import { SURVIVOR_ARCHETYPES, survivorArchetypeOf } from '../../game/npc/ai/archetypes';
import { dailyRoutineFor, routinePhaseForTurn } from '../../game/npc/ai/routines';
import { chaseRouteHint } from '../../game/npc/ai/actions';
import { characterImage, POWER_RARITY_BG, uiIcon } from '../../game/assetMap';
import {
  ALARM_MAX,
  ATTACK_COST,
  BASE_AP,
  BLEEDOUT_TURNS,
  DRAW_CARD_COST,
  HAND_LIMIT,
  FRENZY_MAX,
  FRENZY_TIER1_THRESHOLD,
  FRENZY_QTE_THRESHOLD,
  FRENZY_TIER3_THRESHOLD,
  HEALTH_LABEL,
  LOOK_COST,
  SEARCH_COST,
  canAttack,
  attackBlockReason,
  executeBlockReason,
  canMoveTo,
  moveBlockReason,
  canUsePower,
  conditionOf,
  bloodPointGroups,
  bloodPointTotal,
  effectiveCost,
  isLocked,
  isPersonVisible,
  isRoomExplored,
  isRoomVisible,
  getHuntOpportunities,
  knownPeople,
  moveCost,
  powerBlockReason,
  powerCooldown,
  visibleDisturbances,
  visibleTrails,
  trailActionWindow,
  wipeBlockReason,
  WIPE_COST,
  SABOTAGE_COST,
  sabotageBlockReason,
  phoneWorks,
  breakerBlockReason,
  BREAKER_SWITCH_COST,
  missionTaskProgress,
  qteExecutionBlockReason,
  QTE_EXECUTION_THRESHOLD,
  isRoomLit,
} from '../../game/engine';
import { executionMethodsAtRoom } from '../../game/execution';
import { SURVIVOR_MAP } from '../../game/survivors';
import { getHuntingGround } from '../../game/maps';
import { KILLERS, KILLER_MAP, type KillerProfile } from '../../game/killers';
import { roomName } from '../../game/missions';
import { roomDistance } from '../../game/navigation';
import { TV_TELEPORT_COST } from '../../game/constants';
import {
  CABINET_ROOMS,
  EXIT_ROOM,
  OBSTACLE_ROOMS,
  ROOM_MAP,
  ROOMS,
  TOTEM_ROOMS,
  layoutAspect,
  layoutAspectNum,
  doorMarkerPosition,
} from '../../game/rooms';


import { isCardTuned } from '../../game/tuning';
import { ACCESSORY_MAP, ACCESSORY_SLOTS } from '../../game/accessories';
import { blinkRangeOf, blinkWithinRange, hatchetMax, modifierSummary } from '../../game/modifiers';
import { isMuted, playHeartbeat, playSfx, playTrapScream } from '../audio';
import { addonIconHtml, escape, icon, personChip, shadowFigures, perkIconHtml, TYPE_NAMES, killerFaceHtml, defaultDetailHtml, cardTextHtml } from './shared';
import type { BloodCategory, GameState, Person, RoomId, SaveData } from '../../game/types';
import type { AchievementDef } from '../../game/achievements';

/**
 * 血点明细按五类分组渲染：实时面板与结算面板共用。
 */
function bloodGroupsHtml(state: GameState, onlyEarned = false): string {
  const groups = bloodPointGroups(state);
  return groups.map((group) => {
    if (onlyEarned && group.value === 0) return '';
    const body = group.lines.map((line) => `<div class="score-line"><span>${escape(line.label)}</span><b>+${line.value}</b></div>`).join('');
    return `<section class="score-group"><h4>${group.label}<b>+${group.value}</b></h4>${body || '<div class="score-line muted"><span>本局尚未获得</span><b>0</b></div>'}</section>`;
  }).join('');
}

let lastRenderedTrapTriggerCount: number | null = null;
let lastDiscoveryMissionId: string | null = null;
const discoveredSurvivorIds = new Set<string>();
function roomFeatures(state: GameState, roomId: RoomId): string {
  const parts: string[] = [];
  const cleared = state.clearedObstacles.includes(roomId);
  // 房间照明由 Canvas 光照系统直接表现，不再用文字或 emoji 标记灯光状态。
  const circuitAt = state.powerCircuits.find((c) => c.breakerRoom === roomId);
  if (circuitAt) {
    const status = circuitAt.broken ? '控制箱损坏' : circuitAt.enabled === false ? '已拉闸' : '供电正常';
    const breakerTitle = `${escape(circuitAt.name)}：${status}，影响 ${circuitAt.affectedRooms.map(roomName).join('、')}`;
    const breakerBlocked = breakerBlockReason(state, circuitAt.id) ? 'disabled' : '';
    parts.push(state.playerRoom === roomId
      ? `<span class="feature-anchor breaker-actions">
          <button type="button" class="room-feature breaker ${circuitAt.broken ? 'destroyed' : circuitAt.enabled === false ? 'offline' : 'active'}" data-action="toggle-breaker" data-circuit-id="${circuitAt.id}" ${breakerBlocked} title="${breakerTitle}。点击${circuitAt.enabled === false ? '合闸恢复供电' : '拉闸切断供电'}（${BREAKER_SWITCH_COST} AP）">${icon('generator', 'ui-icon tiny')}<b>${circuitAt.enabled === false ? '合闸' : '拉闸'}</b></button>
          ${circuitAt.broken ? '<span class="feature-action broken">控制箱已毁</span>' : `<button type="button" class="feature-action-icon" data-action="sabotage" ${state.energy < SABOTAGE_COST ? 'disabled' : ''} title="永久砸毁${escape(circuitAt.name)}控制箱，使 ${circuitAt.affectedRooms.map(roomName).join('、')} 断电：${SABOTAGE_COST} AP" aria-label="破坏电闸">破坏</button>`}
        </span>`
      : `<span class="room-feature breaker ${circuitAt.broken ? 'destroyed' : circuitAt.enabled === false ? 'offline' : 'active'}" title="${breakerTitle}">${icon('generator', 'ui-icon tiny')}<b>${circuitAt.broken ? '电闸已毁' : '电闸'}</b></span>`);
  }
  state.itemBoxes.filter((box) => box.room === roomId).forEach((box) => {
    const status = box.broken ? '已被砸烂' : box.charges > 0 ? `还能翻 ${box.charges} 件` : '已被翻空';
    parts.push(state.playerRoom === roomId && !box.broken
      ? `<span class="feature-anchor"><span class="room-feature item-box" title="道具箱：${status}">${icon('itemBox', 'ui-icon tiny')}<b>道具箱</b></span><button type="button" class="feature-action-icon" data-action="destroy-item-box" data-box-id="${box.id}" ${state.energy < SABOTAGE_COST ? 'disabled' : ''} title="砸毁道具箱：${SABOTAGE_COST} AP" aria-label="砸毁道具箱">破坏</button></span>`
      : `<span class="room-feature item-box ${box.broken ? 'broken' : ''}" title="道具箱：${status}">${icon('itemBox', 'ui-icon tiny')}<b>道具箱</b></span>`);
  });
  if (state.corpseRooms.includes(roomId)) {
    const bodies = state.corpseMarkers.filter((body) => body.room === roomId && !body.hidden && !body.carried);
    if (bodies.length) {
      const corpseItems = bodies.map((body) => `<span class='corpse-person-marker' title='${escape(body.name)}：已死亡'><img class='corpse-death-icon' src='${uiIcon('death')}' alt='死亡' aria-label='死亡' onerror='this.style.display="none"'><b>${escape(body.name)}</b></span>`).join('');
      parts.push(`<span class='room-feature corpse' title='这里留下了尸体：幸存者进入后会看见，并增加警戒与恐惧。'>${corpseItems}</span>`);
    }
  }
  const placedTraps = state.bearTraps.filter((trap) => trap.room === roomId);
  if (placedTraps.length) {
    const armedCount = placedTraps.filter((trap) => trap.armed).length;
    const triggeredCount = placedTraps.filter((trap) => !!trap.triggeredBy).length;
    const trapStatus = `${armedCount} 只待触发${triggeredCount ? ` · ${triggeredCount} 只已触发` : ''}${placedTraps.some((trap) => trap.discovered && trap.armed) ? ' · 有陷阱已被发现' : ''}`;
    const trapClass = triggeredCount ? 'triggered' : armedCount ? 'armed' : 'spent';
    parts.push(`<span class="room-feature bear-trap ${trapClass}" title="捕兽夹：${trapStatus}">${icon('bearTrap', 'ui-icon tiny')}<b>捕兽夹${placedTraps.length > 1 ? ` ×${placedTraps.length}` : ''}</b></span>`);
  }
  // 电话只在已探索过的房间显示：没进去过就不该知道那儿有线
  if (state.explored.includes(roomId) && (state.phones ?? []).includes(roomId)) {
    const phoneBroken = (state.brokenPhones ?? []).includes(roomId) || state.phoneCut;
    if (phoneBroken) {
      parts.push(`<span class="room-feature telephone broken" title="电话已被砸坏：这间屋子没法报警了"><b>电话已坏</b></span>`);
    } else if (state.playerRoom === roomId) {
      parts.push(`<span class="feature-anchor"><span class="room-feature telephone on" title="这间屋子的电话还能用：幸存者会来这里报警">${icon('phone', 'ui-icon tiny')}<b>电话</b></span><button type="button" class="feature-action-icon" data-action="break-phone" ${state.energy < 1 ? 'disabled' : ''} title="砸坏这间屋子的电话：1 AP" aria-label="砸坏电话">破坏</button></span>`);
    }
  }
  const executionSites = executionMethodsAtRoom(roomId);
  if (executionSites.length) {
    const carried = state.carryPersonId ? state.people.find((person) => person.id === state.carryPersonId) : undefined;
    const downedHere = isRoomVisible(state, roomId) && state.people.some((person) => person.room === roomId && person.hp <= 0);
    const canExecuteHere = !!carried && carried.hp <= 0 && state.playerRoom === roomId;
    if (canExecuteHere || downedHere) {
      executionSites.forEach((method) => {
        const siteUses = state.executionSiteUses?.[method.id] ?? 0;
        const exhausted = siteUses >= 3;
        const hint = exhausted ? `「${method.name}」已用尽（${siteUses}/3），请换一个处决地点。` : canExecuteHere ? `${method.description} · 此地点已使用 ${siteUses}/3 次` : '先抱起这里的倒地幸存者，再将其带到此处执行地点处决。';
        parts.push(`<button type="button" class="room-feature execution-site execution-action ${state.executionSiteHint === roomId ? 'nearest' : ''} ${exhausted ? 'exhausted' : ''}" data-action="execute-special" data-method="${method.id}" ${canExecuteHere && !exhausted ? '' : 'disabled'} title="${escape(hint)}"><img class="execution-site-icon" src="${uiIcon('executionSite')}" alt="" aria-hidden="true" onerror="this.style.display='none'"><b>${escape(method.name)}</b><small>${siteUses}/3</small></button>`); 
      });
    } else {
      const usedExecutions = executionSites.reduce((sum, method) => sum + (state.executionSiteUses?.[method.id] ?? 0), 0);
      parts.push(`<span class="room-feature execution-site ${state.executionSiteHint === roomId ? 'nearest' : ''}" title="地点处决地点：${executionSites.map((method) => `${escape(method.name)} ${state.executionSiteUses?.[method.id] ?? 0}/3`).join(' / ')}"><img class="execution-site-icon" src="${uiIcon('executionSite')}" alt="" aria-hidden="true" onerror="this.style.display='none'"><b>处决点 ${executionSites.length} · 已用 ${usedExecutions} 次</b></span>`);
    }
  }
  if ((state.crows ?? []).includes(roomId) && state.explored.includes(roomId)) {
    const crowClock = state.crowAlerts?.[roomId];
    const crowHot = crowClock !== undefined && state.trailClock - crowClock <= 4;
    parts.push(`<span class="room-feature crow-room${crowHot ? ' triggered' : ''}" title="这间屋里有乌鸦：幸存者在这里行动会惊起它们">${icon('crow', 'ui-icon tiny')}<b>乌鸦</b></span>`);
  }
  if (roomId === EXIT_ROOM) parts.push(`<span class="room-feature escape" title="撤离点：任务完成的撤离位置">${icon('escape', 'ui-icon tiny')}</span>`);
  if (state.playerRoom !== roomId && ROOM_MAP[state.playerRoom].neighbors.includes(roomId) && isLocked(state, roomId)) {
    parts.push(`<span class="feature-anchor"><span class="room-feature door-lock" title="电子门锁：切断对应区域电力可解除，也可在门外强行破门">🔒<b>电子门锁</b></span><button type="button" class="feature-action-icon" data-action="break-door" data-room="${roomId}" ${state.energy < 1 ? 'disabled' : ''} title="强行撞开这扇电子门锁：1 AP" aria-label="破门">破坏</button></span>`);
  }
  if (state.escapeRooms.includes(roomId)) parts.push(`<span class="room-feature escape-npc" title="警报达到阈值后开放的逃生点">${icon('escape', 'ui-icon tiny')}</span>`);
  // 只有「还在」的图腾才显示；被幸存者拆掉之后直接从地图上消失，避免留一个误导性的“已熄灭”。
  if (state.totems.includes(roomId)) {
    const taken = state.totemInteractions.includes(roomId);
    const label = taken ? '已汲取' : '图腾';
    const canTake = !taken && state.playerRoom === roomId;
    parts.push(`<span class="totem-anchor"><span class="room-feature totem cursed lit" title="${label}：幸存者可以拆除；杀手可从每座存续图腾领取一次奖励">${icon('totem', 'ui-icon tiny')}<b>${label}</b></span>${canTake ? `<span class="totem-actions"><button type="button" data-action="totem-draw" title="本局仅可从这座图腾领取一次奖励">抽 1 张牌</button><button type="button" data-action="totem-energy" title="本局仅可从这座图腾领取一次奖励">+1 行动点</button></span>` : ''}</span>`);
  }
  if (state.trailRevealActions > 0 && visibleTrails(state).some((trail) => trail.room === roomId || trail.to === roomId)) parts.push(`<span class="room-feature trail-highlight" title="猎鹿者显现的脚印路线">${icon('trail', 'ui-icon tiny')}</span>`);
  if (state.scourgeShrineRoom === roomId) parts.push(`<span class="room-feature shrine" title="鬼魔神龛：等待有人踏入">${icon('totem', 'ui-icon tiny')}<b>神龛</b></span>`);
  if (CABINET_ROOMS.includes(roomId) || (state.mapId === 'badham' && ['nursery', 'storage', 'guestroom'].includes(roomId))) {
    const cabinetHere = state.playerRoom === roomId;
    const cabinetLabel = state.killer === '女猎手' ? '补给飞斧' : '搜索柜子';
    parts.push(cabinetHere
      ? `<button type="button" class="room-feature cabinet cabinet-action" data-action="cabinet-interact" title="${state.killer === '女猎手' ? '从柜子补充飞斧' : '打开柜子，检查是否藏有幸存者'}">${icon('cabinet', 'ui-icon tiny')}<b>${cabinetLabel}</b></button>`
      : `<span class="room-feature cabinet" title="柜子：幸存者可以躲藏">${icon('cabinet', 'ui-icon tiny')}<b>柜子</b></span>`);
  }
  const boardBlocksRoom = state.barricades.includes(roomId) || (OBSTACLE_ROOMS.includes(roomId) && !cleared && !state.possessed);
  if (boardBlocksRoom) {
    // 相邻可以砸；如果人就在这间屋里（比如被堵在里面），也允许砸开。
    const fixed = !state.barricades.includes(roomId);
    const label = fixed ? '固定木板' : '木板封门';
    const canBreakBoard = state.playerRoom === roomId || ROOM_MAP[state.playerRoom].neighbors.includes(roomId) || ROOM_MAP[roomId].neighbors.includes(state.playerRoom);
    const inner = canBreakBoard
      ? `<span class="feature-anchor"><span class="room-feature pallet" title="${fixed ? '固定木板：靠近后可花费 1 AP 砸开' : '幸存者放下的木板：靠近后可花费 1 AP 破坏'}">${icon('obstacle', 'ui-icon tiny')}<b>${label}</b></span><button type="button" class="feature-action-icon" data-action="break-barricade" data-room="${roomId}" ${state.energy < 1 ? 'disabled' : ''} title="破坏木板：1 AP" aria-label="破坏木板">破坏</button></span>`
      : `<span class="room-feature pallet" title="${fixed ? '固定木板：靠近后可花费 1 AP 砸开' : '幸存者放下的木板：靠近后可花费 1 AP 破坏'}">${icon('obstacle', 'ui-icon tiny')}<b>${label}</b></span>`;
    parts.push(inner);
  }

  return parts.join('');
}

function doorMarkersHtml(state: GameState): string {
  const seen = new Set<string>();
  return ROOMS.flatMap((room) => room.neighbors.map((neighborId) => {
    const key = [room.id, neighborId].sort().join('|');
    if (seen.has(key)) return '';
    seen.add(key);
    const position = doorMarkerPosition(room.id, neighborId);
    if (!position) return '';
    const adjacent = state.playerRoom === room.id || state.playerRoom === neighborId;
    const targetRoom = state.playerRoom === room.id ? neighborId : state.playerRoom === neighborId ? room.id : null;
    // 玩家站在门的一侧时，只检查要进入的目标房间；当前房间上锁不应阻止玩家离开。
    const locked = targetRoom ? isLocked(state, targetRoom) : (isLocked(state, room.id) || isLocked(state, neighborId));
    const barricaded = !!targetRoom && (state.barricades.includes(targetRoom) || (OBSTACLE_ROOMS.includes(targetRoom) && !state.clearedObstacles.includes(targetRoom) && !state.possessed));
    const canPass = !!targetRoom && !locked && canMoveTo(state, targetRoom);
    const shortOnAp = adjacent && !locked && !canPass;
    const status = locked ? 'blocked' : barricaded ? 'barricaded' : canPass ? 'active' : shortOnAp ? 'low-ap' : 'open';
    // 普通门已经由 Canvas 画出墙体和门洞，DOM 只保留「与玩家这一格相关」的门：
    // 现在能走的（绿）、行动点不够的（黄）、木板封门（橙）、电子门锁（红）。
    // 远处的门不上图标——否则整张图会被门形符号糊满。
    if (status === 'open' || !adjacent) return '';
    const title = locked ? '电子门锁：切断对应区域电力可解除，也可在门外强行破门' : barricaded ? '木板封门：花费 1 AP 破坏；追逐中强行冲门可能被砸晕' : canPass ? '当前可通行' : shortOnAp ? '门已打开，但行动点不足' : '可通行的门';
    return `<span class="map-door-marker ${position.orientation} ${status}" style="left:${position.left.toFixed(3)}%;top:${position.top.toFixed(3)}%" title="${title}" aria-hidden="true"><i></i></span>`;
  })).join('');
}

/** 把最近发生的关键行动投射到地图上；完整记录仍保留在情报抽屉。 */
function mapEventFeedHtml(state: GameState): string {
  const important = /攻击被躲开|这一刀落空|毫发无伤|你挥刀砍向|受到 \\d+ 点伤害|被打倒在地|受伤了（|刀还没收回来|这间屋子里没有站立目标|不在这间屋子|躲起来了|目标已经倒地|需要 \\d+ 点行动点|录像带|取走了里面的录像带|塞回了.*电视|手电筒|白光正打在你脸上|翻出了|修理箱|医疗箱|恐惧|尸体|柜子|没能再起来|停止了呼吸|处决了|特殊处决|砸毁了|砸烂了|立即断电|电话线被剪断|封锁了|放下木板|踩中捕兽夹|报警成功|成功逃离|通过出口|已抵达逃生点|地图出现两个逃生点|逃生点开启|被同伴救起|治疗完成|伤口被处理过|【图腾被拆】|发现并破坏了图腾|供电恢复|修好了.*电闸|【环境事件】|雷雨|电话突然响起|玻璃碎裂声|灯光突然闪烁|主目标|契约达成|猎杀失败|最终危机|难逃一死/;
  const critical = /【图腾被拆】|治疗完成|被同伴救起|供电恢复|修好了.*电闸|成功逃离|被打倒在地|停止了呼吸|处决了|特殊处决|警报.*(拉满|最终危机)|逃生点开启|主目标已完成|契约达成|猎杀失败|踩中捕兽夹|难逃一死|被控制住了/;
  const recent = state.log.filter((line) => {
    const match = line.match(/^\\[第 (\\d+) 回合\\]/);
    const turn = match ? Number(match[1]) : state.turn;
    return state.turn - turn <= 2 && important.test(line);
  }).slice(0, 8).reverse();

  const heard = state.disturbances
    .filter((disturbance) => state.trailClock - disturbance.clock <= 3)
    .map((disturbance) => ({ disturbance, distance: roomDistance(state.playerRoom, disturbance.room) }))
    .filter(({ distance, disturbance }) => distance > 0 && distance <= 3 && !isRoomVisible(state, disturbance.room))
    .sort((a, b) => b.disturbance.clock - a.disturbance.clock)
    .slice(0, 2)
    .map(({ disturbance }) => {
      const from = ROOM_MAP[state.playerRoom].cell;
      const to = ROOM_MAP[disturbance.room].cell;
      const dx = (to.left + to.width / 2) - (from.left + from.width / 2);
      const dy = (to.top + to.height / 2) - (from.top + from.height / 2);
      const direction = Math.abs(dx) + Math.abs(dy) < 2
        ? '附近'
        : Math.abs(dx) > Math.abs(dy)
          ? (dx < 0 ? '左侧' : '右侧')
          : (dy < 0 ? '楼上方向' : '楼下方向');
      return `<div class="map-event sound-clue"><span class="map-event-kind">声音线索</span><span>${direction}传来${escape(disturbance.label)}，来源尚未确认。</span></div>`;
    });

  if (!recent.length && !heard.length) {
    return '<details class="map-event-feed quiet" open aria-label="现场动态"><summary class="map-event-feed-title">现场动态 · 即时情报 <span class="map-event-feed-toggle">收起</span></summary><div class="map-event">暂时没有可辨认的新动静。安静不代表这里没有人。</div></details>';
  }
  return `<details class="map-event-feed" open aria-label="现场动态" aria-live="polite">
    <summary class="map-event-feed-title">现场动态 · 即时情报 <span class="map-event-feed-toggle">收起</span></summary>
    ${heard.join('')}
    ${recent.map((line, index) => {
      const isCritical = critical.test(line);
      const content = escape(line.replace(/^\\[第 \\d+ 回合\\]\\s*/, ''));
      return `<div class="map-event ${isCritical ? 'critical' : ''} ${index === recent.length - 1 ? 'latest' : ''}"><span class="map-event-kind">${isCritical ? '重要事件' : '现场记录'}</span><span>${content}</span></div>`;
    }).join('')}
  </details>`;
}

function powerButtonHtml(state: GameState, killer: KillerProfile): string {
  return killer.powers.map((power) => {
    const cd = powerCooldown(state, power.id);
    const ok = canUsePower(state, power.id);
    const reason = powerBlockReason(state, power.id);
    const total = Math.max(1, power.cooldown);
    let label = power.name;
    let actionHint = cd > 0 ? '冷却 ' + cd + ' 回合' : reason || (power.ultimate ? '可以发动' : '可以使用');
    if (power.id === 'trap_set') {
      label = '布设捕兽夹';
      actionHint = reason || `携带 ${state.trapInventory}/4 · 当前房间布设（1 AP）`;
    } else if (power.id === 'nurse_blink') {
      label = state.nurseBlinkTargeting ? '取消闪现选点' : '斯宾塞的濒死之息';
      actionHint = state.nurseBlinkTargeting ? `点击地图 ${blinkRangeOf(state)} 格内的任意位置` : state.nurseFollowUp ? '闪现后攻击窗口可用' : reason || '穿墙闪现 · 1 AP';
    } else if (power.id === 'huntress_axe') {
      label = state.huntressAiming ? '取消飞斧瞄准' : '狩猎飞斧';
      actionHint = state.huntressAiming ? '点击当前或已查看的相邻房间内的幸存者' : reason || `飞斧 ${state.hatchets}/${hatchetMax(state)} · 选择目标投掷（1 AP）`;
    } else if (power.id === 'myers_gaze') {
      label = state.possessed ? '恶魔附身中' : state.stalkMeter >= 100 ? '恶魔附身' : '尾随';
      actionHint = state.possessed
        ? `爆发中 · 尾随值 ${state.stalkMeter}/100`
        : state.stalkMeter >= 100
          ? '尾随值已满 · 再次使用发动爆发'
          : reason || `观察视野内所有幸存者 · 当前 ${state.stalkMeter}/100`;
    }
    const pips = Array.from({ length: total }, (_, index) => `<i class="${index < cd ? 'on' : ''}"></i>`).join('');
    return `<button class="btn power ${power.ultimate ? 'ultimate' : 'main'} ${ok ? '' : 'cooling'} ${power.id === 'myers_gaze' && state.stalkMeter >= 100 ? 'possessed-ready' : ''}"
      data-action="power" data-power="${power.id}" ${ok ? '' : 'disabled'}
      title="${escape(power.desc)}${reason ? ` · ${escape(reason)}` : ''}">
      <span class="power-art" aria-hidden="true"><img class="power-icon-bg" src="${POWER_RARITY_BG}" alt="" onerror="this.style.display='none'"><img class="power-icon" src="${killer.icon}" alt="" onerror="this.style.display='none'"></span>
      <span class="power-body"><b>${escape(label)}</b><small>${escape(actionHint)}</small></span>
      <span class="power-pips">${pips}</span>
    </button>`;
  }).join('');
}

/**
 * 威胁面板：把「他们正在做什么」直接摊开，每一行都给出一个具体的反制办法。
 * 数值全部从真实状态算，不做占位。
 */
function huntOpportunityHtml(state: GameState): string {
  const opportunities = getHuntOpportunities(state);
  if (!opportunities.length) {
    return '<div class="opportunity-empty">暂未发现可利用的窗口。观察目标的日常路线，留意落单、黑暗和设施操作时机。</div>';
  }
  return '<div class="opportunity-list">' + opportunities.map((item) =>
    '<div class="opportunity-row"><div class="opportunity-heading"><b>' + escape(item.title) + '</b><span>' + escape(item.targetName) + ' · ' + escape(roomName(item.room)) + '</span></div><p>' + escape(item.detail) + '</p></div>',
  ).join('') + '</div>';
}

function facilityOverviewHtml(state: GameState): string {
  const darkCircuits = state.powerCircuits.filter((circuit) => circuit.broken || circuit.enabled === false).length;
  const litRoomCount = ROOMS.filter((room) => isRoomLit(state, room.id)).length;
  const darkRoomCount = ROOMS.length - litRoomCount;
  const itemBoxes = state.itemBoxes.filter((box) => !box.broken && box.charges > 0).length;
  const killerSupplies = state.killer === '设陷者'
    ? `<span class="facility-pill"><i>⚒</i><b>捕兽夹</b><strong>${state.trapInventory}/4 携带 · ${state.bearTraps.filter((trap) => trap.armed).length} 已布设</strong></span>`
    : state.killer === '女猎手'
      ? `<span class="facility-pill"><i>➶</i><b>狩猎飞斧</b><strong>${state.hatchets}/${hatchetMax(state)}</strong></span>`
      : '';
  return `<section class="facility-overview" aria-label="现场设施状态">
    <div class="facility-overview-heading"><b>现场设施</b><small>地图标记与当前状态</small></div>
    <div class="facility-overview-items">
      <span class="facility-pill">${icon('itemBox', 'ui-icon tiny')}<b>道具箱</b><strong>${itemBoxes}/${state.itemBoxes.length}</strong></span>
      <span class="facility-pill">${icon('generator', 'ui-icon tiny')}<b>电闸</b><strong>${darkCircuits} 组断电</strong></span>
      
      <span class="facility-pill room-light-summary"><b>电力照明</b><strong>${litRoomCount} 间有灯 · ${darkRoomCount} 间无灯</strong></span>
      <span class="facility-pill ${state.phoneCut || (state.brokenPhones ?? []).length >= (state.phones ?? []).length ? 'offline' : ''}"><b>电话线</b><strong>${state.phoneCut ? '中断' : '正常'}</strong></span>
      ${killerSupplies}
    </div>
  </section>`;
}

function threatRowsHtml(state: GameState): string {
  const alive = state.people.filter((p) => p.hp > 0);
  const downed = state.people.filter((p) => p.hp <= 0);
  const atExit = alive.filter((p) => state.escapeRooms.includes(p.room));
  const leaving = alive.filter((p) => p.escapeProgress > 0);
  const calling = alive.filter((p) => /电话/.test(p.activity));
  const caring = alive.filter((p) => /救|包扎|拖/.test(p.activity));
  const armed = alive.filter((p) => p.armed);
  const hiding = state.people.filter((p) => p.hidden);
  const rows: Array<{ name: string; count: number; hint: string; level: 'warn' | 'hot' }> = [];
  if (atExit.length || leaving.length) rows.push({ name: '逃生行动', count: atExit.length + leaving.length, hint: atExit.length ? atExit.length + ' 人已抵达逃生点，可能很快逃离。优先封锁出口或拦截。' : leaving.length + ' 人正在前往逃生点，查看地图上的逃生路线。', level: atExit.length ? 'hot' : 'warn' });
  if (calling.length) rows.push({ name: '通讯求救', count: calling.length, hint: state.phoneCut ? '电话线路已中断；幸存者只能挨家挨户敲门求救。' : '有人正在使用电话。破坏电话可以打断这次求救。', level: 'hot' });
  if (downed.length) rows.push({ name: '救援风险', count: downed.length, hint: caring.length ? caring.length + ' 人正在救援或治疗倒地同伴。隔离救援者，或及时处决目标。' : downed.length + ' 人倒地，暂时无人救援；同伴仍可能改变行动前来营救。', level: caring.length ? 'hot' : 'warn' });
  if (armed.length) rows.push({ name: '武装反抗', count: armed.length, hint: armed.length + ' 名幸存者持有武器，近身接触可能让你失去行动点。考虑伏击或远程手段。', level: armed.length > 1 ? 'hot' : 'warn' });
  if (hiding.length) rows.push({ name: '藏匿目标', count: hiding.length, hint: hiding.length + ' 人藏在柜子或床底，需要搜索所在房间才能发现。', level: 'warn' });
  const brokenCircuits = state.powerCircuits.filter((c) => c.broken).length;
  const injured = alive.filter((p) => p.hp > 0 && p.hp <= 2).length;
  const highAlert = alive.filter((p) => p.alert >= 75).length;
  const working = alive.filter((p) => /图腾/.test(p.activity)).length;
  const isolated = alive.filter((p) => !state.people.some((other) =>
    other.id !== p.id && other.hp > 0 && !other.hidden && other.room === p.room,
  )).length;
  if (highAlert) rows.push({ name: '高度警戒', count: highAlert, hint: highAlert + ' 名幸存者已经高度警戒；贸然接近容易引发逃跑或呼救。考虑先制造干扰，或等待警戒下降。', level: highAlert >= 3 ? 'hot' : 'warn' });
  const summary = '存活 ' + alive.length + ' · 受伤 ' + injured + ' · 倒地 ' + downed.length +
    ' · 高度警戒 ' + highAlert + ' · 落单 ' + isolated +
    ' · 警报值 ' + state.alarm + '% · 断电回路 ' + brokenCircuits + '/' + state.powerCircuits.length;
  const empty = rows.length ? '' : '<div class="threat-clear"><b>当前没有正在推进的高危行动</b><span>幸存者人数、伤势、恐惧、警戒、落单情况与设施状态仍会持续更新。局势变化时，这里会列出具体威胁和反制方向。</span></div>';
  return '<div class="threat-live-summary"><b>幸存者威胁 · 实时状态</b><span>' + summary + '</span><small>' + (brokenCircuits ? '部分电闸已损坏；幸存者可能携带工具箱前往修复。' : '各区域照明由独立电闸控制。') + '</small></div>' +
    '<div class="threat-list">' + rows.map((r) => '<div class="threat-row ' + r.level + '"><span class="t-name">' + r.name + '</span><b class="t-count">' + r.count + '</b><span class="t-hint">' + escape(r.hint) + '</span></div>').join('') + empty + '</div>';
}
/**
 * 地板上的脚印：把血丝划痕素材当 mask，染成锈红，旋转到「朝下一间屋」的方向。
 *
 * 坐标直接用百分比，所以不需要跟画布/房间的像素换算，户型怎么变都对得上。
 * 只显示 visibleTrails 里的几段——跟丢了、走得久了，旧的脚印就没了。
 */
function trailOverlay(state: GameState): string {
  // 默认只画「当前房间 + 相邻房间」的鞋印：既能看见脚下的痕迹，也能顺着门追到下一间；
  // 隔了两间以上的痕迹不再透墙显示（引擎里仍保留完整线索给杀戮/追击牌用）。
  const near = new Set<RoomId>([state.playerRoom, ...ROOM_MAP[state.playerRoom].neighbors]);
  const activeTrailTarget = state.chaseTargetId ?? state.chaseCandidateId;
  const candidates = (state.trailRevealActions > 0
    ? visibleTrails(state)
    : visibleTrails(state).filter((t) => near.has(t.room) || near.has(t.to)))
    .filter((trail) => state.trailClock - trail.clock <= trailActionWindow(state))
    .filter((trail) => !activeTrailTarget || trail.personId === activeTrailTarget)
    .sort((a, b) => b.clock - a.clock);
  const seenPaths = new Set<string>();
  const segs = candidates.filter((trail) => {
    const key = trail.room + '|' + trail.to;
    if (seenPaths.has(key)) return false;
    seenPaths.add(key);
    return true;
  }).slice(0, 4);
  if (!segs.length) return '';
  const centerOf = (id: RoomId) => {
    const r = ROOM_MAP[id].rect;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const prints = segs
    .map((t) => {
      const a = centerOf(t.room);
      const b = centerOf(t.to);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len;
      const uy = dy / len;
      // 脚印踩在房间中心朝门口的方向，像刚从这间屋子冲出去
      const x = a.x + ux * Math.min(len * 0.34, 7);
      const y = a.y + uy * Math.min(len * 0.34, 7);
      // 鞋印默认脚趾朝上：旋转到「朝下一间屋」的方向
      const rot = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
      // 脚印在 NPC 行动后记录、玩家行动结算末尾时钟 +1；减去这 1 格，保证刚留下的脚印仍是 age-0 发光状态。
      const age = Math.max(0, Math.min(3, state.trailClock - t.clock - 1));
      const trackedTarget = t.personId === state.chaseTargetId || t.personId === state.chaseCandidateId;
      const cls = `footprint age-${age}${t.blood ? ' blood' : ''}${age === 0 ? ' fresh' : ''}${age === 0 && trackedTarget && state.frenzy >= FRENZY_TIER1_THRESHOLD ? ' frenzy-clear' : ''}`;
      const opacity = [0.98, 0.68, 0.40, 0.20][age];
      // 贴图 + 滤镜染红：遮罩方案在 WebP 上会整块消失，滤镜方案跨浏览器稳定。
      return `<img class="${cls}" src="${uiIcon('trail')}" alt="" aria-hidden="true" style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%;--rot:${rot.toFixed(1)}deg;--trail-opacity:${opacity.toFixed(2)}">`;
    })
    .join('');
  return `<div class="trail-layer" aria-hidden="true">${prints}</div>`;
}

/** 行动点下方的 buff / debuff 提示行：状态全部读自 GameState，后续卡牌加一条即可。 */
function killerBuffsHtml(state: GameState): string {
  const chips: Array<{ label: string; hint: string; tone: 'buff' | 'debuff' | 'neutral' | 'danger' }> = [];
  if (state.hexNoedActive) {
    if (state.alarm >= ALARM_MAX && state.totems.length > 0) {
      chips.push({ label: '难逃一死 · 已生效', hint: '警报已拉满，至少一座厄咒图腾仍存续：攻击命中直接击倒目标。', tone: 'buff' });
    } else if (state.totems.length === 0) {
      chips.push({ label: '难逃一死 · 图腾已清除', hint: '所有厄咒图腾均已被破坏，难逃一死失效。', tone: 'debuff' });
    } else {
      chips.push({ label: '难逃一死 · 等待最终危机', hint: `警报达到 ${ALARM_MAX} 且至少一座厄咒图腾存续后，攻击命中才会直接击倒目标。当前警报 ${state.alarm}/${ALARM_MAX}，图腾剩余 ${state.totems.length} 座。`, tone: 'neutral' });
    }
  }
  if (state.hexHuntressActive) {
    chips.push({ label: '厄咒 · 猎杀戾气', hint: '咒术生效中：命中幸存者后额外累积恐惧。', tone: 'buff' });
  }
  if (state.nightfallActive) {
    chips.push({ label: '夜幕 · 无法侦测', hint: '鬼面夜幕：你可以观察并标记幸存者；QTE 失败会解除。', tone: 'buff' });
  }
  if (state.stealthActions > 0) {
    chips.push({ label: `静止隐身 · ${state.stealthActions} 次`, hint: '静止隐身生效中：杀手暂时无法被察觉。', tone: 'buff' });
  }
  if (state.possessed) {
    chips.push({ label: `恶魔附身 · ${state.possessTurns} 回合`, hint: '迈尔斯恶魔附身：挥刀直接击倒站立目标。', tone: 'buff' });
  }
  if (state.frenzy >= FRENZY_TIER3_THRESHOLD) {
    chips.push({ label: '嗜血 III · 追踪返还 AP', hint: '第三阶段：沿当前目标的正确脚印移动，返还本次移动消耗的 AP。', tone: 'buff' });
  } else if (state.frenzy >= FRENZY_QTE_THRESHOLD) {
    chips.push({ label: '嗜血 II · QTE 处决', hint: '第二阶段：已解锁 QTE 处决。', tone: 'buff' });
  } else if (state.frenzy >= FRENZY_TIER1_THRESHOLD) {
    chips.push({ label: '嗜血 I · 每回合 +1 AP', hint: '第一阶段：每个新回合额外获得 1 点行动点；脚印仍统一只保留最近 4 次行动。', tone: 'buff' });
  }
  if (state.bonusDamage > 0) {
    chips.push({ label: `下一刀 +${state.bonusDamage}`, hint: '下一次攻击额外造成伤害，挥刀或擦刀后失效。', tone: 'buff' });
  }
  if (state.bonusEnergyNextTurn > 0) {
    chips.push({ label: `下回合 +${state.bonusEnergyNextTurn} AP`, hint: '图腾余响：下一回合额外获得行动点。', tone: 'buff' });
  }
  if (state.ambushTurn === state.turn) {
    chips.push({ label: '伏击就绪', hint: '本回合伏击生效：目标更难察觉你的接近。', tone: 'buff' });
  }
  if (state.nurseFollowUp) {
    chips.push({ label: '濒死之息', hint: '护士：闪现后的攻击窗口已开启；下一次行动若没有命中，下回合少 1 点行动点。', tone: 'neutral' });
  }
  if (state.stunTurns > 0) {
    chips.push({ label: `眩晕 · 下回合 -${state.stunTurns} AP`, hint: '被幸存者反击或障碍打断，下回合行动点减少。', tone: 'debuff' });
  }
  if (state.blindTurns > 0) {
    chips.push({ label: `致盲 · ${state.blindTurns} 回合`, hint: '被手电筒致盲：视野与判断受影响。', tone: 'debuff' });
  }
  if (state.killer === '贞子') {
    chips.push(state.sadakoHidden
      ? { label: '恐惧洪流 · 隐匿', hint: '无法被察觉，也无法攻击；再次使用能力即可现身。', tone: 'buff' }
      : { label: '恐惧洪流 · 已现身', hint: '可以被看见，也可以攻击；再次使用能力会退回隐匿。', tone: 'neutral' });
  }
  if (!chips.length) return '';
  return `<div class="killer-buffs" aria-label="当前增益与减益">${chips
    .map((chip) => `<span class="killer-buff ${chip.tone}" title="${escape(chip.hint)}"><i aria-hidden="true"></i>${escape(chip.label)}</span>`)
    .join('')}</div>`;
}

export function renderGame(state: GameState, killer: KillerProfile): string {
  const m = state.mission;
  const ground = getHuntingGround(state.mapId);
  const here = state.people.filter((p) => p.room === state.playerRoom);
  const redFigures = state.people.filter((person) => {
    if (person.hp <= 0 || person.hidden || (person.room !== state.playerRoom && isLocked(state, person.room)) || isRoomVisible(state, person.room)) return false;
    const aura = state.revealAuraActions > 0 && (person.room === state.playerRoom || ROOM_MAP[state.playerRoom].neighbors.includes(person.room));
    return aura || (person.revealedActions ?? 0) > 0;
  });
  if (lastDiscoveryMissionId !== m.id) {
    lastDiscoveryMissionId = m.id;
    discoveredSurvivorIds.clear();
  }
  // 发现幸存者的提示音统一交给 main.ts 的 survivorFound；这里不再额外播受惊尖叫。
  const newlyDiscovered = state.people.filter((person) => person.hp > 0 && !person.hidden && isRoomVisible(state, person.room) && !discoveredSurvivorIds.has(person.id));
  newlyDiscovered.forEach((person) => discoveredSurvivorIds.add(person.id));
  const isMyers = killer.owner === '迈克尔·迈尔斯';
  if (state.turn === 1 && state.trailClock === 0) {
    lastRenderedTrapTriggerCount = state.trapTriggerCount;
  } else if (lastRenderedTrapTriggerCount === null || state.trapTriggerCount < lastRenderedTrapTriggerCount) {
    lastRenderedTrapTriggerCount = state.trapTriggerCount;
  } else if (state.trapTriggerCount > lastRenderedTrapTriggerCount) {
    const trapGender = state.lastTrapTriggerId ? SURVIVOR_MAP[state.lastTrapTriggerId]?.gender ?? 'male' : 'male';
    playTrapScream(trapGender);
    playSfx('trapTrigger');
    playHeartbeat();
    lastRenderedTrapTriggerCount = state.trapTriggerCount;
  }

  // 任务条：目标 / 达成条件 / 失败条件 / 实时进度 / 倒计时，一眼看清这一局要做什么
  const left = Math.max(0, m.turns - state.turn + 1);
  const urgent = left <= 5;
  const tasks = m.tasks ?? [];
  const markedTargets = state.people.filter((person) => person.marked);
  const markedTargetNames = markedTargets.map((person) => person.name);
  const objectiveDone = tasks.filter((task) => !task.optional).length > 0 && tasks.filter((task) => !task.optional).every((task) => missionTaskProgress(state, task) >= task.target);
  const progress = tasks.map((task) => {
    const value = missionTaskProgress(state, task);
    const done = value >= task.target;
    const targetNames = task.kind === 'marked_kill'
      ? `<small class="mission-target-names">${markedTargetNames.length ? `指定目标：${markedTargetNames.map(escape).join('、')}` : `已击杀指定目标 ${state.markedKilled} 人`}</small>`
      : task.kind === 'break_circuit'
        ? `<small class="mission-target-names">未破坏电闸：${state.powerCircuits.filter((circuit) => !circuit.broken).length} 个</small>`
        : '';
    const progressText = task.kind === 'alarm_below' ? `警报 ${state.alarm} / ≤${task.limit ?? 50}` : `${Math.min(value, task.target)}/${task.target}`;
    const rewardText = task.optional ? '<small class="mission-task-reward">+300 血点</small>' : '';
    return `<span class="mission-task ${done ? 'done' : ''} ${task.optional ? 'optional' : 'required'}"><b>${done ? '✓' : '○'}</b> ${escape(task.label)} <em>${progressText}</em>${rewardText}${targetNames}</span>`;
  }).join('');

/**
 * 房间点位上的互动标记：能破坏 / 能互动的东西都做成按钮，
 * 和人物头上的「抱起 / 处决」同一套观感，不再依赖底部动作条。
 */
function roomActionsHtml(state: GameState, roomId: RoomId): string {
  if (state.phase !== 'playing') return '';
  const here = state.playerRoom === roomId;
  const actions: string[] = [];

  if (here && state.carriedCorpseId) {
    const body = state.corpseMarkers.find((item) => item.personId === state.carriedCorpseId);
    const hasCabinet = CABINET_ROOMS.includes(roomId) || (state.mapId === 'badham' && ['nursery', 'storage', 'guestroom'].includes(roomId));
    actions.push(`<button class='btn' data-action='drop-carried-corpse' ${state.energy < 1 ? 'disabled' : ''}>放下尸体 · 1 AP</button>`);
    if (hasCabinet) actions.push(`<button class='btn danger' data-action='hide-carried-corpse' ${state.energy < 1 ? 'disabled' : ''} title='将 ${escape(body?.name ?? '尸体')} 藏入柜子：1 AP'>藏入柜子 · 1 AP</button>`);
  } else if (here && !state.carryPersonId) {
    const bodies = state.corpseMarkers.filter((body) => body.room === roomId && !body.hidden && !body.carried);
    bodies.forEach((body) => actions.push(`<button class='btn' data-action='carry-corpse' data-person-id='${body.personId}' ${state.energy < 1 ? 'disabled' : ''} title='抱起 ${escape(body.name)} 的尸体：1 AP'>抱起尸体 · ${escape(body.name)}</button>`));
  }
  return actions.length ? `<div class="room-actions">${actions.join('')}</div>` : '';
}


/** 房间内的人物站位：按房间与人物 id 稳定散开，避开顶部特性区和底部动作区。 */
function personSlot(roomId: RoomId, personId: string, index: number): { x: number; y: number } {
  let hash = 0;
  for (const ch of roomId + personId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  // 以网格而非微小随机偏移分配位置；同屋人数增加时向下一行扩展。
  const column = index % 3;
  const row = Math.floor(index / 3);
  const jitterX = (hash % 3) - 1;
  const jitterY = ((hash >> 5) % 3) - 1;
  const x = 20 + column * 30 + jitterX;
  const y = 18 + row * 22 + jitterY;
  return { x: Math.max(12, Math.min(88, x)), y: Math.max(12, Math.min(88, y)) };
}

/**
 * 头像半径（px）：与新版 CSS 里的 --chip 变量对齐，用于把人夹在房间墙内。
 * 以前直接用百分比定位，房间一窄头像就压到墙上穿模，现在用 clamp() 兜住。
 */
function chipHalf(roomId: RoomId): number {
  const size = ROOM_MAP[roomId].size;
  if (size === 'open') return 22;
  if (size === 'large') return 19;
  if (size === 'medium') return 15;
  return 11;
}

/** 生成 left/top 的 clamp 内联样式，保证头像中心不会贴到房间边缘。 */
function personSlotStyle(roomId: RoomId, personId: string, index: number): string {
  const half = chipHalf(roomId);
  const slot = personSlot(roomId, personId, index);
  const axis = (value: number) => `clamp(${half}px, ${value.toFixed(1)}%, calc(100% - ${half}px))`;
  return `position:absolute;left:${axis(slot.x)};top:${axis(slot.y)};width:${half * 2}px;height:${half * 2}px;transform:translate(-50%,-50%)`;
}
  const rooms = ROOMS.map((room) => {
    const visible = isRoomVisible(state, room.id) && !(isLocked(state, room.id) && state.playerRoom !== room.id);
    const explored = isRoomExplored(state, room.id);
    // 只有看得见的房间才显示人；藏起来的人连"在不在"都不给
    const people = visible
      ? state.people.filter((p) => p.room === room.id && !p.hidden)
      : [];
    // 离开视野后，最后确认的位置还留一个问号，逼你自己去确认
    const ghosts = !visible
      ? state.people.filter(
          (p) =>
            p.lastSeenRoom === room.id &&
            p.lastSeenTurn > 0 &&
            state.turn - p.lastSeenTurn <= 1,
        )
      : [];
    const isPlayer = state.playerRoom === room.id;
    const reachable = canMoveTo(state, room.id);
    const blinkSelectable = state.nurseBlinkTargeting && blinkWithinRange(state, room.id) && !(isLocked(state, room.id) && !isPlayer);
    const locked = isLocked(state, room.id);
    // 电子门锁：从门外看不到里面的东西（家具、幸存者、描述都不显示）
    const lockedHidden = locked && !isPlayer;
    const barricaded = state.barricades.includes(room.id);
    const cost = moveCost(state, room.id);
    const adjacent = ROOM_MAP[state.playerRoom].neighbors.includes(room.id);
    const obstacleOpen = OBSTACLE_ROOMS.includes(room.id) && !state.clearedObstacles.includes(room.id);
    // 相邻但进不去时也要给一个可点目标：否则点击落在房间块上没有任何处理器，
    // 玩家只会觉得「点了没反应」。点了由 main.ts 用 moveBlockReason 说明原因。
    const moveHint = reachable
      ? `移动到${room.name}（需 ${cost} 点行动点）`
      : (moveBlockReason(state, room.id) ?? `走不过去`);
    const darkRoom = !isRoomLit(state, room.id);
    const noise = visible ? visibleDisturbances(state).find((d) => d.room === room.id) : undefined;
    // 感知：看不见的房间也会浮出红色人影——只有影子，没有名字
    const auraReveal = state.revealAuraActions > 0 && (room.id === state.playerRoom || ROOM_MAP[state.playerRoom].neighbors.includes(room.id));
    const auraEdgeCount = state.people.filter((p) =>
      p.room === room.id && p.hp > 0 && !p.hidden && !(isLocked(state, room.id) && !isPlayer) && (auraReveal || (p.revealedActions ?? 0) > 0),
    ).length;
    const sensed = !visible ? auraEdgeCount : 0;
    const r = room.rect;
    const style = `left:${r.left}%;top:${r.top}%;width:${r.width}%;height:${r.height}%`;
    const streetLandmark = room.id.startsWith('street_');
    const streetExit = room.id.startsWith('street_exit_');
    const fogBreakerCircuit = state.powerCircuits.find((circuit) => circuit.breakerRoom === room.id);
    const fogBreaker = !visible && !lockedHidden && fogBreakerCircuit
      ? '<div class="room-features fog-breaker-feature"><span class="room-feature breaker fog-marker ' +
        (fogBreakerCircuit.broken ? 'destroyed' : fogBreakerCircuit.enabled === false ? 'offline' : 'active') +
        '">' + icon('generator', 'ui-icon tiny') + '<b>' + (fogBreakerCircuit.broken ? '电闸已毁' : '电闸') + '</b></span></div>'
      : '';
    return `
      <div class="room ${streetLandmark ? 'street-landmark' : ''} ${streetExit ? 'street-exit' : ''} ${isPlayer ? 'current' : ''} ${reachable ? 'reachable' : 'disabled'} ${adjacent ? 'adjacent' : ''} ${state.lookingAround && adjacent ? 'look-target' : ''} ${state.auraTargeting ? 'aura-target' : ''} ${blinkSelectable ? 'blink-target' : ''} ${obstacleOpen ? 'obstacle' : ''} ${darkRoom ? 'dark-room' : 'lit-room'}  room-size-${room.size} ${locked ? 'locked' : ''} ${barricaded ? 'barricaded' : ''} ${adjacent && barricaded ? 'board-near' : ''} ${explored ? 'explored' : 'unexplored'} ${visible ? 'in-sight' : 'fogged'}"
        style="${style}" data-room="${room.id}" data-aura-count="${auraEdgeCount}" title="${escape(room.name)}${explored ? `：${escape(room.desc)}` : '：还没进去过'}">
        ${state.auraTargeting && !lockedHidden
          ? `<button type="button" class="room-hit aura-hit" data-action="aura-select" data-room="${room.id}" aria-label="选择${escape(room.name)}，显示其中人类的气场">显形</button>`
          : state.nurseBlinkTargeting
          ? blinkSelectable
            ? `<button type="button" class="room-hit blink-hit" data-action="blink-select" data-room="${room.id}" aria-label="闪现到${escape(room.name)}（${blinkRangeOf(state)} 格内任意位置）">闪现</button>`
            : ''
          : state.lookingAround && adjacent
            ? lockedHidden
              ? `<span class="room-hit look-hit blocked" title="电子门锁挡住了视线，无法查看">门锁遮挡</span>`
              : `<button type="button" class="room-hit look-hit" data-action="look-select" data-room="${room.id}" aria-label="查看${escape(room.name)}，消耗 ${LOOK_COST} 点行动点">查看这里</button>`
            : !state.lookingAround && !state.huntressAiming && adjacent && !barricaded
              ? `<button type="button" class="room-hit ${reachable ? '' : 'blocked'}" data-action="move" data-room="${room.id}" aria-label="${escape(moveHint)}" title="${escape(moveHint)}"></button>`
              : ''}
        ${(state.crowTriggered ?? []).includes(room.id) && state.crowAlerts?.[room.id] !== undefined && state.trailClock - state.crowAlerts[room.id]! <= 4
          ? `<span class="global-ping crow" title="乌鸦被惊起：${escape(room.name)}有人行动">${icon('crow', 'crow-icon tiny')}</span>`
          : ''}
        ${state.escapeRooms.includes(room.id)
          ? `<span class="global-ping escape" title="逃生大门已开启：${escape(room.name)}">${icon('escape', 'ui-icon tiny')}</span>`
          : ''}
        ${state.killer === '贞子' && state.tvRooms.includes(room.id)
          ? (() => {
              const closed = state.tvClosed.includes(room.id);
              const noAp = !closed && state.energy < TV_TELEPORT_COST;
              const blocked = closed || noAp;
              const title = closed
                ? '电视已关闭：无法传送到这里'
                : noAp
                  ? `行动点不足：电视传送需要 ${TV_TELEPORT_COST} 点`
                  : `消耗 ${TV_TELEPORT_COST} 点行动点传送到这台电视：退出隐匿，房间里的人会正常察觉，咒怨 +1`;
              return `<button type="button" class="global-tv ${closed ? 'closed' : noAp ? 'unavailable' : 'open'}" data-action="sadako-tv" data-room="${room.id}" ${blocked ? 'disabled' : ''} title="${title}"><b>TV</b><small>${closed ? '已关' : noAp ? 'AP不足' : `${TV_TELEPORT_COST}点`}</small></button>`;
            })()
          : ''}
        <div class="room-head">
          <span class="room-name">${explored ? escape(room.name) : '？？？'}</span>
          ${explored ? `<span class="room-light-state ${darkRoom ? 'dark' : 'lit'}" title="${darkRoom ? '没有电力照明；月光不算灯光' : '电力照明正常；会压制杀戮欲望'}">${darkRoom ? '无灯' : '有灯'}</span>` : ''}
          ${noise ? `<span class="room-tag noise loud" title="${escape(noise.label)}">${icon('crow', 'crow-icon tiny')}${escape(noise.label)}</span>` : ''}
          ${isPlayer
            ? '<span class="room-tag">你在</span>'
            : locked
              ? '<span class="room-tag lock" title="电子门锁：断电解除或在门外强行破门">电子门锁 · 断电可解</span>'
              : barricaded
                ? '<span class="room-tag bar" title="幸存者刚刚放下木板封门；靠近后花费 1 AP 破坏">木板封门 · 幸存者放置</span>'
                : obstacleOpen
                  ? `<span class="room-tag obstacle" title="固定障碍木板：进入该房间需要额外行动点；也可在相邻房间花费 1 AP 破坏">木板障碍 · ${cost}点</span>`
                  : reachable
                    ? `<span class="room-tag go">可进 · ${cost}点</span>`
                    : adjacent
                      ? '<span class="room-tag short">行动点不足</span>'
                      : ''}
        </div>
        ${lockedHidden
          ? `<div class="room-unknown">门锁挡住了视线</div>`
          : visible
            ? `<div class="room-desc">${escape(room.desc)}</div>
               <div class="room-features">${roomFeatures(state, room.id)}</div>`
            : `<div class="room-unknown">${explored ? '视线之外' : '未探索'}</div>${fogBreaker}`}
        ${roomActionsHtml(state, room.id)}
        <div class="room-people ${adjacent && people.length ? 'adjacent-survivors' : ''}">
          ${lockedHidden ? '' : people.map((p) => p.hp <= 0 && p.room === state.playerRoom && !state.carryPersonId
            ? `<div class="map-person-wrap" style="${personSlotStyle(room.id, p.id, people.indexOf(p))}">${personChip(p, false, false, undefined, !isRoomLit(state, p.room))}
                <div class="person-world-actions">
                  ${state.frenzy >= FRENZY_QTE_THRESHOLD ? `<button class="btn qte-execution-btn" data-action="execute-qte" data-person-id="${p.id}" ${qteExecutionBlockReason(state, p.id) ? 'disabled' : ''} title="QTE 处决：嗜血达到第二阶段后解锁，消耗 1 AP 并进入快速反应挑战；完美输入额外获得 300 血点">QTE 处决</button>` : ''}
                  <button class="btn" data-action="carry" data-person-id="${p.id}" ${state.energy < 1 ? 'disabled' : ''} title="抱起倒地幸存者：消耗 1 AP；抱起后可搬运到指定地点执行地点处决">抱起</button>
                  <button class="btn execute" data-action="execute-target" data-person-id="${p.id}" ${executeBlockReason(state, p.id) ? 'disabled' : ''} title="普通处决：消耗 1 AP，立即击杀倒地目标">普通处决</button>
                </div>
              </div>`
            : personChip(
                p,
                false,
                false,
                state.huntressAiming ? 'hatchet' : undefined,
                !isRoomLit(state, p.room),
                personSlotStyle(room.id, p.id, people.indexOf(p)),
              )).join('')}
          ${lockedHidden ? '' : ghosts.map(() => '<span class="ghost-chip" title="最后确认位置：人可能已经走了">?</span>').join('')}
        </div>
        ${sensed ? `<div class="room-shadows" title="你感觉到这里有人，但看不清是谁">${shadowFigures(sensed)}</div>` : ''}
      </div>
    `;
  }).join('');

  const currentRect = ROOM_MAP[state.playerRoom].rect;
  const markerStyle = `left:${currentRect.left + currentRect.width / 2}%;top:${currentRect.top + currentRect.height / 2}%`;
  const carriedPortrait = state.carryPersonId ? state.people.find((person) => person.id === state.carryPersonId) : null;
  const playerMarker = `
    <div class="player-marker" style="${markerStyle}" title="你在这里：${escape(killer.owner)}">
      ${killerFaceHtml(killer, 'marker')}
      ${carriedPortrait ? `<span class="carried-survivor-marker" title="正在搬运：${escape(carriedPortrait.name)}"><img src="${characterImage(carriedPortrait.id)}" alt="${escape(carriedPortrait.name)}" onerror="this.style.display='none'"></span>` : ''}
      <span>你</span>
    </div>
  `;

  const selectingDiscards = state.hand.length > HAND_LIMIT;
  const hand = state.hand
    .map((card) => {
      const def = CARD_MAP[card.defId];
      if (!def) return '';
      const cost = effectiveCost(card.defId, state);
      const disabled = selectingDiscards ? false : cost > state.energy;
      const action = selectingDiscards ? 'discard' : 'play';
      return `
        <button class="card ${def.type} ${selectingDiscards ? 'discard-choice' : ''}" data-action="${action}" data-uid="${card.uid}" data-card-uid="${card.uid}"
          ${disabled ? 'disabled' : ''} title="${escape(selectingDiscards ? '点击弃掉这张牌' : def.desc)}">
          <span class="card-type">${escape(TYPE_NAMES[def.type] ?? def.type)}</span>
          ${def.exhaust ? '<span class="card-keyword exhaust" title="消耗：打出后本局不再回到牌库">消耗</span>' : ''}
          ${def.power ? '<span class="card-keyword power" title="强化：提供整场持续效果，打出后从本局移除">强化</span>' : ''}
          <span class="card-cost">${cost}</span>
          ${isCardTuned(def.id) ? '<span class="card-tuned" title="这张卡使用了你在平衡调整里改过的数值">调</span>' : ''}
          ${perkIconHtml(def.id)}
          <div class="card-name">${escape(def.name)}</div>
          <div class="card-desc">${cardTextHtml(def.desc)}</div>
          <div class="card-flavor">${escape(def.flavor)}</div>
        </button>
      `;
    })
    .join('');

  const chaseTarget = state.chaseTargetId ? state.people.find(person => person.id === state.chaseTargetId) : null;
  const chaseCandidate = !chaseTarget && state.chaseCandidateId
    ? state.people.find(person => person.id === state.chaseCandidateId)
    : null;
  const chaseRoute = chaseTarget ? chaseRouteHint(state, chaseTarget) : null;
  const chasePanel = chaseTarget || chaseCandidate ? `
    <section class="panel intel-subpanel" style="margin:0 0 12px;border:1px solid rgba(210,145,85,.7);background:rgba(24,14,12,.96);padding:12px">
      <div class="panel-heading"><h2>${chaseTarget ? '正式追逐' : '追逐线索'}</h2><span>${chaseTarget ? '沿目标脚印持续追踪' : '双方已发现 · 追踪尚未成立'}</span></div>
      <div style="font-size:13px;line-height:1.7">
        目标：<b>${escape((chaseTarget ?? chaseCandidate)!.name)}</b><br>
        ${chaseTarget
          ? chaseRoute
            ? `预计下一站：<b>${escape(roomName(chaseRoute.nextRoom))}</b>；当前逃跑方向：${escape(roomName(chaseRoute.destination))}。<br><span style="color:#d7b995">可抢先进入下一站堵路，或在通路布置捕兽夹；目标发现路线受阻后会尝试改道。</span>`
            : '目标正在寻找可行路线，暂时无法预测下一站。'
          : '目标已经开始逃跑，但你还没有沿着同一人的连续脚印追上。跟错脚印不会触发正式追逐音乐或杀戮值奖励。'}
      </div>
    </section>` : '';
  const npcLabEnabled = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('npcLab') === '1';
  const npcLabPeople = state.people.filter(p => p.role !== 'police');
  const npcLabCounts = npcLabPeople.reduce((counts, person) => {
    const id = survivorArchetypeOf(person);
    counts[id] = (counts[id] ?? 0) + 1;
    return counts;
  }, {} as Record<string, number>);
  const npcLabPanel = npcLabEnabled ? `
    <section class="panel intel-subpanel" style="margin:0 0 12px;border:1px solid rgba(220,170,95,.75);background:rgba(18,15,14,.98);padding:14px">
      <div class="panel-heading"><h2>NPC 实况实验室</h2><span>开发测试 · 全员数据</span></div>
      <p style="font-size:12px;line-height:1.6;color:#e0d0b8;margin:6px 0 10px">这里显示所有幸存者的真实状态，包含迷雾外与躲藏者。人格决定日常偏好；警戒/恐惧升高时，求生反应会覆盖日常计划。</p>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
        ${(['avoidant','alarmist','curious','steady'] as const).map(id => `<span style="padding:5px 8px;border:1px solid rgba(210,175,125,.35);border-radius:6px;font-size:12px">${SURVIVOR_ARCHETYPES[id].name}：<b>${npcLabCounts[id] ?? 0}</b></span>`).join('')}
        <span style="padding:5px 8px;border:1px solid rgba(210,175,125,.35);border-radius:6px;font-size:12px">本局幸存者：<b>${npcLabPeople.length} 人</b></span>
        <span style="padding:5px 8px;border:1px solid rgba(210,175,125,.35);border-radius:6px;font-size:12px">阶段：<b>${({opening:'开场',middle:'中段',late:'后段'})[routinePhaseForTurn(state.turn)]}</b></span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <button type="button" class="btn" data-action="wait" ${state.energy < 1 ? 'disabled' : ''}>等待 · 推进一次 NPC 行动（1 AP）</button>
        <button type="button" class="btn primary" data-action="end-turn">结束回合 · 完整回合推进</button>
      </div>
      <div style="display:grid;gap:8px">
        ${npcLabPeople.map(p => {
          const archetypeId = survivorArchetypeOf(p);
          const archetype = SURVIVOR_ARCHETYPES[archetypeId];
          const routine = dailyRoutineFor(archetypeId, state.turn);
          const stateLabel = p.hp <= 0 ? '倒地' : p.hidden ? '躲藏中' : p.escapeProgress > 0 ? '正在逃生' : '行动中';
          const explanation = p.hp <= 0 ? '倒地状态：等待救援或流血结算。'
            : p.hidden ? '躲藏状态：暂时留在柜中，警戒会逐渐下降。'
            : p.alert >= 75 ? '高度警戒：求生反应优先，可能逃跑、躲藏、封门或报警；日常计划暂停。'
            : p.alert >= 40 ? '警戒状态：会优先处理危险、观察环境或寻找求救手段。'
            : p.alert >= 12 ? '怀疑状态：可能停下日常活动，观察或调查异常。'
            : `日常状态：${routine.activity}。偏好地点：${routine.preferredRooms.map(roomName).join('、')}。`;
          return `<article style="padding:10px;border:1px solid rgba(180,155,120,.28);border-radius:8px;background:rgba(255,255,255,.035)">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><b>${escape(p.name)} · ${archetype.name}</b><small style="color:#e4bf7d">${stateLabel}</small></div>
            <div style="font-size:11px;color:#c4b49f;margin:4px 0">${escape(archetype.description)}</div>
            <div style="font-size:12px;line-height:1.65">真实位置：${escape(roomName(p.room))}　生命：${p.hp}/4<br>警戒：${p.alert}/100　恐惧：${p.fear}/100　${p.armed ? '持有武器' : '未持武器'}<br>当前行为：<b>${escape(p.activity || '暂无')}</b></div>
            <div style="font-size:11px;line-height:1.55;color:#e5cfa8;margin-top:5px"><b>行为解释：</b>${escape(explanation)}</div>
            ${p.lastFleeRoom ? `<div style="font-size:11px;color:#b9aa96;margin-top:3px">上次逃离房间：${escape(roomName(p.lastFleeRoom))}</div>` : ''}
          </article>`;
        }).join('')}
      </div>
    </section>` : '';
  const known = knownPeople(state);
  const knownSurvivors = known.filter((person) => person.role !== 'police');
  const livingSurvivors = state.people.filter((person) => person.role !== 'police');
  const unknownCount = Math.max(0, livingSurvivors.length - knownSurvivors.length);
  const livingRoster = [...knownSurvivors]
    .sort((a, b) => Number(isPersonVisible(state, b)) - Number(isPersonVisible(state, a)) || b.alert - a.alert)
    .map((p) => {
      const img = characterImage(p.id);
      const vis = isPersonVisible(state, p);
      const health = conditionOf(p);
      const band = alertBand(p.alert);
      const alertClass = band === 'panicked' ? 'high' : band === 'alert' ? 'panic' : band === 'suspicious' ? 'mid' : '';
      const alertLabel = `<em class='alert-tag ${alertClass}'>${ALERT_LABEL[band]} ${p.alert}</em>`;
      const intentLabel = `${ALERT_LABEL[band]} · ${p.activity}`;
      const where = vis ? roomName(p.room) : `最后在${roomName(p.lastSeenRoom)}`;
      return `<button class='roster-person ${p.room === state.playerRoom ? 'here' : ''} ${p.marked ? 'marked' : ''} ${p.bloodSacrifice ? 'blood-sacrifice' : ''} ${p.escapeProgress > 0 ? 'escaping' : ''} ${vis ? '' : 'unknown'} ${health === 'downed' ? 'downed' : ''}' data-action='person' data-person-id='${p.id}' title='${escape(p.name)}：${escape(ALERT_LABEL[band])}，${escape(HEALTH_LABEL[health])}${vis ? '' : '，位置待确认'}'>
        ${img ? `<span class='roster-avatar-wrap ${p.bloodSacrifice ? 'blood-sacrifice-avatar' : ''}'><img src='${img}' alt='' onerror='this.style.display="none'">${p.bloodSacrifice ? `<img class='blood-sacrifice-icon' src='${uiIcon('obsession')}' alt='血祭品' title='血祭品' onerror='this.style.display="none'">` : ''}</span>` : ''}
        <span><b>${escape(p.name)} ${alertLabel}</b>
          <small class='fear-line'>${escape(FEAR_LABEL[fearBand(p.fear)])}</small>
          ${p.marked ? '<small class="contract-target-tag">★ 契约指定目标</small>' : ''}
          <small>${where} · ${HEALTH_LABEL[health]} · ${escape(intentLabel)}</small>
          ${health === 'downed' ? `<small class='roster-bleed'>倒地 · 可立即处决 · ${Math.max(0, BLEEDOUT_TURNS - p.downedTurns)} 回合后流血死亡 · 同伴仍可能救起</small>` : ''}
          ${p.watchValue > 0 || p.watched ? `<small class='roster-watch'>夜幕 ${p.watched ? '已锁定 · 下一刀击倒' : `监视 ${p.watchValue}/100`}</small>` : ''}</span>
      </button>`;
    });
  const deadRoster = state.corpseMarkers.map((body) =>
    `<div class='roster-person dead' role='listitem' aria-label='${escape(body.name)}，已死亡'>
      <img class='roster-death-icon' src='${uiIcon('death')}' alt='死亡' onerror='this.style.display="none"'>
      <span><b>${escape(body.name)} <em class='roster-dead-tag'>已死亡</em></b><small>${body.hidden ? '已藏入柜中' : body.carried ? '正在搬运' : `已确认死亡 · ${escape(roomName(body.room))}`}</small><small class='roster-death-method'>死法：${escape(body.deathMethod ?? '被杀手击杀')}</small></span>
    </div>`,
  );
  const escapedEntries = state.log
    .map((line) => {
      const clean = line.replace(/^\[第 \d+ 回合\]\s*/, '');
      const match = clean.match(/^(.+?)(?:成功逃离|逃离了建筑|逃出了建筑|从.*?逃离)/);
      return match?.[1]?.trim() || '';
    })
    .filter((name, index, all) => !!name && all.indexOf(name) === index)
    .slice(-Math.max(0, state.escaped));
  const escapedRoster = escapedEntries.map((name) =>
    `<div class='roster-person escaped' role='listitem' aria-label='${escape(name)}，已逃跑'>
      <img class='roster-escape-icon' src='${uiIcon('escape')}' alt='逃生大门' onerror='this.style.display="none"'>
      <span><b>${escape(name)} <em class='roster-escaped-tag'>已逃跑</em></b><small>已通过逃生大门 · 不再参与本局</small></span>
    </div>`,
  );
  const escapedFallback = Math.max(0, state.escaped - escapedEntries.length);
  const escapedUnknownRoster = escapedFallback ? [`<div class='roster-person escaped' role='listitem'><img class='roster-escape-icon' src='${uiIcon('escape')}' alt='逃生大门'><span><b>已逃跑幸存者 ×${escapedFallback}</b><small>已通过逃生大门</small></span></div>`] : [];
  const roster = [...livingRoster, ...deadRoster, ...escapedRoster, ...escapedUnknownRoster].join('');

  const killerUndetectable = state.nightfallActive || state.sadakoHidden || state.stealthActions > 0;
  const killerUndetectableTitle = state.nightfallActive ? '夜幕：无法侦测' : state.sadakoHidden ? '恐惧洪流：隐匿中，无法侦测' : '静止隐身：无法侦测';
  const killerUndetectableIcon = killerUndetectable ? `<img class='killer-undetectable-icon' src='${uiIcon('statusUndetectable')}' alt='无法侦测' title='${killerUndetectableTitle}'>` : '';
  const meter = isMyers
    ? `<div class="stalk-meter ${state.stalkMeter >= 100 ? 'active' : ''}">
        <div class="stalk-label"><span>尾随值</span><b>${state.stalkMeter}/100</b></div>
        <div class="stalk-track"><div class="stalk-fill" style="width:${state.stalkMeter}%"></div></div>
      </div>`
    : '';
  const myersMarks = isMyers
    ? `<div class="myers-mark-strip" title="三种专属印记独立计数">
        <span>湮灭 <b>${state.myersEclipseMarks}/5</b></span>
        <span>终局 <b>${state.myersLastBestMarks}/8</b></span>
        <span>食物 <b>${state.myersFoodMarks}/8</b></span>
      </div>`
    : '';

  // 一次性把「现在到底发生了什么」摆出来：倒地倒计时、守尸、死追、夜幕、致盲
  const statusBits: string[] = [];
  if (state.blindTurns > 0)
    statusBits.push('<span class="status-badge blind">致盲 / 被击晕：动作被打断，下一回合少 1 点行动点</span>');
  if (state.nightfallActive)
    statusBits.push(`<span class='status-badge nightfall'>${icon('statusUndetectable', 'status-badge-icon')}夜幕中 · 无法侦测，正在观察幸存者</span>`);
  state.people
    .filter((p) => p.hp <= 0)
    .forEach((p) => {
      statusBits.push(`<span class="status-badge downed">${escape(p.name)} 倒地 · 可立即处决 · 同伴仍可能救起</span>`);
    });
  if (state.nurseBlinkTargeting) statusBits.push(`<span class="status-badge blink-mode">护士闪现选点中 · 选择 ${blinkRangeOf(state)} 格内的任意位置</span>`);
  if (state.nurseFollowUp) statusBits.push('<span class="status-badge blink-mode">濒死之息 · 现在可对同屋站立幸存者发动普通攻击；若没有命中，下回合疲惫</span>');
  if (state.huntressAiming) statusBits.push('<span class="status-badge hatchet-mode">狩猎飞斧瞄准中 · 点击地图上的直线视野目标</span>');
  const statusHtml = statusBits.length ? `<div class="status-strip">${statusBits.join('')}</div>` : '';
  const executionScene = state.executionScene;
  const executionSceneHtml = executionScene ? `<section class="execution-scene-notice ${executionScene.kind === 'special' ? 'special' : ''}" role="status" aria-live="polite">
    <div class="execution-scene-kicker">${executionScene.kind === 'special' ? '地点处决 · EXECUTION' : executionScene.kind === 'qte' ? '节奏处决 · EXECUTION' : '处决记录 · EXECUTION'}</div>
    <strong>${escape(executionScene.title || '处决完成')}</strong>
    ${executionScene.line ? `<span class="execution-scene-line">${escape(executionScene.line)}</span>` : ''}
    <p>${escape(executionScene.description || '处决已经完成。')}</p>
    <small>${escape(roomName(executionScene.room))}</small>
  </section>` : '';
  const standingHere = here.filter((person) => person.hp > 0);
  const nextTask = tasks.find((task) => missionTaskProgress(state, task) < task.target);
  const preparations: string[] = [];
  if (state.phoneCut) preparations.push('通讯已切断');
  const darkCircuits = state.powerCircuits.filter((circuit) => circuit.broken).length;
  if (darkCircuits) preparations.push(`照明区域已切断 ${darkCircuits} 处`);
  const flickeringCircuits = state.powerCircuits.filter((circuit) => !circuit.broken && (circuit.flickerTurns ?? 0) > 0).length;
  if (flickeringCircuits) preparations.push(`照明临时闪断 ${flickeringCircuits} 处`);
  if (state.barricades.length || state.exitBlockedTurns > 0) preparations.push('退路受到控制');
  if (state.bonusDamage > 0) preparations.push(`下一刀伤害 +${state.bonusDamage}`);
  if (state.ambushTurn === state.turn) preparations.push('伏击状态就绪');
  if (isMyers && state.stalkMeter > 0) preparations.push(`尾随值 ${state.stalkMeter}/100`);
  const lethalWindow = state.ambushTurn === state.turn && standingHere.length === 1 && standingHere[0].alert < 100;
  const huntPhase = lethalWindow ? '致命窗口' : standingHere.length ? '目标接触' : preparations.length ? '猎场布置' : '观察与部署';
  const huntFocus = nextTask ? nextTask.label : (m.objective ?? m.title);
  const markedAlive = state.people.find((person) => person.marked);
  const downedHereNow = here.find((person) => person.hp <= 0);
  const visibleOpportunity = getHuntOpportunities(state)[0];
  // 没有具体指引时不显示提示条：常驻的「开始侦查」属于噪音，已被移除。
  let guidanceTitle = '';
  let guidanceDetail = '';
  let guidanceRoom: RoomId | null = null;
  if (state.carryPersonId) {
    const carriedPerson = state.people.find((person) => person.id === state.carryPersonId);
    const nearestSite = executionMethodsAtRoom(state.playerRoom);
    guidanceTitle = nearestSite.length ? '选择一种地点处决' : '把猎物运往地点处决区域';
    guidanceDetail = nearestSite.length
      ? '你已经控制住倒地目标。选择当前场地的处决方式，完成一次地点处决。'
      : '可以把倒地目标搬到厨房、车辆库房、工具间、浴室或洗衣房，选择该地点对应的处决方式。';
    if (carriedPerson) guidanceDetail += ` 当前搬运目标：${carriedPerson.name}。`;
  } else if (downedHereNow) {
    guidanceTitle = '猎物已经倒地';
    guidanceDetail = '普通处决可以立即完成；也可以抱起目标，搬运到指定地点执行地点处决，血点更高。若拖延，同伴可能赶来救援。';
  } else if (markedAlive) {
    const targetVisible = isPersonVisible(state, markedAlive);
    guidanceRoom = targetVisible ? markedAlive.room : markedAlive.lastSeenRoom;
    if (guidanceRoom === state.playerRoom && targetVisible) {
      guidanceTitle = '指定目标就在眼前';
      guidanceDetail = '先判断目标是否落单、是否警觉，再决定直接攻击、打出控制牌，或先制造更安全的致命窗口。';
    } else if (targetVisible) {
      guidanceTitle = `接近指定目标：${roomName(guidanceRoom)}`;
      guidanceDetail = `情报已确认 ${markedAlive.name} 位于${roomName(guidanceRoom)}。规划路线靠近，不要把行动点浪费在无关房间。`;
    } else {
      guidanceTitle = `追查指定目标：${roomName(guidanceRoom)}`;
      guidanceDetail = `最后一次确认 ${markedAlive.name} 在${roomName(guidanceRoom)}。前往最后位置调查，并留意脚印、乌鸦和地板动静；情报可能已经过时。`;
    }
  } else if (visibleOpportunity) {
    guidanceTitle = `把握猎杀窗口：${visibleOpportunity.title}`;
    guidanceDetail = `${visibleOpportunity.targetName} · ${roomName(visibleOpportunity.room)}。 ${visibleOpportunity.detail}`;
    guidanceRoom = visibleOpportunity.room;
  } else if (standingHere.length) {
    guidanceTitle = '当前房间存在猎物';
    guidanceDetail = '先检查人物档案与警觉状态，选择优先目标；如果多人在场，考虑先隔离或分散他们。';
  }
  const huntPlanHtml = `<div class="hunt-plan ${lethalWindow ? 'lethal-ready' : ''}">
    <div class="hunt-plan-heading"><b>本局猎杀指令</b><span>${huntPhase}</span></div>
    <div class="hunt-plan-focus"><small>契约目标</small><strong>${escape(m.objective ?? m.title)} · ${escape(huntFocus)}</strong></div>
    ${guidanceTitle ? `<div class="hunt-plan-guidance">
      <b>${escape(guidanceTitle)}</b>
      <span>${escape(guidanceDetail)}</span>
      ${guidanceRoom ? `<em>行动地点：${escape(roomName(guidanceRoom))}</em>` : ''}
    </div>` : ''}
    <div class="hunt-plan-prep"><small>猎场准备</small><span>${preparations.length ? preparations.map(escape).join(' · ') : '尚未准备。可根据目标习惯和地图设施，选择断电、切断通讯、布置陷阱或直接突袭。'}</span></div>
  </div>`;

  const atkOk = canAttack(state);
  const atkReason = attackBlockReason(state);
  const possessed = state.possessed;
  const sabotageReason = sabotageBlockReason(state);
  const lockedDoor = ROOM_MAP[state.playerRoom].neighbors.find((room) => isLocked(state, room));
  const sabotageHere = state.powerCircuits.some((c) => c.breakerRoom === state.playerRoom && !c.broken) ? '破坏现场设施' : phoneWorks(state, state.playerRoom) ? '砸坏电话' : lockedDoor ? `撞开通往${roomName(lockedDoor)}的门锁` : '破坏现场设施';
  const sabotageTitle = sabotageReason ?? `${sabotageHere}。消耗 ${SABOTAGE_COST} 点行动点；强行破门会惊动屋内的人。`;
  const sabotageMeta = sabotageReason ? escape(sabotageReason) : `${SABOTAGE_COST} 点 · ${sabotageHere}`;
  // 破坏类操作已经做成房间点位上的互动标记，底部不再保留「破坏」按钮。
  const atkTitle = possessed
    ? `恶魔附身（剩 ${state.possessTurns} 回合）：攻击站立的幸存者，每刀造成 2 点伤害。消耗 ${ATTACK_COST} 点行动点。`
    : `攻击：只对站立的幸存者造成伤害，消耗 ${ATTACK_COST} 点行动点；倒地者请使用独立的「处决」按钮。砍完要再做一件事（或花 ${WIPE_COST} 点擦刀）才能再次攻击。`;
  const attackBtn = `<button class="btn attack ${atkOk ? '' : 'spent'} ${possessed ? 'possessed' : ''}" data-action="attack" ${atkOk ? '' : 'disabled'}
      title="${escape(atkOk ? atkTitle : atkReason)}">
      <span class="atk-name">${possessed ? '附身 · 挥刀' : '挥刀攻击'}</span>
      <span class="atk-meta">${atkOk ? (possessed ? `${ATTACK_COST} AP · 2 点伤害` : `${ATTACK_COST} AP · 对站立目标`) : escape(atkReason)}</span>
    </button>`;
  const downedHere = here.filter((person) => person.hp <= 0);
  const executeReason = executeBlockReason(state);
  const executeTargetSummary = downedHere.length === 1 ? downedHere[0].name : downedHere.length > 1 ? `${downedHere.length} 名倒地幸存者` : '';
  const executeBtn = `<button class="btn execute-action ${executeReason ? 'spent' : 'ready'}" data-action="execute" ${executeReason ? 'disabled' : ''}
      aria-label="${escape(executeReason || `处决${executeTargetSummary}，消耗 1 点行动点`)}"
      title="${escape(executeReason || `处决${executeTargetSummary}，消耗 1 点行动点。也可以暂时放过，等待同伴前来救援。`)}">
      <span class="execute-symbol" aria-hidden="true">${icon('statusKill', 'ui-icon tiny')}</span>
      <span class="execute-copy"><b>处决倒地者</b><small>${executeReason ? escape(executeReason) : `1 AP · ${executeTargetSummary}`}</small></span>
    </button>`;
  const wipeReason = wipeBlockReason(state);
  const wipeBtn = `<button class="btn wipe ${wipeReason ? 'spent' : ''}" data-action="wipe" ${wipeReason ? 'disabled' : ''}
      title="${escape(wipeReason || `擦刀：原地花 ${WIPE_COST} 点行动点收回刀锋，接着就能再砍 / 处决。代价是幸存者会趁这一下行动。`)}">
      <span class="atk-name">擦刀</span>
      <span class="atk-meta">${wipeReason ? escape(wipeReason) : `${WIPE_COST} 点 · 收回刀锋`}</span>
    </button>`;
  const searchOk = state.phase === 'playing' && state.energy >= SEARCH_COST;
  const cabinetHere = CABINET_ROOMS.includes(state.playerRoom) || (state.mapId === 'badham' && ['nursery', 'storage', 'guestroom'].includes(state.playerRoom));
  const hiddenHere = state.people.some((p) => p.room === state.playerRoom && p.hidden);
  const carried = state.carryPersonId ? state.people.find((p) => p.id === state.carryPersonId) : null;
  const mapWorldActions = carried
    ? `<div class="map-world-actions" style="${markerStyle}" aria-label="携带目标操作">
        <button class="btn" data-action="drop-carried" ${state.energy < 1 ? 'disabled' : ''}>放下目标 · 1 AP</button>
      </div>`
    : '';
  const carryStatus = carried ? `<div class="status-badge carrying">抱着 ${escape(carried.name)} · 搬运 ${state.carryDistance}/3 格</div>` : '';
  const trapRecoverBtn = state.killer === '设陷者' && state.bearTraps.some((trap) => trap.room === state.playerRoom && !trap.armed)
    ? `<button class="btn search" data-action="recover-trap" ${state.energy < 1 || state.trapInventory >= 4 ? 'disabled' : ''}>回收已触发捕兽夹</button>`
    : '';
  const hatchetRefillBtn = state.killer === '女猎手' && (CABINET_ROOMS.includes(state.playerRoom) || (state.mapId === 'badham' && ['nursery', 'storage', 'guestroom'].includes(state.playerRoom)))
    ? `<button class="btn search" data-action="refill-hatchets" ${state.energy < 1 || state.hatchets >= hatchetMax(state) ? 'disabled' : ''}>柜子补充飞斧 · ${state.hatchets}/${hatchetMax(state)}</button>`
    : '';
  const searchBtn = `<button class="btn search" data-action="search" ${searchOk ? '' : 'disabled'}
      title="${escape(searchOk ? (cabinetHere ? `搜索这间屋子的柜子：消耗 ${SEARCH_COST} 点行动点，把藏起来的人翻出来。` : `搜索这间屋子：消耗 ${SEARCH_COST} 点行动点。`) : '行动点不足')}">
      <span class="atk-name">搜索</span>
      <span class="atk-meta">${searchOk ? (hiddenHere ? '有动静 · 翻柜子' : `${SEARCH_COST} 点 · 翻柜子`) : '行动点不足'}</span>
    </button>`;
  const lookOk = state.phase === 'playing' && state.energy >= LOOK_COST;
  const lookBtn = state.lookingAround
    ? `<button class="btn search inspect selecting" data-action="look-cancel">
        <span class="atk-name">取消查看</span><span class="atk-meta">尚未消耗行动点</span>
      </button>`
    : `<button class="btn search inspect" data-action="look" ${lookOk ? '' : 'disabled'}
        title="${lookOk ? `选择一个相邻房间查看，确认后消耗 ${LOOK_COST} 点行动点。` : '行动点不足'}">
        <span class="atk-name">查看</span>
        <span class="atk-meta">${lookOk ? `${LOOK_COST} 点 · 选择一个房间` : '行动点不足'}</span>
      </button>`;

  return `
    <div class="topline">
      <div class="brand">
        <div class="sigil">†</div>
        <div><strong>暗 夜 杀 机</strong><small>NIGHT HUNT · THE HUNT BEGINS</small></div>
      </div>
      <div class="top-right">
        <div class="camera-controls" aria-label="镜头控制">
          <button class="hudbtn" data-action="camera-mode-center" data-camera-mode="center">A 居中</button>
          <button class="hudbtn active" data-action="camera-mode-smooth" data-camera-mode="smooth">B 平滑</button>
          <button class="hudbtn icon" data-action="camera-zoom-out" title="缩小">−</button>
          <span class="zoomread" data-camera-zoom>118%</span>
          <button class="hudbtn icon" data-action="camera-zoom-in" title="放大">＋</button>
          <button class="hudbtn" data-action="camera-global">全局</button>
          <button class="hudbtn" data-action="camera-follow" data-camera-follow>跟随</button>
        </div>
      </div>
    </div>
    <div class="objective" data-action="toggle-task-drawer" role="button" tabindex="0">
      <i class="dot"></i>
      <div><b>${escape(m.title)}</b><span>${escape(ground.name)} · ${state.people.filter((p) => p.hp > 0).length} 名幸存者仍存活 · 主要任务 ${(m.tasks ?? []).filter((task) => !task.optional).length} 项</span></div>
    </div>
    <div class="right-tools">
      <button class="tool task-tool" data-action="toggle-task-drawer" aria-label="任务"><span>☷</span><em>任务</em></button>
      <button class="tool" data-action="toggle-map-event-feed" aria-label="现场动态"><span>◷</span><em>现场动态</em></button>
      <button class="tool" data-action="toggle-survivor-roster" aria-label="幸存者列表"><span>♟</span><em>幸存者列表</em></button>
      <button class="tool" data-action="toggle-person-dossier" aria-label="人物详细"><span>▤</span><em>人物详细</em></button>
      <button class="tool" data-action="toggle-game-hud" aria-label="隐藏界面"><span>◉</span><em>隐藏界面</em></button>
    </div>
    <div class="task-pop task-detail-drawer">
      <button class="close" data-action="toggle-task-drawer" aria-label="关闭任务详情">×</button>
      <h3>当前任务 / OBJECTIVE</h3>
      <p><b>${escape(m.objective ?? m.title)}</b></p>
      <p>${escape(m.successText ?? '达成主目标')}<br>失败条件：${escape(m.failText ?? '超时或被捕')}</p>
      <div class="mission-task-list"><b class="mission-task-heading">任务列表：</b>${progress}</div>
      <p>剩余回合：${left} · 当前猎杀阶段：${huntPhase}</p>
    </div>

    <div class="layout hunt-layout">
      <div class="main-column">
        <div class="panel map-panel">
          <div class="panel-heading"><h2>房屋平面</h2><span>视野：当前房间＋正前方房间 · 其他区域处于迷雾中</span>
            <button class="btn ghost mini" data-action="guide">玩法指引</button>
            <button class="btn ghost mini display-control" data-action="display-setting" data-setting="interfaceScale">界面大小</button>
            <button class="btn ghost mini display-control" data-action="display-setting" data-setting="fontScale">文字大小</button>
            <button class="btn ghost mini display-control" data-action="display-setting" data-setting="mapScale">地图放大</button>
            <button class="btn ghost mini audio-toggle" data-action="mute" title="开关音效与背景音乐">${isMuted() ? '音效 关' : '音效 开'}</button>
          </div>
          ${statusHtml}${executionSceneHtml}${carryStatus}${huntPlanHtml}
          ${state.escapeRooms.length ? `<div class="escape-gate-banner" role="status"><b>逃生大门已开启</b><span>${state.escapeRooms.map((room) => roomName(room)).join('、')} · 幸存者正在向这里移动</span></div>` : ''}
          ${facilityOverviewHtml(state)}
          ${state.lookingAround ? '<div class="look-prompt" role="status"><b>选择要查看的房间</b><span>地图上亮起边框的房间都与当前位置相邻。点击其中一个，消耗 1 点行动点查看。</span><button class="btn ghost mini" data-action="look-cancel">取消</button></div>' : ''}
          ${state.huntressAiming ? '<div class="look-prompt hatchet-prompt" role="status"><b>狩猎飞斧瞄准中</b><span>点击地图上可见的站立幸存者。飞斧只能命中当前房间或正前方直线房间内的目标；无法投出的原因会显示在现场反馈中。</span></div>' : ''}
          ${state.barricades.length ? `<div class="look-prompt barricade-prompt" role="status"><b>幸存者放下了木板</b><span>${state.barricades.map((room) => roomName(room)).join('、')}：地图上的橙色高亮标记就是被封住的入口。靠近该房间后点击「破坏木板 · 1 AP」即可通行。</span></div>` : ''}
          ${state.auraTargeting ? '<div class="look-prompt aura-prompt" role="status"><b>恶灵低语 · 必须选择房间</b><span>点击地图任意房间（包括你当前所在的房间）。卡牌已经打出，不能取消或回退。</span></div>' : ''}
          <div class="map-viewport">
            <div class="floorplan" style="--ar:${layoutAspectNum().toFixed(4)};aspect-ratio:${layoutAspect()}">
              ${rooms}
              ${doorMarkersHtml(state)}
              ${trailOverlay(state)}
              ${playerMarker}
              ${mapWorldActions}
          </div>
       </div>

        <div class="statusline">
          <div class="resource-bar">
            <div class="stats">
              <div class="stat"><b>${state.turn}<i>/${m.turns}</i></b><small>回合</small></div>
              ${left <= 3 ? `<div class="stat turn-warning ${left <= 1 ? 'final' : ''}" title="契约回合快用完了：回合耗尽会直接判猎场终止"><b>${left}</b><small>剩余回合</small></div>` : ''}
              <div class="stat alarm-stat ${state.alarm >= 70 ? 'hot' : state.alarm >= 40 ? 'warm' : ''}" tabindex="0" role="note" aria-label="警报值说明">
  <b>${state.alarm}<i>/${ALARM_MAX}</i></b><div class="alarm-track"><span style="width:${state.alarm}%"></span></div><small>警报 ⓘ</small>
  <span class="alarm-tooltip-content"><strong>警报值（0–100）</strong><br>上升：被幸存者目击或发现、攻击/处决、成功报警或呼救，以及部分破坏和卡牌效果；电话求救会大幅增加。<br>降低：每回合结束通常 −6；本回合没有新的暴露度增加时额外 −4；部分卡牌和环境事件也能降低。<br>阈值：达到 100 触发最终危机，并开放两个彼此最远的逃生点，所有幸存者开始逃亡。</span>
</div>
              <div class="stat"><b>${state.kills}</b><small>击杀</small></div>
              <div class="stat survivor-count"><b>${state.people.filter((p) => p.hp > 0).length}/${state.survivorTotal}</b><small>存活</small></div>
              
              <div class="stat score"><b>${bloodPointTotal(state)}</b><small>本局血点</small></div>
            </div>
            <details class="score-details">
              <summary>血点构成 · 五类奖励</summary>
              ${bloodGroupsHtml(state, true)}
              <section class="score-group score-guide">
                <h4>怎么拿血点</h4>
                <div class="score-line"><span>发现 / 追踪 / 攻击 / 击倒</span><b>+100 / +50 / +200 / +350</b></div>
                <div class="score-line"><span>击杀 / 处决 / 场景处决</span><b>+800 / +300 / +500</b></div>
                <div class="score-line"><span>无声击杀 / 柜中搜出 / 陷阱捕获</span><b>+500 / +300 / +400</b></div>
                <div class="score-line"><span>破坏电闸 / 电话 / 木门</span><b>+200 / +100 / +100</b></div>
                <div class="score-line"><span>完成主要 / 额外任务</span><b>+500 / +300</b></div>
                <div class="score-line"><span>全部主要 / 全部额外</span><b>+1500 / +1000</b></div>
              </section>
            </details>
          </div>
          <div class="play-status"><b>${escape(guidanceTitle)}</b><span> · ${escape(guidanceDetail)}</span></div>
        </div>

        <div class="hint">W A S D 房间移动　E 交互　G 放下<br>方向键镜头　F 跟随　0 全局　＋ / − 缩放　T 任务　H 隐藏界面</div>
        <div class="bottom-hud" id="bottomHud">
          <div class="action-pill">
            <div class="hand-actions">
              ${attackBtn}
              ${executeBtn}
              <button class="btn draw-card" data-action="draw" ${state.energy < DRAW_CARD_COST || (state.drawPile.length === 0 && state.discardPile.length === 0) || selectingDiscards ? 'disabled' : ''} title="消耗 ${DRAW_CARD_COST} 点行动点，从牌库抽 1 张">${DRAW_CARD_COST} 点 · 抽 1 张</button>
              ${wipeBtn}
              ${searchBtn}
              ${lookBtn}
              ${trapRecoverBtn}${hatchetRefillBtn}

              <button class="btn search wait-action" data-action="wait" ${selectingDiscards || state.energy < 1 ? 'disabled' : ''} title="消耗 1 点行动点；幸存者各自行动一次，你继续观察当前房间与刚离开的房间。">等待 · 1 AP</button>
              <button class="btn primary end-turn" data-action="end-turn" ${selectingDiscards ? 'disabled' : ''}>结束回合</button>
              <button class="btn ghost" data-action="${m.mode === 'free' ? 'finish-free-hunt' : objectiveDone ? 'finish-contract' : 'give-up'}">${m.mode === 'free' ? '结束猎杀' : objectiveDone ? '完成主目标 · 结算' : '放弃任务'}</button>
            </div>
          </div>
          <div class="hand">
            ${selectingDiscards ? `<div class="hand-limit-warning">手牌 ${state.hand.length}/${HAND_LIMIT}：请点击要弃掉的牌，直到剩余 ${HAND_LIMIT} 张。</div>` : ''}
            <div class="hand-row">${hand || '<div class="empty-hand">手牌已空，可花行动点主动抽牌。</div>'}</div>
          </div>
          <button class="hand-toggle" data-action="toggle-hand" title="收起 / 展开手牌" aria-label="收起或展开手牌" aria-expanded="true">⌄</button>
          <div class="activity-log-panel">
            <button type="button" class="activity-log-toggle" data-action="toggle-activity-log" aria-expanded="false">活动日志 · ${state.log.length}</button>
            <div class="activity-log-list" hidden>${state.log.slice(0, 24).map((line) => `<div>${escape(line)}</div>`).join('')}</div>
          </div>
        </div>
        <section class="killer-ability-panel" aria-label="杀手能力 HUD">
          <button type="button" class="killer-panel-toggle" data-action="toggle-killer-panel" aria-expanded="true" title="收起 / 展开杀手面板（收起后不挡地图）"></button>
          <div class="killer-hud-portrait">
            <span class='killer-face-status-wrap'>${killerFaceHtml(killer, 'ability-portrait')}${killerUndetectableIcon}</span>
            <b>${escape(killer.owner)}</b>
            <div class="killer-addon-slots" aria-label="本局带入的配件">
              ${Array.from({ length: ACCESSORY_SLOTS }, (_, index) => {
                const def = ACCESSORY_MAP[state.accessories[index] ?? ''];
                return def
                  ? `<span class="killer-addon-slot" title="${escape(`${def.name}：${def.desc}`)}">${addonIconHtml(def.id, def.rarity, 'hud')}</span>`
                  : '<span class="killer-addon-slot empty" title="空配件槽">＋</span>';
              }).join('')}
            </div>
            ${modifierSummary(state).length
              ? `<small class="killer-addon-mods" title="本局配件加成">${escape(modifierSummary(state).join(' · '))}</small>`
              : ''}
          </div>
          <div class="killer-hud-abilities" aria-label="杀手能力图标 · 按 1–4 使用">
            <div class="killer-power-grid">${powerButtonHtml(state, killer)}</div>
          </div>
          <div class="killer-hud-resources" aria-label="杀戮值与行动点">
            <div class="killer-frenzy-meter">
              <div class="killer-resource-line"><img class="killer-frenzy-icon" src="${uiIcon('statusKill')}" alt="" aria-hidden="true"><span>杀戮值：</span><b>${state.frenzy}/${FRENZY_MAX}</b></div>
              <div class="killer-frenzy-track"><i style="width:${state.frenzy / FRENZY_MAX * 100}%"></i></div>
            </div>
            <div class="ap-display killer-ap-display" aria-label="当前行动点">
              <img class="killer-ap-icon" src="${uiIcon('trail')}" alt="" aria-hidden="true">
              <span>行动点：</span><b>${state.energy}<i>/${state.maxEnergy}</i></b>
            </div>
            ${killerBuffsHtml(state)}
            ${meter || myersMarks ? `<div class="killer-special-resources">${meter}${myersMarks}</div>` : ''}
          </div>
        </section>
      </div>
      <aside class="hunt-sidebar hunt-sidebar-left">
        <div class='intel-grid'>
        <section class='panel map-event-feed-panel intel-subpanel'>
          <div class='panel-heading'><h2>现场动态</h2><button type="button" class="intel-close" data-action="toggle-map-event-feed" aria-label="关闭现场动态">×</button></div>
          ${mapEventFeedHtml(state)}
        </section>
        ${chasePanel}
        ${npcLabPanel}
        <section class='panel survivor-roster-panel intel-subpanel'>
          <div class='panel-heading'><h2>幸存者列表</h2><span>存活 ${livingSurvivors.length} / ${state.survivorTotal} · 死亡 ${state.corpseMarkers.length}${unknownCount ? ` · 未确认 ${unknownCount}` : ''}</span></div>
          <div class='roster survivor-roster' role='list'>${roster || '<div class="empty-roster">尚未确认任何幸存者</div>'}</div>
        </section>
        <section class='panel person-dossier-panel intel-subpanel'>
          <div class="panel-heading"><h2>人物详情</h2><span>点击地图人物或悬停卡牌</span></div>
          <div id="cardDetail" class="detail-wrap">${defaultDetailHtml()}</div>
        </section>

        </div>
      </aside>
    </div>
  `;
}

/** newCard：本局新解锁的卡牌 id；newAchievements：本局新解锁的成就。 */
export function renderResult(state: GameState, newCard: string | null, newAchievements: AchievementDef[] = []): string {
  const supernatural = KILLER_MAP[state.killer]?.school === 'supernatural';
  const labels: Record<string, string> = {
    win: '猎杀结束', caught: supernatural ? '力量被封印' : '猎杀中止', timeout: '猎场终止', failed: '猎杀失败',
  };
  const killerEnding: Record<string, string> = {
    '迈克尔·迈尔斯': '白色面具在走廊尽头停了一瞬。屋里只剩下拖拽声，随后连脚步也消失了。',
    '设陷者': '铁夹在地板上缓缓合拢。清晨搜救者只找到一道拖向黑暗的血迹。',
    '护士': '一阵刺耳的风从墙壁穿过。等灯光恢复，走廊里已经没有任何人影。',
    '女猎手': '远处传来一段轻轻的摇篮曲。斧刃的回声渐渐远去，屋子重新归于寂静。',
  };
  const ending = state.result === 'win'
    ? (supernatural ? '雾气重新吞没房间，门窗在无人触碰时一扇扇合拢。' : killerEnding[state.killer] ?? '目标已经倒下，猎场终于安静下来。')
    : state.result === 'caught'
      ? (supernatural ? '猎场中的力量被某种更强大的力量压制，恶意暂时退回黑暗。' : '警笛声越来越近，退路被封锁。你最终没能逃出警方的包围。')
      : state.result === 'timeout'
        ? (supernatural ? '天光刺破雾幕，恶灵失去依附之所，猎杀被迫终止。' : '天亮了，警队封锁整条街。你不得不放弃这场猎杀。')
        : (supernatural ? '猎场的诅咒反噬了你，黑暗不再听从召唤。' : `${killerEnding[state.killer] ?? '猎场重新归于寂静。'}这一次，你没能完成猎杀。`);
  const win = state.result === 'win';
  const earned = bloodPointTotal(state);
  const darkCells = win ? 1 : 0;
  const primary = (state.mission.tasks ?? []).filter((task) => !task.optional);
  const primaryDone = primary.filter((task) => missionTaskProgress(state, task) >= task.target).length;
  const titleRows = state.performanceTitles
    .map((title) => `<span class="performance-title" title="+${title.points} 血点">${escape(title.label)}<b>+${title.points}</b></span>`)
    .join('');
  return `
    <div class="overlay">
      <div class="modal result-modal ${win ? 'is-win' : 'is-lose'}">
        <div class="result-banner ${win ? '' : 'lose'}">${win ? '契约达成 · CONTRACT COMPLETE' : '契约未完成 · CONTRACT FAILED'}</div>
        <div class="subtitle">CONTRACT REPORT</div>
        <h1>${labels[state.result ?? 'failed']}</h1>
        ${state.resultReason ? `<p class="result-reason">${escape(state.resultReason)}</p>` : ''}
        <p class="result-epilogue">${escape(ending)}</p>
        <div class="result-total"><small>本局狩猎结算</small><b>${earned.toLocaleString()} 血点</b></div>
        <div class="result-objective ${win ? 'done' : ''}">
          <span class="result-check">${win ? '✓' : '✕'}</span>
          <div><small>${win ? '目标已达成' : '目标未完成'}</small><b>${escape(state.mission.objective ?? state.mission.title)} · 主要任务 ${primaryDone}/${primary.length}</b></div>
        </div>
        <div class="result-grid">
          <div><small>击杀人数</small><b>${state.kills}</b></div>
          <div><small>逃走人数</small><b>${state.escaped}</b></div>
          <div><small>最终警报值</small><b>${state.alarm}/${ALARM_MAX}</b></div>
        </div>
        ${titleRows ? `<div class="performance-titles"><small>特殊表现</small>${titleRows}</div>` : ''}
        <div class="blood-breakdown">${bloodGroupsHtml(state, true)}</div>
        <details class="result-log"><summary>本局日志 · ${state.log.length} 条记录</summary><div class="result-log-list">${[...state.log].reverse().map((line) => `<div>${escape(line)}</div>`).join('')}</div></details>
        ${newCard ? `<p style="color:var(--gold)">新卡牌解锁：<b>${escape(CARD_MAP[newCard]?.name ?? newCard)}</b></p>` : ''}
        ${newAchievements.length ? `<div class="result-achievements"><small>新成就</small>${newAchievements.map((achievement) => `<span class="achievement-toast"><img src="${uiIcon(achievement.icon as Parameters<typeof uiIcon>[0])}" alt="" onerror="this.style.display='none'">${escape(achievement.name)}</span>`).join('')}</div>` : ''}
        <p style="color:var(--gold)">${icon('bloodPoint', 'ui-icon tiny')} 获得血点：<b>+${earned.toLocaleString()}</b></p>
        ${darkCells ? `<p style="color:var(--gold)">${icon('darkCell', 'ui-icon tiny')} 获得暗金细胞：<b>+${darkCells}</b></p>` : ''}
        <div class="actions">
          <button class="btn primary" data-action="again">再来一局</button>
          <button class="btn" data-action="menu">返回主菜单</button>
        </div>
      </div>
    </div>
  `;
}
