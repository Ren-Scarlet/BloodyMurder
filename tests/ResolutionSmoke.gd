extends SceneTree
#
# 结算事务冒烟测试：验证「一张卡对多个响应者依次一对一结算」。
# 运行：
#   Godot_v4.x --headless --path G:/游戏制作/ACG_Client -s res://tests/ResolutionSmoke.gd
#
# 覆盖：
#   1. 原目标 + 响应参战者都吃伤害，响应者反击落地
#   2. 前置效果（前进/抽牌）只执行一次
#   3. 队友用能力卡响应不参战、不被卷入伤害
#   4. 位移把攻击者推远后，后续单元重判距离并跳过
#   5. 队友不能用攻击卡响应
#   6. 见切取消发生在卡效果之前，取消后不抽牌

const ContentDBScript = preload("res://core/battle/BattleContentDB.gd")
const RulesScript = preload("res://core/battle/BattleRules.gd")
const KernelScript = preload("res://core/battle/BattleKernel.gd")

var db
var passed := 0
var failed := 0
var _respond: Dictionary = {}


func _initialize() -> void:
	print("=== 结算事务测试 ===")
	db = ContentDBScript.new()
	db.load_all()
	_install_cards()
	_test_multi_reactor()
	_test_clash_damage_comparison()
	_test_front_effects_once()
	_test_push_breaks_range()
	_test_evade_rechecks_range()
	_test_drag_and_jump_keywords()
	_test_drag_interference_priority()
	_test_ranged_drag_uses_remaining_range()
	_test_rush_moves_in_damage_phase()
	_test_retreat_direction()
	_test_intercept_and_teleport()
	_test_ally_strike_blocked()
	_test_counter_cancels_before_effects()
	_test_damage_response_window()
	_test_mutual_kill()
	_test_follow_up_async()
	_test_follow_up_cancel_and_unmatched()
	_test_follow_up_multi_target_and_chain()
	print("--------------------------------")
	print("通过 %d / %d" % [passed, passed + failed])
	quit(0 if failed == 0 else 1)


# ---------------------------------------------------------------- 测试卡

