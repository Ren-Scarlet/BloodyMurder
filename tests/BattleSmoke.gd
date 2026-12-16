extends SceneTree
#
# 无头冒烟测试：验证内核的最小闭环。
# 运行：
#   Godot_v4.x --headless --path G:/游戏制作/ACG_Client -s res://tests/BattleSmoke.gd
#
# 以后每次加机制/加角色，先让这个脚本全绿，再接 UI。

const ContentDBScript = preload("res://core/battle/BattleContentDB.gd")
const RulesScript = preload("res://core/battle/BattleRules.gd")
const Ops = preload("res://core/battle/BattleOps.gd")

var db
var passed := 0
var failed := 0
var failures: Array = []

func _install_test_cards() -> void:
	db.traits["test_marker"] = {
		"id": "test_marker", "name": "测试标记", "desc": "回合开始获得标记。",
		"hooks": [{
			"on": "turn_start",
			"do": [{"op": "gain_resource", "resource": "标记", "amount": 1, "target": "self"}]
		}]
	}
	db.characters["test_trait_character"] = {
		"id": "test_trait_character", "name": "测试角色",
		"max_hp": 10, "level": 1, "energy_max": 4, "move": 3,
		"resources": {"标记": 0}, "traits": ["test_marker"],
		"exclusive_cards": ["template_strike"], "_script_path": "res://characters/_template/script.gd"
	}
	db.cards["template_strike"] = {
		"id": "template_strike", "name": "测试专属攻击", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": -1, "select": "single"},
		"ops": [{"op": "damage", "amount": 3, "target": "selected"}]
	}
	db.cards["template_counter"] = {
		"id": "template_counter", "name": "测试见切", "cost": 0, "level": 1,
		"type": "ability", "tags": [], "keywords": [], "unplayable": true,
		"target": "self", "reaction": {"on": ["card_played"], "for": "enemy", "cost": 1},
		"ops": [{"op": "cancel", "reason": "test_counter"}]
	}
	db.cards["template_riposte"] = {
		"id": "template_riposte", "name": "测试反击", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": "caster", "reaction": {"on": ["card_played"], "for": "enemy", "cost": 1},
		"ops": [{"op": "damage", "amount": 2, "target": "caster"}]
	}
	db.cards["flash_assault_plus"] = {
		"id": "flash_assault_plus", "name": "测试高阶卡", "cost": 0, "level": 2,
		"type": "ability", "tags": [], "keywords": [],
		"target": "self", "ops": []
	}
	db.cards["flash_assault"] = {
		"id": "flash_assault", "name": "测试闪击", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": "nearest_enemy",
		"ops": [],
		"derive": {
			"name": "闪击战术",
			"add_keywords": ["先制"],
			"add_ops": [
				{"op": "move", "mode": "toward", "distance": 1, "target": "self"},
				{"op": "damage", "amount": 3, "target": "selected"}
			],
			"hooks": [{"on": "hit", "do": [{"op": "draw", "count": 1, "target": "self"}]}]
		}
	}

func _initialize() -> void:
	print("=== 战斗内核冒烟测试 ===")
	db = ContentDBScript.new()
	var report: Dictionary = db.load_all()
	_install_test_cards()
	var errs: Array = report.get("errors", [])
	var warns: Array = report.get("warnings", [])
	print("内容加载：%d 张卡 / %d 个角色 / %d 个特质 / %d 个状态" % [
		db.cards.size(), db.characters.size(), db.traits.size(), db.statuses.size()
	])
	if errs.is_empty():
		_ok("内容校验无错误")
	else:
		_fail("内容校验有 %d 个错误" % errs.size())
		for e in errs:
			print("  [错误] ", e)
	for w in warns:
		print("  [警告] ", w)

	_test_damage()
	_test_shield()
	_test_untargetable()
	_test_trait_and_script()
	_test_heal_cap()
	_test_turn_flow()
	_test_determinism()
	_test_win()
	_test_4p_team_continue()
	_test_fuzz_4p()
	_test_legacy_card()
	_test_reaction_counter()
	_test_reaction_riposte()
	_test_control_status()
	_test_super_armor()
	_test_hit_state_immunity_keywords()
	_test_dragon_ball_skill()
	_test_grab_bypasses_armor()
	_test_rising_dragon_response_effects()
	_test_performance_card_window()
	_test_performance_card_flip_page()
	_test_resolve_status()
	_test_taunt()
	_test_damage_extensions()
	_test_multihit_segments()
	_test_cost_and_keywords()
	_test_dead_current_advance()
	_test_permanent_modifier()
	_test_count_based_modifiers()
	_test_fuzz_reactions()
	_test_card_level_and_derive()
	_test_card_memory_conditions()
	_test_selected_forward_card_move()
	_test_pick_and_move()
	_test_energy_and_charge()
	_test_weather_per_round()
	_test_initiative()

	print("--------------------------------")
	print("通过 %d / %d" % [passed, passed + failed])
	if failed > 0:
		for f in failures:
			print("  [失败] ", f)
	quit(1 if failed > 0 else 0)

# ---------------------------------------------------------------- 测试用例

func _test_damage() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 1001)
	var hp0 := int(k.state.players["p2"]["hp"])
	var ok: bool = k.play_card("p1", "basic_attack", "p2")
	var hp1 := int(k.state.players["p2"]["hp"])
	_assert(ok, "出牌成功")
	_assert(hp1 == hp0 - 3, "普通攻击造成 3 点伤害（%d → %d）" % [hp0, hp1])

func _test_shield() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 1002)
	Ops.exec(k, {"op": "shield", "amount": 3, "target": "self"}, {"source_id": "p2", "owner_id": "p2", "state": k.state})
	var hp0 := int(k.state.players["p2"]["hp"])
	k.play_card("p1", "basic_attack", "p2")
	var hp1 := int(k.state.players["p2"]["hp"])
	_assert(hp1 == hp0, "护盾吸收伤害，生命不变")
	_assert(int(k.state.players["p2"]["shield"]) == 0, "护盾被消耗为 0")

func _test_untargetable() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 1003)
	Ops.apply_status(k, "p2", "untargetable", 1, 1, "p2")
	var ok: bool = k.play_card("p1", "basic_attack", "p2")
	_assert(not ok, "不可选中状态阻止出牌")
	_assert(int(k.state.players["p2"]["hp"]) == int(k.state.players["p2"]["max_hp"]), "目标未受伤")
	# 状态过期后可以重新选中
	k.end_turn("p1")
	k.end_turn("p2")
	var ok2: bool = k.play_card("p1", "basic_attack", "p2")
	_assert(ok2, "状态过期后恢复可选中")

func _test_trait_and_script() -> void:
	var k = _battle("test_trait_character", "197断魂小丑", ["template_strike"], 1004)
	var marks := int(k.state.players["p1"].get("resources", {}).get("标记", 0))
	_assert(marks == 1, "数据特质在回合开始触发（标记=%d）" % marks)
	var hp0 := int(k.state.players["p2"]["hp"])
	k.play_card("p1", "template_strike", "p2")
	var hp1 := int(k.state.players["p2"]["hp"])
	# 范本脚本：自己受到的伤害 -1；这里是 p1 打 p2，不受 p1 脚本影响
	_assert(hp1 == hp0 - 3, "专属卡造成 3 点伤害")
	# 反向验证脚本：p2 打 p1 时，p1 的脚本减免 1 点
	Ops.deal_damage(k, "p2", "p1", 3, {})
	var hp_p1 := int(k.state.players["p1"]["hp"])
	_assert(hp_p1 == int(k.state.players["p1"]["max_hp"]) - 2, "角色脚本把受到的 3 点伤害减为 2 点")

func _test_heal_cap() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", ["heal"], 1005)
	Ops.deal_damage(k, "p2", "p1", 5, {})
	Ops.heal(k, "p1", "p1", 99)
	_assert(int(k.state.players["p1"]["hp"]) == int(k.state.players["p1"]["max_hp"]), "治疗不超过生命上限")

