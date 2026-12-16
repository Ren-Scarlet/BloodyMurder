extends SceneTree
#
# 词条冒烟测试：验证「词条 = 数据」这条路，以及词条库自身的健康度。
# 运行：
#   Godot_v4.x --headless --path G:/游戏制作/ACG_Client -s res://tests/KeywordSmoke.gd
#
# 覆盖：
#   1. 词条库结构：impl 合法、卡片引用的词条都有登记、hooks 挂在不存在的时机上会报错
#   2. 不可响应：响应窗口直接不询问
#   3. 仅目标可以响应：非目标被封，目标照常反击
#   4. 快速：只能被快速／神速 响应（普通响应卡被拦）
#   5. 神速：只能被神速 响应（快速响应卡也被拦）
#   6. 先制：本回合第一张攻击卡获得快速；第二张攻击卡不再获得

const ContentDBScript = preload("res://core/battle/BattleContentDB.gd")
const RulesScript = preload("res://core/battle/BattleRules.gd")
const KernelScript = preload("res://core/battle/BattleKernel.gd")
const OpsScript = preload("res://core/battle/BattleOps.gd")
const TriggerScript = preload("res://core/battle/BattleTrigger.gd")

# 与运行时触发器共用同一份事件注册表，避免测试名单和执行时机漂移。
const KNOWN_EVENTS: Array[String] = TriggerScript.SUPPORTED_EVENTS

var db
var passed := 0
var failed := 0
var _respond: Dictionary = {}


func _initialize() -> void:
	print("=== 词条测试 ===")
	db = ContentDBScript.new()
	db.load_all()
	_install_cards()
	_test_library_health()
	_test_no_response()
	_test_only_target_response()
	_test_quick_gate()
	_test_shinsoku_gate()
	_test_initiative()
	_test_pierce_block()
	_test_brutal_body()
	_test_resolve()
	_test_segments()
	_test_ranged_line()
	_test_untargetable_aoe()
	_test_instant_no_window()
	print("--------------------------------")
	print("通过 %d / %d" % [passed, passed + failed])
	quit(0 if failed == 0 else 1)


# ---------------------------------------------------------------- 测试卡

func _install_cards() -> void:
	_strike("k_unresp", ["不可响应"])
	_strike("k_only", ["仅目标可以响应"])
	_strike("k_quick", ["快速"])
	_strike("k_shinsoku", ["神速"])
	_strike("k_init", ["先制"])
	_strike("k_plain", [])
	_strike("k_pierce", ["贯穿"])
	_strike("k_brutal", ["霸体"])
	_strike("k_pierce_resolve", ["无视毅力"])
	db.cards["k_multi"] = {
		"id": "k_multi", "name": "测试多段", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": ["多段/多次伤害"],
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [{"op": "damage", "segments": [2, 1, 1],
			"target": {"side": "enemy", "range": 3, "select": "single"}}]
	}
	db.cards["k_ranged"] = {
		"id": "k_ranged", "name": "测试远程", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": ["远程攻击"],
		"target": {"side": "enemy", "range": 5, "select": "single", "line": true},
		"ops": [{"op": "damage", "amount": 2,
			"target": {"side": "enemy", "range": 5, "select": "single", "line": true}}]
	}
	_counter("t_plain_riposte", [])
	_counter("t_quick_riposte", ["快速"])
	_counter("t_shinsoku_riposte", ["神速"])


# 攻击卡：对 3 格内一名敌人造成 1 点伤害
func _strike(id: String, kws: Array) -> void:
	db.cards[id] = {
		"id": id, "name": "测试" + id, "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": kws,
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [{"op": "damage", "amount": 1,
			"target": {"side": "enemy", "range": 3, "select": "single"}}]
	}


# 响应卡：对原卡施放者造成 2 点伤害（纯响应，不可主动打出）
func _counter(id: String, kws: Array) -> void:
	db.cards[id] = {
		"id": id, "name": "测试" + id, "cost": 0, "level": 1,
		"type": "ability", "tags": ["响应", "攻击"], "keywords": kws,
		"target": "self", "unplayable": true,
		"ops": [{"op": "damage", "amount": 2, "target": "caster"}],
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 0}
	}


# ---------------------------------------------------------------- 1. 词条库健康度

