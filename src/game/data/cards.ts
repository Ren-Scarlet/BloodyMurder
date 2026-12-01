import type { CardDef } from '../types';

/**
 * ============================================================================
 *  卡牌数据库
 * ============================================================================
 *
 *  每张卡的「效果」由 ops 里的指令列表描述，引擎会逐条执行。
 *  指令清单、可选对象（who）与条件的完整写法见 src/game/effect.ts 顶部。
 *
 *  平衡调整不必改这个文件：游戏主菜单 →「平衡调整」可以可视化改费用、
 *  改每条指令的数值、改杀手冷却，改完点保存即生效，还能导出成数据备份。
 *
 *  —— 卡池划分（决定谁能拿到哪些牌）——
 *    pool: 'initial'  17 张通用卡，所有杀手共用，也是存档里的初始解锁池。
 *    pool: 'killer'   专属卡，只有 killerOnly 指定的杀手能带进牌组。
 *    deckCardsForKiller() 按这两个池拼出某位杀手可用的全部卡牌。
 *
 *  —— 图标 ——
 *    一卡一图标，文件名与卡牌 id 相同：public/assets/dbd/perks/<id>.png，
 *    由 scripts/import_dbd_assets.py 从 dbdwiki 官方图集裁切生成。
 *    assetMap.ts 的 cardImage() 直接按 id 推导路径，卡牌本身不存图路径。
 *
 *  —— 伤害与生死 ——
 *    默认挥刀造成 2 点伤害；幸存者生命值为 4，累计受到 2 点伤害进入受伤，再累计 2 点倒地。
 *    也就是「一刀受伤、两刀倒地」，处决只补最后一刀。
 *    卡牌可通过 bonusDamage、damage、down 等 DSL 指令改变伤害或状态；血祭品由独立 who 目标选择器引用。
 *    倒地的人不会自己死，只有处决类指令能终结他们，期间可能被同伴救起。
 */