func _test_turn_flow() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 1006)
	_assert(k.state.current_player_id() == "p1", "开局由 p1 行动")
	_assert(int(k.state.round) == 1, "开局回合数为 1")
	k.end_turn("p1")
	_assert(k.state.current_player_id() == "p2", "结束回合后轮到 p2")
	_assert(int(k.state.round) == 1, "同一轮内回合数不变")
	k.end_turn("p2")
	_assert(k.state.current_player_id() == "p1", "一圈后回到 p1")
	_assert(int(k.state.round) == 2, "一圈后回合数 +1")
	_assert(int(k.state.players["p1"]["energy"]) == int(k.state.players["p1"]["max_energy"]), "新回合能量刷新")

func _test_determinism() -> void:
	var a = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack", "charge", "guard"], 7777)
	var b = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack", "charge", "guard"], 7777)
	a.play_card("p1", "basic_attack", "p2")
	b.play_card("p1", "basic_attack", "p2")
	var ja := JSON.stringify(a.state.serialize())
	var jb := JSON.stringify(b.state.serialize())
	_assert(ja == jb, "同种子 + 同操作序列，状态完全一致")
	var c = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack", "charge", "guard"], 7778)
	var jc := JSON.stringify(c.state.serialize())
	_assert(ja != jc, "不同种子产生不同牌序")

func _test_win() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 1008)
	var ended_team := [-999]
	k.battle_ended.connect(func(team): ended_team[0] = team)
	k.state.players["p2"]["hp"] = 2
	k.play_card("p1", "basic_attack", "p2")
	_assert(ended_team[0] == 0, "击杀最后一名敌人后判定队伍 0 获胜")

func _test_4p_team_continue() -> void:
	var k := BattleKernel.new()
	k.setup(db, RulesScript.new())
	var players := [
		{"id": "p1", "character_id": "61黑暗骑士", "team": 0, "name": "P1", "deck": ["basic_attack"]},
		{"id": "p2", "character_id": "197断魂小丑", "team": 1, "name": "P2", "deck": ["basic_attack"]},
		{"id": "p3", "character_id": "61黑暗骑士", "team": 0, "name": "P3", "deck": ["basic_attack"]},
		{"id": "p4", "character_id": "197断魂小丑", "team": 1, "name": "P4", "deck": ["basic_attack"]}
	]
	k.start(players, db.all_card_ids(), 2001)
	k.state.players["p2"]["hp"] = 1
	k.play_card("p1", "basic_attack", "p2")
	_assert(not bool(k.state.players["p2"]["alive"]), "四人局中单个单位会死亡")
	_assert(k.state.winner_team == -1 and k.is_running(), "四人局死一人不结束对局（同队仍有存活）")

func _test_fuzz_4p() -> void:
	var k := BattleKernel.new()
	k.setup(db, RulesScript.new())
	var chars := ["61黑暗骑士", "61黑暗骑士", "61黑暗骑士", "197断魂小丑"]
	var players: Array = []
	for i in range(4):
		players.append({
			"id": "p%d" % (i + 1),
			"character_id": chars[i],
			"team": i % 2,
			"name": "P%d" % (i + 1),
			"deck": []
		})
	var ok: bool = k.start(players, db.all_card_ids(), 424242)
	_assert(ok, "四人随机局初始化成功")
	var actions := 0
	while k.is_running() and actions < 160:
		actions += 1
		var pid: String = k.state.current_player_id()
		var hand: Array = k.state.players.get(pid, {}).get("hand", [])
		var played := false
		if not hand.is_empty():
			var cid := str(hand[k.state.rng_range(0, hand.size() - 1)])
			played = k.play_card(pid, cid)
		if not played:
			k.end_turn(pid)
	_assert(k.state.round >= 1 and not k.state.order.is_empty(), "随机对局状态完整（%d 个动作，第 %d 回合）" % [actions, k.state.round])
	_assert(k.state.players.size() == 4, "随机对局单位数量稳定")

func _test_legacy_card() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 1009)
	var card: Dictionary = db.get_card("spirit_bolt")
	_assert(card.has("ops") and not card.has("effects"), "旧卡 effects 已转换为 ops")
	_assert((card.get("ops", []) as Array).size() >= 2, "旧卡效果数量保留")

# ---------------------------------------------------------------- 新机制

func _reaction_battle(p2_deck: Array, seed: int):
	var k := BattleKernel.new()
	k.setup(db, RulesScript.new())
	k.prompt_handler = func(p: Dictionary, cb: Callable) -> void:
		# 自动接受响应，其它选择取第一项
		if str(p.get("kind", "")) == "REACTION":
			cb.call({"index": 1})
		else:
			cb.call({"index": 0})
	k.start([
		{"id": "p1", "character_id": "61黑暗骑士", "team": 0, "name": "P1", "deck": ["basic_attack"]},
		{"id": "p2", "character_id": "61黑暗骑士", "team": 1, "name": "P2", "deck": p2_deck}
	], db.all_card_ids(), seed)
	return k

func _test_reaction_counter() -> void:
	var k = _reaction_battle(["template_counter"], 3001)
	var hp0 := int(k.state.players["p2"]["hp"])
	var ok: bool = k.play_card("p1", "basic_attack", "p2")
	_assert(ok, "响应卡不阻止原卡打出")
	_assert(int(k.state.players["p2"]["hp"]) == hp0, "见切取消卡牌：目标未受伤")
	_assert(int(k.state.players["p2"]["energy"]) == int(k.state.players["p2"]["max_energy"]) - 1, "响应支付 1 点能量")
	_assert((k.state.players["p2"]["discard"] as Array).has("template_counter"), "响应卡进入弃牌堆")
	_assert(k.state.phase == "ACTION", "响应窗口结束后恢复行动阶段")

func _test_reaction_riposte() -> void:
	var k = _reaction_battle(["template_riposte"], 3002)
	var hp1 := int(k.state.players["p1"]["hp"])
	var hp2 := int(k.state.players["p2"]["hp"])
	k.play_card("p1", "basic_attack", "p2")
	_assert(int(k.state.players["p1"]["hp"]) == hp1, "3 对 2：高伤害攻击方不承受完整反击伤害")
	_assert(int(k.state.players["p2"]["hp"]) == hp2 - 1, "3 对 2：低伤害响应方只承受 1 点差值")

func _test_control_status() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 3003)
	Ops.apply_status(k, "p2", "stun", 1, 1, "p1")
	k.end_turn("p1")
	_assert(k.state.current_player_id() == "p1", "眩晕跳过整个回合，直接回到对手")
	_assert(not (k.state.players["p2"]["statuses"] as Dictionary).has("stun"), "眩晕在跳过后清除")

	var k2 = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 3004)
	Ops.apply_status(k2, "p1", "silence", 1, 2, "p2")
	_assert(not k2.play_card("p1", "basic_attack", "p2"), "沉默状态不能出牌")
	_assert(k2.end_turn("p1"), "沉默仍可以结束回合")

	var k3 = _battle("61黑暗骑士", "197断魂小丑", ["dash"], 3005)
	Ops.apply_status(k3, "p1", "root", 1, 2, "p2")
	var pos0 := int(k3.state.players["p1"]["position"])
	Ops.exec(k3, {"op": "move", "mode": "dash", "distance": 2, "target": "self"}, {"source_id": "p1", "owner_id": "p1", "state": k3.state})
	_assert(int(k3.state.players["p1"]["position"]) == pos0, "定身状态不能移动")

func _test_super_armor() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3005)
	_assert(Ops.apply_status(k, "p2", "super_armor", 1, 2, "p2"), "霸体状态可以施加")
	_assert(not Ops.apply_status(k, "p2", "knockback", 1, 1, "p1"), "霸体免疫击退等受击状态")
	_assert(Ops.apply_status(k, "p2", "stun", 1, 1, "p1"), "霸体目标仍可被记录眩晕状态")
	_assert(not bool(k.control_of("p2").get("skip", false)), "霸体免疫眩晕的跳回合效果")
	_assert(k.status_flag("p2", "ignore_intercept"), "霸体提供忽视拦截标志")
	Ops.remove_status(k, "p2", "super_armor")
	_assert(Ops.apply_status(k, "p2", "knockback", 1, 1, "p1"), "失去霸体后可正常受到击退")


