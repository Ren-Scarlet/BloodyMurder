extends SceneTree

const ContentDBScript = preload("res://core/battle/BattleContentDB.gd")
const RulesScript = preload("res://core/battle/BattleRules.gd")
const KernelScript = preload("res://core/battle/BattleKernel.gd")
const StateScript = preload("res://core/battle/BattleState.gd")

var passed := 0
var failed := 0
var db

func _initialize() -> void:
	db = ContentDBScript.new()
	db.load_all()
	_install_aids()
	_test_permissions_and_cooldown()
	_test_duplicate_team_aid()
	_test_serialization()
	print("--------------------------------")
	print("通过 %d / %d" % [passed, passed + failed])
	quit(0 if failed == 0 else 1)

func _install_aids() -> void:
	db.cards["test_aid_normal"] = {
		"id": "test_aid_normal", "name": "测试援助甲", "type": "aid",
		"cooldown": 2, "ops": [{"op": "gain_energy", "amount": 1, "target": "self"}]
	}
	db.cards["test_aid_normal_alias"] = {
		"id": "test_aid_normal_alias", "name": "测试援助甲", "type": "aid", "cooldown": 4, "ops": []
	}
	db.cards["test_aid_special"] = {
		"id": "test_aid_special", "name": "测试援助乙", "type": "aid",
		"cooldown": 1, "allow_during_resolution": true,
		"ops": [{"op": "gain_energy", "amount": 1, "target": "self"}]
	}

func _specs(duplicate_team_aid: bool = false) -> Array:
	return [
		{"id":"p1","character_id":"61黑暗骑士","team":0,"name":"P1","aid":"test_aid_normal"},
		{"id":"p2","character_id":"197断魂小丑","team":1,"name":"P2","aid":"test_aid_special"},
		{"id":"p3","character_id":"61黑暗骑士","team":0,"name":"P3","aid":"test_aid_normal_alias" if duplicate_team_aid else ""},
		{"id":"p4","character_id":"197断魂小丑","team":1,"name":"P4","aid":"test_aid_normal"}
	]

func _kernel():
	var k = KernelScript.new()
	k.setup(db, RulesScript.new())
	return k

func _test_permissions_and_cooldown() -> void:
	var k = _kernel()
	_ok(k.start(_specs(), db.all_card_ids(), 8812), "援助测试战局成功启动")
	_ok(k.can_use_aid("p1"), "援助携带者可以使用")
	_ok(k.can_use_aid("p4"), "敌方队伍可以携带同名援助")
	_ok(not k.can_use_aid("p3"), "同队未携带者不能代用")
	k.enter_resolution()
	_ok(not k.can_use_aid("p1"), "普通援助在卡牌结算期间不可使用")
	_ok(k.can_use_aid("p2"), "允许结算期间使用的援助不受该限制")
	_ok(k.use_aid("p2"), "特殊援助可在结算期间使用")
	k.leave_resolution()
	_ok(int(k.state.aids["p2"]["cooldown_remaining"]) == 1, "援助使用后写入自身配置的 1 轮冷却")
	_ok(k.end_turn("p1"), "结束当前玩家回合")
	_ok(k.state.current_player_id() == "p2" and k.can_use_aid("p1"), "非当前行动者的携带者仍可使用援助")
	_ok(k.use_aid("p1"), "非当前行动者的携带者成功使用援助")
	_ok(int(k.state.aids["p1"]["cooldown_remaining"]) == 2, "另一张援助独立写入 2 轮冷却")
	_ok(not k.can_use_aid("p1"), "冷却期间不能再次使用")
	var op_ctx := {"source_id":"p1","owner_id":"p1","target_id":"p1","state":k.state}
	BattleOps.exec(k, {"op":"modify_aid_cooldown","amount":1,"aid_id":"test_aid_normal"}, op_ctx)
	_ok(int(k.state.aids["p1"]["cooldown_remaining"]) == 1, "效果指令可直接减少本队援助 1 轮冷却")
	for pid in ["p2", "p3", "p4"]:
		_ok(k.end_turn(pid), "推进玩家 %s 的回合" % pid)
	_ok(k.state.round == 2, "四名玩家完成行动后进入下一整轮")
	_ok(int(k.state.aids["p1"]["cooldown_remaining"]) == 0, "整轮结束后援助冷却减少 1")
	_ok(int(k.state.aids["p2"]["cooldown_remaining"]) == 0, "不同援助的冷却均按整轮递减")

func _test_duplicate_team_aid() -> void:
	var k = _kernel()
	_ok(not k.start(_specs(true), db.all_card_ids(), 8813), "同队重复携带同一援助时拒绝开局")

func _test_serialization() -> void:
	var k = _kernel()
	_ok(k.start(_specs(), db.all_card_ids(), 8814), "序列化测试战局成功启动")
	k.use_aid("p1")
	var saved: Dictionary = k.state.serialize()
	var restored = StateScript.new()
	restored.deserialize(saved)
	_ok(restored.aids == k.state.aids, "援助携带者与剩余冷却可序列化恢复")

func _ok(condition: bool, message: String) -> void:
	if condition:
		passed += 1
		print("  [通过] " + message)
	else:
		failed += 1
		print("  [失败] " + message)
