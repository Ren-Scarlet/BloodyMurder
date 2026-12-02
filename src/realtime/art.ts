import type { RoomId } from '../game/types';
import { uiIcon } from '../game/assetMap';
import {
  BULBS,
  ROOM_AMBIENT,
  ROOM_MATERIAL,
  ROOM_TINT,
  WINDOWS,
  type MatKind,
  type PropKind as ArtPropKind,
} from '../ui/scene/config';
import { rng, texture, tileFill } from '../ui/scene/materials';
import { drawProp, roughEllipse } from '../ui/scene/props';
import type { Ctx, Rect } from '../ui/scene/types';
import type { Prop, World, WorldRoom } from './world';

/**
 * 实时模式的美术层。
 *
 * 这里不重新发明一套画法，而是直接用回 `src/ui/scene/` 里那套东西：
 * 同样的材质纹理、同样手绘的 28 种家具、同样的房间环境色与灯光配置。
 * 实时模式只是把「一次只看一间房」换成了「连续平面图」，
 * 美术本身没有理由跟着换一套——那正是之前画面看着不像同一个游戏的原因。
 */

const BASE = ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL) || './';

/** 世界坐标下画家具用的「单位矩形」：drawProp 按 rect 归一化，这里给 1×1 就能直接喂像素。 */
const UNIT_RECT: Rect = { x: 0, y: 0, w: 1, h: 1 };

/* ------------------------------ 图片资源 ------------------------------ */

const images = new Map<string, HTMLImageElement>();

export function artSrc(path: string): string {
  if (!path) return '';
  if (/^(data:|blob:|https?:)/.test(path)) return path;
  return `${BASE}${path.replace(/^\.?\//, '')}`;
}

function image(path: string): HTMLImageElement | null {
  if (!path) return null;
  const src = artSrc(path);
  let el = images.get(src);
  if (!el) {
    el = new Image();
    el.decoding = 'async';
    el.src = src;
    images.set(src, el);
  }
  return el.complete && el.naturalWidth > 0 ? el : null;
}

/** 进对局前预热：立绘不预载的话第一帧全是占位色块。 */
export function preloadArt(paths: string[]): void {
  for (const path of paths) {
    if (path) image(path);
  }
}

/* ------------------------------ 地面 ------------------------------ */

/** 整片屋外：泥地 + 草地 + 树 / 灌木 / 围栏，让房子坐落在真实庭院里，而不是浮在真空。 */
export function paintGround(ctx: Ctx, world: World): void {
  ctx.fillStyle = '#0a0b0a';
  ctx.fillRect(0, 0, world.width, world.height);
  tileFill(ctx, texture('dirt'), { x: 0, y: 0, w: world.width, h: world.height }, 3);
  // 草地：几片不规则分布的草坪，避免整片都是死黑泥地
  ctx.save();
  const grassPatches: Array<[number, number, number, number]> = [
    [0.12, 0.86, 0.34, 0.28],
    [0.06, 0.42, 0.16, 0.3],
    [0.7, 0.92, 0.22, 0.16],
  ];
  for (const [px, py, pw, ph] of grassPatches) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(world.width * px, world.height * py, world.width * pw, world.height * ph, -0.2, 0, Math.PI * 2);
    ctx.clip();
    ctx.globalAlpha = 0.85;
    tileFill(ctx, texture('grass'), { x: 0, y: 0, w: world.width, h: world.height }, 9);
    ctx.restore();
  }
  ctx.restore();

  // 庭院装饰：树 / 灌木 / 围栏，分布在房子外围，这是「这是一栋房子，不是一堆方块」的关键。
  const yardItems: Array<[ArtPropKind, number, number, number, number]> = [
    ['tree', 0.06, 0.9, 0.11, 0.18],
    ['tree', 0.2, 0.96, 0.09, 0.14],
    ['bush', 0.32, 0.93, 0.06, 0.09],
    ['fence', 0.16, 0.845, 0.3, 0.016],
    ['trash', 0.42, 0.93, 0.035, 0.045],
    ['bush', 0.5, 0.95, 0.05, 0.07],
    ['tree', 0.985, 0.55, 0.07, 0.13],
    ['bush', 0.94, 0.2, 0.04, 0.06],
    ['tree', 0.02, 0.5, 0.07, 0.12],
  ];
  for (const [k, px, py, pw, ph] of yardItems) {
    drawProp(
      ctx,
      { k, x: world.width * px, y: world.height * py, w: world.width * pw, h: world.height * ph },
      UNIT_RECT,
      Math.round(700 + px * 100),
    );
  }
}

/**
 * 房子本身。
 *
 * BSP 只在房间矩形里铺地板，房间与房间之间的空隙不属于任何房间——
 * 不补这一层，那些空隙就是一个个纯黑的洞，俯视图里像地板被砸穿了。
 * 把整栋房子的外接矩形填成楼板色，空隙就成了「厚墙」，视觉上才是一栋房子。
 */
