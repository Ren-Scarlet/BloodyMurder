import type { KillerPower } from '../effect';

/**
 * ============================================================================
 *  杀手数据库
 * ============================================================================
 *
 *  每位杀手有两个主动能力：
 *    · powers[0]  主力技：冷却 1 回合，每回合都能用，负责建立节奏
 *    · powers[1]  大招：冷却 3 回合，效果强烈，个别还带开启条件
 *
 *  能力效果由 effect.ts 的指令描述。数值可以在游戏主菜单的「平衡调整」里
 *  直接改（冷却、每条指令的数值），改完保存即生效。
 *
 *  幸存者生命值为 4：累计 2 点伤害进入受伤，再累计 2 点倒地。默认挥刀 2 点，
 *  也就是一刀受伤、两刀倒地，再补一次处决。处决类能力必须先用 `execute` 并带
 *  `requires: [{ c: 'downedHere' }]`，不能凭空秒人。
 */

export type KillerSchool = 'supernatural' | 'grounded';

export interface KillerProfile {
  owner: string;
  title: string;
  /** 力量图标 */
  icon: string;
  /** 立绘；没有就用 icon 兜底 */
  portrait?: string;
  school: KillerSchool;
  sourceNote: string;
  /** 恐惧范围：0潜行、1基础范围、2远距离感知；默认 1 */
  fearRadius?: 0 | 1 | 2;
  /** 被动说明。引擎里真正实现被动的是迈尔斯（尾随值）。 */
  passive?: { name: string; short: string };
  powers: KillerPower[];
}

const NOTE = '力量名称与图标取自图鉴站；能力机制为本作原创。';