func _test_hit_state_immunity_keywords() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3050)
	var still_card := {"id": "test_immobile", "keywords": ["不动"]}
	var still_ctx := {
		"owner_id": "p1", "source_id": "p1", "active_card_owner": "p1",
		"card": still_card, "active_card": still_card, "state": k.state
	}
	_assert(not Ops.apply_status(k, "p1", "knockback", 1, 1, "p2", still_ctx), "不动免疫击退")
	_assert(not Ops.apply_status(k, "p1", "prone", 1, 1, "p2", still_ctx), "不动免疫倒地")
	_assert(Ops.apply_status(k, "p1", "stun", 1, 1, "p2", still_ctx), "不动不额外免疫眩晕")
	Ops.remove_status(k, "p1", "stun")

	var armor_card := {"id": "test_armor", "keywords": ["霸体"]}
	var armor_ctx := {
		"owner_id": "p1", "source_id": "p1", "active_card_owner": "p1",
		"card": armor_card, "active_card": armor_card, "state": k.state
	}
	_assert(not Ops.apply_status(k, "p1", "knockup", 1, 1, "p2", armor_ctx), "霸体免疫击飞")
	_assert(not Ops.apply_status(k, "p1", "stun", 1, 1, "p2", armor_ctx), "霸体免疫眩晕")
	_assert(Ops.apply_status(k, "p1", "stun", 1, 1, "p2"), "没有霸体效果时眩晕正常生效")
	_assert(bool(k.state.players["p1"]["statuses"].has("stun")), "未免疫的眩晕被正常记录")
	Ops.remove_status(k, "p1", "stun")


func _test_dragon_ball_skill() -> void:
	db.cards["test_dragon_ball_skill"] = {
		"id": "test_dragon_ball_skill", "name": "测试龙珠技", "cost": 0, "level": 1,
		"type": "ability", "tags": ["特殊"], "keywords": ["龙珠技"],
		"target": "self", "ops": []
	}
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3051)
	k.state.players["p1"]["hand"] = ["test_dragon_ball_skill"]
	k.state.players["p1"]["resources"]["dragon_ball"] = 6
	_assert(not k.play_card("p1", "test_dragon_ball_skill"), "不足 7 颗龙珠时不能打出龙珠技")
	_assert((k.state.players["p1"]["hand"] as Array).has("test_dragon_ball_skill"), "资源不足时卡牌仍留在手牌")
	_assert(int(k.state.players["p1"]["resources"]["dragon_ball"]) == 6, "资源不足时不会扣除龙珠")

	k.state.players["p1"]["resources"]["dragon_ball"] = 7
	_assert(k.play_card("p1", "test_dragon_ball_skill"), "拥有 7 颗龙珠时可以打出龙珠技")
	_assert(int(k.state.players["p1"]["resources"]["dragon_ball"]) == 0, "打出时准确消耗 7 颗龙珠")
	_assert((k.state.players["p1"]["removed"] as Array).has("test_dragon_ball_skill"), "龙珠技使用后进入移除区")
	_assert(not (k.state.players["p1"]["discard"] as Array).has("test_dragon_ball_skill"), "龙珠技不会进入弃牌堆")
	db.cards.erase("test_dragon_ball_skill")


func _test_grab_bypasses_armor() -> void:
	db.cards["test_grab"] = {
		"id": "test_grab", "name": "测试抓取", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": ["抓取"],
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [
			{"op": "apply_status", "status": "knockup", "stacks": 1, "duration_turns": 1, "target": "selected"},
			{"op": "damage", "amount": 1, "target": "selected"}
		]
	}
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3052)
	k.state.players["p1"]["hand"] = ["test_grab"]
	k.state.players["p1"]["energy"] = 20
	Ops.apply_status(k, "p2", "super_armor", 1, 2, "p2")
	Ops.add_modifier(k, "p2", "damage_taken", "add", -5, -1, "p2")
	var grab_def: Dictionary = db.get_card("test_grab")
	_assert(bool(k.keyword_policy(grab_def, {}, "ignore_armor", false)), "抓取策略包含 ignore_armor")
	_assert(bool(k.keyword_policy(grab_def, {}, "intercept", false)), "抓取策略包含 intercept")
	_assert(k.status_flag("p2", "ignore_hit_state") and k.status_flag("p2", "ignore_intercept"), "测试目标确实拥有霸体免疫")
	var hp0 := int(k.state.players["p2"]["hp"])
	_assert(k.play_card("p1", "test_grab", "p2"), "抓取攻击可以打出")
	_assert(bool(k.state.players["p2"]["statuses"].has("knockup")), "抓取无视霸体并成功施加击飞状态")
	var intercepted := false
	for entry in k.state.action_log:
		if str(entry.get("type", "")) == "INTERCEPT" and str(entry.get("target", "")) == "p2":
			intercepted = true
	_assert(intercepted, "抓取包含拦截，在本次结算中锁定目标移动")
	_assert(int(k.state.players["p2"]["hp"]) == hp0 - 1, "抓取包含贯穿，无视目标 damage_taken 减伤")
	db.cards.erase("test_grab")


func _test_rising_dragon_response_effects() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3053)
	var rising_card := {"id": "test_rising", "name": "测试升龙", "keywords": ["升龙"], "type": "attack"}
	var reacting_keywords: Array = k.effective_keywords(rising_card, {"reacting": true})
	var normal_keywords: Array = k.effective_keywords(rising_card, {})
	_assert(reacting_keywords.has("快速"), "升龙后手打出时获得快速")
	_assert(not normal_keywords.has("快速"), "升龙先手打出时不获得后手快速")

	k.push_resolving_card(rising_card)
	Ops.deal_damage(k, "p1", "p2", 1, {"reacting": true})
	k.pop_resolving_card()
	var suppressed := false
	for entry in k.state.action_log:
		if str(entry.get("type", "")) == "HIT_EFFECTS_SUPPRESSED" and str(entry.get("card", "")) == "test_rising":
			suppressed = true
	_assert(suppressed, "升龙后手命中时不触发受击方命中时效果")

	var k2 = _battle("61黑暗骑士", "197断魂小丑", [], 3054)
	k2.push_resolving_card(rising_card)
	Ops.deal_damage(k2, "p1", "p2", 1)
	k2.pop_resolving_card()
	var suppressed_first := false
	for entry in k2.state.action_log:
		if str(entry.get("type", "")) == "HIT_EFFECTS_SUPPRESSED":
			suppressed_first = true
	_assert(not suppressed_first, "升龙先手命中时保留正常命中时效果")