func _test_library_health() -> void:
	var legal := ["done", "data", "pipe", "mech", "ask", "tag"]
	var bad_impl: Array = []
	var stat: Dictionary = {}
	var bad_event: Array = []
	var bad_op: Array = []
	for kid in db.keywords.keys():
		var k: Dictionary = db.keywords[kid]
		var impl := str(k.get("impl", ""))
		stat[impl] = int(stat.get(impl, 0)) + 1
		if not legal.has(impl):
			bad_impl.append("%s(%s)" % [str(kid), impl])
		for h in k.get("hooks", []):
			if not (h is Dictionary):
				continue
			var ev := str(h.get("on", ""))
			if not KNOWN_EVENTS.has(ev):
				bad_event.append("%s → %s" % [str(kid), ev])
			for op in h.get("do", []):
				if op is Dictionary and not ContentDBScript.KNOWN_OPS.has(str(op.get("op", ""))):
					bad_op.append("%s → %s" % [str(kid), str(op.get("op", ""))])

	_ok_if(bad_impl.is_empty(), "词条库 impl 字段全部合法（异常 %s）" % str(bad_impl))
	_ok_if(bad_event.is_empty(), "所有词条 hooks 都挂在内核真实事件上（异常 %s）" % str(bad_event))
	_ok_if(bad_op.is_empty(), "所有词条 hooks 只用了已知 op（异常 %s）" % str(bad_op))
	print("  词条库：共 %d 条 | done %d / data %d / pipe %d / mech %d / ask %d / tag %d" % [
		db.keywords.size(), int(stat.get("done", 0)), int(stat.get("data", 0)),
		int(stat.get("pipe", 0)), int(stat.get("mech", 0)),
		int(stat.get("ask", 0)), int(stat.get("tag", 0))
	])

	# 卡片上写了、词条库里没有 → 就是「未定义词条」，必须报出来
	var missing: Array = []
	for cid in db.cards.keys():
		for kw in (db.cards[cid].get("keywords", []) as Array):
			if not db.keywords.has(str(kw)):
				missing.append("%s/%s" % [str(cid), str(kw)])
	_ok_if(missing.is_empty(), "卡牌引用的词条全部有定义（缺 %s）" % str(missing))


# ---------------------------------------------------------------- 2. 不可响应

func _test_no_response() -> void:
	_respond = {"p2": true, "p3": false, "p4": false}
	var k = _battle({"p1": ["k_unresp"], "p2": ["t_plain_riposte"], "p3": [], "p4": []}, 6103)
	k.state.players["p2"]["energy"] = 10
	var hp1: int = int(k.state.players["p1"]["hp"])
	var en2: int = int(k.state.players["p2"]["energy"])
	k.play_card("p1", "k_unresp", "p2")
	_ok_if(int(k.state.players["p1"]["hp"]) == hp1, "不可响应：反击没有落地")
	_ok_if(int(k.state.players["p2"]["energy"]) == en2, "不可响应：对手没有支付能量")
	_ok_if((k.state.players["p2"]["hand"] as Array).has("t_plain_riposte"), "不可响应：响应卡还在手里")


# ---------------------------------------------------------------- 3. 仅目标可以响应

func _test_only_target_response() -> void:
	_respond = {"p2": true, "p3": true, "p4": false}
	var k = _battle({
		"p1": ["k_only"], "p2": ["t_plain_riposte"],
		"p3": ["t_plain_riposte"], "p4": []
	}, 6104)
	k.state.players["p2"]["energy"] = 10
	k.state.players["p3"]["energy"] = 10
	var hp1: int = int(k.state.players["p1"]["hp"])
	var en3: int = int(k.state.players["p3"]["energy"])
	k.play_card("p1", "k_only", "p2")
	_ok_if(int(k.state.players["p1"]["hp"]) == hp1 - 1, "目标本人可以响应，比拼差值使攻击方承受 1 点（掉 %d）" % (hp1 - int(k.state.players["p1"]["hp"])))
	_ok_if(int(k.state.players["p3"]["energy"]) == en3, "非目标被封锁，没有支付能量")
	_ok_if((k.state.players["p3"]["hand"] as Array).has("t_plain_riposte"), "非目标的响应卡仍在手里")


# ---------------------------------------------------------------- 4. 快速

