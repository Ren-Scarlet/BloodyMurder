/**
 * 回合结束后，逐个幸存者结算这一回合。
 *
 * 底层（倒地、流血、被控、躲藏、陷阱）仍在这里；
 * "他决定做什么"已经全部交给新 AI（runtime.executeDecision）。
 */
import { BLEEDOUT_TURNS, REACT_MOVE_CAP, SURVIVOR_INJURED_HP } from '../../constants';
import { roomName } from '../../missions';
import { roomDistance } from '../../navigation';
import { ROOM_MAP } from '../../rooms';
import { nextStepToward } from '../../world/pathfinding';
import type { GameState, Person } from '../../types';
import { isLocked, isRoomLit, npcPeople as npcs, peopleInRoom } from '../../world/roomState';
import { applyAlertEvent, applyFearEvent, decayFear, isSafe } from './model';
import type { NpcHost } from './host';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
export function npcTurn(host: NpcHost, state: GameState): void {
  // 每次 NPC 阶段重置标记；若本阶段被定身跳过行动，则保留到 escapePhase 结束。
  state.people.forEach((person) => { person.blockedThisTurn = false; });
  host.sameRoomKillerReact(state, !state.sadakoHidden && !state.nightfallActive);
  // 红色人影只保留到下一次 NPC 回合开始，给玩家足够时间确认陷阱命中。
  state.people.forEach((person) => { person.trapTriggered = false; });
  const before = host.snapshotRooms(state);
  for (const person of [...npcs(state)]) {
    if (state.result) return;
    if (!state.people.some((p) => p.id === person.id)) continue;
    const totemIndex = state.totems.indexOf(person.room);
    if (totemIndex >= 0 && person.hp > 0 && person.alert >= 25 && (person.id.charCodeAt(0) + state.turn) % 2 === 0) {
      state.totems.splice(totemIndex, 1);
      host.log(state, `${person.name} 在${roomName(person.room)}发现并破坏了图腾。`);
      host.log(state, `【图腾被拆】${roomName(person.room)}的图腾已被幸存者拆毁，地图上不再显示。剩余 ${state.totems.length} 座。`);
    }

    // 看见尸体：一次性受惊，之后不再重复触发。
    const bodiesHere = state.corpseMarkers.filter((body) => body.room === person.room && !body.hidden && !body.carried);
    if (person.hp > 0 && !person.hidden && bodiesHere.length > 0 && !(person.seenCorpseRooms ?? []).includes(person.room)) {
      const newlyDiscovered = bodiesHere.filter((body) => !(body as typeof body & { discovered?: boolean }).discovered);
      if (newlyDiscovered.length) {
        newlyDiscovered.forEach((body) => { (body as typeof body & { discovered?: boolean }).discovered = true; });
        host.addAlarm(state, 10);
      }
      person.seenCorpseRooms = [...(person.seenCorpseRooms ?? []), person.room];
      applyAlertEvent(person, 'see_corpse');
      applyFearEvent(person, 'corpse_in_room');
      host.log(state, `${person.name} 在${roomName(person.room)}看见了尸体，呼吸一下子乱了。`);
    }

    // 录像带：持有者每回合结束咒怨 +1；带着它走向最远的另一台电视归还。
    if (person.hp > 0 && person.hasTape) {
      person.curse = Math.min(7, (person.curse ?? 0) + 1);
      host.log(state, `${person.name} 手里的录像带又播放了一段雪花，咒怨 +1（${person.curse}/7）。`);
      if (person.curse >= 7) {
        host.log(state, `${person.name} 的咒怨达到 7 层，录像带的诅咒应验了。`);
        host.killPerson(state, person);
        continue;
      }
      const targets = state.tvRooms
        .filter((room) => !state.tvClosed.includes(room))
        .sort((a, b) => roomDistance(person.room, b) - roomDistance(person.room, a));
      const target = targets[0];
      if (target && target !== person.room) {
        const step = nextStepToward(state, person.room, target, [state.playerRoom]);
        if (step) {
          person.room = step;
          person.activity = `带着录像带前往${roomName(target)}的电视`;
          host.log(state, `${person.name} 抱着录像带，往${roomName(target)}的方向走去。`);
          continue;
        }
      } else if (target === person.room) {
        person.hasTape = false;
        host.log(state, `${person.name} 把录像带塞回了${roomName(target)}的电视，诅咒暂时离开了他的手里。`);
        continue;
      }
    }

    // 已被发现的捕兽夹可以被幸存者拆除，避免陷阱成为永久封路工具。
    const spottedTrap = state.bearTraps.find((trap) => trap.armed && trap.discovered && trap.room === person.room);
    if (spottedTrap && person.hp > 0 && person.alert >= 12) {
      spottedTrap.armed = false;
      host.log(state, `${person.name} 发现并拆除了${roomName(person.room)}的捕兽夹。`);
    }

    person.statusEffects ??= {};
    if ((person.statusEffects.cursed ?? 0) > 0) {
      if (state.totems.length === 0) {
        person.statusEffects.cursed = 0;
        host.log(state, `${person.name} 身上的诅咒随着最后一座图腾被摧毁而消散。`);
      } else {
        person.fear = clamp(person.fear + 8, 0, 100);
        person.alert = clamp(person.alert + 5, 0, 100);
      }
    }
    // 恐惧只由事件驱动：黑暗会持续施压；安全时按事件表恢复。独处不再凭空加恐惧。
    if (person.hp > 0) {
      const lit = isRoomLit(state, person.room);
      if (!lit) applyFearEvent(person, 'darkness');
      const safe = isSafe({
        distance: roomDistance(person.room, state.playerRoom),
        chased: state.chaseTargetId === person.id || state.chaseCandidateId === person.id,
        lit,
      });
      if (safe) decayFear(person, true);
    }

    // 乌鸦：停在这间屋的人一动就会惊起它们
    if ((person.statusEffects.deepWound ?? 0) > 0) person.bleed = Math.max(person.bleed, 1);
    // 即时警觉值可以下降，但已经确认的危险不会被忘记。

    // 被抱起的人不会参与救援或移动，但仍然会继续流血倒计时。
    if (person.id === state.carryPersonId) {
      person.downedTurns += 1;
      if (person.downedTurns >= BLEEDOUT_TURNS) {
        host.log(state, `${person.name} 在你搬运途中停止了呼吸。`);
        host.killPerson(state, person);
      } else {
        person.activity = '被杀手抱着，无法自行挣脱（倒计时仍在继续）';
      }
      continue;
    }

    // 倒地的人不会自己起来，只能等救援或者流血而死
    if (person.hp <= 0) {
      person.downedTurns += 1;
      if (person.downedTurns >= BLEEDOUT_TURNS) {
        host.log(state, `${person.name} 倒在地上太久，停止了呼吸。`);
        host.killPerson(state, person);
      } else {
        person.activity = `倒在地上，还有 ${BLEEDOUT_TURNS - person.downedTurns} 回合`;
      }
      continue;
    }

    // 日常生活阶段不会因为房间亮着灯就逐渐怀疑异常。

    // 流血
    if (person.bleed > 0) {
      host.log(state, `${person.name} 在流血，失去 1 点生命。`);
      // 流血不吃「下次攻击 +X」的加成，那是玩家的爆发，不该被伤口消耗掉
      const bonus = state.bonusDamage;
      state.bonusDamage = 0;
      host.damagePerson(state, person, 1, { witnessAttack: false });
      state.bonusDamage = bonus;
      if (person.hp <= 0 || !state.people.some((p) => p.id === person.id)) continue;
      person.bleed -= 1;
    }

    if (person.blockedTurns > 0) {
      person.blockedThisTurn = true;
      person.blockedTurns -= 1;
      person.activity = person.blockedTurns > 0 ? '被按在原地，动不了' : '扶着墙站起来';
      continue;
    }
    if (state.pinnedPeople.includes(person.id)) {
      person.blockedThisTurn = true;
      person.activity = '被锁链钉住，无法动弹';
      continue;
    }
    if (person.hidden && !state.emergencyActive) {
      // 藏起来的人只在玩家进房间且警觉拉满时才会冲出去
      if (person.room === state.playerRoom && person.alert >= 85) {
        person.hidden = false;
        if (person.movesThisTurn < REACT_MOVE_CAP && host.fleeAway(state, person)) {
          person.movesThisTurn += 1;
        }
      } else {
        person.activity = '缩在柜子里，不敢出声';
        person.alert = Math.max(0, person.alert - 4);
      }
      continue;
    }
    if (person.hidden && state.emergencyActive) person.hidden = false;

    // 发现同屋或相邻房间的倒地/重伤者属于明确异常，会立刻触发救援意识。
    const nearbyVictim = npcs(state).some(
      (other) => other.id !== person.id && (other.hp <= 0 || (other.hp > 0 && other.hp <= SURVIVOR_INJURED_HP)) && roomDistance(other.room, person.room) <= 1,
    );
    if (nearbyVictim && person.alert < 40) {
      person.alert = Math.max(person.alert, 45);
    }

    // 保命优先：救援、手里的道具、赶去救倒地的人，先于一切日常决策。
    if (host.tryRescue(state, person)) continue;
    if (host.useSurvivorItem(state, person)) continue;
    if (person.alert < 75 && !/电话/.test(person.activity) && host.tryAidRun(state, person)) continue;
    // 低警戒、没被追时才会顺手翻道具箱；追着人的时候没空。
    if (person.alert < 40 && !state.chaseTargetId && host.tryTakeSupply(state, person)) continue;

    // 普通情况下锁门能暂时保护幸存者；但杀手已瞬移/进入同一房间时，
    // 幸存者会立即解锁并夺门逃跑，避免被困在房间里只能等死。
    if (isLocked(state, person.room)) {
      if (state.playerRoom === person.room && person.movesThisTurn < REACT_MOVE_CAP) {
        state.roomLocks[person.room] = 0;
        person.alert = Math.max(person.alert, 80);
        person.fear = clamp(person.fear + 12, 0, 100);
        person.activity = '杀手闯入，慌忙打开房门逃跑';
        host.log(state, `${person.name}发现杀手闯入被锁住的房间，立刻打开房门逃跑！`);
      } else {
        person.activity = '房门被封锁，暂时无法离开';
        continue;
      }
    }

    // 其余全部交给新决策：逃/躲/放板/报警/拆图腾/观察/日常。
    host.runDecision(state, person, true);
  }
  // 结算 NPC 本轮移动进入的陷阱；即时反应与直接移动也由统一入口处理。
  host.resolveTrapEntries(state, before);
  host.updateNpcDialogue(state);
  host.recordTrails(state, before);
}
