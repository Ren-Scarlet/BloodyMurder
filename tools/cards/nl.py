# -*- coding: utf-8 -*-
"""卡面中文 -> 效果数据（打字做卡）。

目标：做卡只写人话，工具负责翻译成内核能跑的 ops。

    对相邻的一名敌人造成3点伤害，然后抽1张牌
    如果生命值不高于6，获得3点护盾
    使相邻的敌人眩晕2回合
    命中时抽1张牌
    前进2格，击退敌人1格
    处决生命低于30%的目标

设计原则（很重要，别破坏）：
1. 宁可报错，不猜错。一句话里只要有一处读不懂，就抛 CardTextError 并原样指出那一段。
2. 语序自由。目标写在动词前/后/省略都能认。
3. 认不出的词绝不静默丢弃——静默丢弃会让卡在桌面上能做、在客户端里没效果。
4. 只认「卡面效果」这一层；触发时机、派生、响应卡这类复杂结构走「高级(JSON)」列。
"""

import json
import os
import re

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DATA_DIR = os.path.join(ROOT, "data")
CHAR_DIR = os.path.join(ROOT, "characters")

STATUS_ALIASES = {}      # 中文名 / id -> id
STATUS_NAMES = {}        # id -> 中文名
KEYWORD_NAMES = set()    # 词条中文名 / id
RESOURCES = []           # 角色资源名（咒力 / 标记…）

# 这些词既是词条名，又是效果里的常用动词，单独成句时不自动归到「词条」列
AMBIGUOUS_KEYWORDS = {"攻击", "移动", "恢复", "能量", "消耗", "吸血", "防御", "咒力", "灵击"}

_LOADED = False


class CardTextError(ValueError):
    """卡面读不懂。message 直接给做卡的人看。"""


# ------------------------------------------------------------------ 词表加载

def load(force=False):
    """读 statuses.json / keywords.json / 各角色 character.json 的资源名。"""
    global _LOADED
    if _LOADED and not force:
        return
    STATUS_ALIASES.clear()
    STATUS_NAMES.clear()
    KEYWORD_NAMES.clear()
    del RESOURCES[:]

    path = os.path.join(DATA_DIR, "statuses.json")
    if os.path.exists(path):
        try:
            data = json.load(open(path, encoding="utf-8"))
        except Exception:
            data = {}
        for sid, s in data.items():
            sid = str(sid)
            name = str(s.get("name", sid)) if isinstance(s, dict) else sid
            STATUS_ALIASES[sid] = sid
            STATUS_ALIASES[name] = sid
            STATUS_NAMES[sid] = name

    path = os.path.join(DATA_DIR, "keywords.json")
    if os.path.exists(path):
        try:
            data = json.load(open(path, encoding="utf-8"))
        except Exception:
            data = {}
        for kid, k in data.items():
            name = str(k.get("name", kid)) if isinstance(k, dict) else str(kid)
            KEYWORD_NAMES.add(str(kid))
            KEYWORD_NAMES.add(name)

    if os.path.isdir(CHAR_DIR):
        for name in sorted(os.listdir(CHAR_DIR)):
            path = os.path.join(CHAR_DIR, name, "character.json")
            if not os.path.exists(path):
                continue
            try:
                data = json.load(open(path, encoding="utf-8"))
            except Exception:
                continue
            res = data.get("resources")
            if isinstance(res, dict):
                for key in res.keys():
                    key = str(key)
                    if key and key not in RESOURCES:
                        RESOURCES.append(key)
    RESOURCES.sort(key=len, reverse=True)
    _LOADED = True


# ------------------------------------------------------------------ 文本归一

_TRANSLATE = str.maketrans(
    "０１２３４５６７８９，。；：、（）！？％　",
    "0123456789,.;:、()!?% ",
)

_CN_DIGIT = {
    "零": 0, "〇": 0, "一": 1, "壹": 1,
    "二": 2, "两": 2, "贰": 2,
    "三": 3, "叁": 3, "四": 4, "肆": 4,
    "五": 5, "伍": 5, "六": 6, "陆": 6,
    "七": 7, "柒": 7, "八": 8, "捌": 8, "九": 9, "玖": 9,
}

# 只在这些量词前把中文数字转成阿拉伯数字，避免把「一名敌人」的「一」当成数量
_CN_NUM_RE = re.compile(r"[零〇一二两三四五六七八九十]{1,3}(?=\s*(?:点|格|张|层|个|回合|轮|次|%))")


def _cn_to_int(s):
    if s.isdigit():
        return int(s)
    if "十" in s:
        a, _, b = s.partition("十")
        tens = _CN_DIGIT.get(a, 1) if a else 1
        ones = _CN_DIGIT.get(b, 0) if b else 0
        return tens * 10 + ones
    value = 0
    for ch in s:
        value = value * 10 + _CN_DIGIT.get(ch, 0)
    return value


def normalize(text):
    t = str(text or "").strip()
    t = t.translate(_TRANSLATE)
    t = t.replace("．", ".").replace("｜", "|").replace("|", ",")
    t = _CN_NUM_RE.sub(lambda m: str(_cn_to_int(m.group(0))), t)
    return t


# ------------------------------------------------------------------ 方位/目标

