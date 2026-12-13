extends SceneTree
# 第一阶段：固定四人测试入口与主动移动边界冒烟测试。
# 运行：godot --headless --path <项目目录> -s res://tests/MovementSmoke.gd

const SessionScript = preload("res://autoload/Session.gd")
const ContentDBScript = preload("res://core/battle/BattleContentDB.gd")
const KernelScript = preload("res://core/battle/BattleKernel.gd")
const RulesScript = preload("res://core/battle/BattleRules.gd")

var passed := 0
var failed := 0

func _initialize() -> void:
	_test_fixed_test_match()
	_test_move_boundaries()
	print("--------------------------------")
	print("通过 %d / %d" % [passed, passed + failed])
	quit(0 if failed == 0 else 1)

func _test_fixed_test_match() -> void:
	var session = SessionScript.new()
	session.start_test_match()
	_ok(session.quick_test, "快速测试标记已开启")
	_ok(session.seats.size() == 4, "快速测试自动创建四个座位")
	_ok(int(session.seats[0]["team"]) == 0 and int(session.seats[1]["team"]) == 1 and int(session.seats[2]["team"]) == 0 and int(session.seats[3]["team"]) == 1, "四人队伍按 A/B/A/B 分配")
	var db = ContentDBScript.new()
	db.load_all()
	var valid := true
	for seat in session.seats:
		var deck: Array = session.get_deck(str(seat["character_id"]))
		if deck.size() != 18:
			valid = false
		for card_id in deck:
			if not db.cards.has(str(card_id)):
				valid = false
	_ok(valid, "四人测试卡组自动生成，18 张且卡牌 ID 全部存在")
	session.free()

func _test_move_boundaries() -> void:
	var db = ContentDBScript.new()
	db.load_all()
	var rules = RulesScript.new()
	var kernel = KernelScript.new()
	kernel.setup(db, rules)
	var specs: Array = [
		{"id":"p1","character_id":"gojo_example","team":0,"name":"P1"},
		{"id":"p2","character_id":"black_witch_example","team":1,"name":"P2"},
		{"id":"p3","character_id":"gojo_example","team":0,"name":"P3"},
		{"id":"p4","character_id":"black_witch_example","team":1,"name":"P4"}
	]
	_ok(kernel.start(specs, db.all_card_ids(), 7014), "移动测试战局成功启动")
	if kernel.state == null:
		return
	var from_pos := int(kernel.state.players["p1"]["position"])
	var occupied_pos := int(kernel.state.players["p2"]["position"])
	_ok(not kernel.can_move_to("p1", from_pos), "不能移动到自身当前格")
	_ok(not kernel.can_move_to("p1", occupied_pos), "不能移动到其他存活单位占据的格子")
	_ok(not kernel.can_move_to("p1", -1), "不能移动到棋盘边界之外")
	var destination := -1
	for pos in range(kernel.state.cols * kernel.state.rows):
		if kernel.can_move_to("p1", pos):
			destination = pos
			break
	_ok(destination >= 0, "移动范围内至少存在一个合法落点")
	if destination >= 0:
		_ok(kernel.move_unit("p1", destination), "合法落点可以执行移动")
		_ok(int(kernel.state.players["p1"]["position"]) == destination, "移动后角色位置正确更新")
		_ok(not kernel.move_unit("p1", destination), "不能重复移动到当前格")
		_ok(not kernel.move_unit("p2", from_pos), "非当前行动者不能主动移动")

func _ok(condition: bool, message: String) -> void:
	if condition:
		passed += 1
		print("  [通过] " + message)
	else:
		failed += 1
		print("  [失败] " + message)