func _install_cards() -> void:
	_card("template_counter", {
		"name": "测试见切", "cost": 1, "level": 1,
		"type": "ability", "tags": ["响应", "防御"], "keywords": [],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 1},
		"ops": [{"op": "cancel", "reason": "test_counter"}]
	})
	_card("t_strike", {
		"name": "测试突进", "cost": 1, "level": 1, "range": 0,
		"type": "attack", "tags": ["攻击", "移动"], "keywords": [],
		"target": "self",
		"ops": [
			{"op": "move", "mode": "forward", "distance": 1},
			{"op": "draw", "count": 1},
			{"op": "damage", "amount": 3,
				"target": {"side": "enemy", "range": 2, "select": "single"}}
		]
	})
	_card("t_riposte", {
		"name": "测试反击", "cost": 1, "level": 1, "range": 0,
		"type": "ability", "tags": ["响应", "攻击"], "keywords": [],
		"target": "self", "unplayable": true,
		"ops": [{"op": "damage", "amount": 2, "target": "caster"}],
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 1}
	})
	_card("t_retreat", {
		"name": "测试后退", "cost": 1, "level": 1, "range": 4,
		"type": "attack", "tags": ["攻击", "移动"], "keywords": ["后退"],
		"target": {"side": "enemy", "range": 4, "select": "single"},
		"ops": [
			{"op": "move", "distance": 2},
			{"op": "damage", "amount": 1, "target": {"side": "enemy", "range": 4, "select": "single"}}
		]
	})
	_card("t_rush", {
		"name": "测试突进", "cost": 1, "level": 1, "range": 4,
		"type": "attack", "tags": ["攻击", "移动"], "keywords": ["突进"],
		"target": {"side": "enemy", "range": 4, "select": "single"},
		"ops": [
			{"op": "move", "distance": 1},
			{"op": "damage", "amount": 1, "target": {"side": "enemy", "range": 2, "select": "single"}}
		]
	})
	_card("t_ranged_drag", {
		"name": "测试远程拖拽", "cost": 1, "level": 1, "range": 5,
		"type": "attack", "tags": ["攻击", "移动"], "keywords": ["拖拽", "远程攻击"],
		"target": {"side": "enemy", "range": 5, "select": "single"},
		"ops": [
			{"op": "move", "mode": "forward", "distance": 1},
			{"op": "damage", "amount": 1, "target": {"side": "enemy", "range": 5, "select": "single"}}
		]
	})
	_card("t_drag", {
		"name": "测试拖拽", "cost": 1, "level": 1, "range": 4,
		"type": "attack", "tags": ["攻击", "移动"], "keywords": ["拖拽"],
		"target": {"side": "enemy", "range": 4, "select": "single"},
		"ops": [
			{"op": "move", "mode": "forward", "distance": 2},
			{"op": "damage", "amount": 1, "target": {"side": "enemy", "range": 4, "select": "single"}}
		]
	})
	_card("t_jump", {
		"name": "测试跳跃", "cost": 1, "level": 1, "range": 4,
		"type": "attack", "tags": ["攻击", "移动"], "keywords": ["跳跃"],
		"target": {"side": "enemy", "range": 4, "select": "single"},
		"ops": [
			{"op": "move", "distance": 1},
			{"op": "damage", "amount": 1, "target": {"side": "enemy", "range": 1, "select": "single"}}
		]
	})
	_card("t_intercept", {
		"name": "测试拦截", "cost": 1, "level": 1, "range": 4,
		"type": "attack", "tags": ["攻击"], "keywords": ["拦截"],
		"target": {"side": "enemy", "range": 4, "select": "single"},
		"ops": [{"op": "damage", "amount": 1, "target": "selected"}]
	})
	_card("t_move_response", {
		"name": "测试移动响应", "cost": 1, "level": 1,
		"type": "ability", "tags": ["响应", "攻击"], "keywords": [],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 1},
		"ops": [{"op": "move", "mode": "dash", "distance": 2}]
	})
	_card("t_teleport_response", {
		"name": "测试瞬移响应", "cost": 1, "level": 1,
		"type": "ability", "tags": ["响应", "攻击"], "keywords": ["瞬移"],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 1},
		"ops": [{"op": "move", "cell": 162}]
	})
	_card("t_evade", {
		"name": "测试闪避", "cost": 1, "level": 1,
		"type": "ability", "tags": ["响应", "移动"], "keywords": ["闪避"],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 1},
		"ops": []
	})
	_card("t_push", {
		"name": "测试击退", "cost": 1, "level": 1, "range": 0,
		"type": "ability", "tags": ["响应", "攻击"], "keywords": [],
		"target": "self", "unplayable": true,
		"ops": [{"op": "move", "mode": "push", "distance": 1, "target": "caster"}],
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 1}
	})
	_card("t_ally", {
		"name": "测试援助", "cost": 1, "level": 1, "range": 0,
		"type": "ability", "tags": ["响应", "能量"], "keywords": [],
		"target": "self", "unplayable": true,
		"ops": [{"op": "gain_energy", "amount": 1, "target": "self"}],
		"reaction": {"on": ["card_played"], "for": "any", "cost": 1}
	})
	_card("t_any_strike", {
		"name": "测试友伤", "cost": 1, "level": 1, "range": 0,
		"type": "ability", "tags": ["响应", "攻击"], "keywords": [],
		"target": "self", "unplayable": true,
		"ops": [{"op": "damage", "amount": 2, "target": "caster"}],
		"reaction": {"on": ["card_played"], "for": "any", "cost": 1}
	})
	# 终结卡：无词条，只用来测相杀（双方伤害都落地后再一起判死）
	_card("t_finisher", {
		"name": "测试终结", "cost": 1, "level": 1, "range": 0,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": "self",
		"ops": [{"op": "damage", "amount": 3,
			"target": {"side": "enemy", "range": 3, "select": "single"}}]
	})
	_card("t_clash_4", {
		"name": "测试比拼 4", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [{"op": "damage", "amount": 4, "target": "selected"}]
	})
	_card("t_clash_3", {
		"name": "测试比拼 3", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击", "响应"], "keywords": [],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 1},
		"ops": [{"op": "damage", "amount": 3, "target": "caster"}]
	})
	_card("t_clash_3_main", {
		"name": "测试比拼主卡 3", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [{"op": "damage", "amount": 3, "target": "selected"}]
	})
	_card("t_clash_4_response", {
		"name": "测试比拼响应 4", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击", "响应"], "keywords": [],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 1},
		"ops": [{"op": "damage", "amount": 4, "target": "caster"}]
	})
	_card("t_clash_3_multi", {
		"name": "测试比拼 3+1+1", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击", "响应"], "keywords": ["多段/多次伤害"],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 1},
		"ops": [{"op": "damage", "segments": [3, 1, 1], "target": "caster"}]
	})
	_card("t_clash_3_2_2", {
		"name": "测试比拼 3+2+2", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": ["多段/多次伤害"],
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [{"op": "damage", "segments": [3, 2, 2], "target": "selected"}]
	})
	_card("t_clash_3_1_1", {
		"name": "测试比拼 3+1+1", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击", "响应"], "keywords": ["多段/多次伤害"],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 1},
		"ops": [{"op": "damage", "segments": [3, 1, 1], "target": "caster"}]
	})
	_card("t_clash_armor_4", {
		"name": "测试霸体比拼 4", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": ["霸体"],
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [{"op": "damage", "amount": 4, "target": "selected"}]
	})
	_card("t_damage_segments", {
		"name": "测试多段攻击", "cost": 1, "level": 1, "range": 3,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [{"op": "damage", "segments": [2, 1]}]
	})
	_card("t_damage_shield", {
		"name": "测试受伤加盾", "cost": 1, "level": 1,
		"type": "ability", "tags": ["响应", "防御"], "keywords": [],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["before_damage"], "for": "enemy", "cost": 1},
		"ops": [{"op": "shield", "amount": 2, "target": "self"}]
	})
	_card("t_damage_cancel", {
		"name": "测试受伤取消", "cost": 1, "level": 1,
		"type": "ability", "tags": ["响应", "防御"], "keywords": [],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["before_damage"], "for": "enemy", "cost": 1},
		"ops": [{"op": "cancel", "reason": "damage_response"}]
	})
	_card("t_damage_dodge", {
		"name": "测试受伤闪避", "cost": 1, "level": 1,
		"type": "ability", "tags": ["响应", "防御", "移动"], "keywords": [],
		"target": "self", "unplayable": true,
		"reaction": {"on": ["before_damage"], "for": "enemy", "cost": 1},
		"ops": [{"op": "move", "mode": "push", "distance": 2, "target": "self"}]
	})
	_card("t_attack_with_front_effect", {
		"name": "测试前置效果与伤害", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [
			{"op": "shield", "amount": 1, "target": "caster"},
			{"op": "damage", "amount": 3}
		]
	})


func _card(id: String, data: Dictionary) -> void:
	data["id"] = id
	db.cards[id] = data


# ---------------------------------------------------------------- 场景

func _battle(decks: Dictionary, seed: int):
	var k = KernelScript.new()
	k.setup(db, RulesScript.new())
	k.rules.enable_reactions = true
	k.prompt_handler = func(p: Dictionary, cb: Callable) -> void:
		if str(p.get("kind", "")) == "REACTION":
			var uid := str(p.get("player_id", ""))
			cb.call({"index": 1 if bool(_respond.get(uid, false)) else 0})
		elif str(p.get("type", "")) == "CHOOSE_OPTION":
			cb.call({"index": 0})
		else:
			cb.call({"accepted": false})
	var specs: Array = []
	for uid in ["p1", "p2", "p3", "p4"]:
		specs.append({
			"id": uid, "character_id": "61黑暗骑士",
			"team": 0 if uid in ["p1", "p4"] else 1,
			"name": uid.to_upper(),
			"deck": (decks.get(uid, []) as Array)
		})
	k.start(specs, db.all_card_ids(), seed)
	# 座位：(5,5) p1 | (4,5) p4 | (7,5) p2 | (8,5) p3
	k.state.players["p1"]["position"] = k.state.pos_of(Vector2i(5, 5))
	k.state.players["p4"]["position"] = k.state.pos_of(Vector2i(4, 5))
	k.state.players["p2"]["position"] = k.state.pos_of(Vector2i(7, 5))
	k.state.players["p3"]["position"] = k.state.pos_of(Vector2i(8, 5))
	return k