TARGET_ORDER = [
    (r"(?:全体|所有|全部)(?:的)?(?:敌人|敌方|敌对单位|对手)", "all_enemies"),
    (r"(?:全体|所有|全部)(?:的)?(?:友方|队友|友军)", "all_allies"),
    (r"另一名(?:友方|队友)", "other_ally"),
    (r"(\d+)\s*(?:-|~|到|至)\s*(\d+)\s*格(?:内|以内)(?:的)?(?:一名|一个)?(?:敌人|敌方|对手)", "range_max"),
    (r"(\d+)\s*格(?:内|以内)(?:的)?(?:一名|一个)?(?:敌人|敌方|对手)", "range_1"),
    (r"(?:相邻|身边|身旁|贴身|临近)(?:的)?(?:一名|一个)?(?:敌人|敌方|对手)", "range_adj"),
    (r"(?:最近|离你最近)(?:的)?(?:一名|一个)?(?:敌人|敌方|对手)", "nearest_enemy"),
    (r"随机(?:的)?(?:一名|一个)?(?:敌人|敌方|对手)", "random_enemy"),
    (r"(?:任意|单个|一名|一个|某个|任一)(?:的)?(?:敌人|敌方|对手)", "any_enemy"),
    (r"原卡(?:的)?施放者", "caster"),
    (r"(?:自己|自身)", "self"),
    (r"(?:敌人|敌方|对手)", "any_enemy"),
]


def _build_target(kind, m):
    if kind == "all_enemies":
        return "all_enemies"
    if kind == "all_allies":
        return "all_allies"
    if kind == "other_ally":
        return "other_ally"
    if kind == "range_max":
        return {"side": "enemy", "range": int(m.group(2)), "select": "single"}
    if kind == "range_1":
        return {"side": "enemy", "range": int(m.group(1)), "select": "single"}
    if kind == "range_adj":
        return {"side": "enemy", "range": 1, "select": "single"}
    return kind


def take_target(text):
    """从句子里抠出目标，返回 (target, 剩余文字)。"""
    rand = False
    m = re.match(r"^(?:随机|任意)\s*(?:对|向|朝|给)?\s*", text)
    if m:
        rand = True
        text = text[m.end():]
    for pat, kind in TARGET_ORDER:
        m = re.search(pat, text)
        if not m:
            continue
        target = _build_target(kind, m)
        if rand:
            if isinstance(target, dict) and target.get("side") == "enemy":
                target = "random_enemy"
            elif target in ("any_enemy", "nearest_enemy"):
                target = "random_enemy"
        return target, (text[:m.start()] + " " + text[m.end():])
    return None, text


# ------------------------------------------------------------------ 条件

CMP_WORDS = [
    ("小于等于", "<="), ("不高于", "<="), ("不超过", "<="), ("不大于", "<="),
    ("至多", "<="), ("最多", "<="),
    ("至少", ">="), ("不低于", ">="), ("不少于", ">="), ("不小于", ">="),
    ("低于", "<"), ("少于", "<"), ("小于", "<"),
    ("高于", ">"), ("多于", ">"), ("大于", ">"), ("超过", ">"),
    ("等于", "=="), ("==", "=="), ("<=", "<="), (">=", ">="),
    ("<", "<"), (">", ">"), ("=", "=="),
]


def _cmp_re():
    words = sorted({w for w, _ in CMP_WORDS}, key=len, reverse=True)
    return "(?:" + "|".join(re.escape(w) for w in words) + ")"


_CMP_MAP = dict(CMP_WORDS)


def _alt(items):
    items = [i for i in items if i]
    items.sort(key=len, reverse=True)
    return "(?:" + "|".join(re.escape(i) for i in items) + ")"


def parse_condition(text):
    """把「生命值不高于6」「咒力不低于3」「处于眩晕」翻成内核条件；认不出返回 None。"""
    t = normalize(text).strip()
    t = re.sub(r"^(?:你的|自己|自身|当前)", "", t)
    t = t.strip(" 的")
    if not t:
        return None

    parts = re.split(r"且|而且|并且|同时|以及", t)
    if len(parts) > 1:
        subs = [parse_condition(p) for p in parts]
        if all(s is not None for s in subs):
            return {"all": subs}
        return None

    cmp_re = _cmp_re()

    # 生命百分比
    m = re.fullmatch(r"(?:生命值?|血量|血)\s*(" + cmp_re + r")\s*(\d+)\s*%", t)
    if m:
        return {"type": "hp_pct", "cmp": _CMP_MAP[m.group(1)], "value": int(m.group(2))}
    if re.fullmatch(r"(?:生命值?|血量|血)\s*(?:低于|不到|少于|不足)\s*(?:一半|半数)", t):
        return {"type": "hp_pct", "cmp": "<=", "value": 50}

    # 生命值
    m = re.fullmatch(r"(?:生命值?|血量|血)\s*(" + cmp_re + r")\s*(\d+)\s*点?", t)
    if m:
        return {"type": "hp", "cmp": _CMP_MAP[m.group(1)], "value": int(m.group(2))}

    # 能量
    m = re.fullmatch(r"(?:能量|费)\s*(" + cmp_re + r")\s*(\d+)\s*点?", t)
    if m:
        return {"type": "energy", "cmp": _CMP_MAP[m.group(1)], "value": int(m.group(2))}

    # 资源（咒力 / 标记…）
    if RESOURCES:
        res_re = _alt(RESOURCES)
        m = re.fullmatch(r"(" + res_re + r")\s*(" + cmp_re + r")\s*(\d+)\s*点?", t)
        if m:
            return {"type": "resource", "resource": m.group(1),
                    "cmp": _CMP_MAP[m.group(2)], "value": int(m.group(3))}
        m = re.fullmatch(r"有\s*(\d+)\s*点\s*(" + res_re + r")", t)
        if m:
            return {"type": "resource", "resource": m.group(2), "cmp": ">=", "value": int(m.group(1))}

    # 状态
    if STATUS_ALIASES:
        st_re = _alt(STATUS_ALIASES.keys())
        m = re.fullmatch(r"(?:处于|有|带有|拥有|正在)?\s*(" + st_re + r")\s*(?:状态)?", t)
        if m:
            return {"type": "has_status", "status": STATUS_ALIASES[m.group(1)]}

    # 轮次
    m = re.fullmatch(r"(?:当前)?第\s*(\d+)\s*(?:回合|轮)", t)
    if m:
        return {"type": "round", "cmp": ">=", "value": int(m.group(1))}

    # 敌人数量
    m = re.fullmatch(r"(?:敌人|敌方|对手)(?:数量|人数|个数)?\s*(" + cmp_re + r")\s*(\d+)", t)
    if m:
        return {"type": "alive_count", "side": "enemy", "cmp": _CMP_MAP[m.group(1)], "value": int(m.group(2))}

    return None


