# -*- coding: utf-8 -*-
"""
卡牌表格工具：data/cards.csv <-> JSON

用法：
  python tools/cards/cards_tool.py export    # JSON -> 表格（第一次用）
  python tools/cards/cards_tool.py build     # 表格 -> JSON（改完卡用这个）
  python tools/cards/cards_tool.py check     # 只检查表格，不写文件

规则：
  - 一行一张卡；"归属"填角色 id 就写进 characters/<id>/cards.json，留空进全局 data/cards.json
  - "卡图"留空会自动找 data/<id>.jpg/png/webp；也可以填 data/xxx.png
  - "效果"列直接写中文卡面，例如：对相邻的一名敌人造成3点伤害，抽1张牌
  - 读不懂会明确报出是哪一句；复杂结构（派生/响应/触发）放"高级(JSON)"列
"""
import csv
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nl  # noqa: E402  卡面中文解析器

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DATA_DIR = os.path.join(ROOT, "data")
CHAR_DIR = os.path.join(ROOT, "characters")
CSV_PATH = os.path.join(DATA_DIR, "cards.csv")
GLOBAL_JSON = os.path.join(DATA_DIR, "cards.json")
IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".webp")

HEADERS = ["编号", "名称", "费用", "等级", "类型", "词条", "标签", "射程", "目标", "效果", "描述", "归属", "卡图", "高级(JSON)"]

TARGET_OUT = {
    "self": "自己",
    "caster": "原卡施放者",
    "all_enemies": "全体敌方",
    "nearest_enemy": "最近敌方",
    "random_enemy": "随机敌方",
    "any_enemy": "任意敌方",
    "all_allies": "全体友方",
    "other_ally": "另一友方",
}
TARGET_IN = {
    "自己": "self", "自身": "self",
    "原卡施放者": "caster", "施放者": "caster",
    "全体敌方": "all_enemies", "所有敌人": "all_enemies",
    "最近敌方": "nearest_enemy", "最近敌人": "nearest_enemy",
    "随机敌方": "random_enemy",
    "任意敌方": "any_enemy", "单个敌方": "any_enemy",
    "全体友方": "all_allies",
}

# ---------------------------------------------------------------- 中文对照
# 表格里全用中文填，编译时翻成内部字段

TYPE_IN = {
    "攻击": "attack", "攻击卡": "attack",
    "技能": "ability", "能力": "ability",
    "法术": "spell", "魔法": "spell",
    "被动": "passive",
    "attack": "attack", "ability": "ability", "spell": "spell", "passive": "passive",
}
TYPE_OUT = {"attack": "攻击", "ability": "技能", "spell": "法术", "passive": "被动"}

STAT_IN = {
    "攻击": "damage_dealt", "造成伤害": "damage_dealt", "伤害": "damage_dealt",
    "受伤": "damage_taken", "受到伤害": "damage_taken", "减伤": "damage_taken",
}
STAT_OUT = {"damage_dealt": "攻击", "damage_taken": "受伤"}

MOVE_IN = {
    "冲刺": "dash", "前冲": "dash", "闪身": "dash",
    "击退": "push", "推开": "push",
    "拉近": "pull", "拉": "pull",
    "传送": "teleport",
    "前进": "forward", "后退": "backward",
}
MOVE_OUT = {"dash": "冲刺", "push": "击退", "pull": "拉近",
            "teleport": "传送", "forward": "前进", "backward": "后退"}

STATUS_ALIASES = {}   # 中文名 / id -> id
STATUS_OUT = {}       # id -> 中文名
TRAIT_ALIASES = {}
TRAIT_OUT = {}


def load_aliases():
    """把 statuses.json / traits.json 的中文名也认作合法写法"""
    for fname, aliases, out in (
        ("statuses.json", STATUS_ALIASES, STATUS_OUT),
        ("traits.json", TRAIT_ALIASES, TRAIT_OUT),
    ):
        path = os.path.join(DATA_DIR, fname)
        if not os.path.exists(path):
            continue
        try:
            data = json.load(open(path, encoding="utf-8"))
        except Exception:
            continue
        for sid, s in data.items():
            sid = str(sid)
            aliases[sid] = sid
            name = str(s.get("name", sid)) if isinstance(s, dict) else sid
            aliases[name] = sid
            out[sid] = name
    nl.load(force=True)


def cn(table, key, default=None):
    return table.get(str(key), str(key) if default is None else default)


# ------------------------------------------------------------------ 目标

