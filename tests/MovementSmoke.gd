extends SceneTree
# 第一阶段：固定四人测试入口与主动移动边界冒烟测试。
# 运行：godot --headless --path <项目目录> -s res://tests/MovementSmoke.gd

const SessionScript = preload("res://autoload/Session.gd")
const ContentDBScript = preload("res://core/battle/BattleContentDB.gd")
const KernelScript = preload("res://core/battle/BattleKernel.gd")
const RulesScript = preload("res://core/battle/BattleRules.gd")
const MovementScript = preload("res://core/battle/BattleMovement.gd")

var passed := 0
var failed := 0

func _initialize() -> void:
	_test_fixed_test_match()
	_test_move_boundaries()
	_test_charge_window_and_move_budget()
	_test_simultaneous_movement()
	_test_drag_and_jump()
	_test_target_pathfinding()
	_test_selected_target_and_distance_choice()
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
		var deck: Array = session.get_deck(int(seat["seat"]))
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
		{"id":"p1","character_id":"61黑暗骑士","team":0,"name":"P1"},
		{"id":"p2","character_id":"197断魂小丑","team":1,"name":"P2"},
		{"id":"p3","character_id":"61黑暗骑士","team":0,"name":"P3"},
		{"id":"p4","character_id":"197断魂小丑","team":1,"name":"P4"}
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

func _test_selected_target_and_distance_choice() -> void:
	var db = ContentDBScript.new()
	db.load_all()
	var kernel = KernelScript.new()
	kernel.setup(db, RulesScript.new())
	var specs: Array = [
		{"id":"p1","character_id":"61黑暗骑士","team":0,"name":"P1"},
		{"id":"p2","character_id":"197断魂小丑","team":1,"name":"P2"},
		{"id":"p3","character_id":"61黑暗骑士","team":0,"name":"P3"},
		{"id":"p4","character_id":"197断魂小丑","team":1,"name":"P4"}
	]
	_ok(kernel.start(specs, db.all_card_ids(), 7019), "指定目标前进测试战局启动")
	if kernel.state == null:
		return
	var state = kernel.state
	state.players["p1"]["position"] = state.pos_of(Vector2i(3, 3))
	state.players["p2"]["position"] = state.pos_of(Vector2i(3, 1))
	state.players["p3"]["position"] = state.pos_of(Vector2i(10, 10))
	state.players["p4"]["position"] = state.pos_of(Vector2i(8, 3))
	var target_id := "p4"
	var cells: Array = kernel.forward_move_cells("p1", target_id, 1, 2)
	var one_step: int = state.pos_of(Vector2i(4, 3))
	var two_steps: int = state.pos_of(Vector2i(5, 3))
	var toward_nearest_enemy: int = state.pos_of(Vector2i(3, 2))
	_ok(cells.has(one_step) and cells.has(two_steps), "玩家可以选择向指定目标前进 1 格或 2 格")
	_ok(not cells.has(toward_nearest_enemy), "移动方向按玩家选定的 p4，而不是更近的 p2")
	var movement = MovementScript.new()
	var result: Dictionary = movement.move_toward_choice(state, "p1", target_id, two_steps, 1, 2)
	_ok(bool(result.get("ok", false)), "选择两格落点后前进成功")
	_ok(int(state.players["p1"]["position"]) == two_steps, "角色抵达玩家选择的两格落点")
	_ok(state.distance(two_steps, int(state.players[target_id]["position"])) < state.distance(state.pos_of(Vector2i(3, 3)), int(state.players[target_id]["position"])), "选择的落点确实靠近指定目标")


func _ok(condition: bool, message: String) -> void:
	if condition:
		passed += 1
		print("  [通过] " + message)
	else:
		failed += 1
		print("  [失败] " + message)