func _test_performance_card_window() -> void:
	db.cards["test_performance"] = {
		"id": "test_performance", "name": "测试演出卡", "cost": 0, "level": 1,
		"type": "ability", "tags": [], "keywords": ["演出卡"],
		"target": "self",
		"ops": [
			{"op": "damage", "amount": 1, "target": "self"},
			{"op": "heal", "amount": 1, "target": "self"}
		]
	}
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3055)
	k.state.players["p1"]["hand"] = ["test_performance"]
	k.state.players["p1"]["energy"] = 20
	k.state.players["p1"]["hp"] = 1
	_assert(k.play_card("p1", "test_performance"), "演出卡可以正常打出")
	_assert(bool(k.state.players["p1"]["alive"]), "演出卡窗口内归零不会立即击败角色")
	_assert(int(k.state.players["p1"]["hp"]) == 1, "演出卡窗口内可以继续执行后续自救效果")
	_assert(not k.no_instant_effects_active(), "演出卡结算结束后即时效果限制正确解除")
	_assert(not k.is_temporarily_undefeatable("p1"), "演出卡结算结束后防败状态正确解除")

	db.cards["test_instant"] = {
		"id": "test_instant", "name": "测试即时效果", "cost": 0, "level": 1,
		"type": "ability", "tags": [], "keywords": ["即时效果"],
		"target": "self", "ops": []
	}
	var k2 = _battle("61黑暗骑士", "197断魂小丑", [], 3056)
	var instant_card: Dictionary = db.get_card("test_instant")
	var instant_ctx := {"source_id": "p2", "owner_id": "p2", "card": instant_card, "active_card": instant_card, "state": k2.state}
	k2.state.phase = "RESOLVE"
	k2.enter_resolution()
	k2.push_no_instant_effects()
	_assert(not k2._card_play.can_play_now("p2", instant_card, instant_ctx, {"force": true}), "演出卡窗口禁止所有玩家使用即时效果")
	k2.pop_no_instant_effects()
	_assert(k2._card_play.can_play_now("p2", instant_card, instant_ctx, {"force": true}), "演出卡窗口结束后恢复即时效果权限")
	k2.leave_resolution()
	db.cards.erase("test_performance")
	db.cards.erase("test_instant")


func _test_performance_card_flip_page() -> void:
	db.cards["test_performance_flip"] = {
		"id": "test_performance_flip", "name": "测试演出卡翻页", "cost": 0, "level": 1,
		"type": "ability", "tags": [], "keywords": ["演出卡"],
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [
			{"op": "gain_resource", "resource": "dragon_ball", "amount": 1, "target": "self"}
		],
		"flip_page": {
			"name": "第二页攻击", "type": "attack", "tags": ["攻击"],
			"target": {"side": "enemy", "range": 3, "select": "single"},
			"ops": [
				{"op": "damage", "amount": 1, "target": "selected"}
			]
		}
	}
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3057)
	k.state.players["p1"]["hand"] = ["test_performance_flip"]
	k.state.players["p1"]["energy"] = 20
	var hp0 := int(k.state.players["p2"]["hp"])
	_assert(k.play_card("p1", "test_performance_flip", "p2"), "演出卡第一页可以正常打出")
	_assert(int(k.state.players["p1"]["resources"].get("dragon_ball", 0)) == 1, "演出卡第一页效果正常结算")
	_assert(int(k.state.players["p2"]["hp"]) == hp0 - 1, "演出卡翻页后第二页作为普通攻击结算")
	db.cards.erase("test_performance_flip")


func _test_resolve_status() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3006)
	Ops.apply_status(k, "p2", "resolve", 2, -1, "p2")
	k.state.players["p2"]["hp"] = 0
	k.check_death("p2", "p1")
	_assert(bool(k.state.players["p2"]["alive"]), "毅力第一层阻止击败")
	_assert(int(k.state.players["p2"]["statuses"]["resolve"]["stacks"]) == 1, "毅力触发后消耗一层")
	k.check_death("p2", "p1")
	_assert(bool(k.state.players["p2"]["alive"]), "毅力第二层阻止击败")
	_assert(not k.state.players["p2"]["statuses"].has("resolve"), "毅力层数耗尽后移除状态")
	k.check_death("p2", "p1")
	_assert(not bool(k.state.players["p2"]["alive"]), "毅力耗尽后再次归零才会被击败")

func _test_taunt() -> void:
	var k := BattleKernel.new()
	k.setup(db, RulesScript.new())
	k.start([
		{"id": "p1", "character_id": "61黑暗骑士", "team": 0, "name": "P1", "deck": ["basic_attack"]},
		{"id": "p2", "character_id": "61黑暗骑士", "team": 1, "name": "P2", "deck": ["basic_attack"]},
		{"id": "p3", "character_id": "61黑暗骑士", "team": 1, "name": "P3", "deck": ["basic_attack"]}
	], db.all_card_ids(), 3006)
	k.state.players["p1"]["position"] = k.state.pos_of(Vector2i(8, 7))
	k.state.players["p2"]["position"] = k.state.pos_of(Vector2i(9, 7))
	k.state.players["p3"]["position"] = k.state.pos_of(Vector2i(10, 7))
	var p1: Dictionary = k.state.players["p1"]
	p1["hand"] = ["template_strike", "template_strike"]
	p1["energy"] = 9
	k.state.players["p2"]["hand"] = []
	k.state.players["p3"]["hand"] = []
	var attack: Dictionary = db.cards["template_strike"]
	var selector := {"side": "enemy", "range": -1, "select": "single"}
	Ops.apply_status(k, "p1", "taunt", 1, 2, "p2")
	Ops.apply_status(k, "p1", "taunt", 1, 2, "p2")
	_assert(int(p1["statuses"]["taunt"]["stacks"]) == 2, "嘲讽可以叠加到2层")

	var attack_ctx := {"source_id": "p1", "owner_id": "p1", "card": attack, "state": k.state}
	var picked: Array = k.resolve_targets(selector, attack_ctx)
	_assert(picked == ["p2"], "自己回合主动攻击只能选择嘲讽来源（实际 %s）" % str(picked))
	var wrong_ctx := attack_ctx.duplicate()
	wrong_ctx["target_id"] = "p3"
	_assert(k.resolve_targets(selector, wrong_ctx).is_empty(), "显式指定其他敌人也会被嘲讽规则拦截")
	_assert(not k.play_card("p1", "template_strike", "p3"), "不能绕过嘲讽主动攻击其他敌人")
	_assert(int(p1["statuses"]["taunt"]["stacks"]) == 2, "无效攻击不会消耗嘲讽层数")

	_assert(k.play_card("p1", "template_strike", "p2"), "攻击嘲讽来源可以正常打出")
	_assert(int(p1["statuses"]["taunt"]["stacks"]) == 1, "攻击嘲讽来源后层数2减少为1")
	_assert(k.play_card("p1", "template_strike", "p2"), "第二张攻击卡仍可攻击嘲讽来源")
	_assert(not p1["statuses"].has("taunt"), "嘲讽层数归零后移除状态")

	# 非攻击卡不受嘲讽限制。
	db.cards["taunt_test_utility"] = {
		"id": "taunt_test_utility", "name": "嘲讽测试辅助卡", "cost": 0, "level": 1,
		"type": "ability", "tags": ["能力"], "keywords": [],
		"target": {"side": "enemy", "range": -1, "select": "single"}, "ops": []
	}
	Ops.apply_status(k, "p1", "taunt", 1, 2, "p2")
	var utility_ctx := {"source_id": "p1", "owner_id": "p1", "card": db.cards["taunt_test_utility"], "target_id": "p3", "state": k.state}
	_assert(k.resolve_targets(selector, utility_ctx) == ["p3"], "非攻击卡仍可选择其他敌人")

	# 非自己回合的响应不受攻击目标限制，也不会消耗嘲讽。
	k.state.turn_index = k.state.order.find("p3")
	var response_ctx := {"source_id": "p1", "owner_id": "p1", "card": attack, "state": k.state}
	var response_targets: Array = k.resolve_targets({"side": "enemy", "range": -1, "select": "all"}, response_ctx)
	_assert(response_targets.has("p2") and response_targets.has("p3"), "非自己回合的攻击响应不受嘲讽目标限制")
	k.note_card_played("p1", attack, "p2")
	_assert(int(p1["statuses"]["taunt"]["stacks"]) == 1, "响应不会消耗嘲讽层数")

