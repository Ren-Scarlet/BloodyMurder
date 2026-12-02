import type { RoomId } from './types';

/**
 * 新地图只需要在这里添加固定地标骨架，再在 maps.ts 注册地图主题与房间描述。
 * 固定地标占据真实网格，其他房间继续由同一套布局算法生成。
 */
export type LayoutStyle = 'tall' | 'resort' | 'branching' | 'compact' | 'street';
export type LayoutGround = keyof typeof LAYOUT_TEMPLATES;

export interface LayoutRegion {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LayoutTemplate {
  style: LayoutStyle;
  dimensions: [number, number];
  footprint: LayoutRegion[];
  /** 固定地标房间：不参与 BSP 切分，保留精确位置与相邻关系。 */
  fixedRooms?: Array<{ room: RoomId; region: LayoutRegion }>;
  roomOrder: RoomId[];
  preferredLinks: Array<[RoomId, RoomId]>;
  extraDoorCount: number;
}

export const LAYOUT_TEMPLATES = {
  midwich: {
    style: 'tall', dimensions: [13, 18], extraDoorCount: 2,
    footprint: [
      { left: 0, top: 0, width: 5, height: 18 },
      { left: 8, top: 0, width: 5, height: 18 },
    ],
    fixedRooms: [
      { room: 'corridor', region: { left: 5, top: 0, width: 3, height: 6 } },
      { room: 'stairwell', region: { left: 5, top: 6, width: 3, height: 6 } },
      { room: 'chapel', region: { left: 5, top: 12, width: 3, height: 6 } },
    ],
    roomOrder: ['attic','chapel','library','study','nursery','bedroom','guestroom','bathroom','foyer','hall','corridor','conservatory','dining','kitchen','workshop','storage','laundry','basement','wine','balcony','exit','garage','stairwell'],
    preferredLinks: [['corridor','stairwell'],['stairwell','chapel'],['hall','corridor'],['corridor','nursery'],['corridor','study'],['study','library'],['corridor','chapel'],['hall','foyer'],['dining','kitchen'],['dining','hall'],['stairwell','basement'],['basement','workshop'],['workshop','storage'],['laundry','storage']],
  },
  ormond: {
    style: 'resort', dimensions: [22, 14], extraDoorCount: 5,
    footprint: [
      { left: 0, top: 3, width: 22, height: 11 },
    ],
    fixedRooms: [
      { room: 'conservatory', region: { left: 0, top: 0, width: 7, height: 3 } },
      { room: 'balcony', region: { left: 7, top: 0, width: 8, height: 3 } },
      { room: 'garage', region: { left: 15, top: 0, width: 7, height: 3 } },
    ],
    roomOrder: ['attic','guestroom','bedroom','nursery','bathroom','balcony','conservatory','library','chapel','foyer','hall','dining','kitchen','corridor','workshop','storage','laundry','basement','wine','exit','stairwell','garage','study'],
    preferredLinks: [['conservatory','balcony'],['balcony','garage'],['hall','foyer'],['hall','dining'],['dining','kitchen'],['hall','corridor'],['corridor','bedroom'],['corridor','guestroom'],['bedroom','bathroom'],['hall','library'],['library','chapel'],['basement','workshop'],['workshop','storage'],['laundry','basement']],
  },
  badham: {
    style: 'branching', dimensions: [17, 15], extraDoorCount: 3,
    footprint: [
      { left: 0, top: 0, width: 17, height: 10 },
      { left: 0, top: 10, width: 2, height: 5 },
      { left: 15, top: 10, width: 2, height: 5 },
    ],
    fixedRooms: [
      { room: 'stairwell', region: { left: 2, top: 10, width: 4, height: 5 } },
      { room: 'basement', region: { left: 6, top: 10, width: 5, height: 5 } },
      { room: 'wine', region: { left: 11, top: 10, width: 4, height: 5 } },
    ],
    roomOrder: ['attic','nursery','guestroom','bedroom','bathroom','library','foyer','hall','corridor','dining','kitchen','conservatory','exit','workshop','storage','laundry','stairwell','basement','wine','study','chapel','balcony','garage'],
    preferredLinks: [['stairwell','basement'],['basement','wine'],['hall','foyer'],['hall','corridor'],['corridor','nursery'],['corridor','guestroom'],['corridor','bedroom'],['nursery','storage'],['dining','kitchen'],['kitchen','hall'],['basement','wine'],['laundry','storage'],['library','nursery']],
  },
  asylum: {
    style: 'compact', dimensions: [14, 13], extraDoorCount: 3,
    footprint: [
      { left: 0, top: 0, width: 14, height: 5 },
      { left: 0, top: 8, width: 14, height: 5 },
    ],
    fixedRooms: [
      { room: 'corridor', region: { left: 0, top: 5, width: 4, height: 3 } },
      { room: 'study', region: { left: 4, top: 5, width: 6, height: 3 } },
      { room: 'guestroom', region: { left: 10, top: 5, width: 4, height: 3 } },
    ],
    roomOrder: ['attic','nursery','bedroom','guestroom','bathroom','study','library','foyer','hall','corridor','chapel','dining','kitchen','conservatory','exit','storage','laundry','workshop','stairwell','basement','wine','balcony','garage'],
    preferredLinks: [['corridor','study'],['study','guestroom'],['hall','foyer'],['hall','corridor'],['corridor','bedroom'],['corridor','nursery'],['corridor','guestroom'],['corridor','study'],['study','library'],['library','wine'],['stairwell','basement'],['basement','workshop'],['laundry','storage'],['kitchen','dining'],['chapel','foyer']],
  },
  lampkin: {
    style: 'street', dimensions: [24, 18], extraDoorCount: 5,
    // 小镇骨架：中央东西向主马路，两侧分成八栋独立住宅/附属建筑，
    // 房屋之间留出院落与侧巷，不再把整条街做成上下两大片连续楼板。
    footprint: [
      { left: 0, top: 0, width: 5, height: 8 },
      { left: 6, top: 0, width: 5, height: 8 },
      { left: 12, top: 0, width: 5, height: 8 },
      { left: 18, top: 0, width: 6, height: 8 },
      { left: 0, top: 10, width: 5, height: 8 },
      { left: 6, top: 10, width: 5, height: 8 },
      { left: 12, top: 10, width: 5, height: 8 },
      { left: 18, top: 10, width: 6, height: 8 },
    ],
    fixedRooms: [
      { room: 'street_exit_west', region: { left: 0, top: 8, width: 3, height: 2 } },
      { room: 'street_west', region: { left: 3, top: 8, width: 5, height: 2 } },
      { room: 'street_center', region: { left: 8, top: 8, width: 8, height: 2 } },
      { room: 'street_east', region: { left: 16, top: 8, width: 5, height: 2 } },
      { room: 'street_exit_east', region: { left: 21, top: 8, width: 3, height: 2 } },
    ],
    roomOrder: ['attic','nursery','bedroom','guestroom','bathroom','balcony','foyer','hall','corridor','study','library','dining','kitchen','conservatory','exit','workshop','storage','laundry','stairwell','basement','wine','chapel','garage','street_exit_west','street_west','street_center','street_east','street_exit_east'],
    preferredLinks: [['street_exit_west','street_west'],['street_west','street_center'],['street_center','street_east'],['street_east','street_exit_east'],['hall','foyer'],['hall','corridor'],['corridor','bedroom'],['corridor','nursery'],['corridor','guestroom'],['bedroom','bathroom'],['kitchen','dining'],['dining','hall'],['stairwell','basement'],['basement','workshop'],['workshop','storage'],['laundry','basement'],['conservatory','balcony']],
  },
} satisfies Record<string, LayoutTemplate>;