# ------------------------------------------------------------------ 触发时机

TRIGGERS = [
    (r"^(?:命中时|命中后|击中时|打中时|造成伤害后|造成伤害之后)", "hit"),
    (r"^(?:打出时|打出后|使用时|结算后|此卡结算后|进场时)", "card_resolved"),
]


# ------------------------------------------------------------------ 动词

_FILLER = re.compile(
    r"^(?:然后|接着|之后|并且|同时|再|又|并|对|向|朝|往|给|让|使|令|为|把|将|"
    r"的|其|该|此|目标|一名|一个|单体|所有|全部|每|各)+"
)

# 「其 / 该目标」指代上一句的目标
_PRONOUN = re.compile(r"^(?:使|令|让)?\s*(?:其|他们|它们|该目标|这些敌人|那些敌人)\s*")

_STAT_MAP = {
    "攻击力": "damage_dealt",
    "攻击": "damage_dealt",
    "伤害": "damage_dealt",
    "受伤": "damage_taken",
    "减伤": "damage_taken",
    "防御": "damage_taken",
}


def _with_target(op, target):
    if target:
        op["target"] = target
    return [op]


def _move(mode, distance, target):
    return _with_target({"op": "move", "mode": mode, "distance": int(distance)}, target)


def verbs(text, target):
    """把「已剔除目标」的动词短语翻成 ops；认不出返回 None。"""
    t = (text or "").strip()

    # ---- 取消 / 打断
    if re.fullmatch(r"(?:取消|无效化|使其无效|打断|打断此卡|作废|阻止)", t):
        return [{"op": "cancel", "reason": "card"}]

    # ---- 复活
    m = re.fullmatch(r"复活\s*(?:并)?\s*(?:恢复|回复)?\s*(\d+)?\s*点?(?:生命|生命值|血)?", t)
    if m:
        return _with_target({"op": "revive", "hp": int(m.group(1) or 1)}, target)

    # ---- 处决
    m = re.fullmatch(r"(?:处决|斩杀)\s*(?:生命(?:值)?\s*(?:低于|少于|不高于|不足)\s*(\d+)\s*%\s*的?\s*(?:目标|敌人))?", t)
    if m:
        if not m.group(1):
            raise CardTextError("「处决」要写清血量线，例如：处决生命低于30%的目标")
        return _with_target({"op": "execute", "threshold": float(m.group(1))}, target)

    # ---- 吸血
    m = re.fullmatch(r"(?:吸血|汲取|吸取)\s*(\d+)", t)
    if m:
        return _with_target({"op": "drain", "amount": int(m.group(1)), "ratio": 1.0}, target)

    # ---- 失去生命（代价 / 反噬）
    m = re.fullmatch(r"(?:失去|支付|牺牲|自损)\s*(\d+)\s*点?(?:生命|生命值|血)", t)
    if m:
        return _with_target({"op": "lose_hp", "amount": int(m.group(1))}, target)

    # ---- 生命上限
    m = re.fullmatch(r"(?:生命上限|最大生命值?)\s*(?:提高|增加|提升|上升|\+)\s*(\d+)", t)
    if m:
        return _with_target({"op": "modify_max_hp", "mode": "add", "amount": int(m.group(1))}, target)
    m = re.fullmatch(r"(?:降低|减少|下调)\s*(\d+)\s*点?生命上限", t)
    if m:
        return _with_target({"op": "modify_max_hp", "mode": "add", "amount": -int(m.group(1))}, target)

    # ---- 伤害
    m = re.fullmatch(r"(造成|打出|施加|给予|受到|承受|吃)?\s*(\d+)\s*点?\s*(?:的)?\s*(?:伤害|伤害值)", t)
    if m:
        amount = int(m.group(2))
        if m.group(1) in ("受到", "承受", "吃"):
            # 「受到3点伤害」是自伤，不能落到卡牌目标上
            return _with_target({"op": "damage", "amount": amount}, target or "self")
        return _with_target({"op": "damage", "amount": amount}, target)

    # ---- 护盾
    m = re.fullmatch(r"(?:获得|得到|增加|加|施加)?\s*(\d+)\s*点?\s*(?:护盾|盾)", t)
    if m:
        return _with_target({"op": "shield", "amount": int(m.group(1))}, target)

    # ---- 能量
    m = re.fullmatch(r"(?:回能|回蓝)\s*(\d+)", t)
    if m:
        return _with_target({"op": "gain_energy", "amount": int(m.group(1))}, target)
    m = re.fullmatch(r"(?:回复|恢复|获得|补充|充能|加)\s*(\d+)\s*点?(?:能量|费用|费|能)", t)
    if m:
        return _with_target({"op": "gain_energy", "amount": int(m.group(1))}, target)
    m = re.fullmatch(r"(?:消耗|失去|扣除|支付)\s*(\d+)\s*点?(?:能量|费用|费|能)", t)
    if m:
        return _with_target({"op": "gain_energy", "amount": -int(m.group(1))}, target)

    # ---- 角色资源
    if RESOURCES:
        res_re = _alt(RESOURCES)
        m = re.fullmatch(r"(?:获得|得到|回复|恢复|补充|加)\s*(\d+)\s*点?\s*(" + res_re + r")", t)
        if m:
            return _with_target({"op": "gain_resource", "resource": m.group(2), "amount": int(m.group(1))},
                                target)
        m = re.fullmatch(r"(?:消耗|失去|扣除|支付)\s*(\d+)\s*点?\s*(" + res_re + r")", t)
        if m:
            return _with_target({"op": "gain_resource", "resource": m.group(2), "amount": -int(m.group(1))},
                                target)

    # ---- 治疗
    m = re.fullmatch(r"(?:治疗|回复|恢复|回血|加血|补血)\s*(\d+)\s*点?(?:生命|生命值|血)?", t)
    if m:
        return _with_target({"op": "heal", "amount": int(m.group(1))}, target)

    # ---- 抽牌 / 弃牌
    m = re.fullmatch(r"(?:抽|摸|抓)\s*(\d+)\s*张?(?:牌|卡)?", t)
    if m:
        return [{"op": "draw", "count": int(m.group(1))}]
    if re.fullmatch(r"(?:抽|摸|抓)\s*张?(?:牌|卡)", t):
        return [{"op": "draw", "count": 1}]
    m = re.fullmatch(r"(?:随机)?(?:弃|丢弃|弃置|扔掉)\s*(\d+)\s*张?(?:牌|卡)?", t)
    if m:
        return _with_target({"op": "discard", "count": int(m.group(1))}, target)

    # ---- 移动
    m = re.fullmatch(r"(?:前进|向前(?:移动)?|往前走)\s*(\d+)\s*格?", t)
    if m:
        return _move("forward", m.group(1), target)
    m = re.fullmatch(r"(?:后退|向后(?:移动)?|往后走)\s*(\d+)\s*格?", t)
    if m:
        return _move("backward", m.group(1), target)
    m = re.fullmatch(r"(?:击退|推开|推)\s*(\d+)\s*格?", t)
    if m:
        return _move("push", m.group(1), target)
    m = re.fullmatch(r"(?:拉近|拉过来|拽过来|拉)\s*(\d+)\s*格?", t)
    if m:
        return _move("pull", m.group(1), target)
    m = re.fullmatch(r"(?:冲刺|闪现|闪身|闪|位移|移动|跳)\s*(\d+)\s*格?", t)
    if m:
        return _move("dash", m.group(1), target)

    # ---- 移除状态
    if STATUS_ALIASES:
        st_re = _alt(STATUS_ALIASES.keys())
        m = re.fullmatch(r"(?:移除|解除|清除|驱散|净化)\s*(" + st_re + r")\s*(?:状态)?", t)
        if m:
            return _with_target({"op": "remove_status", "status": STATUS_ALIASES[m.group(1)]}, target)

    # ---- 数值修正
    stat_re = _alt(_STAT_MAP.keys())
    m = re.fullmatch(r"(\d+)\s*(?:回合|轮)内\s*(" + stat_re + r")\s*([+\-])\s*(\d+)", t)
    if m:
        sign = -1 if m.group(3) == "-" else 1
        return _with_target({"op": "add_modifier", "stat": _STAT_MAP[m.group(2)], "mode": "add",
                             "value": sign * int(m.group(4)), "duration_turns": int(m.group(1))}, target)
    m = re.fullmatch(r"(" + stat_re + r")\s*([+\-])\s*(\d+)\s*(?:点)?\s*(?:持续)?\s*(?:(\d+)\s*(?:回合|轮))?", t)
    if m:
        sign = -1 if m.group(2) == "-" else 1
        return _with_target({"op": "add_modifier", "stat": _STAT_MAP[m.group(1)], "mode": "add",
                             "value": sign * int(m.group(3)),
                             "duration_turns": int(m.group(4)) if m.group(4) else 1}, target)
    m = re.fullmatch(r"(?:获得|提升|提高|增加|加)\s*(\d+)\s*点?\s*(" + stat_re + r")\s*(?:(\d+)\s*(?:回合|轮))?", t)
    if m:
        return _with_target({"op": "add_modifier", "stat": _STAT_MAP[m.group(2)], "mode": "add",
                             "value": int(m.group(1)),
                             "duration_turns": int(m.group(3)) if m.group(3) else 1}, target)
    m = re.fullmatch(r"(?:降低|减少|减)\s*(\d+)\s*点?\s*(" + stat_re + r")\s*(?:(\d+)\s*(?:回合|轮))?", t)
    if m:
        value = -int(m.group(1))
        if _STAT_MAP[m.group(2)] == "damage_taken":
            value = int(m.group(1))
        return _with_target({"op": "add_modifier", "stat": _STAT_MAP[m.group(2)], "mode": "add",
                             "value": value,
                             "duration_turns": int(m.group(3)) if m.group(3) else 1}, target)

    # 「减伤2」= 受到的伤害 -2
    m = re.fullmatch(r"减伤\s*(\d+)\s*(?:点)?\s*(?:(\d+)\s*(?:回合|轮))?", t)
    if m:
        return _with_target({"op": "add_modifier", "stat": "damage_taken", "mode": "add",
                             "value": -int(m.group(1)),
                             "duration_turns": int(m.group(2)) if m.group(2) else 1}, target)

    # ---- 施加状态
    if STATUS_ALIASES:
        st_re = _alt(STATUS_ALIASES.keys())
        m = re.fullmatch(r"(?:施加|附加|获得|进入|处于)?\s*(" + st_re + r")\s*(?:状态)?\s*"
                         r"(?:持续\s*)?(?:(\d+)\s*(?:回合|轮))?\s*(?:(\d+)\s*层)?", t)
        if m:
            op = {"op": "apply_status", "status": STATUS_ALIASES[m.group(1)],
                  "duration_turns": int(m.group(2)) if m.group(2) else 1}
            if m.group(3) and int(m.group(3)) != 1:
                op["stacks"] = int(m.group(3))
            return _with_target(op, target)

    return None