func _test_damage_extensions() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3007)
	k.state.players["p2"]["shield"] = 5
	var hp0 := int(k.state.players["p2"]["hp"])
	Ops.deal_damage(k, "p1", "p2", 3, {"pierce": 2})
	_assert(int(k.state.players["p2"]["hp"]) == hp0 - 2, "穿透 2 点绕过护盾，实际扣 2 血")
	_assert(int(k.state.players["p2"]["shield"]) == 4, "护盾只吸收剩余 1 点（5 → 4）")

	var hp1 := int(k.state.players["p2"]["hp"])
	Ops.lose_hp(k, "p1", "p2", 2)
	_assert(int(k.state.players["p2"]["hp"]) == hp1 - 2, "失去生命无视护盾")
	_assert(int(k.state.players["p2"]["shield"]) == 4, "失去生命不消耗护盾")

	var max0 := int(k.state.players["p1"]["max_hp"])
	Ops.exec(k, {"op": "modify_max_hp", "amount": 2, "target": "self"}, {"source_id": "p1", "owner_id": "p1", "state": k.state})
	_assert(int(k.state.players["p1"]["max_hp"]) == max0 + 2, "生命上限 +2")
	_assert(int(k.state.players["p1"]["hp"]) == max0 + 2, "提升上限同步补血")

	k.state.players["p2"]["hp"] = 1
	Ops.exec(k, {"op": "execute", "threshold": 20, "target": "p2"}, {"source_id": "p1", "owner_id": "p1", "state": k.state})
	_assert(not bool(k.state.players["p2"]["alive"]), "处决击杀低血目标")
	Ops.exec(k, {"op": "revive", "hp": 4, "target": "p2"}, {"source_id": "p1", "owner_id": "p1", "state": k.state})
	_assert(bool(k.state.players["p2"]["alive"]) and int(k.state.players["p2"]["hp"]) == 4, "复活并设置生命")

func _test_multihit_segments() -> void:
	db.cards["test_multi_segment"] = {
		"id": "test_multi_segment",
		"name": "测试多段伤害",
		"cost": 0,
		"tags": ["攻击"],
		"target": {"side": "enemy", "range": -1, "select": "single"},
		"ops": [{"op": "damage", "segments": [3, 1, 1], "target": "selected"}]
	}
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3008)
	k.state.players["p1"]["hand"] = ["test_multi_segment"]
	k.state.players["p1"]["energy"] = 4
	Ops.add_modifier(k, "p1", "damage_dealt", "add", 1, -1, "p1")
	var hp0 := int(k.state.players["p2"]["hp"])
	_assert(k.play_card("p1", "test_multi_segment", "p2"), "多段攻击卡可以打出")
	_assert(int(k.state.players["p2"]["hp"]) == hp0 - 6, "3+1+1 仅第一段获得 +1 基础伤害（总伤害 6）")
	db.cards.erase("test_multi_segment")


func _test_cost_and_keywords() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack", "dash"], 3008)
	Ops.add_modifier(k, "p1", "card_cost", "add", -1, 2, "p1")
	_assert(k.cost_of("p1", "basic_attack") == 0, "费用修正让 1 费卡变 0 费")
	_assert(int(k.state.players["p1"]["energy"]) == 0 or k.play_card("p1", "basic_attack", "p2"), "0 费可以打出")

	# 每回合一次
	db.cards["tmp_once"] = {
		"id": "tmp_once", "name": "测试每回合一次", "cost": 0, "tags": [], "once_per_turn": true,
		"target": "self", "ops": [{"op": "shield", "amount": 1, "target": "self"}]
	}
	var k2 = _battle("61黑暗骑士", "197断魂小丑", ["tmp_once", "tmp_once"], 3009)
	_assert(k2.play_card("p1", "tmp_once"), "每回合一次的卡第一次可以打出")
	_assert(not k2.play_card("p1", "tmp_once"), "同一回合第二次被拒绝")
	db.cards.erase("tmp_once")

	# 不可打出 / 消耗
	var k3 = _battle("61黑暗骑士", "197断魂小丑", ["template_counter"], 3010)
	_assert(not k3.play_card("p1", "template_counter"), "不可打出的响应卡不能主动打出")

	# 手牌上限
	var k4 = _battle("61黑暗骑士", "197断魂小丑", [], 3011)
	k4.state.hand_limit = 2
	k4.state.draw("p1", 5)
	_assert((k4.state.players["p1"]["hand"] as Array).size() <= 2, "抽牌不超过手牌上限")

func _test_permanent_modifier() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3013)
	Ops.add_modifier(k, "p1", "damage_dealt", "add", 1, -1, "p1")
	var base := int(k.state.players["p2"]["hp"])
	k.play_card("p1", "basic_attack", "p2")
	_assert(int(k.state.players["p2"]["hp"]) == base - 4, "永久修正在第一回合生效")
	k.end_turn("p1")
	k.end_turn("p2")
	_assert(int(k.state.players["p2"]["hp"]) == base - 4, "换回合后永久修正仍在")
	_assert((k.state.players["p1"]["modifiers"] as Array).size() == 1, "永久修正没有被回合结算清掉")
func _test_count_based_modifiers() -> void:
	db.cards["test_normal_attack"] = {
		"id": "test_normal_attack", "name": "测试普通攻击", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": -1, "select": "single"},
		"ops": [{"op": "damage", "amount": 3, "target": "selected"}]
	}
	db.cards["test_exclusive_multi"] = {
		"id": "test_exclusive_multi", "name": "测试专属多段攻击", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击", "专属"], "keywords": ["多段/多次伤害"],
		"target": {"side": "enemy", "range": -1, "select": "single"},
		"ops": [{"op": "damage", "segments": [2, 1, 1], "target": "selected"}]
	}
	db.cards["test_exclusive_attack"] = {
		"id": "test_exclusive_attack", "name": "测试专属攻击", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击", "专属"], "keywords": [],
		"target": {"side": "enemy", "range": -1, "select": "single"},
		"ops": [{"op": "damage", "amount": 3, "target": "selected"}]
	}
	db.cards["test_defense_card"] = {
		"id": "test_defense_card", "name": "测试防御卡", "cost": 0, "level": 1,
		"type": "ability", "tags": ["防御"], "keywords": [],
		"target": "self", "ops": [{"op": "shield", "amount": 3, "target": "self"}]
	}
	db.cards["test_crit_attack"] = {
		"id": "test_crit_attack", "name": "测试无暴击攻击", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": -1, "select": "single"},
		"ops": [{"op": "damage", "amount": 1, "target": "selected"}]
	}

	# 次数按「符合条件的卡牌打出」消耗，不按伤害段或命中次数消耗。
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3040)
	k.state.players["p1"]["hand"] = ["test_normal_attack", "test_exclusive_multi", "test_exclusive_attack", "test_exclusive_attack"]
	k.state.players["p1"]["energy"] = 20
	Ops.add_modifier(k, "p1", "damage_dealt", "add", 1, -1, "p1", 2, [], "attack", true)
	k.state.players["p2"]["hp"] = 100
	k.state.players["p2"]["max_hp"] = 100
	var hp0 := int(k.state.players["p2"]["hp"])
	_assert(k.play_card("p1", "test_normal_attack", "p2"), "普通攻击可以打出")
	_assert(int(k.state.players["p2"]["hp"]) == hp0 - 3, "专属攻击强化不会被普通攻击消耗（实际伤害 %d）" % (hp0 - int(k.state.players["p2"]["hp"])))
	_assert(k.play_card("p1", "test_exclusive_multi", "p2"), "专属多段攻击可以打出")
	_assert(int(k.state.players["p2"]["hp"]) == hp0 - 8, "多段卡只在首段获得一次 +1，且只消耗一次")
	_assert(k.play_card("p1", "test_exclusive_attack", "p2"), "第二张专属攻击可以打出")
	_assert(int(k.state.players["p2"]["hp"]) == hp0 - 12, "第二次符合条件的卡牌仍获得 +1")
	_assert(k.play_card("p1", "test_exclusive_attack", "p2"), "第三张专属攻击可以打出")
	_assert(int(k.state.players["p2"]["hp"]) == hp0 - 15, "次数耗尽后不再获得伤害加成")
	_assert((k.state.players["p1"]["modifiers"] as Array).is_empty(), "有限次数修正耗尽后自动移除")

	# 防御降低只作用于带「防御」标签的卡，并在打出时消耗一次。
	var k2 = _battle("61黑暗骑士", "197断魂小丑", [], 3041)
	k2.state.players["p1"]["hand"] = ["test_defense_card", "test_defense_card"]
	k2.state.players["p1"]["energy"] = 20
	Ops.add_modifier(k2, "p1", "shield_gained", "add", -1, -1, "p1", 1, ["防御"])
	_assert(k2.play_card("p1", "test_defense_card"), "带防御标签的卡可以打出")
	_assert(int(k2.state.players["p1"]["shield"]) == 2, "防御降低使首次获得的 3 点护盾变为 2")
	_assert(k2.play_card("p1", "test_defense_card"), "第二张防御卡可以打出")
	_assert(int(k2.state.players["p1"]["shield"]) == 5, "防御降低只消耗一次，后续防御卡恢复原值")

	# 多个暴击率提升合并为同一次 D6 结果修正，不额外投骰。
	var k3 = _battle("61黑暗骑士", "197断魂小丑", [], 3042)
	k3.state.players["p1"]["hand"] = ["test_crit_attack"]
	k3.state.players["p1"]["energy"] = 20
	Ops.add_modifier(k3, "p1", "crit_roll_bonus", "add", 3, -1, "p1", 1, ["攻击"], "attack")
	Ops.add_modifier(k3, "p1", "crit_roll_bonus", "add", 3, -1, "p1", 1, ["攻击"], "attack")
	var hp3 := int(k3.state.players["p2"]["hp"])
	_assert(k3.play_card("p1", "test_crit_attack", "p2"), "没有暴击词条的攻击卡也可以获得暴击判定")
	_assert(int(k3.state.players["p2"]["hp"]) == hp3 - 2, "两层暴击率提升叠加到一次判定并触发暴击")
	var crit_count := 0
	for log_entry in k3.state.action_log:
		if str(log_entry.get("type", "")) == "CRIT":
			crit_count += 1
	_assert(crit_count == 1, "多层暴击率提升只进行一次 D6 判定")
	_assert((k3.state.players["p1"]["modifiers"] as Array).is_empty(), "两层有限次数暴击修正随同一张攻击卡消耗")

	for card_id in ["test_normal_attack", "test_exclusive_multi", "test_exclusive_attack", "test_defense_card", "test_crit_attack"]:
		db.cards.erase(card_id)