func _test_quick_gate() -> void:
	# 普通响应卡被拦
	_respond = {"p2": true, "p3": false, "p4": false}
	var k = _battle({"p1": ["k_quick"], "p2": ["t_plain_riposte"], "p3": [], "p4": []}, 6111)
	k.state.players["p2"]["energy"] = 10
	var hp1: int = int(k.state.players["p1"]["hp"])
	k.play_card("p1", "k_quick", "p2")
	_ok_if(int(k.state.players["p1"]["hp"]) == hp1, "快速卡：普通响应卡被拦，没有反击")
	_ok_if((k.state.players["p2"]["hand"] as Array).has("t_plain_riposte"), "快速卡：普通响应卡仍在手里")

	# 带快速的响应卡可以
	_respond = {"p2": true, "p3": false, "p4": false}
	var k2 = _battle({"p1": ["k_quick"], "p2": ["t_quick_riposte"], "p3": [], "p4": []}, 6112)
	k2.state.players["p2"]["energy"] = 10
	var hp1b: int = int(k2.state.players["p1"]["hp"])
	k2.play_card("p1", "k_quick", "p2")
	_ok_if(int(k2.state.players["p1"]["hp"]) == hp1b - 1, "快速卡：带快速的响应卡可以参与比拼，攻击方承受 1 点差值（掉 %d）" % (hp1b - int(k2.state.players["p1"]["hp"])))

	# 带神速的响应卡也可以
	_respond = {"p2": true, "p3": false, "p4": false}
	var k3 = _battle({"p1": ["k_quick"], "p2": ["t_shinsoku_riposte"], "p3": [], "p4": []}, 6113)
	k3.state.players["p2"]["energy"] = 10
	var hp1c: int = int(k3.state.players["p1"]["hp"])
	k3.play_card("p1", "k_quick", "p2")
	_ok_if(int(k3.state.players["p1"]["hp"]) == hp1c - 1, "快速卡：带神速的响应卡可以参与比拼，攻击方承受 1 点差值（掉 %d）" % (hp1c - int(k3.state.players["p1"]["hp"])))


# ---------------------------------------------------------------- 5. 神速

func _test_shinsoku_gate() -> void:
	# 快速响应卡被拦（神速只能被神速响应）
	_respond = {"p2": true, "p3": false, "p4": false}
	var k = _battle({"p1": ["k_shinsoku"], "p2": ["t_quick_riposte"], "p3": [], "p4": []}, 6121)
	k.state.players["p2"]["energy"] = 10
	var hp1: int = int(k.state.players["p1"]["hp"])
	k.play_card("p1", "k_shinsoku", "p2")
	_ok_if(int(k.state.players["p1"]["hp"]) == hp1, "神速卡：快速响应卡被拦，没有反击")

	# 神速响应卡可以
	_respond = {"p2": true, "p3": false, "p4": false}
	var k2 = _battle({"p1": ["k_shinsoku"], "p2": ["t_shinsoku_riposte"], "p3": [], "p4": []}, 6122)
	k2.state.players["p2"]["energy"] = 10
	var hp1b: int = int(k2.state.players["p1"]["hp"])
	k2.play_card("p1", "k_shinsoku", "p2")
	_ok_if(int(k2.state.players["p1"]["hp"]) == hp1b - 1, "神速卡：带神速的响应卡可以参与比拼，攻击方承受 1 点差值（掉 %d）" % (hp1b - int(k2.state.players["p1"]["hp"])))


# ---------------------------------------------------------------- 6. 先制

func _test_initiative() -> void:
	# 本回合第一张攻击卡 → 获得快速 → 普通响应卡被拦
	_respond = {"p2": true, "p3": false, "p4": false}
	var k = _battle({"p1": ["k_init"], "p2": ["t_plain_riposte"], "p3": [], "p4": []}, 6131)
	k.state.players["p2"]["energy"] = 10
	k.state.players["p1"]["energy"] = 10
	var hp1: int = int(k.state.players["p1"]["hp"])
	k.play_card("p1", "k_init", "p2")
	_ok_if(int(k.state.players["p1"]["hp"]) == hp1, "先制：本回合第一张攻击卡获得快速，普通响应卡被拦")

	# 已经是第二张攻击卡 → 不获得快速 → 普通响应卡可以打
	_respond = {"p2": false, "p3": false, "p4": false}
	var k2 = _battle({"p1": ["basic_attack", "k_init"], "p2": ["t_plain_riposte"], "p3": [], "p4": []}, 6132)
	k2.state.players["p1"]["energy"] = 10
	k2.state.players["p2"]["energy"] = 10
	var played_first: bool = k2.play_card("p1", "basic_attack", "p2")
	_ok_if(played_first, "先制：先打出第一张攻击卡（普通攻击）")
	_respond = {"p2": true, "p3": false, "p4": false}
	var hp1b: int = int(k2.state.players["p1"]["hp"])
	k2.play_card("p1", "k_init", "p2")
	_ok_if(int(k2.state.players["p1"]["hp"]) == hp1b - 1, "先制：第二张攻击卡不再获得快速，普通响应卡可以参与比拼，攻击方承受 1 点差值（掉 %d）" % (hp1b - int(k2.state.players["p1"]["hp"])))


