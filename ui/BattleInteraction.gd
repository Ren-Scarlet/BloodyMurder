extends RefCounted
class_name BattleInteraction
#
# 出牌目标点选、主动走位与取消输入。
# 本模块只编排交互；合法目标、移动范围和最终执行均由 RuleEngine 决定。


func on_play_card(main, card_id: String) -> void:
	if RuleEngine.state == null:
		return
	if main._pick_mode != main.PICK_NONE:
		var same: bool = main._pending_card == card_id
		clear_pick(main)
		if same:
			return
	var owner: String = main._current_owner()
	var player: Dictionary = RuleEngine.state.players.get(owner, {})
	var cost: int = RuleEngine.cost_of(owner, card_id)
	if not player.has("hand") or not (player["hand"] as Array).has(card_id):
		main._toast("手牌中没有这张卡")
		return
	if int(player.get("energy", 0)) < cost:
		main._toast("能量不足，需要 %d 点" % cost)
		return
	if RuleEngine.card_needs_pick(owner, card_id):
		enter_target_pick(main, card_id)
		return
	if RuleEngine.card_needs_directional_move(owner, card_id):
		enter_card_move_pick(main, card_id)
		return
	if not RuleEngine.play_card(owner, card_id, ""):
		main._toast("此卡暂时无法打出")


func enter_target_pick(main, card_id: String) -> void:
	var owner: String = main._current_owner()
	var targets: Array = RuleEngine.legal_targets(owner, card_id)
	if targets.is_empty():
		main._toast("这张卡现在没有合法目标")
		return
	main._clear_highlights()
	main._pick_mode = main.PICK_TARGET
	main._pending_card = card_id
	for tid in targets:
		if RuleEngine.state == null or not RuleEngine.state.players.has(str(tid)):
			continue
		var pos := int(RuleEngine.state.players[str(tid)].get("position", -1))
		if pos < 0:
			continue
		main._pick_cells[pos] = str(tid)
		main._highlight_cell(pos, "target")
	main._phase_lbl.text = "选择目标　·　再点这张牌或空白处取消"
	main._refresh_hand()


func enter_card_move_pick(main, card_id: String, target_id: String = "") -> void:
	var owner: String = main._current_owner()
	var cells: Array = RuleEngine.card_move_cells(owner, card_id, target_id)
	if cells.is_empty():
		main._toast("当前没有合法的移动方向")
		return
	main._clear_highlights()
	main._pick_mode = main.PICK_CARD_MOVE
	main._pending_card = card_id
	main._pending_target = target_id
	for pos in cells:
		main._pick_cells[int(pos)] = true
		main._highlight_cell(int(pos), "move")
	main._phase_lbl.text = "选择移动方向与步数　·　绿色格代表可到达的终点"
	main._refresh_hand()


func enter_move_pick(main) -> void:
	var owner: String = main._current_owner()
	var cells: Array = RuleEngine.reachable_cells(owner)
	if cells.is_empty():
		main._toast("本回合不能移动（移动点不足 / 被定身 / 四周被占）")
		return
	main._clear_highlights()
	main._pick_mode = main.PICK_MOVE
	main._pending_card = ""
	for pos in cells:
		main._pick_cells[int(pos)] = true
		main._highlight_cell(int(pos), "move")
	main._phase_lbl.text = "选择落点　·　本回合可走 %d 格" % RuleEngine.move_range_of(owner)


func clear_pick(main) -> void:
	main._pick_mode = main.PICK_NONE
	main._pending_card = ""
	main._pending_target = ""
	main._clear_highlights()
	main._phase_lbl.text = main._idle_phase_text()
	main._refresh_hand()


func on_cell_clicked(main, idx: int) -> void:
	match main._pick_mode:
		main.PICK_TARGET:
			if not main._pick_cells.has(idx):
				clear_pick(main)
				return
			var owner: String = main._current_owner()
			var target_id := str(main._pick_cells[idx])
			var card_id: String = main._pending_card
			clear_pick(main)
			if RuleEngine.card_needs_move_choice(owner, card_id):
				enter_card_move_pick(main, card_id, target_id)
			elif not RuleEngine.play_card(owner, card_id, target_id):
				main._toast("此卡暂时无法打出（目标或射程已变化）")
		main.PICK_MOVE:
			if not main._pick_cells.has(idx):
				clear_pick(main)
				return
			var mover: String = main._current_owner()
			clear_pick(main)
			if not RuleEngine.move_unit(mover, idx):
				main._toast("无法移动到这一格")
		main.PICK_CARD_MOVE:
			if not main._pick_cells.has(idx):
				clear_pick(main)
				return
			var mover: String = main._current_owner()
			var card_id: String = main._pending_card
			var target_id: String = main._pending_target
			clear_pick(main)
			if not RuleEngine.play_card(mover, card_id, target_id, {"move_choice": {"to": idx}}):
				main._toast("无法执行这次移动")
		_:
			var owner: String = main._current_owner()
			if owner == "":
				return
			# 普通状态下直接点击合法落点即可移动；点击自己的棋子仍可进入高亮选点模式。
			if RuleEngine.reachable_cells(owner).has(idx):
				if not RuleEngine.move_unit(owner, idx):
					main._toast("无法移动到这一格")
				return
			if idx >= 0 and main._unit_at(idx) == owner:
				enter_move_pick(main)


func unhandled_input(main, event: InputEvent) -> void:
	if main._pick_mode != main.PICK_NONE and event.is_action_pressed("ui_cancel"):
		clear_pick(main)
		main.get_viewport().set_input_as_handled()