# ---------------------------------------------------------------- 1. 多响应者

func _test_multi_reactor() -> void:
	_respond = {"p2": false, "p3": true, "p4": true}
	var k = _battle({"p1": ["t_strike"], "p2": ["basic_attack"], "p3": ["t_riposte"], "p4": ["t_ally"]}, 5101)
	var hp1: int = int(k.state.players["p1"]["hp"])
	var hp2: int = int(k.state.players["p2"]["hp"])
	var hp3: int = int(k.state.players["p3"]["hp"])
	var hp4: int = int(k.state.players["p4"]["hp"])
	var ok: bool = k.play_card("p1", "t_strike", "p2")
	_ok_if(ok, "突进卡打出成功")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp2 - 3,
		"原目标照常承受攻击卡伤害（实际 %d）" % int(k.state.players["p2"]["hp"]))
	_ok_if(int(k.state.players["p3"]["hp"]) == hp3 - 1,
		"比拼 3 对 2，低伤害响应方只承受 1 点差值（实际 %d）" % int(k.state.players["p3"]["hp"]))
	_ok_if(int(k.state.players["p1"]["hp"]) == hp1,
		"高伤害攻击方不承受低伤害响应卡的完整伤害")
	_ok_if(int(k.state.players["p4"]["hp"]) == hp4, "队友用能力卡不参战，不掉血")
	_ok_if(k.state.phase == "ACTION", "事务结束后回到行动阶段")


# ---------------------------------------------------------------- 比拼与多段相杀

func _test_clash_damage_comparison() -> void:
	_respond = {"p2": true, "p3": false, "p4": false}
	# 4 对 3：低伤害响应方承受差值 1，高伤害方不承伤。
	var k = _battle({"p1": ["t_clash_4"], "p2": ["t_clash_3"], "p3": [], "p4": []}, 5120)
	var hp1 := int(k.state.players["p1"]["hp"])
	var hp2 := int(k.state.players["p2"]["hp"])
	k.play_card("p1", "t_clash_4", "p2")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp2 - 1, "4 对 3：低伤害方只承受 1 点差值")
	_ok_if(int(k.state.players["p1"]["hp"]) == hp1, "4 对 3：高伤害方不承受反击伤害")

	# 3 对 4：原攻击方成为低伤害方，承受差值 1。
	var k2 = _battle({"p1": ["t_clash_3_main"], "p2": ["t_clash_4_response"], "p3": [], "p4": []}, 5121)
	k2.state.players["p1"]["energy"] = 10
	k2.state.players["p2"]["energy"] = 10
	var hp1b := int(k2.state.players["p1"]["hp"])
	var hp2b := int(k2.state.players["p2"]["hp"])
	var played_reverse: bool = k2.play_card("p1", "t_clash_3_main", "p2")
	_ok_if(played_reverse, "3 对 4：反向比拼攻击卡成功打出")
	_ok_if(int(k2.state.players["p1"]["hp"]) == hp1b - 1, "3 对 4：低伤害攻击方承受 1 点差值（掉 %d）" % (hp1b - int(k2.state.players["p1"]["hp"])))
	_ok_if(int(k2.state.players["p2"]["hp"]) == hp2b, "3 对 4：高伤害响应方不承受完整反击伤害")

	# 4 对 3+1+1：只比较首段，后续两段照常造成伤害。
	var k3 = _battle({"p1": ["t_clash_4"], "p2": ["t_clash_3_multi"], "p3": [], "p4": []}, 5122)
	var hp1c := int(k3.state.players["p1"]["hp"])
	var hp2c := int(k3.state.players["p2"]["hp"])
	k3.play_card("p1", "t_clash_4", "p2")
	_ok_if(int(k3.state.players["p2"]["hp"]) == hp2c - 1, "4 对 3+1+1：首段比拼差值 1")
	_ok_if(int(k3.state.players["p1"]["hp"]) == hp1c - 2, "4 对 3+1+1：后续 +1+1 不计入相杀，完整命中")

	# 双方都是多段时，按对应段逐段比较。
	var k4 = _battle({"p1": ["t_clash_3_2_2"], "p2": ["t_clash_3_1_1"], "p3": [], "p4": []}, 5123)
	var hp1d := int(k4.state.players["p1"]["hp"])
	var hp2d := int(k4.state.players["p2"]["hp"])
	k4.play_card("p1", "t_clash_3_2_2", "p2")
	_ok_if(int(k4.state.players["p2"]["hp"]) == hp2d - 2, "3+2+2 对 3+1+1：对应后两段差值合计 2")
	_ok_if(int(k4.state.players["p1"]["hp"]) == hp1d, "双方多段比拼后高伤害方不承伤")

	# 霸体攻击不比较差值，双方完整承受对方卡牌伤害。
	var k5 = _battle({"p1": ["t_clash_armor_4"], "p2": ["t_clash_3"], "p3": [], "p4": []}, 5124)
	var hp1e := int(k5.state.players["p1"]["hp"])
	var hp2e := int(k5.state.players["p2"]["hp"])
	k5.play_card("p1", "t_clash_armor_4", "p2")
	_ok_if(int(k5.state.players["p2"]["hp"]) == hp2e - 4, "霸体攻击不相杀：目标承受完整 4 点伤害")
	_ok_if(int(k5.state.players["p1"]["hp"]) == hp1e - 3, "霸体攻击不相杀：攻击者承受完整 3 点反击")

	# 远程响应者不在原攻击范围内时，不把它错误加入相杀单元；原目标仍正常承受原攻击。
	var k6 = _battle({"p1": ["t_strike"], "p2": [], "p3": ["t_riposte"], "p4": []}, 5125)
	k6.state.players["p3"]["position"] = k6.state.pos_of(Vector2i(10, 5))
	k6.state.players["p3"]["energy"] = 10
	_respond = {"p2": false, "p3": true, "p4": false}
	var hp2f := int(k6.state.players["p2"]["hp"])
	var hp3f := int(k6.state.players["p3"]["hp"])
	var hp1f := int(k6.state.players["p1"]["hp"])
	k6.play_card("p1", "t_strike", "p2")
	_ok_if(int(k6.state.players["p2"]["hp"]) < hp2f, "远程响应者不在攻击范围时，原目标仍承受攻击命中")
	_ok_if(int(k6.state.players["p3"]["hp"]) == hp3f, "超出攻击范围的远程响应者不承受相杀伤害")
	_ok_if(int(k6.state.players["p1"]["hp"]) == hp1f, "超出攻击范围的远程响应者不造成反击伤害")