# ---------------------------------------------------------------- 7. 贯穿：无视抵挡类减伤

func _test_pierce_block() -> void:
	_strike("k_plain", [])
	_strike("k_pierce", ["贯穿"])
	_respond = {"p2": false, "p3": false, "p4": false}
	var k = _battle({"p1": ["k_plain"], "p2": [], "p3": [], "p4": []}, 6201)
	OpsScript.add_modifier(k, "p2", "damage_taken", "add", -5, -1, "p1")
	var hp0: int = int(k.state.players["p2"]["hp"])
	k.play_card("p1", "k_plain", "p2")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp0, "抵挡 5：1 点伤害被完全抵消（%d → %d）" % [hp0, int(k.state.players["p2"]["hp"])])

	var k2 = _battle({"p1": ["k_pierce"], "p2": [], "p3": [], "p4": []}, 6202)
	OpsScript.add_modifier(k2, "p2", "damage_taken", "add", -5, -1, "p1")
	var hp2b: int = int(k2.state.players["p2"]["hp"])
	k2.play_card("p1", "k_pierce", "p2")
	_ok_if(int(k2.state.players["p2"]["hp"]) == hp2b - 1, "贯穿：同样是 1 点伤害，不受抵挡影响（掉 %d）" % (hp2b - int(k2.state.players["p2"]["hp"])))


# ---------------------------------------------------------------- 8. 霸体：不相杀，双方互承伤害

func _test_brutal_body() -> void:
	_respond = {"p2": true, "p3": false, "p4": false}
	var k = _battle({"p1": ["k_brutal"], "p2": ["t_plain_riposte"], "p3": [], "p4": []}, 6211)
	k.state.players["p1"]["hp"] = 2
	k.state.players["p2"]["hp"] = 1
	k.state.players["p2"]["energy"] = 10
	k.play_card("p1", "k_brutal", "p2")
	_ok_if(not bool(k.state.players["p2"]["alive"]), "霸体：目标照样吃满伤害")
	_ok_if(not bool(k.state.players["p1"]["alive"]), "霸体：不进行相杀，攻击方也照样吃反击")


# ---------------------------------------------------------------- 9. 毅力 / 无视毅力