# ------------------------------------------------------------------ 旧简写兼容

_LEGACY_TARGET = {
    "自己": "self", "自身": "self",
    "原卡施放者": "caster", "施放者": "caster",
    "全体敌方": "all_enemies", "所有敌人": "all_enemies",
    "全体友方": "all_allies",
    "最近敌方": "nearest_enemy", "最近敌人": "nearest_enemy",
    "随机敌方": "random_enemy",
    "任意敌方": "any_enemy", "单个敌方": "any_enemy",
    "相邻": {"side": "enemy", "range": 1, "select": "single"},
    "贴身": {"side": "enemy", "range": 1, "select": "single"},
}

_LEGACY_MOVE = {
    "冲刺": "dash", "前冲": "dash", "闪身": "dash",
    "击退": "push", "推开": "push",
    "拉近": "pull", "拉": "pull",
    "传送": "teleport", "前进": "forward", "后退": "backward",
}

_LEGACY_STAT = {
    "攻击": "damage_dealt", "造成伤害": "damage_dealt", "伤害": "damage_dealt",
    "受伤": "damage_taken", "受到伤害": "damage_taken", "减伤": "damage_taken",
}


def _legacy_target(text):
    t = (text or "").strip()
    if not t:
        return None
    if t in _LEGACY_TARGET:
        return _LEGACY_TARGET[t]
    m = re.fullmatch(r"(?:单体)?(?:敌方|敌人)(\d+)", t)
    if m:
        return {"side": "enemy", "range": int(m.group(1)), "select": "single"}
    if t in ("相邻", "贴身"):
        return {"side": "enemy", "range": 1, "select": "single"}
    return t