def target_from_text(text):
    t = (text or "").strip()
    if not t:
        return None
    if t in TARGET_IN:
        return TARGET_IN[t]
    # 单体敌方1 / 敌方2 / 相邻
    m = re.fullmatch(r"(?:单体)?(?:敌方|敌人)(\d+)", t)
    if m:
        return {"side": "enemy", "range": int(m.group(1)), "select": "single"}
    if t in ("相邻", "贴身"):
        return {"side": "enemy", "range": 1, "select": "single"}
    if t.startswith("{") or t.startswith("["):
        return json.loads(t)
    return t


def target_to_text(target):
    if target is None:
        return ""
    if isinstance(target, str):
        return TARGET_OUT.get(target, target)
    if isinstance(target, dict):
        if target.get("side") == "enemy" and target.get("select") == "single" and "range" in target:
            return "单体敌方%s" % target["range"]
        return json.dumps(target, ensure_ascii=False)
    return str(target)


# ------------------------------------------------------------------ 效果简写

def _target_suffix(target):
    if target is None:
        return ""
    if isinstance(target, str):
        if target == "selected":
            return ""
        return "@" + TARGET_OUT.get(target, target)
    if isinstance(target, dict):
        if target.get("side") == "enemy" and target.get("range") == 1 and target.get("select") == "single":
            return "@相邻"
        if target.get("side") == "enemy" and target.get("select") == "single" and "range" in target:
            return "@敌方%s" % target["range"]
        return "@" + json.dumps(target, ensure_ascii=False)
    return "@" + str(target)


def parse_ops(text):
    """旧接口：只要效果列表。真正的解析在 nl 模块。"""
    return nl.parse_effect(text)["ops"]


def op_to_text(op):
    kind = op.get("op", "")
    suffix = _target_suffix(op.get("target"))
    if kind in ("damage", "heal", "shield"):
        name = {"damage": "伤害", "heal": "治疗", "shield": "护盾"}[kind]
        return "%s%s%s" % (name, op.get("amount", 0), suffix)
    if kind == "draw":
        return "抽%s" % op.get("count", op.get("amount", 1))
    if kind == "gain_energy":
        return "回能%s" % op.get("amount", 0)
    if kind == "gain_resource":
        return "资源:%s/%s" % (op.get("resource", ""), op.get("amount", 0))
    if kind == "move":
        mode = op.get("mode", "dash")
        if mode == "forward":
            return "前进%s" % op.get("distance", 1)
        if mode == "backward":
            return "后退%s" % op.get("distance", 1)
        return "位移:%s/%s" % (cn(MOVE_OUT, mode), op.get("distance", 1))
    if kind == "apply_status":
        st = cn(STATUS_OUT, op.get("status", ""))
        if op.get("stacks", 1) != 1:
            return "状态:%s/%s/%s" % (st, op.get("duration_turns", 1), op.get("stacks"))
        return "状态:%s/%s" % (st, op.get("duration_turns", 1))
    if kind == "remove_status":
        return "移除:%s" % cn(STATUS_OUT, op.get("status", ""))
    if kind == "add_modifier":
        return "修正:%s/%s/%s" % (cn(STAT_OUT, op.get("stat", "")),
                                   op.get("value", 0), op.get("duration_turns", 1))
    if kind == "lose_hp":
        return "失去%s点生命%s" % (op.get("amount", 0), suffix)
    if kind == "drain":
        return "吸血%s%s" % (op.get("amount", 0), suffix)
    if kind == "execute":
        return "处决生命低于%s%%的目标%s" % (_num(op.get("threshold", 0)), suffix)
    if kind == "revive":
        return "复活%s点生命" % op.get("hp", 1)
    if kind == "modify_max_hp":
        return "生命上限%+d" % int(op.get("amount", op.get("value", 0)))
    if kind == "cancel":
        return "取消"
    raise ValueError("不可简写")


def _num(value):
    """30.0 -> 30，30.5 保留小数"""
    try:
        f = float(value)
    except (TypeError, ValueError):
        return str(value)
    return str(int(f)) if f == int(f) else str(f)


def ops_to_text(ops):
    if not ops:
        return ""
    try:
        return nl.ops_to_text(ops)
    except Exception:
        return json.dumps(ops, ensure_ascii=False)


# ------------------------------------------------------------------ 导出

def find_image(card_id, card):
    img = str(card.get("image", ""))
    base = os.path.basename(img) if img else ""
    if base and base != "":
        return base
    for ext in IMAGE_EXTS:
        if os.path.exists(os.path.join(DATA_DIR, card_id + ext)):
            return card_id + ext
    return ""