func _test_charge_window_and_move_budget() -> void:
	var db = ContentDBScript.new()
	db.load_all()
	var rules = RulesScript.new()
	var kernel = KernelScript.new()
	kernel.setup(db, rules)
	var specs: Array = [
		{"id":"p1","character_id":"61黑暗骑士","team":0,"name":"P1"},
		{"id":"p2","character_id":"197断魂小丑","team":1,"name":"P2"}
	]
	_ok(kernel.start(specs, db.all_card_ids(), 7015), "移动力与集气测试战局启动")
	if kernel.state == null:
		return
	_ok(kernel.move_range_of("p1") == 5, "每回合固定获得 5 点移动力")
	var origin := int(kernel.state.players["p1"]["position"])
	var target := -1
	for pos in range(kernel.state.cols * kernel.state.rows):
		if kernel.can_move_to("p1", pos) and kernel.state.distance(origin, pos) == 3:
			target = pos
			break
	_ok(target >= 0, "可选择 3 点移动距离的落点")
	if target >= 0:
		_ok(kernel.move_unit("p1", target), "选择落点后按实际路径消耗移动力")
		_ok(kernel.move_range_of("p1") == 2, "移动 3 格后剩余 2 点移动力")
		_ok(not kernel.can_charge("p1"), "移动后集气窗口关闭，不能补集气")
	_ok(kernel.end_turn("p1"), "结束第一名玩家回合")
	_ok(kernel.can_charge("p2"), "下一名玩家回合开始时可以选择集气")
	_ok(kernel.charge("p2"), "回合开始选择集气成功")
	_ok(not kernel.can_charge("p2"), "集气后不能再次集气")
	_ok(kernel.move_range_of("p2") == 0, "集气后本回合不能主动移动")
	_ok(kernel.end_turn("p2"), "结束集气玩家回合")
	kernel.state.players["p1"]["position"] = kernel.state.pos_of(Vector2i(5, 5))
	kernel.state.players["p2"]["position"] = kernel.state.pos_of(Vector2i(6, 5))
	kernel.state.players["p1"]["hand"] = ["basic_attack"]
	kernel.state.players["p1"]["energy"] = 10
	_ok(kernel.can_charge("p1"), "新回合开始时仍可先选择集气")
	_ok(kernel.play_card("p1", "basic_attack", "p2"), "新回合可以先出牌")
	_ok(not kernel.can_charge("p1"), "出牌后集气窗口关闭，不能事后集气")

func _test_simultaneous_movement() -> void:
	var db = ContentDBScript.new()
	db.load_all()
	var kernel = KernelScript.new()
	kernel.setup(db, RulesScript.new())
	var specs: Array = [
		{"id":"p1","character_id":"61黑暗骑士","team":0,"name":"P1"},
		{"id":"p2","character_id":"197断魂小丑","team":1,"name":"P2"}
	]
	_ok(kernel.start(specs, db.all_card_ids(), 7016), "同时移动测试战局启动")
	if kernel.state == null:
		return
	var state = kernel.state
	var movement = MovementScript.new()
	var p1_start: int = state.pos_of(Vector2i(4, 4))
	var p2_start: int = state.pos_of(Vector2i(6, 4))
	var contested: int = state.pos_of(Vector2i(5, 4))
	state.players["p1"]["position"] = p1_start
	state.players["p2"]["position"] = p2_start
	var clash_results: Array = movement.resolve_simultaneous(state, [
		{"pid":"p1","from":p1_start,"to":contested,"path":[contested],"ok":true},
		{"pid":"p2","from":p2_start,"to":contested,"path":[contested],"ok":true}
	])
	var clash_cancelled := true
	for result in clash_results:
		if bool(result.get("applied", false)):
			clash_cancelled = false
	_ok(clash_cancelled, "双方争夺同一落点时同时取消")
	_ok(int(state.players["p1"]["position"]) == p1_start and int(state.players["p2"]["position"]) == p2_start, "冲突不会留下先后顺序导致的占位")

	var swap_a: int = state.pos_of(Vector2i(4, 4))
	var swap_b: int = state.pos_of(Vector2i(5, 4))
	state.players["p1"]["position"] = swap_a
	state.players["p2"]["position"] = swap_b
	var swap_results: Array = movement.resolve_simultaneous(state, [
		{"pid":"p1","from":swap_a,"to":swap_b,"path":[swap_b],"ok":true},
		{"pid":"p2","from":swap_b,"to":swap_a,"path":[swap_a],"ok":true}
	])
	var swap_ok := true
	for result in swap_results:
		if not bool(result.get("applied", false)):
			swap_ok = false
	_ok(swap_ok, "双方同时交换位置可以成功")
	_ok(int(state.players["p1"]["position"]) == swap_b and int(state.players["p2"]["position"]) == swap_a, "交换后双方位置正确")

	var runner_start: int = state.pos_of(Vector2i(3, 4))
	var blocker_pos: int = state.pos_of(Vector2i(5, 4))
	state.players["p1"]["position"] = runner_start
	state.players["p2"]["position"] = blocker_pos
	var stop_results: Array = movement.resolve_simultaneous(state, [
		{"pid":"p1","from":runner_start,"to":state.pos_of(Vector2i(6, 4)),
			"path":[state.pos_of(Vector2i(4, 4)), blocker_pos, state.pos_of(Vector2i(6, 4))],"ok":true}
	])
	_ok(bool(stop_results[0].get("applied", false)), "路径遇到未移动单位时保留可达部分")
	_ok(int(state.players["p1"]["position"]) == state.pos_of(Vector2i(4, 4)), "移动在阻挡单位前停止，不穿过占位")