export const CARDS: CardDef[] = [
  /* ------------------------------------------------------------------ */
  /* 通用卡池：所有杀手共用                                              */
  /* ------------------------------------------------------------------ */

  {
    id: 'unbreakable',
    name: '不屈不挠',
    cost: 0,
    type: 'skill',
    desc: '抽 2 张牌，并立即收回刀锋；本次收刀不额外消耗行动点。',
    flavor: '只要还站着，就还有下一步。',
    sourceSkill: 'Unrelenting',
    sourceText: '本作效果：免费收刀并补充手牌。',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'draw', amount: 2 }],
  },

  {
    id: 'hex_huntress',
    name: '厄咒：猎杀戾气',
    cost: 0,
    type: 'setup',
    desc: '下一次攻击伤害 +1；启用猎杀戾气，之后首次击杀人类时额外获得血点奖励。',
    flavor: '第一滴血，唤醒了诅咒。',
    sourceSkill: 'Hex: Thrill of the Hunt',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'bonusDamage', amount: 1 }, { op: 'flag', key: 'hexHuntress' }],
  },

  {
    id: 'hex_noed',
    name: '厄咒：难逃一死',
    cost: 1,
    type: 'setup',
    desc: '启用两座厄咒图腾（阁楼、地下室）：当警报值拉满、进入最终危机后，只要至少一座图腾未被破坏，你的攻击命中就会直接击倒幸存者；图腾被拆光或警报未满时效果不生效。',
    flavor: '最后一道门打开时，真正的猎杀才开始。',
    sourceSkill: 'Hex: No One Escapes Death',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'flag', key: 'hexNoed' }],
  },

  {
    id: 'scourge_shrine',
    name: '天灾钩子：鬼魔神龛',
    cost: 0,
    type: 'setup',
    desc: '只在当前房间安置鬼魔神龛，不会侦查或揭示周围房间。若房间里已有幸存者会立即触发；否则第一个进入这里的人会恐惧 +35、警觉 +12，并显露气场 3 次后续行动。',
    flavor: '神龛从不接受免费的供奉。',
    sourceSkill: 'Scourge Hook: Monstrous Shrine',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'flag', key: 'scourgeShrine' }],
  },

  {
    id: 'distressing',
    name: '恐惧释放',
    cost: 0,
    type: 'skill',
    desc: '相邻房间内的所有人类恐惧值增加 25 并显露气场；同时追踪其中尚未察觉你的幸存者 2 回合，不直接提高全局警报。',
    flavor: '恐惧会吞掉他们的时间。',
    sourceSkill: 'Distressing',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'flag', key: 'distressing' }, { op: 'track', who: 'unawareNearby', turns: 2 }],
  },

  {
    id: 'hell',
    name: '恶灵低语',
    cost: 0,
    type: 'skill',
    noAction: true,
    desc: '免费选择地图上的任意一个房间；若房间内有人，显示其中所有人类的气场 2 次后续行动。不消耗行动，也不会让幸存者行动。',
    flavor: '墙壁挡得住视线，挡不住恶意。',
    sourceSkill: 'Whispers',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'flag', key: 'revealAura', value: 1 }],
  },

  {
    id: 'iron_grasp',
    name: '牢牢紧握',
    cost: 1,
    type: 'tactic',
    desc: '指定当前房间一名站立幸存者：其下一次行动受限（无法行动），且在此期间无法闪避攻击。',
    flavor: '这次，你抓得足够牢。',
    sourceSkill: 'Iron Grasp',
    unlocked: true,
    pool: 'initial',
    precheck: { cond: { c: 'victimHere' }, hint: '当前房间没有可以按住的幸存者。' },
    ops: [{ op: 'block', who: 'victim', turns: 1 }],
  },

  {
    id: 'deerstalker',
    name: '猎鹿者',
    cost: 1,
    noAction: true,
    type: 'skill',
    desc: '地图上所有尚未消失的脚印路线同时浮现，持续 2 次后续行动；最新脚印标出前进方向，但不会揭示相邻房间内部。此牌不会推进幸存者行动。',
    flavor: '猎物留下的每一步，都会成为路标。',
    sourceSkill: 'Deerstalker',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'flag', key: 'revealNearestTrail', value: 2 }],
  },

  {
    id: 'hex_ruin',
    name: '粉碎希望',
    cost: 1,
    type: 'setup',
    desc: '立即破坏当前房间可触及的一处环境目标（设施、通讯设备或相邻锁门），并使全局警报降低 10 点。',
    flavor: '他们辛苦完成的东西，会再次归于废墟。',
    sourceSkill: 'Shattered Hope',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'contextSabotage' }],
  },

  {
    id: 'bitter_murmur',
    name: '苦涩低语',
    cost: 1,
    noAction: true,
    type: 'skill',
    desc: '立即追踪警觉最高的幸存者 2 回合；同时埋下不祥回声，下一次有人死亡时，余下所有人类的气场显现 3 次后续行动。此牌不会推进幸存者行动。',
    flavor: '每一次努力，都在黑暗中留下回声。',
    sourceSkill: 'Bitter Murmur',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'track', who: 'highestAlert', turns: 2 }, { op: 'flag', key: 'bitterMurmur' }],
  },

  {
    id: 'sloppy_butcher',
    name: '辣手屠夫',
    cost: 1,
    type: 'skill',
    desc: '立即对当前房间一名站立幸存者发动一次攻击；命中后附带流血 2 回合，移动时留下血迹。',
    flavor: '刀口不必很深，只要足够致命。',
    sourceSkill: 'Sloppy Butcher',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'attack', who: 'victim', bleedTurns: 2, status: 'deepWound', statusTurns: 0 }],
  },

  {
    id: 'insidious',
    name: '静止隐身',
    cost: 1,
    type: 'skill',
    desc: '进入无法侦测状态：接下来 2 次玩家行动中，人类即使与你面对面也无法发现你；本次出牌仍会推进幸存者行动，但他们不会因你的存在增加警戒。攻击和破坏仍会产生正常动静。',
    flavor: '不动的时候，连恐惧也找不到你。',
    sourceSkill: 'Insidious',
    unlocked: true,
    pool: 'initial',
    ops: [{ op: 'flag', key: 'stealthNext', value: 3 }],
  },

  /* ------------------------------------------------------------------ */
  /* ------------------------------------------------------------------ */
  /* 杀戮尖塔式联动：标记 → 追击；击杀 → 资源回收 / 恐惧扩散             */
  /* ------------------------------------------------------------------ */

  {
    id: 'prey_mark',
    name: '猎物标记',
    cost: 1,
    type: 'skill',
    noAction: true,
    exhaust: true,
    desc: '标记当前房间一名站立幸存者，追踪 2 回合；下一次攻击伤害 +1。此牌消耗，且不会推进幸存者行动。',
    flavor: '先让猎物无处可藏，再让刀锋找到它。',
    sourceSkill: 'Marked Prey',
    unlocked: true,
    pool: 'initial',
    precheck: { cond: { c: 'victimHere' }, hint: '当前房间没有可以标记的站立幸存者。' },
    ops: [{ op: 'track', who: 'victim', turns: 2 }, { op: 'bonusDamage', amount: 1 }],
  },

  {
    id: 'marked_strike',
    name: '追猎突袭',
    cost: 1,
    type: 'attack',
    desc: '只能攻击当前房间内被追踪的幸存者。命中后附加流血 2 回合与深度伤口 1 回合。',
    flavor: '标记不是警告，是判决。',
    sourceSkill: 'Marked Strike',
    unlocked: true,
    pool: 'initial',
    precheck: { cond: { c: 'trackedHere' }, hint: '当前房间没有被追踪的站立幸存者。先标记目标，再发动追猎。' },
    ops: [{ op: 'attack', who: 'trackedHere', bleedTurns: 2, status: 'deepWound', statusTurns: 1 }],
  },

  {
    id: 'blood_scent',
    name: '血迹嗅觉',
    cost: 1,
    type: 'skill',
    noAction: true,
    desc: '当前房间有受伤幸存者时才能打出。追踪全场所有受伤幸存者 2 回合，并使下一次攻击伤害 +1。此牌不会推进幸存者行动。',
    flavor: '血会替你指出下一条路。',
    sourceSkill: 'Blood Scent',
    unlocked: true,
    pool: 'initial',
    precheck: { cond: { c: 'injuredHere' }, hint: '当前房间没有受伤的幸存者。' },
    ops: [{ op: 'track', who: 'injuredAny', turns: 2 }, { op: 'bonusDamage', amount: 1 }],
  },

  {
    id: 'blood_echo',
    name: '血腥回响',
    cost: 0,
    type: 'skill',
    exhaust: true,
    desc: '本回合至少击杀一名幸存者后才能打出。抽 1 张牌、获得 1 点行动点，并使下一次攻击伤害 +1。此牌消耗。',
    flavor: '第一具尸体倒下，下一场猎杀便开始。',
    sourceSkill: 'Blood Echo',
    unlocked: true,
    pool: 'initial',
    precheck: { cond: { c: 'killsThisTurn', gte: 1 }, hint: '本回合还没有击杀幸存者，血腥回响尚未触发。' },
    ops: [{ op: 'draw', amount: 1 }, { op: 'energy', amount: 1 }, { op: 'bonusDamage', amount: 1 }],
  },

  {
    id: 'fear_feast',
    name: '恐惧盛宴',
    cost: 1,
    type: 'skill',
    desc: '每有一名受伤、倒地或已死亡的幸存者，全场恐惧 +5；若本回合已击杀幸存者，额外抽 1 张牌并返还 1 点行动点。',
    flavor: '恐惧会在每一次倒下之后继续蔓延。',
    sourceSkill: 'Fear Feast',
    unlocked: true,
    pool: 'initial',
    ops: [
      { op: 'fearWave', amount: 5 },
      { op: 'if', cond: { c: 'killsThisTurn', gte: 1 }, then: [{ op: 'draw', amount: 1 }, { op: 'energy', amount: 1 }] },
    ],
  },

  /* 迈尔斯专属：三种印记独立计数                                      */
  /* ------------------------------------------------------------------ */

  {
    id: 'myers_eclipse_light',
    name: '优胜劣汰',
    cost: 1,
    type: 'skill',
    desc: '将你刚刚击倒的人类直接处决。若他是血祭品，所有仍存活的人类恐惧值增加 35。',
    flavor: '光越亮，影子就越深。',
    sourceSkill: 'Cull the Weak',
    unlocked: true,
    killerOnly: '迈克尔·迈尔斯',
    pool: 'killer',
    ops: [],
  },

  {
    id: 'myers_last_best',
    name: '把最好的留在最后',
    cost: 1,
    type: 'skill',
    desc: '当地图上只剩最后一名人类时才能打出：显示这个人的气场 5 次后续行动，并获得一次免费的移动。',
    flavor: '真正的猎杀，总要留到最后。',
    sourceSkill: 'Save the Best for Last',
    unlocked: true,
    killerOnly: '迈克尔·迈尔斯',
    pool: 'killer',
    ops: [{ op: 'flag', key: 'freeMove' }],
  },

  {
    id: 'myers_plaything',
    name: '玩弄食物',
    cost: 0,
    type: 'tactic',
    desc: '仅当视野内至少有一名存活幸存者时才能打出。立即获得 2 点行动点；但本回合不能攻击，任何造成伤害或处决的卡牌也无法打出。',
    flavor: '让他跑。你知道他终究会回来。',
    sourceSkill: 'Play with Your Food',
    unlocked: true,
    killerOnly: '迈克尔·迈尔斯',
    pool: 'killer',
    precheck: { cond: { c: 'visibleSurvivor' }, hint: '视野内没有存活的幸存者，不能打出玩弄食物。' },
    ops: [{ op: 'steps', amount: 2 }, { op: 'flag', key: 'noAttackTurn' }],
  },

  /* 设陷者专属卡：用恐惧驱赶目标、免费破坏设施，并为搬运处决提供路线。 */

  {
    id: 'trapper_panic',
    name: '恐慌降临',
    cost: 0,
    type: 'tactic',
    desc: '当前房间或相邻房间有幸存者时才能打出。使其中一名幸存者恐惧 +25，并迫使其立刻向远离你的方向移动一间房。',
    flavor: '恐惧会替你把猎物赶进陷阱。',
    sourceSkill: 'Unnerving Presence',
    unlocked: true,
    killerOnly: '设陷者',
    pool: 'killer',
    precheck: { cond: { c: 'survivorNearby' }, hint: '当前房间及相邻房间没有可受影响的幸存者。' },
    ops: [{ op: 'fearFlee', amount: 25 }],
  },

  {
    id: 'trapper_brutal_strength',
    name: '所向无敌',
    cost: 0,
    type: 'skill',
    desc: '当前房间有可破坏物品时才能打出。免费破坏其中一处可破坏设施。',
    flavor: '挡在面前的东西，都只是下一堆碎片。',
    sourceSkill: 'Brutal Strength',
    unlocked: true,
    killerOnly: '设陷者',
    pool: 'killer',
    precheck: { cond: { c: 'currentDestructible' }, hint: '当前房间没有可破坏的物品。' },
    ops: [{ op: 'destroyCurrentObject' }],
  },

  {
    id: 'trapper_euphoria',
    name: '欣喜若狂',
    cost: 0,
    type: 'skill',
    desc: '抱起倒地幸存者时才能打出。获得 1 点行动点，并在地图上标出最近的特殊处决地点。',
    flavor: '猎物已经在怀里，接下来只需挑选终点。',
    sourceSkill: 'Agitation',
    unlocked: true,
    killerOnly: '设陷者',
    pool: 'killer',
    precheck: { cond: { c: 'carryingPerson' }, hint: '必须先抱起一名倒地幸存者。' },
    ops: [{ op: 'energy', amount: 1 }, { op: 'revealExecutionSite', turns: 3 }],
  },

  /* ------------------------------------------------------------------ */
  /* 护士专属：呼吸、显形与死亡带来的恐惧                                */
  /* ------------------------------------------------------------------ */
  {
    id: 'stridor',
    name: '喘鸣感知',
    cost: 1,
    type: 'skill',
    desc: '顺着呼吸锁定一个已经陷入恐惧（恐惧 60 以上）的幸存者：接下来 3 次行动内，只有他的气场持续暴露。',
    flavor: '呼吸比脚步更响。',
    sourceSkill: 'Stridor',
    unlocked: true,
    killerOnly: '护士',
    pool: 'killer',
    ops: [{ op: 'revealPanicked', turns: 3 }],
  },
  {
    id: 'a_nurses_calling',
    name: '护士的呼唤',
    cost: 1,
    type: 'skill',
    desc: '受伤的人藏不住：所有已受伤者的位置显形 2 回合。',
    flavor: '呻吟就是坐标。',
    sourceSkill: "A Nurse's Calling",
    unlocked: true,
    killerOnly: '护士',
    pool: 'killer',
    ops: [{ op: 'track', who: 'injuredAny', turns: 2 }],
  },
  {
    id: 'thanatophobia',
    name: '死亡恐惧',
    cost: 2,
    type: 'skill',
    desc: '每有一个受伤、倒地或已死亡的人类，全场恐惧 +6。',
    flavor: '尸体也在数着数。',
    sourceSkill: 'Thanatophobia',
    unlocked: true,
    killerOnly: '护士',
    pool: 'killer',
    ops: [{ op: 'fearWave', amount: 6 }],
  },

  /* ------------------------------------------------------------------ */
  /* 商店卡池：图鉴（迷雾笔记）原图原名，需要用血点解锁                  */
  /* ------------------------------------------------------------------ */
  {
    id: 'deadlock',
    name: '死锁',
    cost: 2,
    type: 'setup',
    desc: '封锁一个相邻房间 2 回合：任何人都进不去，也出不来。',
    flavor: '门锁死了。',
    sourceSkill: 'Deadlock',
    unlocked: false,
    pool: 'shop',
    ops: [{ op: 'lockRoom', room: 'adjacent', turns: 2 }],
  },
  {
    id: 'dead_mans_switch',
    name: '失效开关',
    cost: 1,
    type: 'setup',
    desc: '切断通讯：接下来 2 回合没有人能成功报警。',
    flavor: '忙音比警笛好听。',
    sourceSkill: "Dead Man's Switch",
    unlocked: false,
    pool: 'shop',
    ops: [{ op: 'silenceAlarm', turns: 2 }],
  },
  {
    id: 'territorial_imperative',
    name: '领地意识',
    cost: 1,
    type: 'skill',
    desc: '闯进你领地的都会被看见：相邻房间里尚未察觉你的人显形 2 回合。',
    flavor: '这里是我的地方。',
    sourceSkill: 'Territorial Imperative',
    unlocked: false,
    pool: 'shop',
    ops: [{ op: 'track', who: 'unawareNearby', turns: 2 }],
  },
  {
    id: 'spies_from_the_shadows',
    name: '鬼鸦谍影',
    cost: 1,
    type: 'skill',
    desc: '乌鸦替你盯着：全场幸存者位置显形 1 回合。',
    flavor: '乌鸦落在哪，人就藏在哪。',
    sourceSkill: 'Spies from the Shadows',
    unlocked: false,
    pool: 'shop',
    ops: [{ op: 'track', who: 'allAny', turns: 1 }],
  },

  /* ------------------------------------------------------------------ */
  /* 作者原创商店卡：围绕光照 / 恐惧 / 杀戮欲望 / 追逐                   */
  /* ------------------------------------------------------------------ */
  {
    id: 'dark_eyes',
    name: '暗夜之睛',
    cost: 0,
    type: 'skill',
    noAction: true,
    desc: '快速：若你正处于没有照明的房间，获得 1 点行动点。此牌不推进幸存者行动。',
    flavor: '黑暗不是障碍，是眼睛。',
    sourceSkill: 'Shadowborn',
    unlocked: false,
    pool: 'shop',
    precheck: { cond: { c: 'unlit' }, hint: '这间屋子亮着灯，暗夜之睛无法生效。' },
    ops: [{ op: 'energy', amount: 1 }],
  },
  {
    id: 'relentless',
    name: '穷追不舍',
    cost: 0,
    type: 'skill',
    noAction: true,
    desc: '快速：只有处于正式追逐时才能打出。本回合获得一次无视相邻、且不耗行动点的移动。此牌不推进幸存者行动。',
    flavor: '脚步没停，刀就不会凉。',
    sourceSkill: 'Predator',
    unlocked: false,
    pool: 'shop',
    precheck: { cond: { c: 'chasing' }, hint: '当前没有正在追逐的目标。' },
    ops: [{ op: 'flag', key: 'freeMove' }],
  },
  {
    id: 'blood_track',
    name: '血气追踪',
    cost: 0,
    type: 'skill',
    noAction: true,
    desc: '快速：显示全场正在流血幸存者的气场，并使杀戮欲望 +10。此牌不推进幸存者行动。',
    flavor: '血腥味会自己带路。',
    sourceSkill: 'Bloodhound',
    unlocked: false,
    pool: 'shop',
    ops: [{ op: 'track', who: 'bleedingAny', turns: 2 }, { op: 'frenzy', amount: 10 }],
  },
  {
    id: 'light_eye',
    name: '光明之眼',
    cost: 0,
    type: 'skill',
    desc: '下次进入有照明的房间时，杀戮欲望不会被灯光削弱（抵挡一次）。',
    flavor: '光也会怕盯着它的人。',
    sourceSkill: 'Lightborn',
    unlocked: false,
    pool: 'shop',
    ops: [{ op: 'flag', key: 'lightEye' }],
  },
  {
    id: 'artisan',
    name: '工匠',
    cost: 0,
    type: 'skill',
    desc: '永久拆毁当前房间的电闸，幸存者再也无法修复它。',
    flavor: '有些东西，坏了就是坏了。',
    sourceSkill: 'Tinkerer',
    unlocked: false,
    pool: 'shop',
    precheck: { cond: { c: 'currentDestructible' }, hint: '当前房间没有可破坏的电闸或设施。' },
    ops: [{ op: 'breakBreaker' }],
  },
  {
    id: 'endurance',
    name: '耐力持久',
    cost: 0,
    type: 'skill',
    exhaust: true,
    desc: '仅当行动点为 0 时打出：获得 1 点行动点，但下回合开始时不补牌。此牌消耗。',
    flavor: '最后一口气，也是一口气。',
    sourceSkill: 'Enduring',
    unlocked: false,
    pool: 'shop',
    precheck: { cond: { c: 'energyLte', lte: 0 }, hint: '还有行动点，用不着拼命。' },
    ops: [{ op: 'energy', amount: 1 }, { op: 'flag', key: 'skipDrawNextTurn' }],
  },
  {
    id: 'panic_blink',
    name: '恐慌降临·暗袭',
    cost: 1,
    type: 'skill',
    exhaust: true,
    desc: '消耗：瞬移到一名恐惧值 60 以上、且所在房间没有照明的幸存者身边（有多人时取恐惧最高者）。',
    flavor: '尖叫就是坐标。',
    sourceSkill: 'Unnerving Presence',
    unlocked: false,
    pool: 'shop',
    precheck: { cond: { c: 'flag', key: 'anyPanicked' }, hint: '没有恐惧失控又处于黑暗中的幸存者。' },
    ops: [{ op: 'teleportToPanicked' }],
  },

  /* TODO（效果待作者定稿）：
   * - 厄咒：猎杀戾气 hex_huntress 的正式效果尚未确定，暂沿用旧版。
   * - 天灾钩子：鬼魔神龛 scourge_shrine 的正式效果尚未确定，暂沿用旧版。
   * - 所向无敌为设陷者专属卡，作者已确认不进商店池。
   */
];

