extends SceneTree
#
# UI 交互冒烟：不开窗口，直接驱动 Main 的点选/走位流程。
# 验证的是「点牌 → 高亮 → 点目标出牌」和「点棋子 → 点空格走位」这两条链路，
# 以及状态刷新后过期高亮是否被清掉。
#
# 运行：
#   Godot_v4.x --headless --path G:/游戏制作/ACG_Client -s res://tests/UiPickSmoke.gd

var failed: Array = []
var passed := 0

func _initialize() -> void:
	print("=== UI 点选 / 走位测试 ===")
	var scene: PackedScene = load("res://ui/Main.tscn")
	if scene == null:
		printerr("无法加载 Main.tscn")
		quit(1)
		return
	var main = scene.instantiate()
	root.add_child(main)
	# 等一帧：autoload 的 _ready 与 Main._ready 都在本帧末尾完成
	await process_frame
	await process_frame
	# Main._ready 会开局并弹调度；这里关掉覆盖层，直接进入行动阶段
	if main._mulligan_root != null:
		main._mulligan_root.visible = false
	_run(main)
	print("--------------------------------")
	print("通过 %d / %d" % [passed, passed + failed.size()])
	if failed.is_empty():
		print("结果：通过")
	else:
		for f in failed:
			print("  [失败] ", f)
	quit(0 if failed.is_empty() else 1)

func _check(cond: bool, label: String) -> void:
	if cond:
		passed += 1
		print("  [通过] ", label)
	else:
		failed.append(label)
		print("  [失败] ", label)