func _test_fuzz_reactions() -> void:
	var k := BattleKernel.new()
	k.setup(db, RulesScript.new())
	k.prompt_handler = func(p: Dictionary, cb: Callable) -> void:
		if str(p.get("kind", "")) == "REACTION":
			cb.call({"index": 1})
		else:
			cb.call({"index": 0})
	var deck := ["basic_attack", "template_counter", "template_riposte", "guard", "charge"]
	var players: Array = []
	for i in range(4):
		players.append({
			"id": "p%d" % (i + 1),
			"character_id": "61黑暗骑士",
			"team": i % 2,
			"name": "P%d" % (i + 1),
			"deck": deck.duplicate()
		})
	_assert(k.start(players, db.all_card_ids(), 5150), "响应局初始化成功")
	var actions := 0
	while k.is_running() and actions < 120:
		actions += 1
		var pid: String = k.state.current_player_id()
		var hand: Array = k.state.players.get(pid, {}).get("hand", [])
		var played := false
		if not hand.is_empty():
			var cid := str(hand[k.state.rng_range(0, hand.size() - 1)])
			played = k.play_card(pid, cid)
		if not played and k.is_running():
			k.end_turn(pid)
	_assert(not k.is_running() or k.state.phase == "ACTION", "响应局不会卡在中间阶段（%d 动作 / 第 %d 回合）" % [actions, k.state.round])
	_assert(k.state.players.size() == 4, "响应局单位数量稳定")

func _test_dead_current_advance() -> void:
	var k := BattleKernel.new()
	k.setup(db, RulesScript.new())
	k.start([
		{"id": "p1", "character_id": "61黑暗骑士", "team": 0, "name": "P1", "deck": ["basic_attack"]},
		{"id": "p2", "character_id": "61黑暗骑士", "team": 1, "name": "P2", "deck": ["basic_attack"]},
		{"id": "p3", "character_id": "61黑暗骑士", "team": 0, "name": "P3", "deck": ["basic_attack"]},
		{"id": "p4", "character_id": "61黑暗骑士", "team": 1, "name": "P4", "deck": ["basic_attack"]}
	], db.all_card_ids(), 3012)
	k.state.players["p1"]["hp"] = 0
	k.check_death("p1", "p2")
	_assert(k.is_running(), "同队仍有存活，对局继续")
	_assert(k.end_turn("p1"), "死亡的行动者也能结束回合，不会卡死")
	_assert(k.state.current_player_id() == "p2", "回合正常交给下一位（%s）" % k.state.current_player_id())

# ---------------------------------------------------------------- 工具

func _battle(p1_char: String, p2_char: String, deck: Array, seed: int) -> BattleKernel:
	var k := BattleKernel.new()
	k.setup(db, RulesScript.new())
	var players := [
		{"id": "p1", "character_id": p1_char, "team": 0, "name": "P1", "deck": deck.duplicate()},
		{"id": "p2", "character_id": p2_char, "team": 1, "name": "P2", "deck": deck.duplicate()}
	]
	var pool: Array = db.all_card_ids()
	var ok: bool = k.start(players, pool, seed)
	_assert(ok, "对局初始化成功")
	return k

func _test_card_level_and_derive() -> void:
	# 等级门槛：level 1 的角色打不出 level 2 的卡
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 2031)
	var u: Dictionary = k.state.players["p1"]
	k.state.players["p2"]["hand"] = []
	u["hand"] = ["flash_assault_plus"]
	u["energy"] = 9
	u["level"] = 1
	_assert(not k.play_card("p1", "flash_assault_plus"), "等级不足打不出高阶卡")
	u["level"] = 2
	_assert(k.play_card("p1", "flash_assault_plus"), "等级达到后可以打出高阶卡")

	# 派生 + 前进 + 命中时抽牌
	var k2 = _battle("61黑暗骑士", "197断魂小丑", [], 2032)
	var p1: Dictionary = k2.state.players["p1"]
	var p2: Dictionary = k2.state.players["p2"]
	p2["hand"] = []
	p1["position"] = k2.state.pos_of(Vector2i(2, 4))
	p2["position"] = k2.state.pos_of(Vector2i(5, 4))
	p1["hand"] = ["flash_assault"]
	p1["energy"] = 9
	p1["level"] = 2
	var start_pos := int(p1["position"])
	var hp0 := int(p2["hp"])
	var hand0 := (p1["hand"] as Array).size()
	var ok: bool = k2.play_card("p1", "flash_assault")
	_assert(ok, "闪击可以打出")
	_assert(int(p1["position"]) != start_pos, "闪击向前移动了")
	_assert(int(p2["hp"]) == hp0 - 3, "闪击命中造成 3 点伤害")
	_assert((p1["hand"] as Array).size() == hand0, "派生「闪击战术」命中时抽 1 张")
	_assert(str(db.get_keyword("先制").get("impl", "")) == "done", "先制词条已接通（本回合第一张攻击卡获得快速）")