def legacy(text):
    """旧表格简写（伤害3@相邻 / 状态:眩晕/1 …）。认不出返回 None。"""
    t = (text or "").strip()
    if not t:
        return None

    m = re.fullmatch(r"(伤害|治疗|护盾|抽牌|抽|回能)\s*(\d+)\s*(?:@(.+))?", t)
    if m:
        kind = {"伤害": "damage", "治疗": "heal", "护盾": "shield",
                "抽牌": "draw", "抽": "draw", "回能": "gain_energy"}[m.group(1)]
        op = {"op": "draw", "count": int(m.group(2))} if kind == "draw" \
            else {"op": kind, "amount": int(m.group(2))}
        target = _legacy_target(m.group(3))
        if target is not None:
            op["target"] = target
        return [op]

    m = re.fullmatch(r"取消\s*[:：]\s*(\S+)", t)
    if m:
        return [{"op": "cancel", "reason": m.group(1)}]

    m = re.fullmatch(r"资源[:：]\s*([^/\s]+)\s*/\s*(-?\d+)", t)
    if m:
        return [{"op": "gain_resource", "resource": m.group(1), "amount": int(m.group(2))}]

    m = re.fullmatch(r"(前进|后退)\s*(\d+)", t)
    if m:
        return [{"op": "move", "mode": "forward" if m.group(1) == "前进" else "backward",
                 "distance": int(m.group(2))}]

    m = re.fullmatch(r"位移[:：]\s*([^/]+)\s*/\s*(\d+)", t)
    if m:
        return [{"op": "move", "mode": _LEGACY_MOVE.get(m.group(1).strip(), m.group(1).strip()),
                 "distance": int(m.group(2))}]

    m = re.fullmatch(r"状态[:：]\s*([^/]+)\s*/\s*(\d+)(?:\s*/\s*(\d+))?", t)
    if m:
        op = {"op": "apply_status", "status": STATUS_ALIASES.get(m.group(1).strip(), m.group(1).strip()),
              "duration_turns": int(m.group(2))}
        if m.group(3) and int(m.group(3)) != 1:
            op["stacks"] = int(m.group(3))
        return [op]

    m = re.fullmatch(r"移除[:：]\s*(.+)", t)
    if m:
        return [{"op": "remove_status", "status": STATUS_ALIASES.get(m.group(1).strip(), m.group(1).strip())}]

    m = re.fullmatch(r"修正[:：]\s*([^/]+)\s*/\s*(-?\d+)(?:\s*/\s*(-?\d+))?", t)
    if m:
        return [{"op": "add_modifier", "stat": _LEGACY_STAT.get(m.group(1).strip(), m.group(1).strip()),
                 "mode": "add", "value": int(m.group(2)),
                 "duration_turns": int(m.group(3)) if m.group(3) else 1}]

    return None