def collect_cards():
    """返回 [(card, owner)]，owner 为空表示全局卡"""
    rows = []
    if os.path.exists(GLOBAL_JSON):
        data = json.load(open(GLOBAL_JSON, encoding="utf-8"))
        for cid, card in data.items():
            rows.append((card, ""))
    if os.path.isdir(CHAR_DIR):
        for name in sorted(os.listdir(CHAR_DIR)):
            path = os.path.join(CHAR_DIR, name, "cards.json")
            if not os.path.exists(path):
                continue
            data = json.load(open(path, encoding="utf-8"))
            for cid, card in data.items():
                # 归属用目录名，保证 build 能原路写回（目录名与角色 id 可能不同）
                rows.append((card, name))
    return rows


def do_export():
    load_aliases()
    rows = collect_cards()
    with open(CSV_PATH, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(HEADERS)
        for card, owner in rows:
            cid = str(card.get("id", ""))
            advanced = {}
            for key in ("derive", "conditionals", "reaction"):
                if card.get(key):
                    advanced[key] = card[key]
            # 触发时机：能写成「命中时抽1张牌」的就放效果列，写不了才留 JSON
            effect = ops_to_text(card.get("ops", []))
            kept_hooks = []
            extra = []
            for hook in card.get("hooks", []) or []:
                text = nl.hook_to_text(hook)
                if text:
                    extra.append(text)
                else:
                    kept_hooks.append(hook)
            if kept_hooks:
                advanced["hooks"] = kept_hooks
            if extra:
                effect = "，".join([p for p in [effect] + extra if p])
            if card.get("speed"):
                advanced["speed"] = card["speed"]
            if card.get("unplayable"):
                advanced["unplayable"] = True
            if card.get("once_per_turn"):
                advanced["once_per_turn"] = True
            if card.get("exhaust"):
                advanced["exhaust"] = True
            w.writerow([
                cid,
                card.get("name", ""),
                card.get("cost", 0),
                card.get("level", 1),
                cn(TYPE_OUT, card.get("type", "ability"), "技能"),
                "，".join(card.get("keywords", [])),
                "，".join(card.get("tags", [])),
                card.get("range", 0),
                target_to_text(card.get("target")),
                effect,
                card.get("text", ""),
                owner,
                find_image(cid, card),
                json.dumps(advanced, ensure_ascii=False) if advanced else "",
            ])
    print("已导出 %d 张卡 -> %s" % (len(rows), CSV_PATH))
    print("用 Excel/WPS 打开它，改完执行：python tools/cards/cards_tool.py build")


# ------------------------------------------------------------------ 编译

def load_rows():
    for enc in ("utf-8-sig", "utf-8", "gbk"):
        try:
            with open(CSV_PATH, encoding=enc, newline="") as f:
                return list(csv.DictReader(f))
        except UnicodeDecodeError:
            continue
    raise SystemExit("CSV 编码识别失败，请另存为 UTF-8")


def build_card(row, lineno, errors, notes=None):
    cid = (row.get("编号") or row.get("id") or "").strip()
    if not cid:
        errors.append("第 %d 行缺少「编号」" % lineno)
        return None, ""
    if re.search(r"\s", cid):
        errors.append("第 %d 行编号不能有空格：%s" % (lineno, cid))
    card = {"id": cid, "name": (row.get("名称") or cid).strip()}
    try:
        card["cost"] = int((row.get("费用") or "0").strip() or 0)
        card["level"] = max(1, int((row.get("等级") or "1").strip() or 1))
        card["range"] = int((row.get("射程") or "0").strip() or 0)
    except ValueError:
        errors.append("第 %d 行费用/等级/射程必须是数字" % lineno)
        return None, ""
    raw_type = (row.get("类型") or "技能").strip() or "技能"
    card["type"] = TYPE_IN.get(raw_type, raw_type)
    kws = (row.get("词条") or "").replace("，", ",").replace("、", ",")
    card["keywords"] = [k.strip() for k in kws.split(",") if k.strip()]
    tags = (row.get("标签") or "").replace("，", ",").replace("、", ",")
    card["tags"] = [k.strip() for k in tags.split(",") if k.strip()]
    tgt = target_from_text(row.get("目标"))
    if tgt is not None:
        card["target"] = tgt
    try:
        eff = nl.parse_effect(row.get("效果"))
    except nl.CardTextError as exc:
        errors.append("第 %d 行（%s）效果看不懂：%s" % (lineno, cid, exc))
        return None, ""
    card["ops"] = eff["ops"]
    if eff["hooks"]:
        card["hooks"] = eff["hooks"]
    for word in eff["keywords"]:
        if word not in card["keywords"]:
            card["keywords"].append(word)
    if notes is not None:
        for note in eff["notes"]:
            notes.append("第 %d 行（%s）%s" % (lineno, cid, note))
    card["text"] = (row.get("描述") or "").strip()
    image = (row.get("卡图") or "").strip()
    if not image:
        for ext in IMAGE_EXTS:
            if os.path.exists(os.path.join(DATA_DIR, cid + ext)):
                image = cid + ext
                break
    if image:
        card["image"] = image if image.startswith("res://") else "res://data/" + image
    adv = (row.get("高级(JSON)") or "").strip()
    if adv:
        try:
            extra = json.loads(adv)
            if isinstance(extra, dict):
                more_hooks = extra.pop("hooks", None)
                card.update(extra)
                if more_hooks:
                    card["hooks"] = list(card.get("hooks") or []) + list(more_hooks)
        except Exception as exc:
            errors.append("第 %d 行（%s）高级 JSON 有误：%s" % (lineno, cid, exc))
            return None, ""
    return card, (row.get("归属") or "").strip()


def do_build(check_only=False):
    load_aliases()
    rows = load_rows()
    errors = []
    notes = []
    cards = []
    groups = {"": {}}
    seen = {}
    for i, row in enumerate(rows, start=2):
        card, owner = build_card(row, i, errors, notes)
        if card is None:
            continue
        cid = card["id"]
        if cid in seen:
            errors.append("id 重复：%s（第 %d 行与第 %d 行）" % (cid, seen[cid], i))
            continue
        seen[cid] = i
        groups.setdefault(owner, {})[cid] = card
        cards.append((i, card))

    if errors:
        print("发现 %d 个问题，未写入：" % len(errors))
        for e in errors:
            print("  -", e)
        return 1

    for note in notes:
        print("  提示", note)

    if check_only:
        print("\n逐条回读（确认我理解的和你想的一致）：")
        for lineno, card in cards:
            hooks = " ［触发］" + json.dumps(card["hooks"], ensure_ascii=False) if card.get("hooks") else ""
            print("  第 %-3d 行 %-12s %s%s" % (lineno, card.get("name", ""),
                                              ops_to_text(card.get("ops", [])) or "（无效果）", hooks))
        print("\n表格检查通过：%d 张卡，归属 %d 个来源" % (len(seen), len(groups)))
        return 0

    # 全局卡
    with open(GLOBAL_JSON, "w", encoding="utf-8") as f:
        json.dump(groups.get("", {}), f, ensure_ascii=False, indent=2)
        f.write("\n")
    written = ["data/cards.json"]
    # 角色专属卡
    for owner, cards in groups.items():
        if not owner:
            continue
        d = os.path.join(CHAR_DIR, owner)
        if not os.path.isdir(d):
            print("  跳过：角色目录不存在 characters/%s" % owner)
            continue
        with open(os.path.join(d, "cards.json"), "w", encoding="utf-8") as f:
            json.dump(cards, f, ensure_ascii=False, indent=2)
            f.write("\n")
        written.append("characters/%s/cards.json" % owner)
    print("已写回 %d 个文件：%s" % (len(written), "、".join(written)))
    print("下一步：跑内容校验 + 冒烟测试")
    return 0


def do_parse(text):
    """单独试一句话怎么被理解：python tools/cards/cards_tool.py 解释 "对相邻敌人造成3点伤害" """
    load_aliases()
    if not (text or "").strip():
        print("用法：python tools/cards/cards_tool.py 解释 \"对相邻敌人造成3点伤害\"")
        return 1
    try:
        eff = nl.parse_effect(text)
    except nl.CardTextError as exc:
        print("看不懂：%s" % exc)
        return 1
    print("效果 ops :", json.dumps(eff["ops"], ensure_ascii=False, indent=2))
    if eff["hooks"]:
        print("触发时机 :", json.dumps(eff["hooks"], ensure_ascii=False))
    if eff["keywords"]:
        print("词条     :", "，".join(eff["keywords"]))
    for note in eff["notes"]:
        print("提示     :", note)
    return 0


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "help"
    if cmd == "export":
        return do_export()
    if cmd == "build":
        return do_build(False)
    if cmd == "check":
        return do_build(True)
    if cmd in ("解释", "parse"):
        return do_parse(sys.argv[2] if len(sys.argv) > 2 else "")
    print(__doc__)
    return 0


if __name__ == "__main__":
    sys.exit(main() or 0)
