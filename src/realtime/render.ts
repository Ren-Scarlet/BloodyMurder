import { angleDiff, castRay } from './world';
import { ROOM_AMBIENT, WINDOWS } from '../ui/scene/config';
import type { Sim, Survivor } from './types';
import { nearestInteraction, type Interaction } from './sim';
import { TRAP_RADIUS } from './powers';
import { stateLabel } from './ai';
import { uiIcon } from '../game/assetMap';
import { CROW_ROOMS } from '../game/rooms';
import {
  drawPortrait,
  paintBreakers,
  paintDoors,
  paintFloor,
  paintFurniture,
  paintGround,
  paintHouseMass,
  paintRoomLight,
  paintRug,
  paintWalls,
  smallIcon,
} from './art';

/**
 * 俯视渲染。
 *
 * 参考实现是 2D 俯视 + 鼠标朝向 + 黑暗视野，这恰好也是这游戏最该有的样子：
 * 你只能看见自己身前那一束光，剩下的靠听、靠猜、靠追着血迹走。
 * 房间来自真实的 BSP 平面图，所以每局的户型都不一样。
 *
 * 美术全部走 `./art`，而 `./art` 直接复用 `src/ui/scene/` 的材质、家具与灯配置——
 * 这样实时模式和回合制看起来才是同一个游戏，而不是另一个拿色块凑出来的原型。
 */

export interface Camera {
  x: number;
  y: number;
}

/** 视野参数。原作是「正前方一束手电 + 脚下一圈」，不是一圈雷达。 */
const FOV_HALF = 0.64;
const CONE_RAYS = 68;
/** 脚边那一圈：贴脸的东西不用转过去也能感觉到。 */
const NEAR_RADIUS = 86;