# ------------------------------------------------------------------ 句子

COND_LEAD = re.compile(r"^(?:如果|若|假如|倘若|只要|当)\s*(.+?)\s*(?:的时候|时)?\s*[,:]\s*(.+)$")


def _merge(cond, extra):
    if cond is None:
        return extra
    if extra is None:
        return cond
    return {"all": [cond, extra]}


def _new():
    return {"ops": [], "hooks": [], "keywords": [], "notes": []}


def _hint():
    return (
        "能用的写法：造成3点伤害 / 治疗3点生命 / 获得3点护盾 / 抽1张牌 / 弃1张牌 / "
        "获得1点能量 / 获得1点咒力 / 失去2点生命 / 前进2格 / 击退1格 / 位移:冲刺/1 / "
        "使敌人眩晕2回合 / 移除眩晕 / 攻击力+2 3回合 / 取消 / 复活2点生命 / "
        "处决生命低于30%的目标 / 如果生命值不高于6，获得3点护盾"
    )


def _clause(text, cond, out):
    t = text.strip(" ,:")
    if not t:
        return

    if _trigger(t, cond, out):
        return

    # 整句就是个词条名：自动归入「词条」列，不静默丢
    if t in KEYWORD_NAMES and t not in AMBIGUOUS_KEYWORDS:
        if t not in out["keywords"]:
            out["keywords"].append(t)
            out["notes"].append("「%s」是词条，已自动放进「词条」列" % t)
        return

    if "相杀" in t:
        raise CardTextError(
            "「%s」涉及相杀，相杀规则还没做。先把这张卡的其他部分写出来，相杀那条等规则定了再补。" % t)

    # 旧表格简写仍然认
    old = legacy(t)
    if old is not None:
        for op in old:
            if cond:
                op["when"] = cond
        out["ops"] += old
        return

    # 「直到回合结束」这类持续时间统一按 1 回合处理
    stripped = re.sub(r"(?:直到|直至|持续到)?(?:本|这)?回合(?:结束|末)$", "", t).strip()
    if stripped != t:
        out["notes"].append("「%s」按持续 1 回合处理" % t[len(stripped):])
        t = stripped
    if re.match(r"^(?:本|这)回合内", t):
        out["notes"].append("「本回合内」按持续 1 回合处理")
        t = re.sub(r"^(?:本|这)回合内\s*", "", t)

    # 「其 / 该目标」承接上一句的目标
    target = None
    m = _PRONOUN.match(t)
    if m and out.get("_last"):
        target = out["_last"]
        rest = t[m.end():]
    else:
        target, rest = take_target(t)

    rest = _FILLER.sub("", rest.replace("@", " ").strip())
    rest = rest.strip(" 的了")
    ops = verbs(rest, target)
    if ops is None:
        extra = ""
        if not re.search(r"\d", t):
            for word, tip in (("伤害", "伤害要写数值：造成3点伤害"),
                              ("护盾", "护盾要写数值：获得3点护盾"),
                              ("治疗", "治疗要写数值：治疗3点生命"),
                              ("抽", "抽牌要写数量：抽1张牌")):
                if word in t:
                    extra = " " + tip + "。"
                    break
        raise CardTextError("看不懂「%s」。%s%s" % (t, extra, _hint()))
    if target:
        out["_last"] = target
    for op in ops:
        if cond:
            op["when"] = cond
    out["ops"] += ops


_CLAUSE_SEP = re.compile(r",|然后|接着|之后|并且|同时|并")


def _trigger(seg, cond, out):
    """处理「命中时…」这类触发时机；不是触发句返回 False。"""
    for pat, event in TRIGGERS:
        m = re.match(pat, seg)
        if not m:
            continue
        rest = seg[m.end():].strip(" ,:")
        sub = _new()
        if rest:
            for clause in _CLAUSE_SEP.split(rest):
                _clause(clause, cond, sub)
        if not sub["ops"]:
            raise CardTextError("「%s」是触发时机，后面要写触发什么效果，例如：命中时抽1张牌" % seg[:m.end()])
        hook = {"on": event, "do": sub["ops"]}
        if cond:
            hook["when"] = cond
        out["hooks"].append(hook)
        out["keywords"] += [k for k in sub["keywords"] if k not in out["keywords"]]
        out["notes"] += sub["notes"]
        return True
    return False


def _looks_like_condition(text):
    """带条件的特征词。避免把「眩晕，抽1张牌」误当成条件。"""
    if re.search(r"[<>=]", text):
        return True
    for word in ("不高于", "不超过", "低于", "高于", "少于", "多于", "至少", "至多",
                 "等于", "一半", "半数", "数量", "人数", "个数"):
        if word in text:
            return True
    if re.match(r"^(?:处于|有|带有|拥有)\s*\S+", text):
        return True
    if re.fullmatch(r"(?:当前)?第\s*\d+\s*(?:回合|轮)", text):
        return True
    return False