# ---------------------------------------------------------------- 2. 前置只一次

func _test_front_effects_once() -> void:
	_respond = {"p2": false, "p3": true, "p4": false}
	var k = _battle({"p1": ["t_strike"], "p2": ["basic_attack"], "p3": ["t_riposte"], "p4": ["basic_attack"]}, 5102)
	var pos0: int = int(k.state.players["p1"]["position"])
	k.play_card("p1", "t_strike", "p2")
	var pos1: int = int(k.state.players["p1"]["position"])
	_ok_if(k.state.distance(pos0, pos1) == 1, "前进只走 1 格（实际 %d 格）" % k.state.distance(pos0, pos1))
	_ok_if((k.state.players["p1"]["hand"] as Array).size() == 1,
		"抽牌只执行一次（手牌 %d 张）" % (k.state.players["p1"]["hand"] as Array).size())


# ---------------------------------------------------------------- 3. 位移重判

func _test_push_breaks_range() -> void:
	_respond = {"p2": true, "p3": true, "p4": false}
	var k = _battle({"p1": ["t_strike"], "p2": ["t_push"], "p3": ["t_riposte"], "p4": ["basic_attack"]}, 5103)
	var hp2: int = int(k.state.players["p2"]["hp"])
	var hp3: int = int(k.state.players["p3"]["hp"])
	var hp1: int = int(k.state.players["p1"]["hp"])
	# 让击退路径畅通，验证同一结算窗口内前进与反向推动不会按执行顺序覆盖。
	k.state.players["p4"]["position"] = k.state.pos_of(Vector2i(4, 6))
	var ok: bool = k.play_card("p1", "t_strike", "p2")
	_ok_if(ok, "带击退的响应场景打出成功")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp2 - 3, "第一单元正常结算")
	_ok_if(int(k.state.players["p3"]["hp"]) == hp3, "被推远后第三单元重判距离并跳过")
	_ok_if(int(k.state.players["p1"]["hp"]) == hp1, "击退卡没有伤害，攻击者不掉血")


# ---------------------------------------------------------------- 4. 队友攻击卡

func _test_ally_strike_blocked() -> void:
	_respond = {"p2": false, "p3": false, "p4": true}
	var k = _battle({"p1": ["t_strike"], "p2": ["basic_attack"], "p3": ["basic_attack"], "p4": ["t_any_strike"]}, 5104)
	var hp4: int = int(k.state.players["p4"]["hp"])
	var en4: int = int(k.state.players["p4"]["energy"])
	k.play_card("p1", "t_strike", "p2")
	_ok_if(int(k.state.players["p4"]["hp"]) == hp4, "队友的攻击卡不被允许响应")
	_ok_if(int(k.state.players["p4"]["energy"]) == en4, "队友没有支付能量")
	_ok_if((k.state.players["p4"]["hand"] as Array).has("t_any_strike"), "队友的攻击卡仍在手里")


# ---------------------------------------------------------------- 5. 取消先于效果

func _test_counter_cancels_before_effects() -> void:
	_respond = {"p2": true, "p3": false, "p4": false}
	var k = _battle({"p1": ["t_strike"], "p2": ["template_counter"], "p3": ["basic_attack"], "p4": ["basic_attack"]}, 5105)
	var hp2: int = int(k.state.players["p2"]["hp"])
	var pos0: int = int(k.state.players["p1"]["position"])
	k.play_card("p1", "t_strike", "p2")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp2, "取消后原目标不掉血")
	_ok_if(int(k.state.players["p1"]["position"]) == pos0, "取消后前进没有发生")
	_ok_if((k.state.players["p1"]["hand"] as Array).is_empty(), "取消后抽牌没有发生")
	_ok_if(k.state.phase == "ACTION", "取消后恢复正常阶段")


# ---------------------------------------------------------------- 6. 相杀：双方伤害都落地再判死

func _test_mutual_kill() -> void:
	_respond = {"p2": true, "p3": false, "p4": false}
	var k = _battle({"p1": ["t_finisher"], "p2": ["t_riposte"], "p3": [], "p4": []}, 5106)
	k.state.players["p1"]["hp"] = 2
	k.state.players["p2"]["hp"] = 3
	var ok: bool = k.play_card("p1", "t_finisher", "p2")
	_ok_if(ok, "终结卡打出成功")
	_ok_if(bool(k.state.players["p2"]["alive"]) and int(k.state.players["p2"]["hp"]) == 2,
		"3 对 2 比拼后，低伤害方只承受 1 点差值")
	_ok_if(bool(k.state.players["p1"]["alive"]) and int(k.state.players["p1"]["hp"]) == 2,
		"高伤害方不承受低伤害响应卡的完整伤害")


# ---------------------------------------------------------------- 7. 追打必须等待异步 UI 回调

# ---------------------------------------------------------------- 受伤响应窗口