func _test_resolve() -> void:
	_respond = {"p2": false, "p3": false, "p4": false}
	var k = _battle({"p1": ["k_plain"], "p2": ["k_plain"], "p3": [], "p4": []}, 6221)
	k.state.players["p2"]["hp"] = 1
	OpsScript.apply_status(k, "p2", "resolve", 1, -1, "p2")
	k.play_card("p1", "k_plain", "p2")
	_ok_if(bool(k.state.players["p2"]["alive"]), "毅力：生命归零但还有一层，不被击败")
	_ok_if(int(k.state.players["p2"]["hp"]) == 0, "毅力：生命停在 0")
	# 第二下：层数已用尽 → 倒下
	k.state.players["p1"]["hand"] = ["k_plain"]
	k.play_card("p1", "k_plain", "p2")
	_ok_if(not bool(k.state.players["p2"]["alive"]), "毅力层数用尽后再受击就倒下")

	# 无视毅力：直接击穿毅力，并在多段伤害中立即判死。
	_strike("k_pierce_resolve", ["无视毅力"])
	var k2 = _battle({"p1": ["k_pierce_resolve"], "p2": [], "p3": [], "p4": []}, 6222)
	k2.state.players["p2"]["hp"] = 1
	OpsScript.apply_status(k2, "p2", "resolve", 3, -1, "p2")
	k2.play_card("p1", "k_pierce_resolve", "p2")
	_ok_if(not bool(k2.state.players["p2"]["alive"]), "无视毅力：有 3 层毅力也直接击败")

	db.cards["k_pierce_multi"] = {
		"id": "k_pierce_multi", "name": "测试无视毅力多段攻击", "cost": 1, "level": 1,
		"type": "attack", "tags": ["攻击"], "keywords": ["无视毅力", "多段/多次伤害"],
		"target": {"side": "enemy", "range": 3, "select": "single"},
		"ops": [{"op": "damage", "segments": [2, 3], "target": "selected"}]
	}
	var k3 = _battle({"p1": ["k_pierce_multi"], "p2": [], "p3": [], "p4": []}, 6223)
	k3.state.players["p2"]["hp"] = 1
	OpsScript.apply_status(k3, "p2", "resolve", 3, -1, "p2")
	_ok_if(k3.play_card("p1", "k_pierce_multi", "p2"), "无视毅力多段攻击可以打出")
	_ok_if(not bool(k3.state.players["p2"]["alive"]), "第一段伤害归零后立即击败目标")
	var damage_segments := 0
	for entry in k3.state.action_log:
		if str(entry.get("type", "")) == "DAMAGE" and str(entry.get("target", "")) == "p2":
			damage_segments += 1
	_ok_if(damage_segments == 1, "目标立即死亡后，后续伤害段不再执行")

	# 被无视毅力击败的响应者不能再结算已经选中的反击卡。
	db.cards["t_noattack_riposte"] = {
		"id": "t_noattack_riposte", "name": "测试非攻击响应", "cost": 0, "level": 1,
		"type": "ability", "tags": ["响应"], "keywords": [], "unplayable": true,
		"target": "caster", "ops": [{"op": "damage", "amount": 2, "target": "caster"}],
		"reaction": {"on": ["card_played"], "for": "enemy", "cost": 0}
	}
	_respond = {"p2": true, "p3": false, "p4": false}
	var k4 = _battle({"p1": ["k_pierce_resolve"], "p2": ["t_noattack_riposte"], "p3": [], "p4": []}, 6224)
	k4.state.players["p1"]["energy"] = 10
	k4.state.players["p2"]["energy"] = 10
	k4.state.players["p2"]["hp"] = 1
	OpsScript.apply_status(k4, "p2", "resolve", 2, -1, "p2")
	var attacker_hp := int(k4.state.players["p1"]["hp"])
	_ok_if(k4.play_card("p1", "k_pierce_resolve", "p2"), "无视毅力攻击可以进入响应结算")
	_ok_if(not bool(k4.state.players["p2"]["alive"]), "被击中的响应者立即死亡")
	_ok_if(int(k4.state.players["p1"]["hp"]) == attacker_hp, "死亡的响应者不能再执行反击效果")
	db.cards.erase("k_pierce_multi")
	db.cards.erase("t_noattack_riposte")


# ---------------------------------------------------------------- 10. 多段伤害 + 幻影

func _test_segments() -> void:
	_respond = {"p2": false, "p3": false, "p4": false}
	var k = _battle({"p1": ["k_multi"], "p2": [], "p3": [], "p4": []}, 6231)
	var hp0: int = int(k.state.players["p2"]["hp"])
	k.play_card("p1", "k_multi", "p2")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp0 - 4, "多段：2+1+1 共 4 点全落地（%d）" % (hp0 - int(k.state.players["p2"]["hp"])))

	var k2 = _battle({"p1": ["k_multi"], "p2": [], "p3": [], "p4": []}, 6232)
	OpsScript.apply_status(k2, "p2", "phantom", 2, -1, "p2")
	var hp0b: int = int(k2.state.players["p2"]["hp"])
	k2.play_card("p1", "k_multi", "p2")
	_ok_if(int(k2.state.players["p2"]["hp"]) == hp0b, "幻影：免疫整次攻击（含多段）")
	_ok_if(int((k2.state.players["p2"]["statuses"].get("phantom", {}) as Dictionary).get("stacks", 0)) == 1, "幻影：只减少一层")


# ---------------------------------------------------------------- 11. 远程攻击：直线 + 阻挡