def _segment(seg, cond, out):
    """一段（已按句号切开）文字：先看条件前缀，再看触发时机，最后按逗号分句。"""
    seg = seg.strip(" ,:")
    if not seg:
        return

    # 如果X：（a，b）—— 括号里的效果共用同一个条件，条件只判一次
    m = re.fullmatch(r"(?:如果|若|假如|倘若|当)?\s*(.+?)\s*[,:]\s*[（(](.+)[）)]", seg)
    if m:
        c = parse_condition(m.group(1))
        if c is not None:
            inner = _new()
            _seq(m.group(2), None, inner)
            if inner["ops"]:
                out["ops"].append({"op": "sequence", "when": c, "steps": inner["ops"]})
            out["hooks"] += inner["hooks"]
            out["notes"] += inner["notes"]
            return

    # 如果X，Y
    m = COND_LEAD.fullmatch(seg)
    if m:
        c = parse_condition(m.group(1))
        if c is not None:
            _segment(m.group(2), _merge(cond, c), out)
            return

    # X时，Y  /  X：Y
    for pat in (r"(.+?)\s*(?:的时候|时)\s*[,:]\s*(.+)", r"(.+?)\s*:\s*(.+)"):
        m = re.fullmatch(pat, seg)
        if not m:
            continue
        c = parse_condition(m.group(1))
        if c is not None:
            _segment(m.group(2), _merge(cond, c), out)
            return

    # X，Y —— 只有 X 明显是条件时才这么理解
    m = re.fullmatch(r"(.+?)\s*,\s*(.+)", seg)
    if m and _looks_like_condition(m.group(1)):
        c = parse_condition(m.group(1))
        if c is not None:
            _segment(m.group(2), _merge(cond, c), out)
            return

    if _trigger(seg, cond, out):
        return

    for clause in _CLAUSE_SEP.split(seg):
        _clause(clause, cond, out)


def _seq(text, cond, out):
    for seg in re.split(r"[。;\n]+", text):
        _segment(seg, cond, out)



def parse_effect(text):
    """卡面文字 -> {"ops": [...], "hooks": [...], "keywords": [...], "notes": [...]}"""
    load()
    raw = normalize(text).strip()
    result = _new()
    if not raw:
        return result
    if raw.startswith("["):
        try:
            data = json.loads(raw)
        except Exception as exc:
            raise CardTextError("这段 JSON 没写对：%s" % exc)
        if not isinstance(data, list):
            raise CardTextError("整段 JSON 必须是数组，例如 [{\"op\":\"damage\",\"amount\":3}]")
        result["ops"] = data
        return result
    _seq(raw, None, result)
    result.pop("_last", None)
    return result


# ------------------------------------------------------------------ 回写成人话
# 导出的表格里必须是人能读的中文；这里生成的文字都能被 parse_effect 再解析回来。

_TARGET_TEXT = {
    "self": "",
    "selected": "",
    "all_enemies": "全体敌人",
    "all_allies": "全体友方",
    "other_ally": "另一名友方",
    "nearest_enemy": "最近的敌人",
    "random_enemy": "随机的一名敌人",
    "any_enemy": "一名敌人",
    "caster": "原卡施放者",
}

_CMP_TEXT = {">=": "不低于", "<=": "不高于", "<": "低于", ">": "高于", "==": "等于"}

_MOVE_TEXT = {"forward": "前进", "backward": "后退", "push": "击退", "pull": "拉近", "dash": "冲刺"}

_STAT_TEXT = {"damage_dealt": "攻击力", "damage_taken": "受伤"}


def target_to_text(target):
    if target is None:
        return ""
    if isinstance(target, str):
        return _TARGET_TEXT.get(target, "")
    if isinstance(target, dict):
        rng = int(target.get("range", 1))
        if target.get("side") == "enemy":
            if rng <= 1:
                return "相邻的一名敌人"
            return "%d格内一名敌人" % rng
    return ""


def cond_to_text(cond):
    if not cond:
        return ""
    if isinstance(cond, dict) and "all" in cond:
        return "且".join(cond_to_text(c) for c in cond["all"])
    if isinstance(cond, dict) and "any" in cond:
        return "或".join(cond_to_text(c) for c in cond["any"])
    if not isinstance(cond, dict):
        return ""
    kind = str(cond.get("type", ""))
    cmp_text = _CMP_TEXT.get(str(cond.get("cmp", ">=")), "不低于")
    value = _num(cond.get("value", 0))
    if kind == "hp":
        return "生命值%s%s" % (cmp_text, value)
    if kind == "hp_pct":
        return "生命值%s%s%%" % (cmp_text, value)
    if kind == "energy":
        return "能量%s%s" % (cmp_text, value)
    if kind == "resource":
        return "%s%s%s" % (cond.get("resource", ""), cmp_text, value)
    if kind == "has_status":
        return "处于%s" % STATUS_NAMES.get(str(cond.get("status", "")), cond.get("status", ""))
    if kind == "round":
        return "第%s回合" % value
    if kind == "alive_count":
        return "敌人数量%s%s" % (cmp_text, value)
    return ""


def _num(value):
    try:
        f = float(value)
    except (TypeError, ValueError):
        return str(value)
    return str(int(f)) if f == int(f) else str(f)


def _lead(target, verb="对"):
    phrase = target_to_text(target)
    return ("%s%s" % (verb, phrase)) if phrase else ""