func _test_damage_response_window() -> void:
	# 多段伤害只询问目标一次；响应护盾在所有伤害段之前生效。
	var k = _battle({"p1": ["t_damage_segments"], "p2": ["t_damage_shield"], "p3": ["t_damage_shield"], "p4": []}, 5111)
	k.state.players["p2"]["energy"] = 10
	var hp_before := int(k.state.players["p2"]["hp"])
	var hp_p3_before := int(k.state.players["p3"]["hp"])
	var prompts: Array = []
	k.prompt_handler = func(prompt: Dictionary, callback: Callable) -> void:
		if str(prompt.get("kind", "")) == "DAMAGE_REACTION":
			prompts.append(str(prompt.get("player_id", "")))
			callback.call({"index": 1})
		else:
			callback.call({"index": 0})
	k.play_card("p1", "t_damage_segments", "p2")
	_ok_if(prompts == ["p2"], "多段伤害只为实际受击目标开启一次受伤响应窗口，旁观敌人不被询问")
	_ok_if((k.state.players["p3"]["hand"] as Array).has("t_damage_shield"), "未受击的敌方队友保留防御响应卡")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp_before - 1, "防御响应先获得 2 点护盾，再承受 2+1 多段伤害")
	_ok_if(int(k.state.players["p3"]["hp"]) == hp_p3_before, "未被选中的敌方单位不会被错误加入伤害结算")
	_ok_if(int(k.state.players["p2"]["shield"]) == 0, "多段伤害消耗响应获得的护盾")
	_ok_if(not (k.state.players["p2"]["hand"] as Array).has("t_damage_shield"), "受伤响应卡从手牌移出")
	_ok_if((k.state.players["p2"]["discard"] as Array).has("t_damage_shield"), "受伤响应卡进入弃牌堆")
	_ok_if(int(k.state.players["p2"]["energy"]) == 9, "受伤响应正确支付费用")

	# cancel 只取消当前目标的伤害，不取消整张攻击卡的前置效果与结算。
	var k2 = _battle({"p1": ["t_attack_with_front_effect"], "p2": ["t_damage_cancel"], "p3": [], "p4": []}, 5112)
	k2.state.players["p2"]["energy"] = 10
	var hp2 := int(k2.state.players["p2"]["hp"])
	var p1_shield_before := int(k2.state.players["p1"]["shield"])
	k2.prompt_handler = func(prompt: Dictionary, callback: Callable) -> void:
		if str(prompt.get("kind", "")) == "DAMAGE_REACTION":
			callback.call({"index": 1})
		else:
			callback.call({"index": 0})
	k2.play_card("p1", "t_attack_with_front_effect", "p2")
	_ok_if(int(k2.state.players["p2"]["hp"]) == hp2, "受伤响应 cancel 阻止伤害落地")
	_ok_if(int(k2.state.players["p1"]["shield"]) == p1_shield_before + 1, "受伤响应 cancel 不会回滚攻击卡前置效果")
	var was_countered := false
	for entry in k2.state.action_log:
		if str((entry as Dictionary).get("type", "")) == "CARD_COUNTERED":
			was_countered = true
	_ok_if(not was_countered, "受伤响应 cancel 不会错误取消整张攻击卡")

	# 位移型防御响应先移动受击目标，随后按卡牌本身射程重新判定，够不到则闪避成功。
	var k3 = _battle({"p1": ["t_damage_segments"], "p2": ["t_damage_dodge"], "p3": [], "p4": []}, 5117)
	k3.state.players["p3"]["position"] = k3.state.pos_of(Vector2i(9, 6))
	k3.state.players["p2"]["energy"] = 10
	var hp3 := int(k3.state.players["p2"]["hp"])
	var p1_pos := int(k3.state.players["p1"]["position"])
	k3.prompt_handler = func(prompt: Dictionary, callback: Callable) -> void:
		if str(prompt.get("kind", "")) == "DAMAGE_REACTION":
			callback.call({"index": 1})
		else:
			callback.call({"index": 0})
	k3.play_card("p1", "t_damage_segments", "p2")
	_ok_if(int(k3.state.players["p2"]["hp"]) == hp3, "闪避位移超出原攻击射程后不再承受伤害")
	_ok_if(k3.state.distance(p1_pos, int(k3.state.players["p2"]["position"])) > 3, "闪避响应确实把目标移出攻击射程")
	_ok_if((k3.state.players["p2"]["discard"] as Array).has("t_damage_dodge"), "闪避响应卡正确结算并进入弃牌堆")


func _test_follow_up_async() -> void:
	_card("t_follow_up", {
		"name": "测试追打", "cost": 0, "level": 1,
		"type": "ability", "tags": [], "keywords": [],
		"target": "self", "follow_up": ["命中"], "ops": []
	})
	var k = _battle({}, 5107)
	k.state.players["p1"]["hand"] = ["t_follow_up"]
	var callbacks: Array = []
	k.prompt_handler = func(prompt: Dictionary, callback: Callable) -> void:
		if str(prompt.get("kind", "")) == "FOLLOW_UP":
			callbacks.append(callback)
		else:
			callback.call({"index": 0})
	var opened: bool = k.open_follow_up(["命中"], "p1", ["p2"])
	_ok_if(opened and callbacks.size() == 1, "追打窗口等待 UI 回调，不会同步提前结束")
	if callbacks.is_empty():
		db.cards.erase("t_follow_up")
		return
	callbacks[0].call({"index": 1})
	_ok_if(not (k.state.players["p1"]["hand"] as Array).has("t_follow_up"), "确认追打后立即打出追打卡")
	var count := 0
	for entry in k.state.action_log:
		if str((entry as Dictionary).get("type", "")) == "FOLLOW_UP":
			count += 1
	_ok_if(count == 1, "追打日志只记录一次")
	db.cards.erase("t_follow_up")


func _test_follow_up_cancel_and_unmatched() -> void:
	_card("t_follow_up_cancel", {
		"name": "测试追打取消", "cost": 0, "level": 1,
		"type": "ability", "tags": [], "keywords": [],
		"target": "self", "follow_up": ["命中"], "ops": []
	})
	var k = _battle({}, 5108)
	k.state.players["p1"]["hand"] = ["t_follow_up_cancel"]
	var callbacks: Array = []
	k.prompt_handler = func(prompt: Dictionary, callback: Callable) -> void:
		if str(prompt.get("kind", "")) == "FOLLOW_UP":
			callbacks.append(callback)
		else:
			callback.call({"index": 0})
	var unmatched_opened: bool = k.open_follow_up(["位移"], "p1", [])
	_ok_if(unmatched_opened and callbacks.is_empty(), "没有匹配追打卡时不弹出选择窗口")
	var opened: bool = k.open_follow_up(["命中"], "p1", [])
	_ok_if(opened and callbacks.size() == 1, "无匹配候选后可正常再次开启追打窗口")
	if not callbacks.is_empty():
		callbacks[0].call({"index": 0})
	_ok_if((k.state.players["p1"]["hand"] as Array).has("t_follow_up_cancel"), "拒绝追打不会消耗手牌")
	var reopened: bool = k.open_follow_up(["命中"], "p1", [])
	_ok_if(reopened and callbacks.size() == 2, "拒绝追打后窗口状态正确释放，可再次询问")
	if callbacks.size() > 1:
		callbacks[1].call({"index": 0})
	db.cards.erase("t_follow_up_cancel")