func _test_drag_and_jump() -> void:
	var db = ContentDBScript.new()
	db.load_all()
	var kernel = KernelScript.new()
	kernel.setup(db, RulesScript.new())
	var specs: Array = [
		{"id":"p1","character_id":"61黑暗骑士","team":0,"name":"P1"},
		{"id":"p2","character_id":"197断魂小丑","team":1,"name":"P2"}
	]
	_ok(kernel.start(specs, db.all_card_ids(), 7017), "拖拽与跳跃测试战局启动")
	if kernel.state == null:
		return
	var state = kernel.state
	var movement = MovementScript.new()
	var source_start: int = state.pos_of(Vector2i(3, 4))
	var target_start: int = state.pos_of(Vector2i(5, 4))
	state.players["p1"]["position"] = source_start
	state.players["p2"]["position"] = target_start
	var pair: Array = movement.preview_drag_pair(state, "p1", "p2", Vector2i(1, 0), 2)
	_ok(pair.size() == 2, "拖拽会同时为施放者与目标生成移动意图")
	var results: Array = movement.resolve_simultaneous(state, pair)
	var both_moved := results.size() == 2
	for result in results:
		if not bool(result.get("applied", false)):
			both_moved = false
	_ok(both_moved, "拖拽双方同步移动")
	_ok(int(state.players["p1"]["position"]) == state.pos_of(Vector2i(5, 4)), "拖拽施放者到达终点")
	_ok(int(state.players["p2"]["position"]) == state.pos_of(Vector2i(7, 4)), "拖拽目标同步到达终点")

	var target_cell := int(state.players["p2"]["position"])
	var ordinary_teleport := movement.teleport(state, "p1", target_cell)
	_ok(not bool(ordinary_teleport.get("ok", false)), "普通瞬移不能落在被占据的格子")
	var jump := movement.teleport(state, "p1", target_cell, true)
	_ok(bool(jump.get("ok", false)), "跳跃允许落在目标所在格")
	_ok(int(state.players["p1"]["position"]) == target_cell, "跳跃后与目标处于同一格")

func _test_target_pathfinding() -> void:
	var db = ContentDBScript.new()
	db.load_all()
	var kernel = KernelScript.new()
	kernel.setup(db, RulesScript.new())
	var specs: Array = [
		{"id":"p1","character_id":"61黑暗骑士","team":0,"name":"P1"},
		{"id":"p2","character_id":"197断魂小丑","team":1,"name":"P2"}
	]
	_ok(kernel.start(specs, db.all_card_ids(), 7018), "目标寻路测试战局启动")
	if kernel.state == null:
		return
	var state = kernel.state
	var movement = MovementScript.new()
	state.players["p1"]["position"] = state.pos_of(Vector2i(3, 3))
	state.players["p2"]["position"] = state.pos_of(Vector2i(7, 6))
	var start_pos: int = int(state.players["p1"]["position"])
	var target_pos: int = int(state.players["p2"]["position"])
	var start_distance: int = state.distance(start_pos, target_pos)
	var result: Dictionary = movement.move_toward(state, "p1", "p2", 5)
	_ok(bool(result.get("ok", false)), "前进可沿可通行路径靠近斜向目标")
	_ok(int(result.get("cost", 99)) <= 5, "前进不超过指定步数")
	_ok(state.distance(int(state.players["p1"]["position"]), target_pos) < start_distance, "前进后与目标距离缩短")
	state.players["p2"]["position"] = int(state.players["p1"]["position"])
	var same_cell: Dictionary = movement.move_toward(state, "p1", "p2", 5)
	_ok(not bool(same_cell.get("ok", false)), "与目标同格时前进位移不结算")