def op_to_text(op):
    kind = str(op.get("op", ""))
    target = op.get("target")

    if kind == "damage":
        return "%s造成%s点伤害" % (_lead(target), _num(op.get("amount", 0)))
    if kind == "drain":
        return "%s吸血%s" % (_lead(target), _num(op.get("amount", 0)))
    if kind == "lose_hp":
        return "%s失去%s点生命" % (_lead(target), _num(op.get("amount", 0)))
    if kind == "heal":
        return "%s治疗%s点生命" % (_lead(target), _num(op.get("amount", 0)))
    if kind == "shield":
        return "%s获得%s点护盾" % (_lead(target), _num(op.get("amount", 0)))
    if kind == "execute":
        return "%s处决生命低于%s%%的目标" % (_lead(target), _num(op.get("threshold", 0)))
    if kind == "revive":
        return "复活%s点生命" % _num(op.get("hp", 1))
    if kind == "modify_max_hp":
        value = int(op.get("amount", op.get("value", 0)))
        if value >= 0:
            return "生命上限+%d" % value
        return "降低%d点生命上限" % (-value)
    if kind == "gain_energy":
        value = int(op.get("amount", 0))
        return ("获得%d点能量" if value >= 0 else "消耗%d点能量") % abs(value)
    if kind == "gain_resource":
        value = int(op.get("amount", 0))
        return ("获得%d点%s" if value >= 0 else "消耗%d点%s") % (abs(value), op.get("resource", ""))
    if kind == "draw":
        return "抽%s张牌" % _num(op.get("count", op.get("amount", 1)))
    if kind == "discard":
        return "弃%s张牌" % _num(op.get("count", op.get("amount", 1)))
    if kind == "apply_status":
        name = STATUS_NAMES.get(str(op.get("status", "")), str(op.get("status", "")))
        text = "%s%s%s回合" % (_lead(target, "使"), name, _num(op.get("duration_turns", 1)))
        if int(op.get("stacks", 1)) != 1:
            text += "%d层" % int(op.get("stacks", 1))
        return text
    if kind == "remove_status":
        name = STATUS_NAMES.get(str(op.get("status", "")), str(op.get("status", "")))
        return "%s移除%s" % (_lead(target), name)
    if kind == "add_modifier":
        stat = _STAT_TEXT.get(str(op.get("stat", "")), str(op.get("stat", "")))
        return "%s%s%+d %s回合" % (_lead(target), stat, int(op.get("value", 0)),
                                   _num(op.get("duration_turns", 1)))
    if kind == "move":
        mode = str(op.get("mode", "dash"))
        if mode in _MOVE_TEXT:
            return "%s%s%s格" % (_lead(target, "将"), _MOVE_TEXT[mode], _num(op.get("distance", 1)))
        return "位移:%s/%s" % (mode, _num(op.get("distance", 1)))
    if kind == "cancel":
        reason = str(op.get("reason", ""))
        return "取消:%s" % reason if reason else "取消"
    raise ValueError("这个效果还不能用中文写：%s" % kind)


def _merge_cond(a, b):
    if not a:
        return b
    if not b:
        return a
    return {"all": [a, b]}


def _flatten(ops):
    """把 sequence 展开成带 when 的普通效果。

    只有当「条件只判一次」和「每个效果各自判」结果一样时才展开：
    带 when 且多步的 sequence 展开后条件会被重复求值（比如花掉资源后第二段就不满足了），
    这种必须保留原样，交给 JSON 列，不能拍平。
    """
    out = []
    for op in ops:
        if not isinstance(op, dict):
            raise ValueError("效果里有非对象元素")
        if op.get("op") == "sequence":
            base = op.get("when")
            steps = op.get("steps") or []
            if not steps:
                raise ValueError("sequence 没有步骤")
            if base and len(steps) > 1:
                raise ValueError("带条件的多步效果要保留顺序，只能用 JSON 写")
            for sub in steps:
                if not isinstance(sub, dict):
                    raise ValueError("sequence 步骤里有非对象元素")
                item = dict(sub)
                item["when"] = _merge_cond(base, item.get("when"))
                out.append(item)
        else:
            out.append(dict(op))
    return out


def ops_to_text(ops):
    """效果列表 -> 中文卡面。写不出来的抛 ValueError（调用方退回 JSON）。"""
    load()
    ops = ops or []
    # 单个「带条件的整组效果」用括号写回去，保证条件只判一次
    if len(ops) == 1 and isinstance(ops[0], dict) and ops[0].get("op") == "sequence":
        seq = ops[0]
        steps = seq.get("steps") or []
        head = cond_to_text(seq.get("when"))
        if head and len(steps) > 1 and all(isinstance(s, dict) and not s.get("when") for s in steps):
            return "如果%s：（%s）" % (head, "，".join(op_to_text(s) for s in steps))

    items = _flatten(ops)
    parts = []
    i = 0
    while i < len(items):
        when = items[i].get("when")
        if when:
            group = []
            while i < len(items) and items[i].get("when") == when:
                group.append(items[i])
                i += 1
            head = cond_to_text(when)
            if not head:
                raise ValueError("条件写不成中文")
            body = "，".join(op_to_text(o) for o in group)
            parts.append("如果%s，%s" % (head, body))
        else:
            parts.append(op_to_text(items[i]))
            i += 1
    return "，".join(parts)


_HOOK_HEAD = {"hit": "命中时", "card_resolved": "打出时"}


def hook_to_text(hook):
    """触发钩子 -> 「命中时抽1张牌」；表达不了返回 None。"""
    if not isinstance(hook, dict):
        return None
    head = _HOOK_HEAD.get(str(hook.get("on", "")))
    if not head:
        return None
    do = hook.get("do") or []
    if not do:
        return None
    try:
        body = ops_to_text(do)
    except ValueError:
        return None
    when = hook.get("when")
    if when:
        prefix = cond_to_text(when)
        if not prefix:
            return None
        return "如果%s，%s%s" % (prefix, head, body)
    return head + body