export function paintHouseMass(ctx: Ctx, world: World): void {
  // 不能把整张地图的外接矩形涂成一整块楼板：
  // 兰普金街中央马路会把北侧住宅与南侧住宅分开，其他地图的独立翼楼/庭院也应保留空隙。
  // 以相互接壤的非道路房间组成建筑体，逐栋绘制楼板，不跨街道填充。
  const buildings = world.rooms.filter((room) => !room.id.startsWith('street'));
  const remaining = new Set(buildings);
  const groups: WorldRoom[][] = [];
  const touches = (a: WorldRoom, b: WorldRoom): boolean => {
    const eps = 1;
    const vertical = (Math.abs(a.x + a.w - b.x) <= eps || Math.abs(b.x + b.w - a.x) <= eps)
      && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1;
    const horizontal = (Math.abs(a.y + a.h - b.y) <= eps || Math.abs(b.y + b.h - a.y) <= eps)
      && Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1;
    return vertical || horizontal;
  };
  while (remaining.size) {
    const first = remaining.values().next().value as WorldRoom;
    remaining.delete(first);
    const group = [first];
    for (let cursor = 0; cursor < group.length; cursor += 1) {
      for (const candidate of [...remaining]) {
        if (!touches(group[cursor], candidate)) continue;
        remaining.delete(candidate);
        group.push(candidate);
      }
    }
    groups.push(group);
  }

  for (const group of groups) {
    const minX = Math.min(...group.map((room) => room.x));
    const minY = Math.min(...group.map((room) => room.y));
    const maxX = Math.max(...group.map((room) => room.x + room.w));
    const maxY = Math.max(...group.map((room) => room.y + room.h));
    const pad = 14;
    const mass = { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
    ctx.save();
    ctx.fillStyle = '#38312a';
    ctx.fillRect(mass.x, mass.y, mass.w, mass.h);
    ctx.globalAlpha = 0.5;
    ctx.globalCompositeOperation = 'overlay';
    tileFill(ctx, texture('concrete'), mass, 31);
    ctx.restore();
  }
}

/**
 * 马路（兰普金街的 street_* 房间）：室外柏油路，不是室内房间。
 *
 * 深灰柏油底 + 斑驳颗粒 + 一条贯穿的黄色车道虚线，两端逃生出口画闸门。
 * 这是「兰普金街中央有一条马路」这个猎场骨架的直接视觉呈现。
 */
function paintStreet(ctx: Ctx, room: WorldRoom, index: number): void {
  const r: Rect = { x: room.x, y: room.y, w: room.w, h: room.h };
  const horizontal = r.w >= r.h;
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();

  // 柏油底：比室内水泥更深、更冷
  ctx.fillStyle = '#1c1e20';
  ctx.fillRect(r.x, r.y, r.w, r.h);
  tileFill(ctx, texture('concrete'), r, index + 1);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = 'rgba(40,44,48,0.55)';
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.globalCompositeOperation = 'source-over';

  // 斑驳的柏油颗粒与裂缝
  const rand = rng(index * 131 + 9);
  for (let i = 0; i < 18; i += 1) {
    const x = r.x + rand() * r.w;
    const y = r.y + rand() * r.h;
    ctx.fillStyle = `rgba(8,9,10,${0.08 + rand() * 0.1})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r.w * 0.01 + rand() * r.w * 0.03, r.h * 0.01 + rand() * r.h * 0.03, rand() * 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // 车道虚线：贯穿马路中线的一条黄色虚线
  ctx.strokeStyle = 'rgba(190,166,96,0.5)';
  ctx.lineWidth = Math.max(2, Math.min(r.w, r.h) * 0.05);
  ctx.setLineDash([Math.max(8, Math.min(r.w, r.h) * 0.18), Math.max(8, Math.min(r.w, r.h) * 0.14)]);
  ctx.beginPath();
  if (horizontal) {
    ctx.moveTo(r.x, r.y + r.h / 2);
    ctx.lineTo(r.x + r.w, r.y + r.h / 2);
  } else {
    ctx.moveTo(r.x + r.w / 2, r.y);
    ctx.lineTo(r.x + r.w / 2, r.y + r.h);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // 路缘：贴边一条略亮的边
  ctx.strokeStyle = 'rgba(96,100,104,0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);

  // 逃生出口闸门
  if (room.id === 'street_exit_west' || room.id === 'street_exit_east') {
    ctx.fillStyle = 'rgba(150,70,56,0.35)';
    ctx.fillRect(r.x + r.w * 0.12, r.y + r.h * 0.2, r.w * 0.76, r.h * 0.6);
    ctx.strokeStyle = 'rgba(190,100,80,0.7)';
    ctx.lineWidth = 3;
    ctx.setLineDash([8, 5]);
    ctx.strokeRect(r.x + r.w * 0.12, r.y + r.h * 0.2, r.w * 0.76, r.h * 0.6);
    ctx.setLineDash([]);
  }
  ctx.restore();
}

/**
 * 一间房的地面：材质纹理 → 环境色正片叠底 → 污渍 → 墙脚积灰。
 * 顺序与原作 paintFloors 一致，只是矩形换成世界像素。
 */
export function paintFloor(ctx: Ctx, room: WorldRoom, index: number): void {
  const r: Rect = { x: room.x, y: room.y, w: room.w, h: room.h };

  // 马路：兰普金街的 street_* 房间是室外柏油路，不是室内地板。
  // 画成深灰柏油 + 车道虚线，一眼就能认出「这是一条街」，而不是又一间水泥屋。
  if (room.id.startsWith('street')) {
    paintStreet(ctx, room, index);
    return;
  }

  const mat: MatKind = ROOM_MATERIAL[room.id] ?? 'concrete';

  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();

  tileFill(ctx, texture(mat), r, index + 1);

  // 环境色：统一压低饱和度，同时给每个房间不同的冷暖
  // （alpha 压到 0.82：满强度的 tint 会把材质本身的明暗层次一起吃掉）
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = 0.72;
  ctx.fillStyle = ROOM_TINT[room.id] ?? 'rgba(58,54,48,.6)';
  ctx.fillRect(r.x, r.y, r.w, r.h);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  // 环境光：这些材质本身就很暗（木地板底色约 #2f2619），乘完房间色几乎读不出细节。
  // 按 ROOM_AMBIENT 补一层暖光，房间才有「有灯」和「没灯」的区别，而不是一律黑。
  const amb = ROOM_AMBIENT[room.id] ?? 0.26;
  ctx.fillStyle = `rgba(255,228,190,${0.06 + amb * 0.28})`;
  ctx.fillRect(r.x, r.y, r.w, r.h);

  // 房角的灰与污渍
  const rand = rng(index * 31 + 7);
  for (let s = 0; s < 4; s += 1) {
    roughEllipse(
      ctx,
      r.x + rand() * r.w,
      r.y + rand() * r.h,
      r.w * (0.1 + rand() * 0.16),
      r.h * (0.08 + rand() * 0.14),
      `rgba(8,7,6,${0.05 + rand() * 0.1})`,
      rand,
    );
  }

  // 房间内圈：一道暗边把地板和墙分开，房间才有「凹进去」的边界
  ctx.strokeStyle = 'rgba(0,0,0,.42)';
  ctx.lineWidth = 3;
  ctx.strokeRect(r.x + 1.5, r.y + 1.5, r.w - 3, r.h - 3);

  // 墙脚的积灰：贴着顶边与左边的一条暗带
  const g1 = ctx.createLinearGradient(0, r.y, 0, r.y + r.h * 0.16);
  g1.addColorStop(0, 'rgba(0,0,0,.4)');
  g1.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g1;
  ctx.fillRect(r.x, r.y, r.w, r.h * 0.16);

  const g2 = ctx.createLinearGradient(r.x, 0, r.x + r.w * 0.12, 0);
  g2.addColorStop(0, 'rgba(0,0,0,.36)');
  g2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g2;
  ctx.fillRect(r.x, r.y, r.w * 0.12, r.h);

  ctx.restore();
}

/** 地毯：铺在家具下面，房间一下就「有主」了。马路是室外，不铺地毯。 */
export function paintRug(ctx: Ctx, room: WorldRoom, index: number): void {
  if (room.w < 150 || room.h < 130) return;
  if (room.id.startsWith('street')) return;
  const pad = Math.min(room.w, room.h) * 0.2;
  drawProp(
    ctx,
    {
      k: 'rug',
      x: room.cx,
      y: room.cy,
      w: Math.max(80, room.w - pad * 2),
      h: Math.max(70, room.h - pad * 2),
    },
    UNIT_RECT,
    index * 61 + 13,
  );
}

/* ------------------------------ 墙体 ------------------------------ */

/**
 * 墙：暖灰实体 + 灰泥纹理 + 上沿受光、下沿落影。
 * 墙体如果和背景一样黑，俯视图里就只剩「缝」而没有「墙」。
 */
export function paintWalls(ctx: Ctx, world: World): void {
  if (world.walls.length === 0) return;

  ctx.save();
  ctx.fillStyle = '#4a4034';
  for (const wall of world.walls) ctx.fillRect(wall.x, wall.y, wall.w, wall.h);

  // 灰泥纹理只铺在墙上，且用 overlay 保留明暗关系
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.65;
  for (const wall of world.walls) {
    tileFill(ctx, texture('plaster'), wall, 21);
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;

  // 墙顶受光：中间亮、边缘暗，读成一块有厚度的实体
  ctx.fillStyle = 'rgba(232,218,188,.34)';
  for (const wall of world.walls) {
    if (wall.w >= wall.h) ctx.fillRect(wall.x, wall.y, wall.w, 2);
    else ctx.fillRect(wall.x, wall.y, 2, wall.h);
  }
  ctx.fillStyle = 'rgba(0,0,0,.6)';
  for (const wall of world.walls) {
    if (wall.w >= wall.h) ctx.fillRect(wall.x, wall.y + wall.h - 2.5, wall.w, 2.5);
    else ctx.fillRect(wall.x + wall.w - 2.5, wall.y, 2.5, wall.h);
  }
  // 房间内侧的投影：墙根一圈暗，房间才有「凹进去」的深度
  ctx.fillStyle = 'rgba(0,0,0,.28)';
  for (const wall of world.walls) {
    if (wall.w >= wall.h) ctx.fillRect(wall.x, wall.y + wall.h, wall.w, 5);
    else ctx.fillRect(wall.x + wall.w, wall.y, 5, wall.h);
  }
  ctx.restore();
}

/* ------------------------------ 家具 ------------------------------ */

/**
 * 实时模式的家具有自己的功能语义（衣柜/电话/武器架/木板），
 * 但形状该由房间功能决定：卧室里的「家具」就该是一张床。
 */
const ROOM_FURNITURE: Partial<Record<RoomId, ArtPropKind>> = {
  bedroom: 'bed',
  guestroom: 'bed',
  nursery: 'bed',
  servants_quarters: 'bed',
  infirmary: 'bed',
  kitchen: 'counter',
  bathroom: 'counter',
  guest_bath: 'counter',
  laundry: 'counter',
  study: 'desk',
  archives: 'desk',
  observatory: 'desk',
  library: 'shelf',
  pantry: 'shelf',
  storage: 'shelf',
  wine: 'shelf',
  workshop: 'shelf',
  hall: 'table',
  dining: 'table',
  corridor: 'table',
  foyer: 'table',
  balcony: 'table',
  billiard_room: 'table',
  basement: 'crate',
  attic: 'crate',
  loading_dock: 'crate',
  garage: 'bench',
  chapel: 'bench',
  stairwell: 'bench',
  greenhouse_annex: 'plant',
  conservatory: 'plant',
  garden: 'bush',
  exit: 'shelf',
  street_west: 'trash',
  street_center: 'trash',
  street_east: 'trash',
  street_exit_west: 'lamp',
  street_exit_east: 'lamp',
};

function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 100000;
}

function paintPallet(ctx: Ctx, p: Prop): void {
  const horizontal = p.w >= p.h;
  ctx.save();
  if (!p.down) {
    // 还没放下来：靠墙立着的一块备用板。画得矮、暗、半透明，
    // 一眼就能看出「这东西现在不挡路」，免得玩家以为撞到了隐形墙。
    const inset = horizontal ? 3 : 3;
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = '#3a2c1c';
    ctx.fillRect(p.x + inset, p.y + inset, p.w - inset * 2, p.h - inset * 2);
    ctx.strokeStyle = 'rgba(196,160,110,.42)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(p.x + inset, p.y + inset, p.w - inset * 2, p.h - inset * 2);
    ctx.setLineDash([]);
    ctx.restore();
    return;
  }
  // 放下来了：横在路中间的实体障碍，投影和亮边都要更实
  ctx.fillStyle = 'rgba(0,0,0,.58)';
  ctx.fillRect(p.x + 4, p.y + 5, p.w, p.h);
  const wood = ctx.createLinearGradient(p.x, p.y, p.x, p.y + p.h);
  wood.addColorStop(0, '#6d4b29');
  wood.addColorStop(0.55, '#4a3722');
  wood.addColorStop(1, '#332313');
  ctx.fillStyle = wood;
  ctx.fillRect(p.x, p.y, p.w, p.h);
  ctx.fillStyle = 'rgba(232,204,158,.22)';
  ctx.fillRect(p.x, p.y, p.w, 1.5);
  ctx.strokeStyle = 'rgba(0,0,0,.55)';
  ctx.lineWidth = 1.5;
  const boards = 3;
  for (let i = 1; i < boards; i += 1) {
    ctx.beginPath();
    if (horizontal) {
      const y = p.y + (p.h / boards) * i;
      ctx.moveTo(p.x + 1, y);
      ctx.lineTo(p.x + p.w - 1, y);
    } else {
      const x = p.x + (p.w / boards) * i;
      ctx.moveTo(x, p.y + 1);
      ctx.lineTo(x, p.y + p.h - 1);
    }
    ctx.stroke();
  }
  // 两端的铁钉：放下来的板才有，进一步和「备用板」区分
  ctx.fillStyle = 'rgba(206,192,160,.65)';
  for (const nx of [p.x + 5, p.x + p.w - 7]) ctx.fillRect(nx, p.y + 3, 2, 2);
  ctx.strokeStyle = 'rgba(232,198,142,.42)';
  ctx.lineWidth = 1;
  ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
  ctx.restore();
}

export function paintFurniture(ctx: Ctx, world: World): void {
  for (const p of world.props) {
    if (p.broken) continue;
    if (p.kind === 'executionSite') { paintExecutionSite(ctx, p); continue; }
    if (p.kind === 'pallet') {
      paintPallet(ctx, p);
      continue;
    }
    if (p.kind === 'totem') {
      paintTotem(ctx, p);
      continue;
    }
    if (p.kind === 'itemBox') {
      paintItemBox(ctx, p);
      continue;
    }
    if (p.kind === 'generator') {
      paintGenerator(ctx, p);
      continue;
    }
    let kind: ArtPropKind;
    if (p.kind === 'locker') kind = 'wardrobe';
    else if (p.kind === 'phone') kind = 'desk';
    else if (p.kind === 'weapon') kind = 'crate';
    else kind = ROOM_FURNITURE[p.room] ?? 'crate';

    // drawProp 的坐标是「房间内归一化中心」；给 1×1 的 rect 就等于直接传世界像素。
    drawProp(
      ctx,
      { k: kind, x: p.x + p.w / 2, y: p.y + p.h / 2, w: p.w, h: p.h },
      UNIT_RECT,
      seedOf(p.id),
    );
  }
}

/** 按处决方式绘制可见的场景设施。 */
function paintExecutionSite(ctx: Ctx, p: Prop): void {
  const x=p.x,y=p.y,w=p.w,h=p.h,id=p.executionMethodId??'';
  ctx.save();
  ctx.fillStyle='rgba(0,0,0,.58)';ctx.fillRect(x+4,y+5,w,h);
  ctx.fillStyle=(id.includes('fridge')||id.includes('dryer')||id.includes('tv'))?'#596066':'#4a4035';
  ctx.fillRect(x,y,w,h);ctx.strokeStyle='rgba(205,190,160,.72)';ctx.lineWidth=1.5;ctx.strokeRect(x+.75,y+.75,w-1.5,h-1.5);
  ctx.fillStyle='rgba(220,225,220,.18)';ctx.fillRect(x+3,y+3,w-6,3);
  if(id.includes('fridge')){
    ctx.strokeStyle='#20262b';ctx.beginPath();ctx.moveTo(x+4,y+h*.58);ctx.lineTo(x+w-4,y+h*.58);ctx.stroke();
    ctx.fillStyle='#c7c5b7';ctx.fillRect(x+w-7,y+9,2,10);
  } else if(id.includes('microwave')||id.includes('bedroom_tv')){
    ctx.fillStyle='#15191c';ctx.fillRect(x+6,y+7,w-12,h-14);ctx.fillStyle=id.includes('tv')?'#24343a':'#4a3426';ctx.fillRect(x+9,y+10,w-18,h-20);
    ctx.strokeStyle='rgba(220,210,185,.45)';ctx.strokeRect(x+9,y+10,w-18,h-20);
  } else if(id.includes('fryer')){
    ctx.fillStyle='#202326';ctx.fillRect(x+5,y+6,w-10,h-12);ctx.strokeStyle='#c3b9a1';ctx.lineWidth=2;
    for(const bx of [x+14,x+w-14]){ctx.beginPath();ctx.arc(bx,y+14,5,0,Math.PI*2);ctx.stroke();}
    ctx.fillStyle='#9d6d36';ctx.fillRect(x+8,y+h-12,w-16,5);
  } else if(id.includes('grinder')||id.includes('vice')||id.includes('tools')||id.includes('sander')||id.includes('nailgun')){
    ctx.fillStyle='#26292a';ctx.fillRect(x+5,y+8,w-10,h-14);ctx.fillStyle='#9a8b70';ctx.fillRect(x+9,y+12,w-18,4);
    ctx.fillStyle='#a7a99f';ctx.fillRect(x+w*.42,y+15,4,h*.35);ctx.fillRect(x+w*.28,y+h-10,w*.44,3);
  } else if(id.includes('tub')||id.includes('mirror')){
    ctx.fillStyle='#aeb4b1';ctx.fillRect(x+5,y+7,w-10,h-14);ctx.fillStyle='#283238';ctx.fillRect(x+9,y+11,w-18,h-22);
    if(id.includes('mirror')){ctx.strokeStyle='#d5d8d5';ctx.beginPath();ctx.moveTo(x+12,y+12);ctx.lineTo(x+24,y+20);ctx.lineTo(x+18,y+29);ctx.lineTo(x+37,y+14);ctx.stroke();}
  } else if(id.includes('mower')||id.includes('garage_crush')){
    ctx.fillStyle='#343a36';ctx.fillRect(x+7,y+10,w-14,h-17);ctx.fillStyle='#16191a';ctx.beginPath();ctx.arc(x+12,y+h-7,5,0,Math.PI*2);ctx.arc(x+w-12,y+h-7,5,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#8e3029';ctx.fillRect(x+16,y+14,w-32,8);
  } else if(id.includes('hook')){
    ctx.fillStyle='#242323';ctx.fillRect(x+8,y+5,w-16,5);ctx.strokeStyle='#b8b0a0';ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(x+w/2,y+8);ctx.lineTo(x+w/2,y+h*.65);ctx.lineTo(x+w/2+7,y+h*.65);ctx.stroke();
  } else if(id.includes('glass')){
    ctx.fillStyle='#24333a';ctx.fillRect(x+7,y+6,w-14,h-12);ctx.strokeStyle='#d2d8d7';ctx.beginPath();ctx.moveTo(x+10,y+9);ctx.lineTo(x+26,y+21);ctx.lineTo(x+17,y+31);ctx.lineTo(x+37,y+10);ctx.stroke();
  } else {
    ctx.fillStyle='#25292a';ctx.fillRect(x+7,y+8,w-14,h-16);
  }
  ctx.restore();
}

/** 图腾：优先用旧版素材图，加载失败才退回程序化石碑。 */
function paintTotem(ctx: Ctx, p: Prop): void {
  const cx = p.x + p.w / 2;
  const cy = p.y + p.h / 2;
  // 幽光底
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 30);
  glow.addColorStop(0, 'rgba(210,140,70,.5)');
  glow.addColorStop(1, 'rgba(210,140,70,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, 30, 0, Math.PI * 2);
  ctx.fill();
  if (smallIcon(ctx, cx, cy, 40, uiIcon('totem'))) return;
  // 回退：带刻痕的石碑
  ctx.save();
  ctx.fillStyle = '#2e241a';
  ctx.fillRect(cx - 9, cy - 13, 18, 26);
  ctx.strokeStyle = '#5a4630';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(cx - 9, cy - 13, 18, 26);
  ctx.strokeStyle = 'rgba(210,150,80,.7)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(cx - 4, cy - 8);
  ctx.lineTo(cx + 2, cy - 4);
  ctx.moveTo(cx - 3, cy + 2);
  ctx.lineTo(cx + 3, cy + 6);
  ctx.stroke();
  ctx.restore();
}

/** 道具箱：优先用旧版素材图，加载失败才退回程序化木箱。 */
function paintItemBox(ctx: Ctx, p: Prop): void {
  const cx = p.x + p.w / 2;
  const cy = p.y + p.h / 2;
  if (smallIcon(ctx, cx, cy, 40, uiIcon('itemBox'))) return;
  ctx.save();
  ctx.fillStyle = '#3c2f1e';
  ctx.fillRect(cx - 13, cy - 13, 26, 26);
  ctx.strokeStyle = '#6b5330';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(cx - 13, cy - 13, 26, 26);
  ctx.strokeStyle = '#5a4428';
  ctx.beginPath();
  ctx.moveTo(cx - 13, cy);
  ctx.lineTo(cx + 13, cy);
  ctx.stroke();
  ctx.fillStyle = '#8a6d3a';
  ctx.fillRect(cx - 2, cy - 3, 4, 6);
  ctx.restore();
}

/** 发电机：优先用旧版素材图，加载失败才退回程序化机体。 */
function paintGenerator(ctx: Ctx, p: Prop): void {
  const cx = p.x + p.w / 2;
  const cy = p.y + p.h / 2;
  if (smallIcon(ctx, cx, cy, 44, uiIcon('generator'))) return;
  ctx.save();
  ctx.fillStyle = '#3a3d40';
  ctx.fillRect(cx - 15, cy - 15, 30, 30);
  ctx.strokeStyle = '#55595c';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(cx - 15, cy - 15, 30, 30);
  ctx.fillStyle = '#7a3230';
  ctx.fillRect(cx - 8, cy + 4, 16, 4);
  ctx.fillRect(cx - 8, cy + 9, 16, 2);
  ctx.fillStyle = '#2a2c2e';
  ctx.fillRect(cx - 3, cy - 19, 6, 5);
  ctx.restore();
}

/* ------------------------------ 门与配电箱 ------------------------------ */

/**
 * 门。
 *
 * 门洞本身是墙上的缺口，一眼看过去和「墙断了」没区别，所以必须先画一圈门框，
 * 再把门扇按开合角度摆进去。门扇是一块有厚度的木板，开的时候绕门轴转 90°，
 * 关着的时候正好把缺口堵死——玩家不需要看状态文字也知道这扇门现在过不过得去。
 */
export function paintDoors(ctx: Ctx, world: World): void {
  for (const door of world.doors) {
    // 道路路段之间的连接是开放路面，不绘制木门或门框。
    if (door.a.startsWith('street') && door.b.startsWith('street')) continue;
    const horizontal = door.side === 'n' || door.side === 's';
    const cx = door.x + door.w / 2;
    const cy = door.y + door.h / 2;
    const span = horizontal ? door.w : door.h;
    const thick = horizontal ? door.h : door.w;

    ctx.save();

    // 门槛：一道比地面更暗的凹槽，门洞才有「厚度」
    ctx.fillStyle = 'rgba(0,0,0,.34)';
    ctx.fillRect(door.x, door.y, door.w, door.h);

    // 门框：两端各一块，颜色比墙浅，读成「木框嵌在墙里」
    const jamb = 7;
    ctx.fillStyle = '#7a5f3f';
    if (horizontal) {
      ctx.fillRect(door.x - jamb, door.y - 2, jamb, door.h + 4);
      ctx.fillRect(door.x + door.w, door.y - 2, jamb, door.h + 4);
      ctx.fillStyle = 'rgba(226,206,168,.22)';
      ctx.fillRect(door.x - jamb, door.y - 2, jamb, 2);
      ctx.fillRect(door.x + door.w, door.y - 2, jamb, 2);
    } else {
      ctx.fillRect(door.x - 2, door.y - jamb, door.w + 4, jamb);
      ctx.fillRect(door.x - 2, door.y + door.h, door.w + 4, jamb);
      ctx.fillStyle = 'rgba(226,206,168,.22)';
      ctx.fillRect(door.x - 2, door.y - jamb, 2, jamb);
      ctx.fillRect(door.x - 2, door.y + door.h, 2, jamb);
    }

    if (door.state === 'broken') {
      // 碎木：几块躺在地上的板条
      ctx.fillStyle = 'rgba(74,55,34,.85)';
      for (let i = 0; i < 4; i += 1) {
        const t = i / 3;
        const len = span * (0.18 + rng(i * 7 + 3)() * 0.2);
        const ang = (rng(i * 3 + 1)() - 0.5) * 1.1;
        ctx.save();
        ctx.translate(cx + (t - 0.5) * span * 0.7, cy);
        ctx.rotate(ang);
        ctx.fillRect(-len / 2, -3, len, 6);
        ctx.restore();
      }
      ctx.restore();
      continue;
    }

    // 门扇
    const openAngle = (1 - door.closed) * (Math.PI / 2);
    const pivotX = horizontal ? (door.flip ? door.x + door.w : door.x) : cx;
    const pivotY = horizontal ? cy : door.flip ? door.y + door.h : door.y;
    const base = horizontal ? (door.flip ? Math.PI : 0) : door.flip ? -Math.PI / 2 : Math.PI / 2;
    const dir = horizontal ? -1 : 1;

    // 开门时扫过的地面阴影，让摆动看得出来
    if (door.closed < 0.98) {
      ctx.save();
      ctx.translate(pivotX, pivotY);
      ctx.rotate(base);
      ctx.fillStyle = 'rgba(0,0,0,.22)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, span, 0, -openAngle * dir, dir < 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(pivotX, pivotY);
    ctx.rotate(base + dir * openAngle);
    const leaf = span * 0.94;
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(3, -thick * 0.5 + 3, leaf, thick * 0.9);
    const wood = ctx.createLinearGradient(0, -thick * 0.5, 0, thick * 0.45);
    if (door.state === 'locked') {
      wood.addColorStop(0, '#6a5236');
      wood.addColorStop(1, '#3c2d1c');
    } else {
      wood.addColorStop(0, '#8a6539');
      wood.addColorStop(0.55, '#6d4d2a');
      wood.addColorStop(1, '#4a3420');
    }
    ctx.fillStyle = wood;
    ctx.fillRect(0, -thick * 0.5, leaf, thick * 0.9);
    // 上沿一条亮边：门板有厚度，不是地上画的一条线
    ctx.fillStyle = 'rgba(238,214,170,.32)';
    ctx.fillRect(0, -thick * 0.5, leaf, 1.6);
    ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(0, thick * 0.5 - 1.8, leaf, 1.8);
    // 木纹 + 把手
    ctx.strokeStyle = 'rgba(0,0,0,.35)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 3; i += 1) {
      ctx.beginPath();
      ctx.moveTo((leaf / 3) * i, -thick * 0.38);
      ctx.lineTo((leaf / 3) * i, thick * 0.38);
      ctx.stroke();
    }
    ctx.fillStyle = door.state === 'locked' ? '#d8c8a2' : '#e2c78c';
    ctx.beginPath();
    ctx.arc(leaf * 0.82, 0, 2.8, 0, Math.PI * 2);
    ctx.fill();

    if (door.state === 'locked') {
      // 电子锁面板：一块深色金属 + 一颗红灯
      ctx.fillStyle = '#22252a';
      ctx.fillRect(leaf * 0.5, -thick * 0.55, 13, 9);
      const led = 0.65 + 0.35 * Math.sin(performance.now() / 220);
      ctx.fillStyle = `rgba(226,64,54,${led})`;
      ctx.fillRect(leaf * 0.5 + 8, -thick * 0.55 + 3, 3, 3);
    }
    ctx.restore();

    // 破损：门上有裂纹（被打过但还没碎）
    if (door.hp < door.maxHp) {
      ctx.strokeStyle = 'rgba(0,0,0,.5)';
      ctx.lineWidth = 1.4;
      ctx.save();
      ctx.translate(pivotX, pivotY);
      ctx.rotate(base + dir * openAngle);
      ctx.beginPath();
      ctx.moveTo(leaf * 0.2, -thick * 0.4);
      ctx.lineTo(leaf * 0.34, 0);
      ctx.lineTo(leaf * 0.26, thick * 0.4);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }
}

/** 配电箱：能砸的东西必须在视觉上像「机器」，否则玩家不会想到去砸它。 */
export function paintBreakers(ctx: Ctx, world: World): void {
  for (const circuit of world.circuits) {
    const b = circuit.breaker;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.5)';
    ctx.fillRect(b.x + 3, b.y + 4, b.w, b.h);
    ctx.fillStyle = circuit.broken ? '#2a2620' : '#4a4a44';
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.strokeStyle = 'rgba(0,0,0,.6)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);

    if (circuit.broken) {
      // 砸烂了：烧黑的面板 + 几道裂口
      ctx.fillStyle = 'rgba(10,8,7,.7)';
      ctx.fillRect(b.x + 3, b.y + 3, b.w - 6, b.h - 6);
      ctx.strokeStyle = 'rgba(150,140,120,.28)';
      ctx.beginPath();
      ctx.moveTo(b.x + 4, b.y + 8);
      ctx.lineTo(b.x + b.w - 6, b.y + b.h - 10);
      ctx.stroke();
    } else {
      // 指示灯：绿色 = 供电正常
      const pulse = 0.6 + 0.4 * Math.sin(performance.now() / 320);
      ctx.fillStyle = `rgba(120,200,132,${0.5 + pulse * 0.4})`;
      ctx.beginPath();
      ctx.arc(b.x + b.w / 2, b.y + 9, 3, 0, Math.PI * 2);
      ctx.fill();
      // 闸刀
      ctx.fillStyle = '#191b18';
      ctx.fillRect(b.x + 6, b.y + 18, b.w - 12, b.h - 26);
      ctx.fillStyle = '#8d856f';
      ctx.fillRect(b.x + b.w / 2 - 3, b.y + 20, 6, b.h * 0.42);
    }
    ctx.restore();
  }
}

/* ------------------------------ 灯光 ------------------------------ */

/**
 * 房间灯与窗。
 *
 * 原作里每间房有灯泡（BULBS）和窗户（WINDOWS），这是「屋里」与「野外」的分别。
 * 实时模式下把它们按世界坐标摆进去，玩家隔着门就能看见远处房间透出的一团光——
 * 这正是黑暗中唯一的方向感来源。
 */
export function paintRoomLight(
  ctx: Ctx,
  room: WorldRoom,
  pulse: number,
  composite: GlobalCompositeOperation = 'source-over',
  boost = 1,
): void {
  const bulbs = BULBS[room.id];

  if (bulbs) {
    ctx.save();
    ctx.globalCompositeOperation = composite;
    for (const bulb of bulbs) {
      const x = room.x + bulb.x * room.w;
      const y = room.y + bulb.y * room.h;
      const radius = Math.max(90, Math.min(room.w, room.h) * bulb.r);
      const flick = 1 - bulb.flicker * (0.5 + 0.5 * Math.sin(pulse * 7 + bulb.x * 21));
      const a = bulb.power * 0.2 * flick * boost;
      const [r, g, b] = bulb.color;
      const grad = ctx.createRadialGradient(x, y, 4, x, y, radius);
      grad.addColorStop(0, `rgba(${r},${g},${b},${a})`);
      grad.addColorStop(0.5, `rgba(${r},${g},${b},${a * 0.42})`);
      grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();

      // 灯本身：小、柔，别做成画面里最亮的东西
      const dot = ctx.createRadialGradient(x, y, 0, x, y, 9);
      dot.addColorStop(0, `rgba(${r},${g},${b},${0.34 * flick})`);
      dot.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = dot;
      ctx.beginPath();
      ctx.arc(x, y, bulb.fixture === 'tube' ? 5 : 9, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 窗：贴在墙内侧的一道光，给房间一个「外面」的方向
  const wins = WINDOWS[room.id];
  if (!wins) return;
  for (const win of wins) {
    ctx.save();
    let x = room.x;
    let y = room.y;
    let w = 0;
    let h = 0;
    const len = (win.side === 'top' || win.side === 'bottom' ? room.w : room.h) * win.w;
    if (win.side === 'top') {
      x = room.x + win.p * room.w - len / 2;
      y = room.y + 2;
      w = len;
      h = 26;
    } else if (win.side === 'bottom') {
      x = room.x + win.p * room.w - len / 2;
      y = room.y + room.h - 28;
      w = len;
      h = 26;
    } else if (win.side === 'left') {
      x = room.x + 2;
      y = room.y + win.p * room.h - len / 2;
      w = 26;
      h = len;
    } else {
      x = room.x + room.w - 28;
      y = room.y + win.p * room.h - len / 2;
      w = 26;
      h = len;
    }
    const grad =
      win.side === 'top'
        ? ctx.createLinearGradient(x, y, x, y + h)
        : win.side === 'bottom'
          ? ctx.createLinearGradient(x, y + h, x, y)
          : win.side === 'left'
            ? ctx.createLinearGradient(x, y, x + w, y)
            : ctx.createLinearGradient(x + w, y, x, y);
    grad.addColorStop(0, 'rgba(126,158,186,.16)');
    grad.addColorStop(1, 'rgba(126,158,186,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }
}

/* ------------------------------ 人物 ------------------------------ */

export interface PortraitOpts {
  /** 半径 */
  r: number;
  /** 朝向（弧度） */
  angle: number;
  /** 边框色 */
  ring: string;
  /** 受伤时压一层血色 */
  hurt?: boolean;
  /** 倒地：整体压平并倾斜 */
  downed?: boolean;
  /** 灰色化（已死） */
  dead?: boolean;
}

/**
 * 圆形立绘。
 *
 * 旧版就是把幸存者肖像当头像放在房间里，实时模式沿用这个表达：
 * 立绘给「这个人是谁」，圆环与朝向箭头给「他在干什么、面朝哪」。
 */
export function drawPortrait(ctx: Ctx, x: number, y: number, src: string, opts: PortraitOpts): void {
  const { r, angle, ring, hurt, downed, dead } = opts;
  const el = image(src);
  // 旧版地图人物使用清晰的圆形头像标记；实时版也统一回归圆形，
  // 不再把头像缩进又窄又高的小牌子里。
  const size = Math.max(52, r * 2.35);

  ctx.save();
  ctx.translate(x, y);
  if (downed) {
    ctx.rotate(angle);
    ctx.scale(1, 0.42);
    ctx.rotate(-angle);
  }

  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#17191a';
  ctx.fillRect(-size / 2, -size / 2, size, size);
  if (el && el.naturalWidth > 0 && el.naturalHeight > 0) {
    const scale = Math.max(size / el.naturalWidth, size / el.naturalHeight);
    const dw = el.naturalWidth * scale;
    const dh = el.naturalHeight * scale;
    ctx.drawImage(el, -dw / 2, -dh / 2, dw, dh);
  }
  if (hurt) {
    ctx.fillStyle = 'rgba(126,38,30,.28)';
    ctx.fillRect(-size / 2, -size / 2, size, size);
  }
  if (dead) {
    ctx.fillStyle = 'rgba(8,10,9,.62)';
    ctx.fillRect(-size / 2, -size / 2, size, size);
  }
  ctx.restore();

  ctx.strokeStyle = ring;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  if (downed || dead) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = ring;
  ctx.beginPath();
  ctx.moveTo(size / 2 + 8, 0);
  ctx.lineTo(size / 2 + 1, -4);
  ctx.lineTo(size / 2 + 1, 4);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** 已用掉的地图贴图缓存（卡牌/图标之类的小图直接用）。 */
export function smallIcon(ctx: Ctx, x: number, y: number, size: number, src: string): boolean {
  const el = image(src);
  if (!el) return false;
  const scale = Math.min(size / el.naturalWidth, size / el.naturalHeight);
  const dw = el.naturalWidth * scale;
  const dh = el.naturalHeight * scale;
  ctx.drawImage(el, x - dw / 2, y - dh / 2, dw, dh);
  return true;
}

export { texture, tileFill };