export class Renderer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  camera: Camera = { x: 0, y: 0 };
  vw = 0;
  vh = 0;
  dpr = 1;
  /** 相机缩放；全局地图时缩到能容纳整张图，否则 1。 */
  zoom = 1;
  /** 是否处于「全局俯瞰」：旧版点「全局」按钮就能看到整栋房子的俯视图。 */
  globalView = false;

  /**
   * 「进去过的房间」。
   *
   * 纯黑视野只能看见脚下一圈，玩家连自己刚才拐进哪条走廊都记不住户型。
   * 第一版用圆形的记忆雾解决，但玩家一动，一片圆形的并集就会在黑暗里
   * 留下一圈圈旧圆的硬弧——那不是雾，是 bug 的形状。
   * 改成按房间记：进过的房间整间提亮，边界正好落在墙上，天然不会有伪影。
   * 语义也更清楚——「这间房我搜过了，灯还亮着」。
   */
  private visited = new Set<string>();
  /** 每帧重画的光照贴图（屏幕尺寸）。 */
  private lightMap = document.createElement('canvas');
  /** 光锥与红光：1/2 分辨率的离屏层，叠回主画布时自然有软边。 */
  private fxCv = document.createElement('canvas');
  /**
   * 静态场景层（世界尺寸）。
   *
   * 地板、地毯、家具、墙这些东西一局里不会变，但每帧重画一遍就等于每帧把
   * 几十张纹理图案重新铺满整张地图——那是这个渲染器最贵的一笔开销。
   * 开场烘一次，之后每帧只做一次 drawImage。
   */
  private staticCv = document.createElement('canvas');
  private staticKey = '';
  /** 这一帧的可见多边形（世界坐标）。视野、红光、人物显示都用它裁。 */
  private cone: Array<{ x: number; y: number }> = [];
  private coneLen = 470;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d 上下文不可用');
    this.ctx = ctx;
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.canvas.width = Math.round(this.vw * this.dpr);
    this.canvas.height = Math.round(this.vh * this.dpr);
    this.canvas.style.width = `${this.vw}px`;
    this.canvas.style.height = `${this.vh}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.lightMap.width = Math.round(this.vw * this.dpr);
    this.lightMap.height = Math.round(this.vh * this.dpr);
  }

  /** 新开一局要清掉上一张图的记忆，否则户型会串。 */
  resetMemory() {
    this.visited.clear();
  }

  /** 某间房是否已经被玩家进去过（全局地图用它标「已探索」）。 */
  hasVisited(roomId: string): boolean {
    return this.visited.has(roomId);
  }

  private visionRadius(sim: Sim) {
    const p = sim.player;
    return (p.visionBuff > 0 ? 470 : 350) + (p.crouching ? -24 : 0);
  }

  /** 手电能照多远。蹲伏会收一点，卡牌加成会放远。 */
  private coneLength(sim: Sim): number {
    const p = sim.player;
    return (p.visionBuff > 0 ? 620 : 470) + (p.crouching ? -20 : 0);
  }

  /**
   * 打一圈射线，求「真正看得见」的多边形。
   *
   * 圆形视野最大的问题不是形状，是它能穿过墙：站在走廊里，隔壁房间的墙、
   * 家具、甚至人都一起被照亮了。改成射线之后，一堵墙就是一堵墙。
   */
  private buildCone(sim: Sim) {
    const p = sim.player;
    const len = this.coneLength(sim);
    this.coneLen = len;
    const pts: Array<{ x: number; y: number }> = [];
    const start = p.angle - FOV_HALF;
    for (let i = 0; i <= CONE_RAYS; i += 1) {
      const a = start + (i / CONE_RAYS) * FOV_HALF * 2;
      // 射线现在停在实体的「背面」，光能照到墙面和门板上；+1 只是补掉抗锯齿的缝
      const r = Math.min(len, castRay(sim.world, p.x, p.y, a, len) + 1);
      pts.push({ x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r });
    }
    this.cone = pts;
  }

  /** 点是否在这一帧的可见范围里（锥形内，或贴脸的小圈内）。 */
  private seenPoint(sim: Sim, x: number, y: number): boolean {
    const p = sim.player;
    if (Math.hypot(x - p.x, y - p.y) < NEAR_RADIUS) return true;
    const pts = this.cone;
    if (pts.length < 3) return false;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
      const a = pts[i];
      const b = pts[j];
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  /**
   * 相机目标位置。
   *
   * 注意世界可能比屏幕还小（小户型只有 1430px 宽，屏幕 1440），
   * 这时 `world - view` 是负数，再夹到 [0, ...] 就会把玩家顶到屏幕边上。
   * 比屏幕小时应当居中，所以这里返回负的偏移量，让世界落在画面正中。
   *
   * 全局俯瞰时，缩到能容纳整张地图（旧版「全局」按钮的做法），
   * 平移量按缩放后的尺寸居中，看到的是完整的房子俯视图。
   */
  private camTarget(sim: Sim) {
    if (this.globalView) {
      const fit = Math.min(this.vw / sim.world.width, this.vh / sim.world.height) * 0.96;
      return {
        x: (this.vw - sim.world.width * fit) / 2 / fit,
        y: (this.vh - sim.world.height * fit) / 2 / fit,
        zoom: fit,
      };
    }
    const fit = (v: number, size: number, view: number) =>
      size <= view ? (size - view) / 2 : Math.max(0, Math.min(size - view, v));
    return {
      x: fit(sim.player.x - this.vw / 2, sim.world.width, this.vw),
      y: fit(sim.player.y - this.vh / 2, sim.world.height, this.vh),
      zoom: 1,
    };
  }

  follow(sim: Sim, dt: number) {
    const t = this.camTarget(sim);
    // 闪现、电视传送这类瞬移：镜头平滑追会「飘」过去，人已经在屏幕外了。
    // 位移超过半个屏幕就直接归位，正常走动仍然走平滑。
    if (Math.abs(t.x - this.camera.x) > this.vw * 0.5) this.camera.x = t.x;
    else this.camera.x += (t.x - this.camera.x) * Math.min(1, dt * 7);
    if (Math.abs(t.y - this.camera.y) > this.vh * 0.5) this.camera.y = t.y;
    else this.camera.y += (t.y - this.camera.y) * Math.min(1, dt * 7);
    this.zoom += (t.zoom - this.zoom) * Math.min(1, dt * 8);
  }

  /** 立刻把镜头对准玩家（开局、传送之后用）。 */
  snapCamera(sim: Sim) {
    const t = this.camTarget(sim);
    this.camera.x = t.x;
    this.camera.y = t.y;
    this.zoom = t.zoom;
  }

  toWorld(sx: number, sy: number) {
    const z = this.zoom || 1;
    return { x: sx / z + this.camera.x, y: sy / z + this.camera.y };
  }

  draw(sim: Sim) {
    const ctx = this.ctx;
    const vw = this.vw;
    const vh = this.vh;
    ctx.clearRect(0, 0, vw, vh);
    ctx.fillStyle = '#070809';
    ctx.fillRect(0, 0, vw, vh);

    this.visited.add(sim.player.room.id);
    this.buildCone(sim);

    // 旧版命中反馈：屏幕震动（hit-screen-shake）。整个画面随计时抖动。
    const shakeX = sim.shakeTimer > 0 ? Math.sin(sim.shakeTimer * 120) * 4 * (sim.shakeTimer / 0.22) : 0;
    const shakeY = sim.shakeTimer > 0 ? Math.cos(sim.shakeTimer * 90) * 2.5 * (sim.shakeTimer / 0.22) : 0;
    if (shakeX || shakeY) ctx.translate(shakeX, shakeY);

    ctx.save();
    ctx.scale(this.zoom || 1, this.zoom || 1);
    ctx.translate(-this.camera.x, -this.camera.y);
    this.drawFloors(sim);
    this.drawGate(sim);
    this.drawBlood(sim);
    this.drawProps(sim);
    this.drawTraps(sim);
    this.drawHatchets(sim);
    this.drawVision(sim);
    this.drawSurvivors(sim);
    this.drawCorpses(sim);
    this.drawPlayer(sim);
    this.drawNoise(sim);
    ctx.restore();

    // 全局俯瞰：光照层换成「已探索 = 可见、未探索 = 黑」的战争迷雾，
    // 看的是整栋房子的俯视全貌，而不是实时手电视野。
    if (this.globalView) {
      this.drawGlobalFog(sim);
    } else {
      this.drawDarkness(sim);
      this.drawBeamFx(sim);
      this.drawLights(sim);
    }
    // 地图情报标识必须画在黑暗/战争迷雾之后，否则会被遮罩盖掉。
    ctx.save();
    ctx.scale(this.zoom || 1, this.zoom || 1);
    ctx.translate(-this.camera.x, -this.camera.y);
    this.drawGateMarker(sim);
    this.drawExecutionSiteMarkers(sim);
    this.drawCrowRoomMarkers(sim);
    this.drawInteractionPrompt(sim);
    ctx.restore();
    this.drawRevealMarkers(sim);
    this.drawFloats(sim);
    this.drawVignette();

    // 旧版命中反馈：全屏红光闪（hit-red-flash）。画在震动之外，铺满整个视口。
    if (sim.flashTimer > 0) {
      const a = Math.min(1, sim.flashTimer / 0.42) * Math.min(1, (0.42 - sim.flashTimer) / 0.08 + 0.1);
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      // 贞子专属：攻击时用旧版「贞子攻击特效」全屏素材，而不是纯红光。
      if (sim.killer.name === '贞子') {
        const size = Math.min(vw, vh) * 0.58;
        smallIcon(ctx, vw / 2, vh / 2, size, uiIcon('sadakoAttack'));
      } else {
        const g = ctx.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.2, vw / 2, vh / 2, Math.max(vw, vh) * 0.75);
        g.addColorStop(0, `rgba(150,0,0,${0.12 * a})`);
        g.addColorStop(1, `rgba(255,0,0,${0.55 * a})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, vw, vh);
      }
      ctx.restore();
    }
  }

  /**
   * 房间灯要在黑暗之后画。
   *
   * 灯如果画在地板层，会被后面的黑暗遮罩一起压黑——那屋里就只剩玩家自己的一圈手电光。
   * 放在遮罩之后用 `lighter` 叠加，才是「灯泡真的在发光」：
   * 走廊尽头那间房透出一团昏黄，是你唯一的方向感。
   */
  private drawLights(sim: Sim) {
    const ctx = this.ctx;
    const p = sim.player;
    const reach = this.coneLen * 1.15;
    const dark = this.darkRooms(sim);
    ctx.save();
    ctx.translate(-this.camera.x, -this.camera.y);
    for (const room of sim.world.rooms) {
      if (dark.has(room.id)) continue;
      const far = Math.hypot(room.cx - p.x, room.cy - p.y);
      if (far > reach + Math.max(room.w, room.h)) continue;
      // 只能看见自己看得到的那间房的光：隔着一堵墙还亮着就不对了
      if (!this.seenPoint(sim, room.cx, room.cy) && far > NEAR_RADIUS * 1.6) continue;
      paintRoomLight(ctx, room, sim.time, 'lighter', 1.4);
    }

    // 暴雨里的闪电：原作里那道双闪只照亮有窗户的房间，不改变任何玩法状态。
    // 它同时也是「这栋房子有外面」的唯一证据——四堵墙围起来会很闷。
    const stormPhase = sim.time % 23;
    const lightning = Math.max(
      0,
      1 - Math.abs(stormPhase - 8.2) / 0.12,
      0.78 - Math.abs(stormPhase - 8.48) / 0.075,
    );
    if (lightning > 0) {
      for (const room of sim.world.rooms) {
        const wins = WINDOWS[room.id];
        if (!wins?.length) continue;
        if (!this.visited.has(room.id)) continue;
        const r = { x: room.x, y: room.y, w: room.w, h: room.h };
        for (const win of wins) {
          const horizontal = win.side === 'top' || win.side === 'bottom';
          const along = (horizontal ? r.x : r.y) + win.p * (horizontal ? r.w : r.h);
          const gx = horizontal ? along : win.side === 'left' ? r.x : r.x + r.w;
          const gy = horizontal ? (win.side === 'top' ? r.y : r.y + r.h) : along;
          const grad = ctx.createRadialGradient(gx, gy, 6, gx, gy, Math.max(r.w, r.h) * 0.8);
          grad.addColorStop(0, `rgba(176,198,226,${0.4 * lightning})`);
          grad.addColorStop(1, 'rgba(140,166,200,0)');
          ctx.fillStyle = grad;
          ctx.fillRect(r.x, r.y, r.w, r.h);
        }
      }
    }

    ctx.restore();
  }

  /** 被砸掉电闸的房间：灯不亮，靠这一层把「断电」变成看得见的结果。 */
  private darkRooms(sim: Sim): Set<string> {
    const out = new Set<string>();
    for (const circuit of sim.world.circuits) {
      if (!circuit.broken) continue;
      for (const id of circuit.rooms) out.add(id);
    }
    return out;
  }

  /**
   * 地面：泥地 → 各房间材质 → 地毯 → 房间灯 → 家具 → 墙。
   * 这个顺序和原作 `mountFloorplanScene` 里的图层顺序一致，
   * 所以光落在家具上、家具落在地毯上、地毯落在材质上，层次是对的。
   */
  private drawFloors(sim: Sim) {
    const world = sim.world;
    const ctx = this.ctx;

    // 只有「砸掉电闸」会改变静态层（配电箱要变成烧黑的面板）
    const brokenCircuits = world.circuits.filter((c) => c.broken).length;
    const key = `${world.width}x${world.height}|${world.rooms.length}|${brokenCircuits}`;
    if (key !== this.staticKey) {
      this.staticKey = key;
      const cv = this.staticCv;
      cv.width = Math.max(1, Math.ceil(world.width));
      cv.height = Math.max(1, Math.ceil(world.height));
      const c = cv.getContext('2d');
      if (c) {
        paintGround(c, world);
        paintHouseMass(c, world);
        world.rooms.forEach((room, i) => paintFloor(c, room, i));
        world.rooms.forEach((room, i) => paintRug(c, room, i));
        paintFurniture(c, world);
        paintBreakers(c, world);
        paintWalls(c, world);

        // 房间名：压得很淡，是「这栋房子的指示牌」，不是 UI
        c.save();
        c.font = '600 13px system-ui, "Microsoft YaHei", sans-serif';
        c.textAlign = 'left';
        c.fillStyle = 'rgba(228,214,182,0.20)';
        for (const room of world.rooms) {
          c.fillText(room.name, room.x + 12, room.y + 22);
        }
        c.restore();
      }
    }

    ctx.drawImage(this.staticCv, 0, 0, world.width, world.height);
    // 门会开、会碎，必须每帧画
    paintDoors(ctx, world);
  }

  private drawGate(sim: Sim) {
    const ctx = this.ctx;
    const gate = sim.world.gate;
    const open = sim.exitOpen;
    const cx = gate.x + gate.w / 2;
    const cy = gate.y + gate.h / 2;
    ctx.save();
    ctx.fillStyle = open ? 'rgba(96,150,112,0.30)' : 'rgba(130,70,56,0.22)';
    ctx.fillRect(gate.x, gate.y, gate.w, gate.h);
    ctx.strokeStyle = open ? '#6fa87e' : '#8a5347';
    ctx.lineWidth = 3;
    ctx.setLineDash([10, 7]);
    ctx.strokeRect(gate.x, gate.y, gate.w, gate.h);
    ctx.setLineDash([]);

    ctx.restore();
  }


  private drawGateMarker(sim: Sim) {
    const ctx = this.ctx;
    const gate = sim.world.gate;
    const open = sim.exitOpen;
    const cx = gate.x + gate.w / 2;
    const badgeY = gate.y - 34;
    ctx.save();
    // 出口标识始终带原始中文图标素材；深色底只负责衬托，不修改图片像素。
    ctx.fillStyle = 'rgba(8,10,12,.94)';
    ctx.strokeStyle = open ? '#8fc9a0' : '#c58c72';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx - 62, badgeY - 15, 124, 30, 7);
    ctx.fill();
    ctx.stroke();
    smallIcon(ctx, cx - 43, badgeY, 23, uiIcon('escape'));
    ctx.fillStyle = '#fff4df';
    ctx.font = '700 13px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(open ? '逃生大门 · 可撤离' : '逃生大门', cx - 26, badgeY);

    ctx.restore();
  }

  /** 乌鸦房间标记：沿用旧版每局 3 间随机乌鸦房的布置。 */
  private drawCrowRoomMarkers(sim: Sim) {
    const ctx = this.ctx;
    for (const room of sim.world.rooms) {
      if (!CROW_ROOMS.includes(room.id)) continue;
      const x = room.x + room.w / 2;
      const y = room.y + room.h - 34;
      if (!this.seenPoint(sim, x, y)) continue;
      ctx.save();
      ctx.fillStyle = 'rgba(5,8,11,.96)';
      ctx.strokeStyle = 'rgba(174,190,205,.92)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(x - 48, y - 15, 96, 30, 7);
      ctx.fill();
      ctx.stroke();
      smallIcon(ctx, x - 31, y, 22, uiIcon('crow'));
      ctx.fillStyle = '#f4f7fb';
      ctx.font = '700 11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('乌鸦房间', x - 15, y);
      ctx.restore();
    }
  }

  /** 在有地点处决条件的房间内显示专属标识，图标素材保持原样。 */
  private drawExecutionSiteMarkers(sim: Sim) {
    const ctx = this.ctx;
    for (const prop of sim.world.props) {
      if (prop.kind !== 'executionSite' || prop.broken) continue;
      const x = prop.x + prop.w / 2;
      const y = prop.y - 12;
      if (!this.seenPoint(sim, x, y)) continue;
      const used = sim.executionSiteUses[prop.executionMethodId ?? ''] ?? 0;
      ctx.save();
      ctx.font = '700 10px system-ui, "Microsoft YaHei", sans-serif';
      const width = Math.max(76, ctx.measureText(prop.name).width + 36);
      ctx.fillStyle = 'rgba(8,10,12,.92)';
      ctx.strokeStyle = used >= 3 ? 'rgba(110,105,98,.8)' : 'rgba(206,91,75,.92)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(x - width / 2, y - 12, width, 24, 6);
      ctx.fill();
      ctx.stroke();
      smallIcon(ctx, x - width / 2 + 12, y, 17, uiIcon('executionSite'));
      ctx.fillStyle = used >= 3 ? '#aaa39a' : '#fff0e8';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(prop.name + ' ' + used + '/3', x - width / 2 + 24, y);
      ctx.restore();
    }
  }

  private drawBlood(sim: Sim) {
    const ctx = this.ctx;
    for (const mark of sim.blood) {
      if (mark.life <= 0) continue;
      ctx.fillStyle = `rgba(96,26,22,${Math.min(0.5, mark.life / mark.max)})`;
      ctx.beginPath();
      ctx.ellipse(mark.x, mark.y, 5, 3.4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /**
   * 家具本身由 `art.paintFurniture` 画（真实造型，与碰撞盒一一对应）。
   * 这里只补「能按 E」的交互标记，免得玩家对着一个衣柜不知道那是衣柜。
   */
  private drawProps(sim: Sim) {
    const ctx = this.ctx;
    const p = sim.player;
    ctx.save();
    ctx.font = '10px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    for (const prop of sim.world.props) {
      if (prop.broken) continue;
      if (prop.kind === 'furniture' || prop.kind === 'executionSite') continue;
      const px = prop.x + prop.w / 2;
      const py = prop.y + prop.h / 2;
      const near = Math.hypot(px - p.x, py - p.y) < 300;
      if (!near) continue;
      // 视野外的柜子/木板不该有名字：名字本身就是情报
      if (!this.seenPoint(sim, px, py)) continue;
      ctx.fillStyle = prop.kind === 'pallet' ? 'rgba(214,170,104,.78)' : 'rgba(178,196,172,.7)';
      const label = prop.kind === 'pallet' && !prop.down ? '备用木板' : prop.name;
      ctx.fillText(label, px, prop.y - 5);
    }
    ctx.restore();
  }

  /** 靠近可互动目标时，在目标上方显示图标 + E 按钮 + 中文动作。 */
  private drawInteractionPrompt(sim: Sim) {
    const it = nearestInteraction(sim);
    if (it.kind === 'none' && !sim.player.carryId) return;
    let x = sim.player.x, y = sim.player.y, label = '', icon = 'obstacle';
    if(sim.player.carriedCorpseId){label='放下尸体 / 靠近衣柜藏匿';icon='cabinet';} else if(sim.player.carryId){label=it.kind==='special'?it.method.name+' · Q切换 · G放下':'放下目标 · G';icon='executionSite';} else switch(it.kind){
      case 'exit': {
        const gate = sim.world.gate; x = gate.x + gate.w / 2; y = gate.y + gate.h / 2;
        label = '撤离'; icon = 'escape'; break;
      }
      case 'downed':
        x=it.target.x;y=it.target.y;label='抱起 · 右键处决 · Space QTE';icon='executionSite';break;
      case 'corpse':
        x=it.corpse.x;y=it.corpse.y;label='搬运尸体';icon='cabinet';break;
      case 'special':
        x=it.prop.x+it.prop.w/2;y=it.prop.y+it.prop.h/2;label='E 在设施前处决：'+it.method.name;icon='executionSite';break;
      case 'breaker':
        x = it.circuit.breaker.x + it.circuit.breaker.w / 2;
        y = it.circuit.breaker.y + it.circuit.breaker.h / 2;
        label = '砸毁电闸'; icon = 'wall'; break;
      case 'door':
        x = it.door.x + it.door.w / 2; y = it.door.y + it.door.h / 2;
        label = it.door.state === 'closed' ? '开门' : it.door.state === 'locked' ? '门锁已锁定' : '关门';
        icon = 'obstacle'; break;
      case 'locker':
        x = it.prop.x + it.prop.w / 2; y = it.prop.y + it.prop.h / 2;
        label = it.inside ? '搜查衣柜' : '打开衣柜'; icon = 'cabinet'; break;
      case 'pallet':
        x = it.prop.x + it.prop.w / 2; y = it.prop.y + it.prop.h / 2;
        label = '砸碎木板'; icon = 'obstacle'; break;
      case 'totem':
        x = it.prop.x + it.prop.w / 2; y = it.prop.y + it.prop.h / 2;
        label = '汲取图腾'; icon = 'totem'; break;
      case 'itemBox':
        x = it.prop.x + it.prop.w / 2; y = it.prop.y + it.prop.h / 2;
        label = (it.prop.charges ?? 0) > 0 ? '搜刮道具箱' : '查看空箱'; icon = 'itemBox'; break;
      case 'generator':
        x = it.prop.x + it.prop.w / 2; y = it.prop.y + it.prop.h / 2;
        label = '砸毁发电机'; icon = 'generator'; break;
      case 'phone':
        x = it.prop.x + it.prop.w / 2; y = it.prop.y + it.prop.h / 2;
        label = '砸毁电话'; icon = 'phone'; break;
    }
    if (!this.seenPoint(sim, x, y)) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '600 12px system-ui, "Microsoft YaHei", sans-serif';
    const textWidth = ctx.measureText(label).width;
    const width = Math.max(104, textWidth + 58);
    const height = 34;
    const left = x - width / 2;
    const top = y - 54;
    ctx.fillStyle = 'rgba(12,14,15,.92)';
    ctx.strokeStyle = 'rgba(222,198,154,.78)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(left, top, width, height, 7);
    ctx.fill(); ctx.stroke();
    // 图标底衬改为深色，避免白色原图融进浅色方块；素材本身不做任何处理。
    ctx.fillStyle = 'rgba(3,5,7,.98)';
    ctx.strokeStyle = 'rgba(235,220,190,.72)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(left + 5, top + 4, 27, 26, 5);
    ctx.fill();
    ctx.stroke();
    smallIcon(ctx, left + 18.5, top + 17, 21, uiIcon(icon as Parameters<typeof uiIcon>[0]));
    ctx.fillStyle = '#fff7e9';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, left + 37, top + 17);
    ctx.fillStyle = '#d8c08f';
    ctx.strokeStyle = 'rgba(216,192,143,.7)';
    ctx.beginPath();
    ctx.roundRect(left + width - 23, top + 5, 17, 24, 4);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#171512';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('E', left + width - 14.5, top + 17);
    ctx.restore();
  }

  private drawTraps(sim: Sim) {
    const ctx = this.ctx;
    for (const trap of sim.traps) {
      if (!this.seenPoint(sim, trap.x, trap.y)) continue;
      ctx.save();
      ctx.translate(trap.x, trap.y);
      ctx.strokeStyle = trap.armed ? '#b8613f' : '#6b5a4a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, TRAP_RADIUS * 0.62, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 7, Math.sin(a) * 7);
        ctx.lineTo(Math.cos(a) * 14, Math.sin(a) * 14);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawHatchets(sim: Sim) {
    const ctx = this.ctx;
    for (const axe of sim.hatchets) {
      if (!this.seenPoint(sim, axe.x, axe.y)) continue;
      ctx.save();
      ctx.translate(axe.x, axe.y);
      ctx.rotate(axe.spin);
      ctx.fillStyle = '#c9c2b0';
      ctx.fillRect(-9, -2, 18, 4);
      ctx.fillStyle = '#8f9a8c';
      ctx.beginPath();
      ctx.moveTo(9, -7);
      ctx.lineTo(15, 0);
      ctx.lineTo(9, 7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  private drawVision(sim: Sim) {
    const ctx = this.ctx;
    const p = sim.player;
    const cull = this.coneLen + 80;
    for (const s of sim.survivors) {
      if (s.health === 'dead' || s.hidden) continue;
      // 视野锥也是信息：看不见的人连锥子都不该画，否则隔着一片黑也能读出谁在哪
      if (Math.hypot(s.x - p.x, s.y - p.y) > cull) continue;
      if (!this.seenPoint(sim, s.x, s.y) && s.flashTimer <= 0) continue;
      const range = 330;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      const grad = ctx.createRadialGradient(0, 0, 20, 0, 0, range);
      const hot = s.state === 'flee' || s.state === 'escape';
      grad.addColorStop(0, hot ? 'rgba(180,86,66,0.16)' : 'rgba(206,196,150,0.13)');
      grad.addColorStop(1, 'rgba(206,196,150,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, range, -1.15, 1.15);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  private drawSurvivors(sim: Sim) {
    const ctx = this.ctx;
    const p = sim.player;
    for (const s of sim.survivors) {
      // 看不见的人一个像素都不画——否则「黑暗里看不见人」就是一句空话。
      // 唯一的例外是被标记/气场暴露：那是卡牌与力量给的合法情报。
      const revealed = s.flashTimer > 0 || p.revealAll > 0 || (p.bloodSight > 0 && s.health === 'injured');
      const lit = revealed || this.seenPoint(sim, s.x, s.y);
      if (!lit) continue;
      if (s.health === 'dead') {
        if(sim.corpses.some(body=>body.personId===s.id))continue;
        // 尸体：还是这个人，只是暗下去、躺下
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.fillStyle = 'rgba(78,22,18,0.5)';
        ctx.beginPath();
        ctx.ellipse(0, 0, 26, 17, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        drawPortrait(ctx, s.x, s.y, s.portrait, {
          r: s.r + 11,
          angle: s.angle,
          ring: '#5a2b24',
          dead: true,
          downed: true,
        });
        continue;
      }
      if (s.hidden) {
        ctx.fillStyle = 'rgba(160,180,160,0.35)';
        ctx.font = '11px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('躲起来了', s.x, s.y - 18);
        continue;
      }

      // 立绘头像；朝向用圆外的箭头表示，不遮挡脸
      // 立绘要比碰撞体大一圈：碰撞半径只有 15px，照原尺寸画出来就是一颗看不清五官的巧克力豆
      drawPortrait(ctx, s.x, s.y, s.portrait, {
        r: s.r + 11,
        angle: s.angle,
        ring:
          s.flashTimer > 0
            ? '#e0b063'
            : s.health === 'downed'
              ? '#c66a52'
              : s.health === 'injured'
                ? '#b87565'
                : '#7f8f7e',
        hurt: s.health === 'injured' || s.health === 'downed',
        downed: s.health === 'downed',
      });

      if (!lit) continue;

      // 生命与状态
      ctx.textAlign = 'center';
      for (let i = 0; i < 4; i += 1) {
        ctx.fillStyle = i < s.hp ? (i < 2 ? '#c2705c' : '#8bbf8a') : 'rgba(255,255,255,0.16)';
        ctx.fillRect(s.x - 15 + i * 8, s.y - s.r - 11, 5, 4);
      }
      ctx.font = '600 11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(232,226,208,0.86)';
      ctx.fillText(s.name, s.x, s.y - s.r - 40);
      const label = s.health === 'downed' ? `倒地 ${Math.ceil(s.bleedout)}s` : stateLabel(s);
      if (label) {
        ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
        ctx.fillStyle = s.health === 'downed' ? '#c66a52' : s.state === 'flee' ? '#d99b6a' : 'rgba(210,205,190,0.72)';
        ctx.fillText(label, s.x, s.y - s.r - 22);
      }
      if (s.dialogueTimer > 0) {
        this.bubble(s, s.dialogue);
      }
      if (s.callProgress > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(s.x - 20, s.y + 18, 40, 4);
        ctx.fillStyle = '#d9a05a';
        ctx.fillRect(s.x - 20, s.y + 18, 40 * Math.min(1, s.callProgress / 6), 4);
      }
      if (s.escapeProgress > 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(s.x - 20, s.y + 18, 40, 4);
        ctx.fillStyle = '#7fb0c9';
        ctx.fillRect(s.x - 20, s.y + 18, 40 * Math.min(1, s.escapeProgress / 5), 4);
      }
    }
  }

  private drawCorpses(sim: Sim) {
    const ctx=this.ctx;for(const body of sim.corpses){if(body.hidden||(!body.carried&&!this.seenPoint(sim,body.x,body.y)))continue;drawPortrait(ctx,body.x,body.y,body.portrait,{r:24,angle:0,ring:'#572a24',dead:true,downed:true});ctx.save();ctx.textAlign='center';ctx.font='700 10px system-ui, sans-serif';ctx.fillStyle='rgba(8,10,12,.9)';ctx.fillRect(body.x-24,body.y+25,48,15);ctx.fillStyle='#e4c6bb';ctx.fillText(body.carried?'搬运中':'尸体',body.x,body.y+36);ctx.restore();}
  }

  private bubble(s: Survivor, text: string) {
    const ctx = this.ctx;
    ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    const w = ctx.measureText(text).width + 14;
    // 气泡要落在「名字 + 状态」两行之上，否则会压在状态文字上
    const top = s.y - s.r - 68;
    ctx.fillStyle = 'rgba(12,14,13,0.86)';
    ctx.fillRect(s.x - w / 2, top, w, 18);
    ctx.strokeStyle = 'rgba(150,150,140,0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(s.x - w / 2, top, w, 18);
    ctx.fillStyle = '#d9d4c4';
    ctx.fillText(text, s.x, top + 13);
  }

  private drawPlayer(sim: Sim) {
    const ctx = this.ctx;
    const p = sim.player;

    // 玩家用杀手本人的立绘：一眼就知道这局你扮的是谁
    const swingT = p.swingTimer > 0 ? 1 - p.swingTimer / 0.32 : 0;
    const lunge = p.swingTimer > 0 ? Math.sin(swingT * Math.PI) * 9 : 0;
    drawPortrait(ctx, p.x + Math.cos(p.angle) * lunge, p.y + Math.sin(p.angle) * lunge, sim.killer.portrait, {
      r: p.r + (p.crouching ? 10 : 13),
      angle: p.angle,
      ring: p.undetectable ? '#6f9a80' : '#c05a46',
    });

    // 挥刀：旧版是「杀手抖动 + 一道从左上到右下的刀光」，不是画一圈弧线。
    // 弧线会像贴纸一样绕着人转，没有发力感；刀光一闪才像真的砍下去。
    if (p.swingTimer > 0) {
      const t = swingT;
      // 先前冲，再以左上至右下的斜线挥砍；不再像绕角色画一圈光环。
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle + (t < 0.5 ? -0.2 : 0.14) * Math.sin(t * Math.PI));
      const alpha = t < 0.32 ? t / 0.32 : Math.max(0, 1 - (t - 0.32) / 0.68);
      const grad = ctx.createLinearGradient(14, -24, 82, 28);
      grad.addColorStop(0, 'rgba(255,230,205,0)');
      grad.addColorStop(0.32, `rgba(255,218,174,${0.95 * alpha})`);
      grad.addColorStop(0.68, `rgba(226,64,54,${0.9 * alpha})`);
      grad.addColorStop(1, 'rgba(180,28,24,0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(14, -24);
      ctx.lineTo(82, 28);
      ctx.stroke();
      ctx.strokeStyle = `rgba(237,89,71,${0.38 * alpha})`;
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.moveTo(14, -24);
      ctx.lineTo(82, 28);
      ctx.stroke();
      ctx.restore();
    }

    // 手里的刀：位置跟着朝向走，蹲伏时收近一点
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    const reach = p.crouching ? 14 : 20;
    ctx.fillStyle = '#b9c0bc';
    ctx.fillRect(reach, -3, 22, 5);
    ctx.fillStyle = '#6f5a48';
    ctx.fillRect(reach - 2, -4, 6, 7);
    ctx.restore();

    if (p.executeTimer > 0) {
      const t = p.executeTimer / 2.3;
      ctx.strokeStyle = 'rgba(200,70,60,0.9)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 42, -Math.PI / 2, -Math.PI / 2 + (1 - t) * Math.PI * 2);
      ctx.stroke();
    }
  }

  /**
   * 噪音：你能「听见」的范围。
   *
   * 原先不判距离，黑暗里也会浮出一圈圈涟漪——那等于把墙那头谁在走直接画给你，
   * 「靠听猜测」就没了。按距离衰减之后，远处的脚步只有一点模糊动静，
   * 近处才听得出位置，这才对。
   */
  private drawNoise(sim: Sim) {
    const ctx = this.ctx;
    const p = sim.player;
    const hear = this.visionRadius(sim) * 1.7;
    for (const n of sim.noises) {
      // 杀手自己的脚步仍参与 AI 听觉判定，但不再在脚底画出一圈圈光环。
      if (n.source === 'walk' || n.source === 'sprint') continue;
      if (n.power < 30) continue;
      const d = Math.hypot(n.x - p.x, n.y - p.y);
      const audible = 1 - d / hear;
      if (audible <= 0) continue;
      const t = 1 - n.life / 1.6;
      ctx.strokeStyle = `rgba(214,196,150,${(1 - t) * 0.3 * audible})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(n.x, n.y, 14 + t * n.power * 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  /**
   * 全局俯瞰的战争迷雾：进去过的房间保留完整俯视细节，没去过的整间压黑。
   *
   * 旧版全局地图就是 scene.ts 那张完整平面图套一层「探索记忆」——
   * 走过的房间看得见地板、家具、血迹，没走过的是一片纯黑。这里照搬这个语义。
   */
  private drawGlobalFog(sim: Sim) {
    const ctx = this.ctx;
    const z = this.zoom || 1;
    ctx.save();
    for (const room of sim.world.rooms) {
      if (this.visited.has(room.id)) continue;
      const x = (room.x - this.camera.x) * z;
      const y = (room.y - this.camera.y) * z;
      ctx.fillStyle = 'rgba(3,4,6,0.96)';
      ctx.fillRect(x, y, room.w * z, room.h * z);
      ctx.strokeStyle = 'rgba(120,114,104,0.12)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, room.w * z - 1, room.h * z - 1);
    }
    ctx.restore();
  }

  /**
   * 玩家朝向前方的相邻房间（旧版 forwardRoom）。
   *
   * 旧版视野 = 当前房间 + 正前方那个相邻房间：站在走廊里能看见正对着的那间屋，
   * 而不是只能看见一束手电光。这里用朝向向量和邻居方向做点积，取最接近的那个。
   */
  private forwardRoom(sim: Sim) {
    const p = sim.player;
    const cur = p.room;
    const fx = Math.cos(p.angle);
    const fy = Math.sin(p.angle);
    let best: { id: string } | null = null;
    let bestDot = 0.35;
    for (const nid of cur.neighbors) {
      const n = sim.world.roomById.get(nid);
      if (!n) continue;
      // 有电子锁的门隔绝视线（旧版 isLocked 语义）
      const door = sim.world.doors.find(
        (d) => (d.a === cur.id && d.b === nid) || (d.b === cur.id && d.a === nid),
      );
      if (door && door.state === 'locked') continue;
      const dx = n.cx - cur.cx;
      const dy = n.cy - cur.cy;
      const len = Math.hypot(dx, dy);
      if (len <= 0) continue;
      const dot = (dx / len) * fx + (dy / len) * fy;
      if (dot > bestDot) {
        bestDot = dot;
        best = { id: nid };
      }
    }
    return best;
  }

  /**
   * 光照合成：一次组装成贴图，再整体 multiply 到场景上。
   *
   * 三层由暗到亮叠出来：
   *   1. 全屏环境暗（`ambient`），没去过的地方就是这一层
   *   2. 走过的区域按记忆亮度提回来，能看清墙和家具的轮廓
   *   3. 当前视野最亮，细节、人、血都在这一层里
   *
   * 之前直接在场景上挖洞、或者连乘两次，都会把画面压成纯黑；
   * 先合成再一次性 multiply，亮度才有可控的层次。
   */
  private drawDarkness(sim: Sim) {
    const ctx = this.ctx;
    const p = sim.player;
    const px = p.x - this.camera.x;
    const py = p.y - this.camera.y;
    const len = this.coneLen;
    const ambient = p.stealth ? 20 : 25;

    const lm = this.lightMap.getContext('2d');
    if (!lm) return;
    lm.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    lm.globalCompositeOperation = 'source-over';
    lm.globalAlpha = 1;
    lm.fillStyle = `rgb(${ambient},${ambient + 2},${ambient + 3})`;
    lm.fillRect(0, 0, this.vw, this.vh);

    lm.globalCompositeOperation = 'lighter';

    // 1. 走过的房间：极淡的一层，只够认出户型和墙，看不清人。
    //    这是「记忆」不是「视野」，所以永远比手电暗一大截。
    for (const room of sim.world.rooms) {
      if (!this.visited.has(room.id)) continue;
      const fade = 0.05 + (ROOM_AMBIENT[room.id] ?? 0.26) * 0.26;
      lm.fillStyle = `rgba(255,244,224,${fade})`;
      lm.fillRect(room.x - this.camera.x, room.y - this.camera.y, room.w, room.h);
    }

    // 1.5 当前房间整体可见：旧版不是「只看一束手电」，站在屋里能看清整间屋。
    //     有电的房间更亮，没电的只留极弱环境光（ROOM_AMBIENT）。
    const curRoom = p.room;
    const curAmb = ROOM_AMBIENT[curRoom.id] ?? 0.26;
    lm.fillStyle = `rgba(255,238,210,${0.82 + curAmb * 0.20})`;
    lm.fillRect(curRoom.x - this.camera.x, curRoom.y - this.camera.y, curRoom.w, curRoom.h);

    // 1.6 前方相邻房间透过门洞可见：旧版能看见正前方那间屋，红光也能照进去。
    const fwd = this.forwardRoom(sim);
    if (fwd) {
      const fr = sim.world.roomById.get(fwd.id as never);
      if (fr) {
        lm.fillStyle = `rgba(220,90,70,${0.42 + (ROOM_AMBIENT[fr.id] ?? 0.26) * 0.35})`;
        lm.fillRect(fr.x - this.camera.x, fr.y - this.camera.y, fr.w, fr.h);
      }
    }

    // 2. 正前方锥形光照：按射线围出的多边形裁切，墙就是墙。
    const pts = this.cone;
    if (pts.length >= 3) {
      lm.save();
      lm.beginPath();
      lm.moveTo(px, py);
      for (const pt of pts) lm.lineTo(pt.x - this.camera.x, pt.y - this.camera.y);
      lm.closePath();
      lm.clip();

      const grad = lm.createRadialGradient(px, py, 18, px, py, len);
      grad.addColorStop(0, 'rgb(255,160,138)');
      grad.addColorStop(0.16, 'rgb(238,140,118)');
      grad.addColorStop(0.45, 'rgb(196,104,88)');
      grad.addColorStop(0.72, 'rgb(120,62,52)');
      grad.addColorStop(0.9, 'rgb(46,24,20)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      lm.fillStyle = grad;
      lm.fillRect(0, 0, this.vw, this.vh);
      lm.restore();
    }

    // 3. 脚边一小圈：贴脸的东西总该看得见，这圈不给方向感，只给「脚下有东西」。
    //    旧版是贴脸小圈，不是跟着玩家走的大光环——光环会破坏恐怖氛围。
    const near = lm.createRadialGradient(px, py, 6, px, py, NEAR_RADIUS);
    near.addColorStop(0, 'rgba(232,226,208,.58)');
    near.addColorStop(0.5, 'rgba(150,144,128,.24)');
    near.addColorStop(1, 'rgba(0,0,0,0)');
    lm.fillStyle = near;
    lm.beginPath();
    lm.arc(px, py, NEAR_RADIUS, 0, Math.PI * 2);
    lm.fill();

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(this.lightMap, 0, 0, this.vw, this.vh);
    ctx.restore();
  }

  /**
   * 光锥与红光的合成层。
   *
   * 这两层都是「加色的光」，形状又都跟着可见多边形走，硬边会很像贴纸。
   * 之前在真实画布上用 ctx.filter 做高斯模糊，一道光要糊一次全屏，帧率直接掉到 17。
   * 改成先在 1/2 分辨率的离屏画布上画（梯度本身是连续的，缩放上去边缘自然就软了），
   * 再一次性叠回主画布：观感一样，代价只有一次图像缩放。
   */
  private drawBeamFx(sim: Sim) {
    const ctx = this.ctx;
    const p = sim.player;
    const pts = this.cone;
    if (pts.length < 3) return;
    const len = this.coneLen;
    const S = 2;

    const gw = Math.max(2, Math.ceil(this.vw / S));
    const gh = Math.max(2, Math.ceil(this.vh / S));
    if (this.fxCv.width !== gw || this.fxCv.height !== gh) {
      this.fxCv.width = gw;
      this.fxCv.height = gh;
    }
    const fx = this.fxCv.getContext('2d');
    if (!fx) return;
    fx.setTransform(1, 0, 0, 1, 0, 0);
    fx.globalCompositeOperation = 'source-over';
    fx.globalAlpha = 1;
    fx.clearRect(0, 0, gw, gh);
    fx.setTransform(1 / S, 0, 0, 1 / S, -this.camera.x / S, -this.camera.y / S);
    fx.globalCompositeOperation = 'lighter';

    const conePath = (c: CanvasRenderingContext2D) => {
      c.beginPath();
      c.moveTo(p.x, p.y);
      for (const pt of pts) c.lineTo(pt.x, pt.y);
      c.closePath();
    };

    // 1. 手电照度：锥形里那层光。旧版是屠夫红光，这里压成偏红的暗调，
    //    可见性主要交给「当前房间环境光」，手电只负责指向和氛围。
    fx.save();
    conePath(fx);
    fx.clip();
    const glow = fx.createRadialGradient(p.x, p.y, 8, p.x, p.y, len);
    glow.addColorStop(0, 'rgba(255,120,96,0.20)');
    glow.addColorStop(0.3, 'rgba(220,70,58,0.14)');
    glow.addColorStop(0.7, 'rgba(150,40,34,0.07)');
    glow.addColorStop(1, 'rgba(90,20,16,0)');
    fx.fillStyle = glow;
    fx.fillRect(this.camera.x, this.camera.y, this.vw, this.vh);

    // 2. 红光：外围溢光 → 主光束 → 落点高光 → 灯口，四层叠出锥形衰减
    fx.save();
    fx.translate(p.x, p.y);
    fx.rotate(p.angle);
    const flick = 0.94 + Math.sin(sim.time * 9.1) * 0.04 + Math.sin(sim.time * 23.7) * 0.02;
    fx.globalAlpha = flick;

    const spill = fx.createLinearGradient(0, 0, len, 0);
    spill.addColorStop(0, 'rgba(150,6,18,.05)');
    spill.addColorStop(0.5, 'rgba(120,3,14,.06)');
    spill.addColorStop(1, 'rgba(90,0,10,0)');
    fx.fillStyle = spill;
    fx.beginPath();
    fx.moveTo(0, 0);
    fx.lineTo(len * 1.02, -len * 0.36);
    fx.lineTo(len * 1.02, len * 0.36);
    fx.closePath();
    fx.fill();

    const beam = fx.createLinearGradient(0, 0, len, 0);
    beam.addColorStop(0, 'rgba(255,110,104,.05)');
    beam.addColorStop(0.18, 'rgba(240,40,58,.09)');
    beam.addColorStop(0.52, 'rgba(210,20,40,.09)');
    beam.addColorStop(0.8, 'rgba(170,6,24,.05)');
    beam.addColorStop(1, 'rgba(120,0,10,0)');
    fx.fillStyle = beam;
    fx.beginPath();
    fx.moveTo(0, 0);
    fx.lineTo(len, -len * 0.3);
    fx.lineTo(len, len * 0.3);
    fx.closePath();
    fx.fill();

    const pool = fx.createRadialGradient(len * 0.4, 0, len * 0.01, len * 0.4, 0, len * 0.32);
    pool.addColorStop(0, 'rgba(255,96,92,.22)');
    pool.addColorStop(0.35, 'rgba(236,24,44,.15)');
    pool.addColorStop(0.72, 'rgba(180,6,24,.06)');
    pool.addColorStop(1, 'rgba(130,0,14,0)');
    fx.fillStyle = pool;
    fx.beginPath();
    fx.ellipse(len * 0.4, 0, len * 0.26, len * 0.2, 0, 0, Math.PI * 2);
    fx.fill();

    const emitter = fx.createRadialGradient(0, 0, 1, 0, 0, len * 0.16);
    emitter.addColorStop(0, 'rgba(255,150,140,.10)');
    emitter.addColorStop(0.4, 'rgba(224,18,36,.06)');
    emitter.addColorStop(1, 'rgba(150,0,16,0)');
    fx.fillStyle = emitter;
    fx.beginPath();
    fx.arc(0, 0, len * 0.16, 0, Math.PI * 2);
    fx.fill();
    fx.restore();
    fx.restore();

    // 3. 脚边一圈：站在锥形边上时，脚下不该是全画最黑的地方
    fx.save();
    fx.beginPath();
    fx.arc(p.x, p.y, NEAR_RADIUS * 0.92, 0, Math.PI * 2);
    fx.clip();
    const near = fx.createRadialGradient(p.x, p.y, 4, p.x, p.y, NEAR_RADIUS * 0.92);
    near.addColorStop(0, 'rgba(255,246,226,0.09)');
    near.addColorStop(0.6, 'rgba(236,220,190,0.045)');
    near.addColorStop(1, 'rgba(180,160,130,0)');
    fx.fillStyle = near;
    fx.fillRect(this.camera.x, this.camera.y, this.vw, this.vh);
    fx.restore();

    // 4. 一次性叠回主画布
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fxCv, 0, 0, this.vw, this.vh);
    ctx.restore();
  }

  /** 被标记者即使在地图另一头也要标出来——否则「标记」没有意义。 */
  private drawRevealMarkers(sim: Sim) {
    const ctx = this.ctx;
    const revealAll = sim.player.revealAll > 0;
    const z = this.zoom || 1;
    for (const s of sim.survivors) {
      if (s.health === 'dead') continue;
      const reveal = revealAll || s.flashTimer > 0 || (sim.player.bloodSight > 0 && s.health === 'injured');
      if (!reveal) continue;
      const x = (s.x - this.camera.x) * z;
      const y = (s.y - this.camera.y) * z;
      if (x < -40 || y < -40 || x > this.vw + 40 || y > this.vh + 40) {
        // 屏幕外：贴边画一个方向箭头
        const cx = this.vw / 2;
        const cy = this.vh / 2;
        const a = Math.atan2(y - cy, x - cx);
        const edge = Math.min(this.vw, this.vh) * 0.44;
        const ex = cx + Math.cos(a) * edge;
        const ey = cy + Math.sin(a) * edge;
        ctx.fillStyle = 'rgba(214,168,96,0.8)';
        ctx.beginPath();
        ctx.moveTo(ex + Math.cos(a) * 10, ey + Math.sin(a) * 10);
        ctx.lineTo(ex + Math.cos(a + 2.5) * 8, ey + Math.sin(a + 2.5) * 8);
        ctx.lineTo(ex + Math.cos(a - 2.5) * 8, ey + Math.sin(a - 2.5) * 8);
        ctx.closePath();
        ctx.fill();
        continue;
      }
      ctx.strokeStyle = 'rgba(214,168,96,0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 20, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(214,168,96,0.9)';
      ctx.font = '11px system-ui, "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(s.name, x, y - 30);
    }
  }

  private drawFloats(sim: Sim) {
    const ctx = this.ctx;
    const z = this.zoom || 1;
    ctx.textAlign = 'center';
    ctx.font = '600 13px system-ui, "Microsoft YaHei", sans-serif';
    for (const f of sim.floats) {
      ctx.globalAlpha = Math.min(1, f.life);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, (f.x - this.camera.x) * z, (f.y - this.camera.y) * z);
    }
    ctx.globalAlpha = 1;
  }

  private drawVignette() {
    const ctx = this.ctx;
    const grad = ctx.createRadialGradient(
      this.vw / 2,
      this.vh / 2,
      Math.min(this.vw, this.vh) * 0.34,
      this.vw / 2,
      this.vh / 2,
      Math.max(this.vw, this.vh) * 0.76,
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.vw, this.vh);
  }
}

export const facingText = (angle: number) => {
  const dirs = ['东', '东南', '南', '西南', '西', '西北', '北', '东北'];
  const index = Math.round((angle / (Math.PI * 2)) * 8 + 8) % 8;
  return dirs[index];
};

export const inFov = (a: number, b: number, arc = 0.6) => Math.abs(angleDiff(a, b)) < arc;
