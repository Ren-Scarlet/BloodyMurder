import type { RoomId } from '../types';

export type ExecutionMethodId =
  | 'fridge'
  | 'microwave'
  | 'garage_crush'
  | 'workshop_tools'
  | 'bathroom_tub'
  | 'laundry_dryer'
  | 'kitchen_fryer' | 'kitchen_grinder' | 'garage_sander' | 'garage_nailgun'
  | 'laundry_iron' | 'bathroom_mirror' | 'yard_mower' | 'basement_hook'
  | 'hall_glass' | 'workshop_vice' | 'bedroom_tv';

export interface ExecutionMethod {
  id: ExecutionMethodId;
  name: string;
  room: RoomId;
  description: string;
}

/** 地点处决的场地与方法。文本不在这里，统一放在 data/execution-texts.csv。 */
export const EXECUTION_METHODS: ExecutionMethod[] = [
  {
    id: 'fridge',
    name: '冰柜封存',
    room: 'kitchen',
    description: '将倒地目标搬到厨房，利用冰柜完成处决。',
  },
  {
    id: 'microwave',
    name: '微波灼刑',
    room: 'kitchen',
    description: '将倒地目标搬到厨房，在微波炉旁完成处决。',
  },
  {
    id: 'garage_crush',
    name: '车库碾压',
    room: 'garage',
    description: '将倒地目标搬到车库，利用尚有余温的汽车完成处决。',
  },
  {
    id: 'workshop_tools',
    name: '工具间终结',
    room: 'workshop',
    description: '将倒地目标搬到工具间，利用散落的重型工具完成处决。',
  },
  {
    id: 'bathroom_tub',
    name: '浴缸溺杀',
    room: 'bathroom',
    description: '将倒地目标搬到浴室，在浴缸与帘幕后完成处决。',
  },
  {
    id: 'laundry_dryer',
    name: '烘干机封喉',
    room: 'laundry',
    description: '将倒地目标搬到洗衣房，利用大型烘干设备完成处决。',
  },
  {
    id: 'kitchen_fryer', name: '沸腾油锅', room: 'kitchen',
    description: '将倒地目标带到厨房，利用商用深油炸锅完成地点处决。',
  },
  {
    id: 'kitchen_grinder', name: '水槽碎骨机', room: 'kitchen',
    description: '将倒地目标带到厨房，利用水槽厨余粉碎机完成地点处决。',
  },
  {
    id: 'garage_sander', name: '电动砂带机', room: 'garage',
    description: '将倒地目标带到车库，利用高速砂带机完成地点处决。',
  },
  {
    id: 'garage_nailgun', name: '气动射钉枪', room: 'garage',
    description: '将倒地目标带到车库，利用气动射钉枪完成地点处决。',
  },
  {
    id: 'laundry_iron', name: '蒸汽熨斗', room: 'laundry',
    description: '将倒地目标带到洗衣房，利用工业蒸汽熨斗完成地点处决。',
  },
  {
    id: 'bathroom_mirror', name: '碎镜刺喉', room: 'bathroom',
    description: '将倒地目标带到浴室，利用破碎的化妆镜完成地点处决。',
  },
  {
    id: 'yard_mower', name: '手推割草机', room: 'conservatory',
    description: '将倒地目标带到温室庭院，利用手推割草机完成地点处决。',
  },
  {
    id: 'basement_hook', name: '生锈肉钩', room: 'basement',
    description: '将倒地目标带到地下室，利用悬垂的生锈肉钩完成地点处决。',
  },
  {
    id: 'hall_glass', name: '碎玻璃断颈', room: 'hall',
    description: '将倒地目标带到大厅，利用落地窗与残留玻璃完成地点处决。',
  },
  {
    id: 'workshop_vice', name: '重型台钳', room: 'workshop',
    description: '将倒地目标带到工具间，利用重型铸铁台钳完成地点处决。',
  },
  {
    id: 'bedroom_tv', name: '显像管爆电', room: 'bedroom',
    description: '将倒地目标带到卧室，利用老式显像管电视完成地点处决。',
  },
];

export function executionMethodsAtRoom(room: RoomId): ExecutionMethod[] {
  return EXECUTION_METHODS.filter((method) => method.room === room);
}

export function getExecutionMethod(id: ExecutionMethodId): ExecutionMethod | undefined {
  return EXECUTION_METHODS.find((method) => method.id === id);
}