func _test_follow_up_multi_target_and_chain() -> void:
	_card("t_follow_multi", {
		"name": "测试多目标追打", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": 5, "select": "single"},
		"follow_up": ["effect:damage"],
		"ops": [{"op": "damage", "amount": 1, "target": "selected"}]
	})
	var k = _battle({}, 5113)
	k.state.players["p1"]["hand"] = ["t_follow_multi"]
	var hp2 := int(k.state.players["p2"]["hp"])
	var hp3 := int(k.state.players["p3"]["hp"])
	var prompt_kinds: Array = []
	k.prompt_handler = func(prompt: Dictionary, callback: Callable) -> void:
		var kind := str(prompt.get("kind", ""))
		prompt_kinds.append(kind)
		if kind == "FOLLOW_UP":
			callback.call({"index": 1})
		elif kind == "FOLLOW_UP_TARGET":
			callback.call({"index": 2})
		else:
			callback.call({"index": 0})
	var records := [
		{"source_id": "p1", "target_id": "p2", "triggers": ["命中"], "effects": ["damage"], "card_id": "source_attack", "card_name": "来源攻击"},
		{"source_id": "p1", "target_id": "p3", "triggers": ["命中"], "effects": ["damage"], "card_id": "source_attack", "card_name": "来源攻击"}
	]
	var opened: bool = k.open_follow_up(records, "p1", ["p2", "p3"])
	_ok_if(opened and prompt_kinds.has("FOLLOW_UP_TARGET"), "多目标追打出现目标选择窗口")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp2, "多目标追打可以放弃第一个受击目标")
	_ok_if(int(k.state.players["p3"]["hp"]) == hp3 - 1, "选择第二个受击目标后追打只命中该目标")
	var selected_target := ""
	for entry in k.state.action_log:
		if str((entry as Dictionary).get("type", "")) == "FOLLOW_UP":
			selected_target = str((entry as Dictionary).get("target", ""))
	_ok_if(selected_target == "p3", "追打日志记录玩家实际选择的目标")
	db.cards.erase("t_follow_multi")

	# 卡牌来源与效果类型可作为追打条件，不局限于旧的「命中/位移」字符串。
	_card("t_follow_card_match", {
		"name": "测试卡牌触发追打", "cost": 0, "level": 1,
		"type": "ability", "tags": [], "keywords": [],
		"target": "self", "follow_up": ["card:source_attack"], "ops": []
	})
	_card("t_follow_effect_match", {
		"name": "测试效果触发追打", "cost": 0, "level": 1,
		"type": "ability", "tags": [], "keywords": [],
		"target": "self", "follow_up": ["effect:damage"], "ops": []
	})
	var k2 = _battle({}, 5114)
	k2.state.players["p1"]["hand"] = ["t_follow_card_match"]
	k2.prompt_handler = func(prompt: Dictionary, callback: Callable) -> void:
		if str(prompt.get("kind", "")) == "FOLLOW_UP":
			callback.call({"index": 1})
		else:
			callback.call({"index": 0})
	var source_record := [{"source_id": "p1", "target_id": "p2", "triggers": [], "effects": ["damage"], "card_id": "source_attack", "card_name": "来源攻击"}]
	k2.open_follow_up(source_record, "p1", ["p2"])
	_ok_if((k2.state.players["p1"]["discard"] as Array).has("t_follow_card_match"), "追打条件支持匹配触发来源卡牌 ID")
	k2.state.players["p1"]["hand"] = ["t_follow_effect_match"]
	k2.open_follow_up(source_record, "p1", ["p2"])
	_ok_if((k2.state.players["p1"]["discard"] as Array).has("t_follow_effect_match"), "追打条件支持匹配实际效果类型")

	# 目标身上的真实受击状态也会成为目标级追打触发。
	_card("t_follow_state_match", {
		"name": "测试受击状态追打", "cost": 0, "level": 1,
		"type": "ability", "tags": [], "keywords": [],
		"target": "self", "follow_up": ["prone"], "ops": []
	})
	var k_state = _battle({"p1": ["t_strike", "t_follow_state_match"]}, 5116)
	k_state.state.players["p1"]["hand"] = ["t_strike", "t_follow_state_match"]
	k_state.state.players["p1"]["energy"] = 10
	for uid in ["p2", "p3", "p4"]:
		k_state.state.players[uid]["hand"] = []
	k_state.state.players["p2"]["statuses"]["prone"] = 1
	var state_prompt_players: Array = []
	k_state.prompt_handler = func(prompt: Dictionary, callback: Callable) -> void:
		if str(prompt.get("kind", "")) == "FOLLOW_UP":
			state_prompt_players.append(str(prompt.get("player_id", "")))
			callback.call({"index": 1})
		else:
			callback.call({"index": 0})
	k_state.play_card("p1", "t_strike")
	_ok_if(state_prompt_players == ["p1"], "目标实际拥有倒地受击状态时触发对应追打条件")
	_ok_if((k_state.state.players["p1"]["discard"] as Array).has("t_follow_state_match"), "受击状态匹配的追打卡立即打出")

	# 先手没有候选时，临时先手交给对手；对手可连续追打，直到没有触发或达到深度上限。
	_card("t_chain_attack", {
		"name": "测试连锁追打", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": 5, "select": "single"},
		"follow_up": ["命中"],
		"ops": [{"op": "damage", "amount": 1, "target": "selected"}]
	})
	var k3 = _battle({}, 5115)
	var chain_hand: Array = []
	for _i in range(10):
		chain_hand.append("t_chain_attack")
	k3.state.players["p1"]["hand"] = []
	k3.state.players["p2"]["hand"] = chain_hand
	var hp1 := int(k3.state.players["p1"]["hp"])
	var prompted_players: Array = []
	k3.prompt_handler = func(prompt: Dictionary, callback: Callable) -> void:
		if str(prompt.get("kind", "")) == "FOLLOW_UP":
			prompted_players.append(str(prompt.get("player_id", "")))
			callback.call({"index": 1})
		else:
			callback.call({"index": 0})
	var chain_record := [{"source_id": "p1", "target_id": "p2", "triggers": ["命中"], "effects": ["damage"], "card_id": "source_attack", "card_name": "来源攻击"}]
	k3.open_follow_up(chain_record, "p1", ["p2"])
	var follow_count := 0
	var limit_count := 0
	for entry in k3.state.action_log:
		var entry_type := str((entry as Dictionary).get("type", ""))
		if entry_type == "FOLLOW_UP":
			follow_count += 1
		elif entry_type == "FOLLOW_UP_CHAIN_LIMIT":
			limit_count += 1
	_ok_if(prompted_players.size() == 8 and prompted_players.all(func(pid): return str(pid) == "p2"),
		"先手无候选时对手取得临时先手，并连续获得后续窗口")
	_ok_if(follow_count == 8 and limit_count == 1, "追打连锁最多执行 8 次并有深度保护")
	_ok_if((k3.state.players["p2"]["hand"] as Array).size() == 2, "达到连锁深度上限后剩余追打卡不被消耗")
	_ok_if(int(k3.state.players["p1"]["hp"]) == hp1 - 8, "连锁中的 8 张追打卡均完成伤害结算")
	db.cards.erase("t_chain_attack")
	db.cards.erase("t_follow_card_match")
	db.cards.erase("t_follow_effect_match")


