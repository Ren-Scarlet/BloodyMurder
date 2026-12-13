# -*- coding: utf-8 -*-
"""卡面解析自检：python tools/cards/test_nl.py

改了 nl.py 之后跑一下，保证老句式没被改坏。
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import nl  # noqa: E402

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DATA_DIR = os.path.join(ROOT, "data")
CHAR_DIR = os.path.join(ROOT, "characters")

PASSED = 0
FAILED = 0


def check(cond, label, detail=""):
    global PASSED, FAILED
    if cond:
        PASSED += 1
    else:
        FAILED += 1
        print("  失败：%s%s" % (label, ("\n        " + detail) if detail else ""))


def expect(text, ops, hooks=None):
    try:
        eff = nl.parse_effect(text)
    except Exception as exc:
        check(False, text, "报错：%s" % exc)
        return
    check(eff["ops"] == ops, text,
          "期望 %s\n        实际 %s" % (json.dumps(ops, ensure_ascii=False),
                                    json.dumps(eff["ops"], ensure_ascii=False)))
    if hooks is not None:
        check(eff["hooks"] == hooks, text + "（触发）",
              json.dumps(eff["hooks"], ensure_ascii=False))


def expect_error(text):
    try:
        nl.parse_effect(text)
    except nl.CardTextError:
        check(True, text)
        return
    check(False, text, "这句应该报错，但被解析了")


def main():
    nl.load()
    adj = {"side": "enemy", "range": 1, "select": "single"}

    # ---- 基础效果
    expect("造成3点伤害", [{"op": "damage", "amount": 3}])
    expect("造成三点伤害", [{"op": "damage", "amount": 3}])
    expect("对相邻的一名敌人造成3点伤害", [{"op": "damage", "amount": 3, "target": adj}])
    expect("对0-1格内一名敌人造成3点伤害", [{"op": "damage", "amount": 3, "target": adj}])
    expect("对所有敌人造成2点伤害", [{"op": "damage", "amount": 2, "target": "all_enemies"}])
    expect("对最近的敌人造成5点伤害", [{"op": "damage", "amount": 5, "target": "nearest_enemy"}])
    expect("随机对一名敌人造成2点伤害", [{"op": "damage", "amount": 2, "target": "random_enemy"}])
    expect("受到3点伤害", [{"op": "damage", "amount": 3, "target": "self"}])
    expect("治疗3点生命", [{"op": "heal", "amount": 3}])
    expect("获得3点护盾", [{"op": "shield", "amount": 3}])
    expect("抽1张牌", [{"op": "draw", "count": 1}])
    expect("抽一张牌", [{"op": "draw", "count": 1}])
    expect("弃2张牌", [{"op": "discard", "count": 2}])
    expect("获得2点能量", [{"op": "gain_energy", "amount": 2}])
    expect("消耗2点能量", [{"op": "gain_energy", "amount": -2}])
    expect("获得1点咒力", [{"op": "gain_resource", "resource": "咒力", "amount": 1}])
    expect("失去2点生命", [{"op": "lose_hp", "amount": 2}])
    expect("吸血3", [{"op": "drain", "amount": 3, "ratio": 1.0}])
    expect("处决生命低于30%的目标", [{"op": "execute", "threshold": 30.0}])
    expect("复活2点生命", [{"op": "revive", "hp": 2}])
    expect("生命上限+2", [{"op": "modify_max_hp", "mode": "add", "amount": 2}])
    expect("取消", [{"op": "cancel", "reason": "card"}])

    # ---- 连续效果
    expect("造成3点伤害并抽1张牌", [{"op": "damage", "amount": 3}, {"op": "draw", "count": 1}])
    expect("前进2格，然后对相邻的一名敌人造成3点伤害",
           [{"op": "move", "mode": "forward", "distance": 2},
            {"op": "damage", "amount": 3, "target": adj}])
    expect("对全体敌人造成1点伤害，并使其定身1回合",
           [{"op": "damage", "amount": 1, "target": "all_enemies"},
            {"op": "apply_status", "status": "root", "duration_turns": 1, "target": "all_enemies"}])
    expect("击退敌人1格", [{"op": "move", "mode": "push", "distance": 1, "target": "any_enemy"}])

    # ---- 状态与修正
    expect("使相邻的敌人眩晕1回合",
           [{"op": "apply_status", "status": "stun", "duration_turns": 1, "target": adj}])
    expect("移除眩晕", [{"op": "remove_status", "status": "stun"}])
    expect("攻击力+2 3回合",
           [{"op": "add_modifier", "stat": "damage_dealt", "mode": "add",
             "value": 2, "duration_turns": 3}])
    expect("减伤2 1回合",
           [{"op": "add_modifier", "stat": "damage_taken", "mode": "add",
             "value": -2, "duration_turns": 1}])

    # ---- 条件
    when_hp = {"type": "hp", "cmp": "<=", "value": 6}
    expect("如果生命值不高于6，获得3点护盾", [{"op": "shield", "amount": 3, "when": when_hp}])
    expect("生命值不高于6：获得3点护盾", [{"op": "shield", "amount": 3, "when": when_hp}])
    expect("生命值低于一半时，攻击力+2持续2回合",
           [{"op": "add_modifier", "stat": "damage_dealt", "mode": "add", "value": 2,
             "duration_turns": 2, "when": {"type": "hp_pct", "cmp": "<=", "value": 50}}])
    expect("如果咒力不低于3，造成5点伤害",
           [{"op": "damage", "amount": 5,
             "when": {"type": "resource", "resource": "咒力", "cmp": ">=", "value": 3}}])

    # ---- 触发时机
    expect("命中时抽1张牌", [],
           [{"on": "hit", "do": [{"op": "draw", "count": 1}]}])

    # ---- 词条
    eff = nl.parse_effect("先制，前进2格，对相邻的一名敌人造成3点伤害")
    check(eff["keywords"] == ["先制"], "词条自动归位", str(eff["keywords"]))

    # ---- 应该报错
    expect_error("打三下")
    expect_error("造成伤害")
    expect_error("处决")

    # ---- 老简写仍能用
    expect("伤害3@相邻", [{"op": "damage", "amount": 3, "target": adj}])
    expect("状态:眩晕/1", [{"op": "apply_status", "status": "stun", "duration_turns": 1}])

    # ---- 全量往返：现有卡翻译成人话再读回来，文字必须稳定
    files = [os.path.join(DATA_DIR, "cards.json")]
    if os.path.isdir(CHAR_DIR):
        for name in sorted(os.listdir(CHAR_DIR)):
            files.append(os.path.join(CHAR_DIR, name, "cards.json"))
    total = 0
    for path in files:
        if not os.path.exists(path):
            continue
        data = json.load(open(path, encoding="utf-8"))
        for cid, card in data.items():
            ops = card.get("ops") or []
            total += 1
            try:
                text1 = nl.ops_to_text(ops)
            except ValueError:
                continue  # 只能用 JSON 写的卡，跳过
            try:
                again = nl.parse_effect(text1)["ops"]
                text2 = nl.ops_to_text(again)
            except Exception as exc:
                check(False, "往返 %s" % cid, str(exc))
                continue
            check(text1 == text2, "往返 %s" % cid,
                  "%s\n        %s" % (text1, text2))

    print("卡面解析自检：通过 %d / %d（其中现有卡往返 %d 张）" % (PASSED, PASSED + FAILED, total))
    return 0 if FAILED == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