func _test_card_memory_conditions() -> void:
	db.cards["memory_source"] = {
		"id": "memory_source", "name": "记忆起点", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": -1, "select": "single"},
		"ops": [{"op": "damage", "amount": 1, "target": "selected"}]
	}
	db.cards["memory_plain"] = {
		"id": "memory_plain", "name": "普通后续卡", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": -1, "select": "single"},
		"ops": [{"op": "damage", "amount": 1, "target": "selected"}]
	}
	db.cards["memory_derive"] = {
		"id": "memory_derive", "name": "派生攻击", "cost": 0, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": ["派生"],
		"target": {"side": "enemy", "range": -1, "select": "single"},
		"ops": [{"op": "damage", "amount": 1, "target": "selected"}],
		"derive": {
			"name": "记忆派生攻击",
			"when": {"type": "last_card_is", "card_name": "记忆起点"},
			"add_ops": [{"op": "damage", "amount": 2, "target": "selected"}]
		}
	}
	db.cards["memory_chain"] = {
		"id": "memory_chain", "name": "连携护盾", "cost": 0, "level": 1,
		"type": "ability", "tags": [], "keywords": ["连携"],
		"target": "self", "ops": [],
		"conditionals": [{
			"when": {"type": "played_this_turn", "card_name": "记忆起点"},
			"do": [{"op": "shield", "amount": 2, "target": "self"}]
		}]
	}

	# 派生只检查上一张卡；打出指定卡后立刻获得派生形态。
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3043)
	k.state.players["p1"]["hand"] = ["memory_source", "memory_derive"]
	k.state.players["p1"]["energy"] = 20
	k.state.players["p2"]["hp"] = 100
	k.state.players["p2"]["max_hp"] = 100
	_assert(not bool(k.preview_card("p1", "memory_derive").get("derived", false)), "未打出前置卡时派生条件不成立")
	_assert(k.play_card("p1", "memory_source", "p2"), "派生前置卡可以打出")
	_assert(str(k.last_card_of("p1")) == "memory_source", "内核记录本回合上一张卡")
	var derived_preview: Dictionary = k.preview_card("p1", "memory_derive")
	_assert(bool(derived_preview.get("derived", false)), "上一张卡名匹配时派生形态生效")
	var hp0 := int(k.state.players["p2"]["hp"])
	_assert(k.play_card("p1", "memory_derive", "p2"), "派生卡可以打出")
	_assert(int(k.state.players["p2"]["hp"]) == hp0 - 3, "派生效果附加的伤害随卡牌结算")

	# 连携检查本回合曾经打出过的卡；即使中间打出其他卡也仍成立。
	var k2 = _battle("61黑暗骑士", "197断魂小丑", [], 3044)
	k2.state.players["p1"]["hand"] = ["memory_source", "memory_plain", "memory_chain"]
	k2.state.players["p1"]["energy"] = 20
	_assert(k2.play_card("p1", "memory_source", "p2"), "连携前置卡可以打出")
	_assert(k2.play_card("p1", "memory_plain", "p2"), "中间卡可以打出")
	var chain_preview: Dictionary = k2.preview_card("p1", "memory_chain")
	_assert(bool(chain_preview.get("condition_met", false)), "本回合曾打出指定卡时连携条件仍成立")
	_assert(k2.play_card("p1", "memory_chain"), "连携卡可以打出")
	_assert(int(k2.state.players["p1"]["shield"]) == 2, "连携效果成功追加护盾")

	# 回合切换后清空本回合记忆，避免跨回合误触发。
	k2.end_turn("p1")
	k2.end_turn("p2")
	_assert(str(k2.last_card_of("p1")) == "", "新回合清空上一张卡记忆")
	_assert(not k2.played_this_turn("p1", "memory_source"), "新回合清空已打出卡牌记录")

	for card_id in ["memory_source", "memory_plain", "memory_derive", "memory_chain"]:
		db.cards.erase(card_id)


func _test_selected_forward_card_move() -> void:
	db.cards["test_forward_selected"] = {
		"id": "test_forward_selected", "name": "测试指定目标前进", "cost": 0, "level": 1,
		"type": "ability", "tags": ["移动"], "keywords": [],
		"target": "self",
		"ops": [{
			"op": "move", "mode": "forward", "distance_min": 1, "distance_max": 2,
			"anchor": "selected",
			"anchor_selector": {"side": "enemy", "range": 8, "select": "single"}
		}]
	}
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 3045)
	k.state.players["p1"]["hand"] = ["test_forward_selected"]
	k.state.players["p1"]["energy"] = 20
	k.state.players["p1"]["position"] = k.state.pos_of(Vector2i(3, 3))
	k.state.players["p2"]["position"] = k.state.pos_of(Vector2i(8, 3))
	var destination: int = k.state.pos_of(Vector2i(5, 3))
	_assert(k.needs_pick(db.get_card("test_forward_selected")), "前进卡要求玩家先选择锚点目标")
	_assert(not k.play_card("p1", "test_forward_selected"), "未选择前进目标时不能打出")
	_assert(k.play_card("p1", "test_forward_selected", "p2", {"move_choice": {"to": destination}}), "选择目标与两格落点后卡牌成功结算")
	_assert(int(k.state.players["p1"]["position"]) == destination, "卡牌按玩家选定目标与落点执行前进")
	db.cards.erase("test_forward_selected")


func _test_pick_and_move() -> void:
	# ---------------- 目标点选：是否需要手选 + 候选是否按射程过滤
	var k = _battle("61黑暗骑士", "197断魂小丑", [], 2041)
	var p1: Dictionary = k.state.players["p1"]
	var p2: Dictionary = k.state.players["p2"]
	p1["position"] = k.state.pos_of(Vector2i(2, 4))
	p2["position"] = k.state.pos_of(Vector2i(5, 4))
	var base_ctx := {"source_id": "p1", "owner_id": "p1", "target_id": "", "state": k.state}

	var sword: Dictionary = k.preview_card("p1", "sword")
	_assert(k.needs_pick(sword), "指向性攻击卡需要玩家手动点目标")
	_assert(not k.needs_pick(db.get_card("guard")), "自身增益卡不需要点目标")
	var aoe: Dictionary = (db.get_card("basic_attack") as Dictionary).duplicate(true)
	aoe["target"] = "all_enemies"
	_assert(not k.needs_pick(aoe), "群体卡不需要点目标")

	var far_ctx := base_ctx.duplicate()
	far_ctx["card"] = sword
	var far: Array = k.target_candidates(sword["target"], far_ctx)
	_assert(far.is_empty(), "距离 3 超出剑的射程 2，候选为空（实际 %s）" % str(far))

	p2["position"] = k.state.pos_of(Vector2i(4, 4))
	var near: Array = k.target_candidates(sword["target"], base_ctx.duplicate().merged({"card": sword}))
	_assert(near == ["p2"], "进入射程后该敌人成为唯一候选（实际 %s）" % str(near))

	Ops.apply_status(k, "p2", "untargetable", 1, 1, "p1")
	var hidden: Array = k.target_candidates(sword["target"], base_ctx.duplicate().merged({"card": sword}))
	_assert(hidden.is_empty(), "不可选中状态会被候选列表排除（UI 不会高亮）")
	Ops.remove_status(k, "p2", "untargetable")

	# ---------------- 主动走位
	_assert(k.move_range_of("p1") == 5, "每回合移动力固定为 5")
	var dest: int = k.state.pos_of(Vector2i(3, 4))
	_assert(k.can_move_to("p1", dest), "移动力内的空格可达")
	_assert(not k.can_move_to("p1", k.state.pos_of(Vector2i(2, 14))), "超出移动力的格子不可达")
	_assert(not k.can_move_to("p1", int(p2["position"])), "有人的格子不可达")

	_assert(k.move_unit("p1", dest), "第一次主动走位成功")
	_assert(int(p1["position"]) == dest, "走位后位置已更新")
	_assert(k.move_range_of("p1") == 4, "移动 1 格后剩余 4 点移动力")
	var second_dest: int = k.state.pos_of(Vector2i(3, 3))
	_assert(k.move_unit("p1", second_dest), "同回合可以再次走位")
	_assert(k.move_range_of("p1") == 3, "第二次走位后剩余 3 点移动力")
	_assert(not k.move_unit("p1", k.state.pos_of(Vector2i(7, 3))), "超过剩余移动点的走位被拒绝")

	var after: Array = k.target_candidates(sword["target"], base_ctx.duplicate().merged({"card": sword}))
	_assert(after == ["p2"], "走位后射程按新位置重新判定")

	# 回合轮转后恢复移动次数
	k.end_turn("p1")
	k.end_turn("p2")
	_assert(k.move_range_of("p1") == 5, "新回合恢复 5 点移动力")

	# 定身状态不能主动移动
	Ops.apply_status(k, "p1", "root", 1, 1, "p2")
	_assert(k.move_range_of("p1") == 0, "定身时不能主动移动")
	Ops.remove_status(k, "p1", "root")