# ---------------------------------------------------------------- 断言

func _ok_if(cond: bool, msg: String) -> void:
	if cond:
		passed += 1
		print("  [通过] " + msg)
	else:
		failed += 1
		print("  [失败] " + msg)

func _test_evade_rechecks_range() -> void:
	_respond = {"p2": true, "p3": false, "p4": false}
	var k = _battle({"p1": ["t_strike"], "p2": ["t_evade"], "p3": ["basic_attack"], "p4": ["basic_attack"]}, 5108)
	k.state.players["p3"]["position"] = k.state.pos_of(Vector2i(12, 5))
	k.state.players["p4"]["position"] = k.state.pos_of(Vector2i(4, 8))
	var start_pos := int(k.state.players["p2"]["position"])
	var hp_before := int(k.state.players["p2"]["hp"])
	_ok_if(k.play_card("p1", "t_strike", "p2"), "闪避响应场景成功打出")
	var dodge_log: Dictionary = {}
	for entry in k.state.action_log:
		if str(entry.get("type", "")) == "DODGE_ROLL":
			dodge_log = entry
			break
	_ok_if(not dodge_log.is_empty(), "响应卡带闪避词条时进行 D6 判定")
	if not dodge_log.is_empty():
		var steps := int(dodge_log.get("steps", 0))
		var expected_pos: int = k.state.pos_of(Vector2i(7 + steps, 5))
		_ok_if(int(k.state.players["p2"]["position"]) == expected_pos, "闪避按骰点一半向远离攻击者的方向移动")
		if steps >= 2:
			_ok_if(int(k.state.players["p2"]["hp"]) == hp_before, "离开攻击范围后成功闪避并避免伤害")
		else:
			_ok_if(int(k.state.players["p2"]["hp"]) == hp_before - 3, "仍在攻击范围内时闪避失败并承受伤害")

func _test_drag_and_jump_keywords() -> void:
	_respond = {"p2": false, "p3": false, "p4": false}
	var drag = _battle({"p1": ["t_drag"], "p2": ["basic_attack"], "p3": ["basic_attack"], "p4": ["basic_attack"]}, 5109)
	drag.state.players["p3"]["position"] = drag.state.pos_of(Vector2i(12, 5))
	drag.state.players["p4"]["position"] = drag.state.pos_of(Vector2i(4, 8))
	_ok_if(drag.play_card("p1", "t_drag", "p2"), "拖拽卡打出成功")
	_ok_if(int(drag.state.players["p1"]["position"]) == drag.state.pos_of(Vector2i(7, 5)), "拖拽施放者移动至终点")
	_ok_if(int(drag.state.players["p2"]["position"]) == drag.state.pos_of(Vector2i(9, 5)), "拖拽目标与施放者同步移动")

	var jump = _battle({"p1": ["t_jump"], "p2": ["basic_attack"], "p3": ["basic_attack"], "p4": ["basic_attack"]}, 5110)
	jump.state.players["p3"]["position"] = jump.state.pos_of(Vector2i(12, 5))
	jump.state.players["p4"]["position"] = jump.state.pos_of(Vector2i(4, 8))
	_ok_if(jump.play_card("p1", "t_jump", "p2"), "跳跃卡打出成功")
	_ok_if(int(jump.state.players["p1"]["position"]) == int(jump.state.players["p2"]["position"]), "跳跃落在目标所在格")


func _test_intercept_and_teleport() -> void:
	_respond = {"p2": true, "p3": false, "p4": false}
	var blocked = _battle({"p1": ["t_intercept"], "p2": ["t_move_response"], "p3": ["basic_attack"], "p4": ["basic_attack"]}, 5111)
	var p2_before := int(blocked.state.players["p2"]["position"])
	_ok_if(blocked.play_card("p1", "t_intercept", "p2"), "拦截卡打出成功")
	_ok_if(int(blocked.state.players["p2"]["position"]) == p2_before, "拦截阻止目标执行普通位移")
	_ok_if(not bool(blocked.state.players["p2"].get("flags", {}).get("move_locked", false)), "结算结束后解除拦截锁")

	var teleport = _battle({"p1": ["t_intercept"], "p2": ["t_teleport_response"], "p3": ["basic_attack"], "p4": ["basic_attack"]}, 5112)
	teleport.state.players["p3"]["position"] = teleport.state.pos_of(Vector2i(12, 5))
	# 测试卡将落点写为固定格 162；将其对应到当前棋盘的预设可用落点。
	teleport.state.players["p2"]["position"] = teleport.state.pos_of(Vector2i(7, 5))
	_ok_if(teleport.play_card("p1", "t_intercept", "p2"), "拦截场景中的瞬移响应成功")
	_ok_if(int(teleport.state.players["p2"]["position"]) == 162, "瞬移可以无视拦截并到达指定格")