// 厄咒 / 天灾钩子属于强化：打出后本局持续生效，并从牌堆移除。
for (const card of CARDS) {
  if (card.id.startsWith('hex_') || card.id.startsWith('scourge_')) card.power = true;
}

export const CARD_MAP: Record<string, CardDef> = CARDS.reduce(
  (acc, card) => {
    acc[card.id] = card;
    return acc;
  },
  {} as Record<string, CardDef>,
);

export const INITIAL_CARD_IDS = CARDS.filter((card) => card.pool === 'initial').map((card) => card.id);

export function deckCardsForKiller(killer: string, sharedCards: string[] = []): CardDef[] {
  // 商店卡也进入构筑池：未购买时在牌组编辑器里显示为「未解锁 · 可在商店购买」。
  // 公共池：别的杀手练到每 30 级会把自己的专属卡放进来，这里一起算可用。
  return CARDS.filter(
    (card) =>
      card.pool === 'initial'
      || card.pool === 'shop'
      || (card.pool === 'killer' && (card.killerOnly === killer || sharedCards.includes(card.id))),
  );
}

export const STARTING_DECK: string[] = [
  'unbreakable',
  'hex_huntress', 'hex_noed', 'scourge_shrine', 'distressing',
  'hell', 'iron_grasp', 'deerstalker',
  'hex_ruin', 'bitter_murmur', 'sloppy_butcher', 'insidious',
  'prey_mark', 'marked_strike', 'blood_echo',
];

/**
 * 任务奖励卡：目前 18 张卡全部在 STARTER_CARDS 里默认解锁，
 * 没有「打任务才拿得到」的卡，所以这张表暂时是空的。
 * 以后要加新卡，把 mission.kind 映射到新卡 id 即可，engine 会自动发放。
 */
export const UNLOCK_REWARDS: Record<string, string> = {};