# ---------------------------------------------------------------- 能量 / 集气 / 天气 / 先制

func _test_energy_and_charge() -> void:
	# 回能：固定值 + 天气覆盖，不再回满上限
	var k = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 4001)
	k.state.weather = "晴天"
	_assert(k.energy_regen_for("p1") == 3, "晴天回能读天气数据（%d）" % k.energy_regen_for("p1"))
	k.state.players["p1"]["energy"] = 0
	k.end_turn("p1")
	k.state.weather_deck = ["台风"]
	k.end_turn("p2")
	_assert(int(k.state.players["p1"]["energy"]) == 2, "台风回合开始只回 2 点（实际 %d，不回满）" % int(k.state.players["p1"]["energy"]))

	# 回能受上限约束
	var k2 = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 4002)
	k2.state.weather = "晴天"
	k2.state.players["p1"]["energy"] = 3
	k2.end_turn("p1")
	k2.state.weather_deck = ["晴天"]
	k2.end_turn("p2")
	_assert(int(k2.state.players["p1"]["energy"]) == 4, "回能不超过 max_energy（实际 %d）" % int(k2.state.players["p1"]["energy"]))

	# 集气：+3、不溢出、禁移动、可出牌、每回合一次
	var k3 = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 4003)
	k3.state.players["p1"]["energy"] = 0
	_assert(k3.can_charge("p1"), "行动阶段可以集气")
	_assert(k3.charge("p1"), "集气成功")
	_assert(int(k3.state.players["p1"]["energy"]) == 3, "集气 +3（实际 %d）" % int(k3.state.players["p1"]["energy"]))
	_assert(k3.move_range_of("p1") == 0, "集气后不能用移动力")
	_assert(not k3.can_move_to("p1", k3.state.pos_of(Vector2i(5, 4))), "集气后格子也不可达")
	_assert(k3.play_card("p1", "basic_attack", "p2"), "集气后仍可出牌")
	_assert(not k3.can_charge("p1"), "集气每回合只有一次")

	var k4 = _battle("61黑暗骑士", "197断魂小丑", [], 4004)
	k4.state.players["p1"]["energy"] = 3
	k4.charge("p1")
	_assert(int(k4.state.players["p1"]["energy"]) == 4, "集气不超过上限（3 → %d）" % int(k4.state.players["p1"]["energy"]))

	# 换回合后集气与移动限制都清掉
	k4.end_turn("p1")
	k4.end_turn("p2")
	_assert(k4.can_charge("p1"), "新回合恢复集气")
	_assert(k4.move_range_of("p1") > 0, "新回合恢复移动力")

	# 天气一栏不能是空的：任意天气都该给出 ≥0 的回能
	var k5 = _battle("61黑暗骑士", "197断魂小丑", [], 4005)
	k5.state.weather = ""
	_assert(k5.energy_regen_for("p1") == k5.rules.energy_regen, "没有天气时退回规则默认值")
	_assert(k5.rules.energy_regen > 0, "默认回能大于 0")


func _test_weather_per_round() -> void:
	var k = _battle("61黑暗骑士", "197断魂小丑", ["basic_attack"], 4101)
	k.state.weather = "晴天"
	var w0: String = k.state.weather
	k.end_turn("p1")
	_assert(k.state.round == 1, "同一轮内回合数不变")
	_assert(k.state.weather == w0, "同一轮内天气不变")
	k.state.weather_deck = ["雾雨"]
	k.end_turn("p2")
	_assert(k.state.round == 2, "一圈结束后进入第二轮")
	_assert(k.state.weather == "雾雨", "每轮开始换天气（实际 %s）" % k.state.weather)


func _test_initiative() -> void:
	db.cards["t_init_strike"] = {
		"id": "t_init_strike", "name": "测试先制斩", "cost": 1, "level": 1,
		"tags": ["攻击"], "keywords": ["先制"],
		"target": {"side": "enemy", "range": 1, "select": "single"},
		"ops": [{"op": "damage", "amount": 3, "target": {"side": "enemy", "range": 1, "select": "single"}}]
	}
	db.cards["t_slow_strike"] = {
		"id": "t_slow_strike", "name": "测试普通斩", "cost": 1, "level": 1,
		"tags": ["攻击"], "keywords": [],
		"target": {"side": "enemy", "range": 1, "select": "single"},
		"ops": [{"op": "damage", "amount": 3, "target": {"side": "enemy", "range": 1, "select": "single"}}]
	}

	# 对照组：没有先制 → 3 对 2 比拼，低伤害方只承受差值 1
	var k0 = _init_duel("t_slow_strike", 4201)
	_assert(k0.play_card("p1", "t_slow_strike", "p2"), "普通斩打出成功")
	_assert(bool(k0.state.players["p2"]["alive"]) and int(k0.state.players["p2"]["hp"]) == 1,
		"普通斩 3 对反击 2，目标只承受 1 点差值")
	_assert(bool(k0.state.players["p1"]["alive"]) and int(k0.state.players["p1"]["hp"]) == 2,
		"高伤害攻击方不承受完整反击伤害")

	# 先制：本回合第一张攻击卡 → 获得快速 → 范本反击（无快速）无法响应
	# 注意：先制只是「获得快速」，不改相杀的判死顺序；这里 p1 存活是因为对手被禁止响应。
	var k1 = _init_duel("t_init_strike", 4202)
	_assert(k1.play_card("p1", "t_init_strike", "p2"), "先制斩打出成功")
	_assert(not bool(k1.state.players["p2"]["alive"]), "先制斩打死了对手")
	_assert(bool(k1.state.players["p1"]["alive"]), "对手的普通反击卡被快速拦下，没有回击")
	_assert(int(k1.state.players["p1"]["hp"]) == 2, "先制方没有吃到 2 点反击（实际 %d）" % int(k1.state.players["p1"]["hp"]))
	var grants: Array = db.get_keyword("先制").get("grants", [])
	var grants_quick := false
	for g in grants:
		if g is Dictionary and str((g as Dictionary).get("keyword", "")) == "快速":
			grants_quick = true
	_assert(grants_quick, "先制是「赋予快速」，靠数据 grants 生效，内核不认词条名")

	db.cards.erase("t_init_strike")
	db.cards.erase("t_slow_strike")


# 双方各 2 血、贴身站位、对手手里一张 2 点反击——专门用来观察相杀顺序
func _init_duel(strike_id: String, seed: int):
	var k := BattleKernel.new()
	k.setup(db, RulesScript.new())
	k.rules.enable_reactions = true
	k.prompt_handler = func(p: Dictionary, cb: Callable) -> void:
		if str(p.get("kind", "")) == "REACTION":
			cb.call({"index": 1})
		else:
			cb.call({"index": 0})
	k.start([
		{"id": "p1", "character_id": "61黑暗骑士", "team": 0, "name": "P1", "deck": [strike_id]},
		{"id": "p2", "character_id": "61黑暗骑士", "team": 1, "name": "P2", "deck": ["template_riposte"]}
	], db.all_card_ids(), seed)
	k.state.players["p1"]["position"] = k.state.pos_of(Vector2i(3, 3))
	k.state.players["p2"]["position"] = k.state.pos_of(Vector2i(4, 3))
	k.state.players["p1"]["hp"] = 2
	k.state.players["p2"]["hp"] = 2
	return k


func _assert(cond: bool, label: String) -> void:
	if cond:
		passed += 1
		print("  [通过] ", label)
	else:
		failed += 1
		failures.append(label)
		print("  [失败] ", label)

func _ok(label: String) -> void:
	_assert(true, label)

func _fail(label: String) -> void:
	_assert(false, label)