func _test_rush_moves_in_damage_phase() -> void:
	_respond = {"p2": true, "p3": false, "p4": false}
	var k = _battle({"p1": ["t_rush"], "p2": ["t_evade"], "p3": ["basic_attack"], "p4": ["basic_attack"]}, 5113)
	k.state.players["p3"]["position"] = k.state.pos_of(Vector2i(12, 5))
	k.state.players["p4"]["position"] = k.state.pos_of(Vector2i(4, 8))
	var hp_before := int(k.state.players["p2"]["hp"])
	_ok_if(k.play_card("p1", "t_rush", "p2"), "突进卡打出成功")
	_ok_if(int(k.state.players["p1"]["position"]) == k.state.pos_of(Vector2i(6, 5)), "突进在伤害阶段向目标移动")
	var has_dodge_roll := false
	for entry in k.state.action_log:
		if str(entry.get("type", "")) == "DODGE_ROLL":
			has_dodge_roll = true
	_ok_if(has_dodge_roll, "突进伤害阶段移动后也触发闪避骰点")

func _test_retreat_direction() -> void:
	_respond = {"p2": false, "p3": false, "p4": false}
	var k = _battle({"p1": ["t_retreat"], "p2": ["basic_attack"], "p3": ["basic_attack"], "p4": ["basic_attack"]}, 5114)
	k.state.players["p4"]["position"] = k.state.pos_of(Vector2i(4, 8))
	var distance_before: int = k.state.distance(int(k.state.players["p1"]["position"]), int(k.state.players["p2"]["position"]))
	_ok_if(k.play_card("p1", "t_retreat", "p2"), "后退卡打出成功")
	var distance_after: int = k.state.distance(int(k.state.players["p1"]["position"]), int(k.state.players["p2"]["position"]))
	_ok_if(distance_after > distance_before, "后退移动后与目标距离增加")

func _test_drag_interference_priority() -> void:
	# p3 先响应但距离过远；p4 后响应且在本卡射程内，应优先拖拽 p4。
	_respond = {"p2": false, "p3": true, "p4": true}
	var k = _battle({"p1": ["t_drag"], "p2": ["basic_attack"], "p3": ["t_riposte"], "p4": ["t_riposte"]}, 5116)
	k.state.players["p4"]["team"] = 1
	k.state.players["p1"]["position"] = k.state.pos_of(Vector2i(5, 5))
	k.state.players["p2"]["position"] = k.state.pos_of(Vector2i(5, 3))
	k.state.players["p3"]["position"] = k.state.pos_of(Vector2i(5, 12))
	k.state.players["p4"]["position"] = k.state.pos_of(Vector2i(8, 5))
	_ok_if(k.play_card("p1", "t_drag", "p2"), "拖拽遇到多个干预响应时可以正常打出")
	_ok_if(int(k.state.players["p1"]["position"]) == k.state.pos_of(Vector2i(7, 5)), "跳过无法命中的先响应者，朝可命中的干预目标移动")
	_ok_if(int(k.state.players["p4"]["position"]) == k.state.pos_of(Vector2i(10, 5)), "拖拽优先级落在第一个可命中的干预目标")
	_ok_if(int(k.state.players["p2"]["position"]) == k.state.pos_of(Vector2i(5, 3)), "选择干预目标时原始目标不被拖动")

	# 所有干预目标都超出本卡射程时，必须回退拖拽原始目标。
	_respond = {"p2": false, "p3": true, "p4": true}
	var fallback = _battle({"p1": ["t_drag"], "p2": ["basic_attack"], "p3": ["t_riposte"], "p4": ["t_riposte"]}, 5117)
	fallback.state.players["p4"]["team"] = 1
	fallback.state.players["p1"]["position"] = fallback.state.pos_of(Vector2i(5, 5))
	fallback.state.players["p2"]["position"] = fallback.state.pos_of(Vector2i(5, 3))
	fallback.state.players["p3"]["position"] = fallback.state.pos_of(Vector2i(5, 12))
	fallback.state.players["p4"]["position"] = fallback.state.pos_of(Vector2i(5, 13))
	_ok_if(fallback.play_card("p1", "t_drag", "p2"), "无可命中的干预目标时拖拽原目标仍可打出")
	_ok_if(int(fallback.state.players["p1"]["position"]) == fallback.state.pos_of(Vector2i(5, 3)), "干预目标均不可命中时回退朝原目标移动")
	_ok_if(int(fallback.state.players["p2"]["position"]) == fallback.state.pos_of(Vector2i(5, 1)), "干预目标均不可命中时原目标与施放者同步移动")
	_ok_if(int(fallback.state.players["p3"]["position"]) == fallback.state.pos_of(Vector2i(5, 12)) and int(fallback.state.players["p4"]["position"]) == fallback.state.pos_of(Vector2i(5, 13)), "回退时不移动超出射程的干预目标")


func _test_ranged_drag_uses_remaining_range() -> void:
	_respond = {"p2": false, "p3": false, "p4": false}
	var k = _battle({"p1": ["t_ranged_drag"], "p2": ["basic_attack"], "p3": ["basic_attack"], "p4": ["basic_attack"]}, 5115)
	k.state.players["p3"]["position"] = k.state.pos_of(Vector2i(12, 5))
	k.state.players["p4"]["position"] = k.state.pos_of(Vector2i(4, 8))
	_ok_if(k.play_card("p1", "t_ranged_drag", "p2"), "远程拖拽卡打出成功")
	_ok_if(int(k.state.players["p1"]["position"]) == k.state.pos_of(Vector2i(8, 5)), "远程拖拽施放者按原位移距离移动")
	_ok_if(int(k.state.players["p2"]["position"]) == k.state.pos_of(Vector2i(10, 5)), "远程拖拽目标移动剩余攻击距离")