func _test_ranged_line() -> void:
	_respond = {"p2": false, "p3": false, "p4": false}
	var k = _battle({"p1": ["k_ranged"], "p2": [], "p3": [], "p4": []}, 6241)
	# p1(5,5) → p2(6,5) → p3(7,5)：隔着 p2 打 p3，应该改打 p2
	var hp2: int = int(k.state.players["p2"]["hp"])
	var hp3: int = int(k.state.players["p3"]["hp"])
	k.play_card("p1", "k_ranged", "p3")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp2 - 2, "远程攻击：路径上的 p2 替 p3 吃了伤害")
	_ok_if(int(k.state.players["p3"]["hp"]) == hp3, "远程攻击：p3 没有受伤")


# ---------------------------------------------------------------- 12. 不可选中：单体打不到，范围打得到

func _test_untargetable_aoe() -> void:
	_respond = {"p2": false, "p3": false, "p4": false}
	_strike("k_aoe", [])
	var k = _battle({"p1": ["k_plain", "k_aoe"], "p2": [], "p3": [], "p4": []}, 6251)
	OpsScript.apply_status(k, "p2", "untargetable", 1, -1, "p2")
	var hp0: int = int(k.state.players["p2"]["hp"])
	var ok: bool = k.play_card("p1", "k_plain", "p2")
	_ok_if(not ok, "不可选中：单体攻击打不出去")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp0, "不可选中：没有受伤")

	# 范围攻击（policy aoe）可以命中不可选中
	db.cards["k_aoe"]["keywords"] = ["范围攻击"]
	db.cards["k_aoe"]["ops"] = [{"op": "damage", "amount": 1,
		"target": {"side": "enemy", "range": 3, "select": "all"}}]
	db.cards["k_aoe"]["target"] = {"side": "enemy", "range": 3, "select": "all"}
	k.state.players["p1"]["hand"] = ["k_aoe"]
	k.play_card("p1", "k_aoe", "")
	_ok_if(int(k.state.players["p2"]["hp"]) == hp0 - 1, "范围攻击：仍然能打到不可选中的目标（%d）" % (hp0 - int(k.state.players["p2"]["hp"])))


# ---------------------------------------------------------------- 13. 即时效果：不开响应窗口

func _test_instant_no_window() -> void:
	_respond = {"p2": true, "p3": true, "p4": false}
	_strike("k_instant", ["即时效果"])
	var k = _battle({"p1": ["k_instant"], "p2": ["t_plain_riposte"], "p3": [], "p4": []}, 6261)
	k.state.players["p2"]["energy"] = 10
	var hp1: int = int(k.state.players["p1"]["hp"])
	k.play_card("p1", "k_instant", "p2")
	_ok_if(int(k.state.players["p1"]["hp"]) == hp1, "即时效果：响应窗口没有开启，没人能反击")
	_ok_if((k.state.players["p2"]["hand"] as Array).has("t_plain_riposte"), "即时效果：响应卡还在手里")


# ---------------------------------------------------------------- 场景

func _battle(decks: Dictionary, seed: int):
	var k = KernelScript.new()
	k.setup(db, RulesScript.new())
	k.rules.enable_reactions = true
	k.prompt_handler = func(p: Dictionary, cb: Callable) -> void:
		if str(p.get("kind", "")) == "REACTION":
			var uid := str(p.get("player_id", ""))
			cb.call({"index": 1 if bool(_respond.get(uid, false)) else 0})
		else:
			cb.call({"index": 0})
	var specs: Array = []
	for uid in ["p1", "p2", "p3", "p4"]:
		specs.append({
			"id": uid, "character_id": "61黑暗骑士",
			"team": 0 if uid in ["p1", "p4"] else 1,
			"name": uid.to_upper(),
			"deck": (decks.get(uid, []) as Array)
		})
	k.start(specs, db.all_card_ids(), seed)
	k.state.players["p1"]["position"] = k.state.pos_of(Vector2i(5, 5))
	k.state.players["p4"]["position"] = k.state.pos_of(Vector2i(4, 5))
	k.state.players["p2"]["position"] = k.state.pos_of(Vector2i(7, 5))
	k.state.players["p3"]["position"] = k.state.pos_of(Vector2i(8, 5))
	return k


# ---------------------------------------------------------------- 断言

func _ok_if(cond: bool, msg: String) -> void:
	if cond:
		passed += 1
		print("  [通过] " + msg)
	else:
		failed += 1
		print("  [失败] " + msg)
