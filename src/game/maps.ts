import { ROOM_MAP, ROOMS } from './rooms';
import type { LayoutGround, LayoutStyle } from './layoutTemplates';
import { random } from './random';
import type { RoomId } from './types';

export type HuntingGroundId = LayoutGround;

export interface HuntingGround {
  id: HuntingGroundId;
  name: string;
  file: string;
  layoutStyle: LayoutStyle;
  /** 地图固定的双逃生点；未配置的地图沿用自动选取的最远房间对。 */
  escapeRooms?: [RoomId, RoomId];
  description: string;
  ruleName: string;
  ruleDescription: string;
  rooms: Partial<Record<RoomId, { name: string; desc: string }>>;
}

const BASE_ROOMS = new Map(ROOMS.map((room) => [room.id, { name: room.name, desc: room.desc }]));

export const HUNTING_GROUNDS: HuntingGround[] = [
  {
    id: 'midwich',
    name: '米德维奇小学',
    file: '320px-IconMap_QuiLevel01.webp',
    layoutStyle: 'tall',
    description: '教学楼分成左右两翼，由一条贯穿南北的中央走廊与楼梯井串联；南端礼堂是最容易记住的地标。',
    ruleName: '课间铃声',
    ruleDescription: '每三回合教学区响起课间铃声，附近幸存者警觉上升，并留下声音线索。',
    rooms: {
      attic: { name: '屋顶储藏间', desc: '屋顶斜梁下堆着旧课桌，脚步声会沿木板传到楼下。' },
      nursery: { name: '幼儿教室', desc: '小桌椅整齐得反常，柜子与课桌之间藏着狭窄的阴影。' },
      bedroom: { name: '教职员休息室', desc: '折叠床与私人储物柜挤在一起，像有人匆忙离开。' },
      bathroom: { name: '学生洗手间', desc: '水龙头滴答作响，隔间门后有不自然的呼吸声。' },
      study: { name: '教师办公室', desc: '点名册、学生档案与一部内部电话散落在桌上。' },
      dining: { name: '教职员食堂', desc: '餐盘还没收走，广播喇叭悬在天花板下。' },
      storage: { name: '体育器材室', desc: '球网、垫子和铁制器材挡住视线。' },
      hall: { name: '中央大厅', desc: '学校的交通枢纽，铃声和脚步会在这里层层回荡。' },
      corridor: { name: '中央教学走廊', desc: '这条走廊贯穿学校南北，两侧教室的门牌与储物柜形成清晰的路线记忆。' },
      conservatory: { name: '科学实验室', desc: '玻璃器皿碎了一地，化学药剂气味刺鼻。' },
      kitchen: { name: '配膳厨房', desc: '餐车、刀具和清洗池都还留着使用痕迹。' },
      basement: { name: '地下锅炉房', desc: '旧锅炉持续低鸣，热管道让这里闷得喘不过气。' },
      laundry: { name: '清洁间', desc: '拖把池和清洁车挤在狭小空间里。' },
      garage: { name: '校车库房', desc: '校车与维修器材停放在建筑侧翼，车钥匙仍插在控制台上。' },
      exit: { name: '学校侧门出口', desc: '通往校外的安全出口，门禁与警报装置仍在工作。' },
      foyer: { name: '学校入口', desc: '访客登记台旁堆着未拆封的教学用品。' },
      library: { name: '学校图书馆', desc: '高书架形成狭窄通道，翻页声在空房间里格外清晰。' },
      wine: { name: '档案室', desc: '纸箱里塞满旧档案，最里面的柜子没有上锁。' },
      guestroom: { name: '辅导室', desc: '两张椅子面对面摆着，墙上挂着褪色的心理辅导海报。' },
      workshop: { name: '维修间', desc: '钳子、螺丝和电线散落在工作台上。' },
      stairwell: { name: '中央楼梯井', desc: '位于教学楼中轴的水泥楼梯井连接上下楼层，脚步声会沿着井道放大。' },
      chapel: { name: '南翼礼堂', desc: '学校南端的礼堂保留着舞台、半垂帷幕与成排座椅，是中央走廊的尽头地标。' },
      balcony: { name: '二层连廊', desc: '栏杆外能俯瞰一楼大厅，也容易暴露行踪。' },
    },
  },
  {
    id: 'ormond',
    name: '奥蒙德山度假村',
    file: '320px-IconMap_Wal_Level01.webp',
    layoutStyle: 'resort',
    description: '山庄主体位于雪坡下方，北侧固定排列观景玻璃廊、雪坡平台与缆车站，像一条面向冰湖的山地前沿。',
    ruleName: '暴风雪',
    ruleDescription: '雪地让整张地图上的脚印保留更久，追踪逃跑路线比其他场地更容易。',
    rooms: {
      attic: { name: '阁楼客房', desc: '斜顶下堆着滑雪装备，积雪从屋檐缝隙渗进来。' },
      nursery: { name: '儿童游戏室', desc: '玩具散落在地毯上，窗外是被雪覆盖的树林。' },
      bedroom: { name: '度假卧室', desc: '厚重的羽绒被没有整理，暖气仍在工作。' },
      bathroom: { name: '温泉浴室', desc: '浴缸里残留温热的水汽，玻璃上凝着雾。' },
      study: { name: '前台办公室', desc: '登记簿和对讲机留在桌面，外线电话时断时续。' },
      dining: { name: '山庄餐厅', desc: '壁炉余烬尚未熄灭，餐桌旁堆着雪地靴。' },
      storage: { name: '滑雪器材库', desc: '雪板和登山绳挂满墙壁，入口被半融的雪水浸湿。' },
      hall: { name: '木屋大厅', desc: '壁炉、沙发和通往各翼的走廊构成山庄中心。' },
      corridor: { name: '客房走廊', desc: '木地板铺着厚地毯，窗外风雪撞击玻璃。' },
      conservatory: { name: '冰湖观景玻璃廊', desc: '整面落地玻璃映出结冰的湖面，冻伤的植物与玻璃裂纹形成山庄北侧的标志。' },
      kitchen: { name: '餐厅厨房', desc: '炉灶仍有余温，备用食材堆在冷藏柜旁。' },
      basement: { name: '供暖机房', desc: '锅炉和水泵维持着整栋山庄的暖气。' },
      laundry: { name: '洗衣房', desc: '湿透的毛巾和滑雪服堆在滚筒洗衣机旁。' },
      garage: { name: '缆车与雪地车站', desc: '雪地车、缆车维修器材与除雪设备挤在同一座车站，半开的卷帘门外就是风雪。' },
      exit: { name: '山庄紧急出口', desc: '厚重的防风门通向建筑外侧，门边挂着应急照明。' },
      foyer: { name: '山庄门厅', desc: '厚外套挂在木钩上，门外风雪几乎吞没台阶。' },
      library: { name: '休闲阅览室', desc: '书架和落地灯围出安静角落，窗边可以观察庭院。' },
      wine: { name: '酒窖', desc: '酒架深处有一扇通风小门，冷气从门缝渗出。' },
      guestroom: { name: '贵宾套房', desc: '行李箱敞开着，床头灯仍然亮着。' },
      workshop: { name: '维修工坊', desc: '工具和零件散在工作台上，墙边放着除雪机。' },
      stairwell: { name: '木楼梯', desc: '楼梯连接上下两层，湿靴子留下的水迹尚未干透。' },
      chapel: { name: '山间祈祷室', desc: '几排长椅对着结霜的窗户，烛火摇晃。' },
      balcony: { name: '雪坡观景平台', desc: '固定在玻璃廊与缆车站之间的露天平台俯瞰整片雪坡，风雪中几乎无处躲藏。' },
    },
  },
  {
    id: 'badham',
    name: '巴德姆幼儿园',
    file: '320px-IconMap_Eng_Elmstreet.webp',
    layoutStyle: 'branching',
    description: '幼儿园与住宅区在上层分支交错，最南侧固定连成地下楼梯、玩具隧道与尽头储藏间，形成一条可追踪的地下路线。',
    ruleName: '地下通道',
    ruleDescription: '幼儿教室、玩具仓库和值班室都能藏人，搜索范围比其他场地更广。',
    rooms: {
      attic: { name: '阁楼储物间', desc: '旧玩具和纸箱堆在屋顶下，木板会暴露脚步。' },
      nursery: { name: '幼儿活动室', desc: '彩色地垫和小床散落各处，矮柜后能藏住一个人。' },
      bedroom: { name: '住宅卧室', desc: '床铺凌乱，衣柜门虚掩着。' },
      bathroom: { name: '儿童盥洗室', desc: '低矮洗手池和隔间形成许多视线死角。' },
      study: { name: '园长办公室', desc: '出勤表、钥匙和电话都留在桌上。' },
      dining: { name: '儿童餐厅', desc: '小餐桌上还有没收拾的餐具。' },
      storage: { name: '玩具仓库', desc: '大型玩具和纸箱堆成迷宫。' },
      hall: { name: '幼儿园大厅', desc: '接待区连接教室与后门，是地上区域的中心。' },
      corridor: { name: '教室走廊', desc: '墙面贴着褪色的儿童画，走廊尽头通往地下入口。' },
      conservatory: { name: '室内活动棚', desc: '塑料顶棚被风吹得作响，地面有泥水脚印。' },
      kitchen: { name: '配餐间', desc: '餐车和刀具收纳柜靠着墙面。' },
      basement: { name: '地下玩具隧道', desc: '低矮的地下通道横穿建筑底部，废弃玩具和通风管道把路线分成几个视线死角。' },
      laundry: { name: '洗衣间', desc: '烘干设备持续运转，噪声盖过轻微脚步。' },
      garage: { name: '住宅车库', desc: '汽车与儿童自行车停在库门后，工具柜靠着墙。' },
      exit: { name: '住宅街出口', desc: '通往街道的侧门被家具挡住一角，门锁仍然完好。' },
      foyer: { name: '住宅门廊', desc: '鞋柜旁散落着儿童雨靴。' },
      library: { name: '绘本阅览室', desc: '矮书架围出狭窄通道，地毯吸收了大部分脚步声。' },
      wine: { name: '隧道尽头储藏间', desc: '地下隧道尽头堆着旧家具与玩具箱，墙角检修口通向封闭管线区。' },
      guestroom: { name: '值班室', desc: '折叠床和监控屏幕都还开着。' },
      workshop: { name: '维修储物间', desc: '螺丝、木板和园艺工具散在地上。' },
      stairwell: { name: '地下隧道入口', desc: '幼儿园后侧的狭窄楼梯通往地下玩具隧道，墙面留着孩子们的涂鸦。' },
      chapel: { name: '社区活动室', desc: '长椅和折叠桌靠墙摆放，窗帘遮住外面的视线。' },
      balcony: { name: '二层平台', desc: '从这里可以观察操场和住宅后巷。' },
    },
  },
  {
    id: 'asylum',
    name: '精神病院',
    file: '320px-IconMap_Brl_MadHouse.webp',
    layoutStyle: 'compact',
    description: '病区由一条东西向主走廊贯穿，护士站与隔离观察病房固定在走廊中段，四周是紧凑的治疗与设备区域。',
    ruleName: '病区警报',
    ruleDescription: '每三回合病区电路更容易闪断，黑暗区域会成为接近猎物的机会。',
    rooms: {
      attic: { name: '设备夹层', desc: '通风管道和旧床垫堆在一起，声音会沿管道传递。' },
      nursery: { name: '儿童病房', desc: '空病床排列整齐，床帘后方有狭窄藏身处。' },
      bedroom: { name: '住院病房', desc: '病床和药柜之间没有足够的遮挡。' },
      bathroom: { name: '病区浴室', desc: '浴帘后方传来滴水声，镜面布满裂纹。' },
      study: { name: '护士站', desc: '护士站固定在主病区走廊中段，病例、药物记录与内部电话散落在值班台上。' },
      dining: { name: '配餐大厅', desc: '餐车停在走道中央，墙上的时钟已经停摆。' },
      storage: { name: '医疗器械库', desc: '金属推车和器械柜挤满空间，碰撞会发出刺耳声音。' },
      hall: { name: '接待大厅', desc: '登记台和候诊座椅构成病院中心，警报能传遍各翼。' },
      corridor: { name: '主病区长廊', desc: '这条东西向长廊贯穿病区，两侧病房门与转角形成医院最醒目的中轴。' },
      conservatory: { name: '疗养温室', desc: '玻璃顶棚下摆着枯萎的植物，门锁已经损坏。' },
      kitchen: { name: '配膳厨房', desc: '餐具和医疗级消毒设备混在一起。' },
      basement: { name: '地下设备层', desc: '电缆、排水管与旧发电机发出持续低鸣。' },
      laundry: { name: '医疗洗衣房', desc: '大型洗衣机和消毒烘干柜仍在运转。' },
      garage: { name: '救护车库', desc: '救护车与担架停在卷帘门后，墙边挂着应急装备。' },
      exit: { name: '消防出口区', desc: '厚重防火门通向院外，墙上的应急灯忽明忽暗。' },
      foyer: { name: '病院入口', desc: '自动门卡在半开位置，访客登记本被撕掉几页。' },
      library: { name: '病历档案室', desc: '档案柜高过头顶，纸张散落在狭窄过道里。' },
      wine: { name: '药品储藏室', desc: '冷藏柜与药品架并排，部分标签被刮掉。' },
      guestroom: { name: '隔离观察病房', desc: '单向玻璃后面是一张固定病床，病房门直接面向主病区走廊。' },
      workshop: { name: '器械维修室', desc: '拆开的仪器和电线铺满工作台。' },
      stairwell: { name: '消防楼梯', desc: '铁质楼梯向下延伸，脚步声格外清脆。' },
      chapel: { name: '祈祷室', desc: '几排椅子面对着空荡的讲台，烛台已经冷却。' },
      balcony: { name: '病区连廊', desc: '连廊俯瞰庭院，栏杆后没有可以躲藏的地方。' },
    },
  },
  {
    id: 'lampkin',
    name: '兰普金街',
    file: '320px-IconMap_Sub_Street.webp',
    layoutStyle: 'street',
    escapeRooms: ['street_exit_west', 'street_exit_east'],
    description: '万圣节夜晚的住宅街区。地图中央固定贯穿一条分段柏油马路，两端各有一个逃生出口；道路两侧的住宅、车库与庭院仍保留局内变化。',
    ruleName: '邻里警觉',
    ruleDescription: '尸体与异常动静会传播得更远，最多两间房外的邻居也可能察觉。',
    rooms: {
      attic: { name: '阁楼', desc: '旧家具和节日装饰挤在屋顶下，地板会放大脚步声。' },
      nursery: { name: '儿童卧室', desc: '床边摆着南瓜灯，窗帘没有完全拉上。' },
      bedroom: { name: '主卧室', desc: '床铺凌乱，衣柜半开，床头灯仍然亮着。' },
      bathroom: { name: '浴室', desc: '镜子上的水汽还没散，浴缸帘拉着。' },
      study: { name: '家庭书房', desc: '电话和家庭账簿放在桌上，窗外能看见邻居家的灯。' },
      dining: { name: '餐厅', desc: '晚餐还摆在桌上，椅子被匆忙推开。' },
      storage: { name: '车库储物间', desc: '园艺工具和节日装饰堆在角落。' },
      hall: { name: '主住宅客厅', desc: '沙发和楼梯围绕中央空间，前门外就是街道。' },
      corridor: { name: '住宅走廊', desc: '走廊连接卧室和后门，窗外偶尔掠过人影。' },
      conservatory: { name: '玻璃阳光房', desc: '花架和玻璃窗映出整条街的灯光。' },
      kitchen: { name: '家庭厨房', desc: '刀架和水槽都在手边，后门通向庭院。' },
      basement: { name: '地下室', desc: '旧锅炉和储物箱堆在墙边，楼梯通往客厅。' },
      laundry: { name: '洗衣房', desc: '洗衣机还在转，后窗通向狭窄小巷。' },
      garage: { name: '独立车库', desc: '汽车停在半开的车库门后，工具柜与节日装饰堆在角落。' },
      exit: { name: '住宅街道出口', desc: '通往街道的外门被节日装饰遮住一角，门锁仍然完好。' },
      foyer: { name: '前门廊', desc: '门垫上堆着糖果包装，门外有万圣节装饰。' },
      library: { name: '家庭书房', desc: '书架挡住窗户，桌上摊开着一本旧相册。' },
      wine: { name: '地下储藏室', desc: '酒架与旧纸箱挤在一起，墙角有一扇小门。' },
      guestroom: { name: '客房', desc: '行李箱敞开，窗户正对邻居的车道。' },
      workshop: { name: '工具间', desc: '锤子、铁丝和生锈剪刀摊在工作台上。' },
      stairwell: { name: '楼梯间', desc: '木楼梯连接两层，任何急促脚步都会传到客厅。' },
      chapel: { name: '社区礼拜室', desc: '长椅和烛台整齐排列，后门通往小巷。' },
      balcony: { name: '前廊平台', desc: '站在这里可以观察整条住宅街，也容易被邻居看见。' },
      street_exit_west: { name: '西侧逃生出口', desc: '住宅区西端的道路闸门，警报全面爆发后会开放。' },
      street_west: { name: '中央马路·西段', desc: '柏油路从西侧住宅群之间穿过，路灯下散落着南瓜灯碎片。' },
      street_center: { name: '中央马路·中段', desc: '兰普金街的中心路段，褪色的车道线与废弃汽车构成地图地标。' },
      street_east: { name: '中央马路·东段', desc: '柏油路向东延伸，路边的邮箱与节日装饰在夜色里若隐若现。' },
      street_exit_east: { name: '东侧逃生出口', desc: '住宅区东端的道路闸门，警报全面爆发后会开放。' },
    },
  },
];

export function getHuntingGround(id?: string): HuntingGround {
  return HUNTING_GROUNDS.find((ground) => ground.id === id) ?? HUNTING_GROUNDS[0];
}

export function rollHuntingGround(exclude?: HuntingGroundId): HuntingGround {
  const pool = HUNTING_GROUNDS.filter((ground) => ground.id !== exclude);
  return pool[Math.floor(random() * pool.length)] ?? HUNTING_GROUNDS[0];
}

/** 切换场地时先还原基础房间，再套用该场地的房间名称与环境描述。 */
export function applyHuntingGround(id: HuntingGroundId): void {
  const ground = getHuntingGround(id);
  for (const room of ROOMS) {
    const base = BASE_ROOMS.get(room.id);
    if (base) {
      room.name = base.name;
      room.desc = base.desc;
    }
    const themed = ground.rooms[room.id];
    if (themed) {
      room.name = themed.name;
      room.desc = themed.desc;
    }
  }
  // 防止配置漏项：所有地图仍必须保留可用的房间名称与描述。
  for (const room of ROOMS) {
    if (!room.name || !room.desc || !ROOM_MAP[room.id]) throw new Error(`场地配置缺少房间信息：${room.id}`);
  }
}