export const KILLERS: KillerProfile[] = [
  {
    owner: '设陷者',
    portrait: 'assets/characters/killers/设陷者立绘.webp',
    title: '捕兽夹',
    icon: 'assets/dbd/powers/设陷者.png',
    school: 'grounded',
    sourceNote: NOTE,
    powers: [
      {
        id: 'trap_set',
        name: '捕兽夹',
        desc: '开局携带 2 个捕兽夹，消耗 1 AP 可在任何房间布设；不限制房间类型、陷阱间距或同房间数量。幸存者进入时受到 1 点伤害并被困 1 回合，高警觉者可能发现并拆除；已触发的陷阱可以回收。',
        cooldown: 0,
        ops: [],
      },
    ],
  },
  {
    owner: '幽灵',
    title: '骷髅丧钟',
    icon: 'assets/dbd/powers/幽灵.png',
    school: 'supernatural',
    sourceNote: NOTE,
    powers: [
      {
        id: 'wraith_bell',
        name: '丧钟',
        desc: '本回合隐身：移动无视相邻限制、不计行动点，进门不会惊动任何人（伏击），也不会惊动目击者。',
        cooldown: 1,
        ops: [
          { op: 'ambush' },
          { op: 'flag', key: 'freeMove' },
          { op: 'flag', key: 'noAlarm' },
          { op: 'steps', amount: 1 },
          { op: 'log', text: '钟声只响了一下，你已经不在原来的位置。' },
        ],
      },
      {
        id: 'wraith_rush',
        name: '穿墙突袭',
        desc: '本回合行动点 +3、无视相邻限制、目击无效，且下次攻击 +2 伤害。',
        cooldown: 3,
        ultimate: true,
        ops: [
          { op: 'steps', amount: 3 },
          { op: 'flag', key: 'freeMove' },
          { op: 'flag', key: 'noAlarm' },
          { op: 'bonusDamage', amount: 2 },
          { op: 'log', text: '墙对你来说只是一层薄雾。' },
        ],
      },
    ],
  },
  {
    owner: '护士',
    portrait: 'assets/characters/killers/护士立绘.webp',
    title: '斯宾塞的濒死之息',
    icon: 'assets/dbd/powers/护士.png',
    school: 'supernatural',
    sourceNote: NOTE,
    powers: [
      {
        id: 'nurse_blink',
        name: '斯宾塞的濒死之息',
        desc: '选择地图上 3 格内的任意房间闪现，无视墙壁与房门（配件可延长到 4 格）。闪现后必须尽快攻击命中同屋幸存者；若下一次行动没有命中，则进入疲惫，下回合少 1 点行动点。',
        cooldown: 1,
        ops: [],
      },
    ],
  },
  {
    owner: '女猎手',
    portrait: 'assets/characters/killers/女猎手立绘.webp',
    title: '狩猎飞斧',
    icon: 'assets/dbd/powers/女猎手.png',
    school: 'grounded',
    sourceNote: NOTE,
    powers: [
      {
        id: 'huntress_axe',
        name: '狩猎飞斧',
        desc: '开局携带 3 把飞斧。进入瞄准状态后，选择直线视野内的幸存者投掷，消耗 1 把飞斧并造成 1 点伤害；可在柜子处补充至 3 把。',
        cooldown: 0,
        ops: [],
      },
    ],
  },
  {
    owner: '鬼面',
    title: '夜幕',
    icon: 'assets/dbd/powers/鬼面.png',
    portrait: 'assets/characters/killers/鬼面.webp',
    school: 'grounded',
    sourceNote: NOTE,
    powers: [
      {
        id: 'ghost_stalk',
        name: '夜幕',
        desc: '消耗 1 点行动点进入无法侦测，并观察视野内的一名幸存者，进行一次机会条 QTE。成功时提高其标记值，黑暗中额外提高；标记满则进入危险状态。QTE 失败会解除夜幕，本回合不能再使用。',
        cooldown: 0,
        ops: [],
      },
    ],
  },
  {
    owner: '迈克尔·迈尔斯',
    title: '恶魔附身',
    icon: 'assets/dbd/powers/迈克尔·迈尔斯.png',
    portrait: 'assets/characters/killers/迈尔斯.webp',
    school: 'grounded',
    fearRadius: 1,
    passive: {
      name: '尾随者',
      short: '观察视野内所有存活幸存者积累尾随值；落单目标提供额外收益。尾随值满后，同一个能力按钮变为恶魔附身。',
    },
    sourceNote: NOTE,
    powers: [
      {
        id: 'myers_gaze',
        name: '尾随 / 恶魔附身',
        desc: '消耗 1 点行动点，观察视野内所有存活幸存者并累积尾随值；落单者额外提供尾随值。尾随值达到 100 后，再次使用同一按钮进入恶魔附身，期间每次行动消耗 20 点尾随值，挥刀可直接击倒站立目标；结束后不附加虚弱。',
        cooldown: 0,
        ops: [],
      },
    ],
  },
  {
    owner: '贞子',
    title: '怨灵',
    icon: 'assets/dbd/powers/贞子.png',
    portrait: 'assets/characters/killers/贞子.webp',
    school: 'supernatural',
    sourceNote: NOTE,
    powers: [
      {
        id: 'sadako_deluge',
        name: '恐惧洪流',
        desc: '现身消耗 1 点行动点，退回隐匿免费，但每次切换后幸存者仍会行动。隐匿时无法被察觉、无法攻击；现身之后才能挥刀。地图上另有 6 台电视机可传送，传送消耗 1 点行动点并自动退出隐匿。',
        cooldown: 0,
        ops: [],
      },
    ],
  },
  {
    owner: '梦魇',
    title: '梦魇之爪',
    icon: 'assets/dbd/powers/梦魇.png',
    school: 'supernatural',
    sourceNote: NOTE,
    powers: [
      {
        id: 'freddy_sleep',
        name: '入梦',
        desc: '让全场警觉最高的人陷入梦境：2 回合无法移动，并持续暴露位置。',
        cooldown: 1,
        ops: [
          { op: 'block', who: 'highestAlert', turns: 2 },
          { op: 'track', who: 'highestAlert', turns: 2 },
          { op: 'log', text: '他在走廊里坐了下来，像是突然很困。' },
        ],
      },
      {
        id: 'freddy_nightmare',
        name: '梦魇降临',
        desc: '全场陷入噩梦：所有人警觉 +25、受 1 点伤害，并僵住 1 回合。',
        cooldown: 3,
        ultimate: true,
        ops: [
          { op: 'alert', who: 'allAny', amount: 25 },
          { op: 'damage', who: 'allAny', amount: 1 },
          { op: 'block', who: 'allAny', turns: 1 },
          { op: 'log', text: '这栋房子开始按梦的规则运转。' },
        ],
      },
    ],
  },
  {
    owner: '食人魔',
    title: '电锯',
    icon: 'assets/dbd/powers/食人魔.png',
    portrait: 'assets/characters/killers/食人魔.webp',
    school: 'grounded',
    sourceNote: NOTE,
    powers: [
      {
        id: 'cannibal_sprint',
        name: '电锯冲刺',
        desc: '本回合行动点 +2、下次攻击 +1 伤害，但引擎声让暴露度 +1。',
        cooldown: 1,
        ops: [
          { op: 'steps', amount: 2 },
          { op: 'bonusDamage', amount: 1 },
          { op: 'wanted', amount: 1 },
          { op: 'log', text: '引擎拉响，走廊尽头的人开始跑。' },
        ],
      },
      {
        id: 'cannibal_slaughter',
        name: '狂锯',
        desc: '对当前房间所有人造成 2 点伤害（健康直接倒地），暴露度 +3。',
        cooldown: 3,
        ultimate: true,
        ops: [
          { op: 'damage', who: 'allHere', amount: 2 },
          { op: 'wanted', amount: 3 },
          { op: 'log', text: '他不再挑选目标了。' },
        ],
      },
    ],
  },
  {
    owner: '处刑者',
    title: '送葬者',
    icon: 'assets/dbd/powers/处刑者.png',
    school: 'supernatural',
    sourceNote: NOTE,
    powers: [
      {
        id: 'executioner_chain',
        name: '审判之链',
        desc: '当前房间所有人被钉住，本回合无法逃离。',
        cooldown: 1,
        ops: [
          { op: 'pin', who: 'allHere' },
          { op: 'block', who: 'allHere', turns: 1 },
          { op: 'log', text: '锁链穿过墙壁，另一端握在你手里。' },
        ],
      },
      {
        id: 'executioner_judge',
        name: '处刑',
        desc: '处决当前房间一名倒地的人，暴露度 +2。必须先把他打倒。',
        cooldown: 3,
        ultimate: true,
        requires: [{ c: 'downedHere' }],
        ops: [
          { op: 'execute', who: 'downedHere' },
          { op: 'wanted', amount: 2 },
          { op: 'log', text: '他跪了下来，因为知道自己该跪。' },
        ],
      },
    ],
  },
  {
    owner: '魔王',
    title: '撕裂边界',
    icon: 'assets/dbd/powers/魔王.png',
    school: 'supernatural',
    sourceNote: NOTE,
    powers: [
      {
        id: 'demogorgon_portal',
        name: '裂隙穿行',
        desc: '移动到任意相邻房间且不计行动点，不会惊动目击者。',
        cooldown: 1,
        ops: [
          { op: 'teleportPlayer', to: 'adjacent' },
          { op: 'flag', key: 'noAlarm' },
          { op: 'log', text: '墙面上裂开一道只属于你的门。' },
        ],
      },
      {
        id: 'demogorgon_maul',
        name: '群体撕裂',
        desc: '当前房间所有人受到 2 点伤害，并被按在原地 1 回合。',
        cooldown: 3,
        ultimate: true,
        ops: [
          { op: 'damage', who: 'allHere', amount: 2 },
          { op: 'block', who: 'allHere', turns: 1 },
          { op: 'log', text: '花瓣一样的口器张开，房间里的空气被抽走了一半。' },
        ],
      },
    ],
  },
  {
    owner: '医生',
    title: '电击治疗',
    icon: 'assets/dbd/powers/医生.png',
    school: 'grounded',
    sourceNote: NOTE,
    powers: [
      {
        id: 'doctor_shock',
        name: '电击治疗',
        desc: '当前房间所有人僵住 1 回合、警觉 +10，暴露度 +1。',
        cooldown: 1,
        ops: [
          { op: 'block', who: 'allHere', turns: 1 },
          { op: 'alert', who: 'allHere', amount: 10 },
          { op: 'wanted', amount: 1 },
          { op: 'log', text: '他们突然安静下来，服从得不像自己。' },
        ],
      },
      {
        id: 'doctor_madness',
        name: '疯狂',
        desc: '3 回合内没有人能报警，且全场警觉 +20。',
        cooldown: 3,
        ultimate: true,
        ops: [
          { op: 'silenceAlarm', turns: 3 },
          { op: 'alert', who: 'allAny', amount: 20 },
          { op: 'log', text: '电流声盖过了所有呼救。' },
        ],
      },
    ],
  },
  {
    owner: '门徒',
    title: '竖锯的洗礼',
    icon: 'assets/dbd/powers/门徒.png',
    portrait: 'assets/characters/killers/门徒.webp',
    school: 'grounded',
    sourceNote: NOTE,
    powers: [
      {
        id: 'pig_ambush',
        name: '伏击',
        desc: '本回合目击无效、行动点 +1，且下次攻击 +1 伤害。',
        cooldown: 1,
        ops: [
          { op: 'flag', key: 'noAlarm' },
          { op: 'steps', amount: 1 },
          { op: 'bonusDamage', amount: 1 },
          { op: 'log', text: '你蹲下去，等到脚步声刚好经过。' },
        ],
      },
      {
        id: 'pig_baptism',
        name: '竖锯的洗礼',
        desc: '全场所有人被套上捕兽夹 2 回合无法移动，并受到 1 点伤害；期间无人能报警。',
        cooldown: 3,
        ultimate: true,
        ops: [
          { op: 'block', who: 'allAny', turns: 2 },
          { op: 'damage', who: 'allAny', amount: 1 },
          { op: 'silenceAlarm', turns: 2 },
          { op: 'log', text: '「我想玩个游戏。」这句话在每个人耳边响起。' },
        ],
      },
    ],
  },
];

export const KILLER_MAP: Record<string, KillerProfile> = KILLERS.reduce(
  (acc, killer) => {
    acc[killer.owner] = killer;
    return acc;
  },
  {} as Record<string, KillerProfile>,
);

/** 当前正式开放的初期角色。其余资料保留在数据库中，待机制实装后再开放。 */
export const ACTIVE_KILLER_NAMES = ['设陷者', '护士', '女猎手', '迈克尔·迈尔斯', '贞子', '鬼面'] as const;
export const ACTIVE_KILLERS = ACTIVE_KILLER_NAMES.map((name) => KILLER_MAP[name]);
/** 初始解锁名单与当前开放名单保持一致。 */
export const STARTER_KILLERS: string[] = [...ACTIVE_KILLER_NAMES];