func _run(main) -> void:
	# 用 get_node 取自动加载单例：-s 脚本在 autoload 注册前编译，直接写 RuleEngine 会编译失败
	var engine = root.get_node_or_null("RuleEngine")
	if engine == null or engine.state == null:
		_check(false, "开局产生战斗状态")
		return
	var st = engine.state
	# 关掉响应窗口：本测试只验证点选/走位，不掺入对手响应卡的插入结算
	engine.set_response_window(false)

	# ---- 布置一个确定局面：p1 行动，p2 在剑射程内
	st.turn_index = st.order.find("p1")
	st.phase = "ACTION"
	var p1: Dictionary = st.players["p1"]
	var p2: Dictionary = st.players["p2"]
	# 演示阵容是随机站位，其他人可能正好压在本用例手点的格子上 → 先挪到左侧远端并清手牌
	var parked := 0
	for uid in st.order:
		var su := str(uid)
		if su == "p1" or su == "p2":
			continue
		st.players[su]["position"] = st.pos_of(Vector2i(0, parked))
		st.players[su]["hand"] = []
		parked += 2
	p1["position"] = st.pos_of(Vector2i(2, 4))
	p2["position"] = st.pos_of(Vector2i(4, 4))
	p1["hand"] = ["sword"]
	p1["energy"] = 9
	p1["limits"]["turn"] = {}
	p2["hand"] = []
	engine.emit_state()

	# ---- 点指向性攻击卡：应进入选目标态，只高亮合法敌人
	main._on_play_card("sword")
	_check(main._pick_mode == main.PICK_TARGET, "点指向性攻击卡进入「选目标」态")
	_check(main._pick_cells.size() == 1, "只高亮 1 个合法目标（射程外的不亮）")
	_check(main._pending_card == "sword", "记住待打出的卡")
	_check(main._phase_lbl.text.contains("选择目标"), "顶部提示切换为选择目标")

	# ---- 点目标格：应结算伤害并退出选目标态
	var target_pos := int(p2["position"])
	var hp0 := int(p2["hp"])
	var hand0 := (p1["hand"] as Array).size()
	main._on_cell_clicked(target_pos)
	_check(main._pick_mode == main.PICK_NONE, "出牌后退出选目标态")
	_check(main._pick_cells.is_empty(), "出牌后高亮清空")
	_check(int(st.players["p2"]["hp"]) == hp0 - 3, "点中的敌人受到 3 点伤害（实际 %d）" % (hp0 - int(st.players["p2"]["hp"])))
	_check((p1["hand"] as Array).size() == hand0 - 1, "打出的卡离开手牌")

	# ---- 点自己的棋子：应进入走位态
	main._on_cell_clicked(int(p1["position"]))
	_check(main._pick_mode == main.PICK_MOVE, "点自己的棋子进入「走位」态")
	_check(main._pick_cells.size() > 0, "高亮可达格（%d 格）" % main._pick_cells.size())
	_check(main._phase_lbl.text.contains("落点"), "顶部提示切换为选择落点")

	# ---- 点可达空格：应移动成功（跳过任何已被占用的格子，否则会被走位规则拒绝）
	var occupied: Array = []
	for uid in st.order:
		occupied.append(int(st.players[str(uid)].get("position", -1)))
	var dest := -1
	for key in main._pick_cells.keys():
		if int(key) == int(p2["position"]) or occupied.has(int(key)):
			continue
		dest = int(key)
		break
	_check(dest >= 0, "存在一个可用的落点")
	if dest >= 0:
		var move_cost: int = st.distance(int(p1["position"]), dest)
		main._on_cell_clicked(dest)
		_check(main._pick_mode == main.PICK_NONE, "走位后退出走位态")
		_check(int(st.players["p1"]["position"]) == dest, "角色已移动到目标格")
		_check(engine.move_range_of("p1") == 5 - move_cost, "移动力按实际路径消耗，剩余 %d 点" % (5 - move_cost))

	# ---- 取消：重置站位（走位后可能已离开射程），进入选目标态再按取消
	p1["position"] = st.pos_of(Vector2i(2, 4))
	p2["position"] = st.pos_of(Vector2i(4, 4))
	p1["hand"] = ["sword"]
	p1["energy"] = 9
	p1["limits"]["turn"] = {}
	engine.emit_state()
	main._on_play_card("sword")
	_check(main._pick_mode == main.PICK_TARGET, "再次进入选目标态")
	var esc := InputEventAction.new()
	esc.action = "ui_cancel"
	esc.pressed = true
	main._unhandled_input(esc)
	_check(main._pick_mode == main.PICK_NONE, "Esc 取消选目标")
	_check(main._pick_cells.is_empty(), "取消后高亮清空")

	# ---- 状态变化后过期高亮必须清掉
	main._on_play_card("sword")
	_check(main._pick_mode == main.PICK_TARGET, "第三次进入选目标态")
	engine.end_turn("p1")
	_check(main._pick_mode == main.PICK_NONE, "回合切换后旧的目标高亮被清空")
	_check(main._pick_cells.is_empty(), "回合切换后高亮集合为空")

	# ---- 子效果目标：先向目标前进，再由玩家选择敌人
	var nested_id := "ui_nested_target_test"
	engine.kernel.content.cards[nested_id] = {
		"id": nested_id,
		"name": "前进斩测试",
		"cost": 0,
		"target": "self",
		"ops": [
			{"op": "move", "mode": "forward", "distance": 1},
			{"op": "damage", "amount": 2, "target": {
				"side": "enemy", "range": 1, "select": "single"
			}}
		]
	}
	st.turn_index = st.order.find("p1")
	st.phase = "ACTION"
	p1["position"] = st.pos_of(Vector2i(2, 4))
	p2["position"] = st.pos_of(Vector2i(4, 4))
	p1["hand"] = [nested_id]
	p1["energy"] = 9
	p1["limits"]["turn"] = {}
	engine.emit_state()
	_check(engine.card_needs_pick("p1", nested_id), "卡面目标为 self、子效果指定单体敌人时仍要求点选")
	_check(engine.legal_targets("p1", nested_id).has("p2"), "前进后的预估射程包含可选敌人")
	main._on_play_card(nested_id)
	_check(main._pick_mode == main.PICK_TARGET, "子效果目标卡进入选目标态")
	var nested_hp := int(p2["hp"])
	var before_pos := int(p1["position"])
	main._on_cell_clicked(int(p2["position"]))
	_check(main._pick_mode == main.PICK_NONE, "子效果目标确认后退出点选态")
	_check(int(st.players["p2"]["hp"]) == nested_hp - 2, "先前进再命中玩家选择的目标")
	_check(int(st.players["p1"]["position"]) != before_pos, "前进位移在子效果伤害前正常结算")

	# ---- 位移卡：由玩家选择方向和步数
	p1["position"] = st.pos_of(Vector2i(8, 8))
	p2["position"] = st.pos_of(Vector2i(8, 4))
	p1["hand"] = ["dodge"]
	p1["energy"] = 9
	p1["limits"]["turn"] = {"charge_window_open": true}
	engine.emit_state()
	main._on_play_card("dodge")
	_check(main._pick_mode == main.PICK_CARD_MOVE, "位移卡进入方向与步数选择态")
	_check(main._pick_cells.size() > 0, "位移卡高亮合法方向终点")
	var dodge_dest := -1
	for key in main._pick_cells.keys():
		if int(key) != int(p1["position"]):
			dodge_dest = int(key)
			break
	_check(dodge_dest >= 0, "位移卡存在可选择的终点")
	if dodge_dest >= 0:
		main._on_cell_clicked(dodge_dest)
		_check(main._pick_mode == main.PICK_NONE, "位移卡选择后退出点选态")
		_check(int(st.players["p1"]["position"]) == dodge_dest, "位移卡按玩家指定方向和步数移动")

	# ---- 集气按钮：行动可用时启用，执行后获得能量并关闭主动走位
	p1["hand"] = []
	p1["energy"] = 0
	p1["limits"]["turn"] = {"charge_window_open": true}
	engine.emit_state()
	_check(main._charge_button != null and not main._charge_button.disabled, "当前行动者可用集气按钮")
	var energy_before_charge := int(p1["energy"])
	main._on_charge()
	_check(int(st.players["p1"]["energy"]) > energy_before_charge, "集气按钮执行后获得能量")
	_check(engine.move_range_of("p1") == 0, "集气后本回合主动走位被关闭")
	_check(main._charge_button.disabled, "集气完成后按钮自动置灰")
