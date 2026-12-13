extends RefCounted
class_name HudView
#
# HUD 表现模块：负责玩家面板、手牌、牌堆、行动按钮与战斗日志。
# 战斗规则和状态仍由 RuleEngine 提供，本模块不实现规则判定。

func build_side_players(main) -> void:
	var spots: Array = [
		["p3", 12, 66], ["p4", 1058, 66], ["p2", 1058, 200]
	]
	for s in spots:
		main.add_child(main._player_panel(str(s[0]), float(s[1]), float(s[2]), false))

func build_self_panel(main) -> void:
	main.add_child(main._player_panel("p1", 12, 504, true))

func build_piles(main) -> void:
	var p := Panel.new()
	p.position = Vector2(1080, 336)
	p.size = Vector2(188, 48)
	p.add_theme_stylebox_override("panel", main._sb(Color(0.05, 0.07, 0.10, 0.9), main.C_GOLD_DIM, 1, 5))
	main.add_child(p)
	main._piles_lbl = Label.new()
	main._piles_lbl.text = "牌堆 0      弃牌堆 0"
	main._piles_lbl.position = Vector2(8, 12)
	main._piles_lbl.add_theme_color_override("font_color", main.C_SUB)
	p.add_child(main._piles_lbl)

# ---------------------------------------------------------------- 底部扇形手牌

func build_hand(main) -> void:
	main._hand_root = Control.new()
	main._hand_root.position = Vector2(0, 0)
	main._hand_root.size = Vector2(1280, 720)
	# 这是覆盖全屏的手牌绘制层，只允许实际手牌按钮接收输入，空白区域必须穿透到棋盘。
	main._hand_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	main.add_child(main._hand_root)
	refresh_hand(main)

func refresh_hand(main) -> void:
	for c in main._hand_root.get_children():
		c.queue_free()
	var owner: String = main._current_owner()
	if owner == "" or RuleEngine.state == null or not RuleEngine.state.players.has(owner):
		return
	var ids: Array = RuleEngine.state.players[owner].get("hand", [])
	var n: int = ids.size()
	for i in range(n):
		var card_id := str(ids[i])
		var card: Dictionary = GameRegistry.get_card(card_id)
		if card.is_empty():
			continue
		var card_ctrl := hand_card(main, card_id, card)
		var mid: float = float(n - 1) / 2.0
		var off: float = float(i) - mid
		var spacing: float = minf(120.0, 760.0 / maxf(1.0, float(n)))
		card_ctrl.position = Vector2(636 + off * spacing - 64, 700 - 186 - absf(off) * 7.0)
		card_ctrl.pivot_offset = Vector2(64, 186)
		card_ctrl.rotation = deg_to_rad(off * 5.0)
		main._hand_root.add_child(card_ctrl)

func hand_card(main, card_id: String, card: Dictionary) -> Control:
	var btn := Button.new()
	btn.size = Vector2(128, 186)
	btn.clip_contents = true
	var is_pending: bool = card_id == main._pending_card
	btn.add_theme_stylebox_override("normal", main._sb(
		Color(0.16, 0.19, 0.26) if is_pending else Color(0.10, 0.12, 0.17),
		Color(1.0, 0.90, 0.55) if is_pending else main.C_GOLD,
		3 if is_pending else 2, 6))
	btn.add_theme_stylebox_override("hover", main._sb(Color(0.16, 0.19, 0.26), Color(1.0, 0.86, 0.5), 2, 6))
	btn.add_theme_stylebox_override("pressed", main._sb(Color(0.18, 0.21, 0.28), Color(1.0, 0.86, 0.5), 2, 6))

	var cost := Panel.new()
	cost.position = Vector2(2, 2)
	cost.size = Vector2(28, 28)
	cost.add_theme_stylebox_override("panel", main._sb(Color(0.12, 0.16, 0.22), main.C_GOLD, 2, 14))
	cost.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(cost)
	var ct := Label.new()
	ct.text = str(card.get("cost", 0))
	ct.set_anchors_preset(15)
	ct.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	ct.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	ct.add_theme_font_size_override("font_size", 15)
	ct.add_theme_color_override("font_color", main.C_GOLD)
	ct.mouse_filter = Control.MOUSE_FILTER_IGNORE
	cost.add_child(ct)

	var art: Control = main._card_art(card_id, 8, 24, 112, 78)
	art.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(art)

	var name_bar := Panel.new()
	name_bar.position = Vector2(6, 106)
	name_bar.size = Vector2(116, 24)
	name_bar.add_theme_stylebox_override("panel", main._sb(Color(0.14, 0.16, 0.21), main.C_GOLD_DIM, 1, 3))
	name_bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(name_bar)
	var nm := Label.new()
	nm.text = str(card.get("name", card_id))
	nm.set_anchors_preset(15)
	nm.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	nm.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	nm.add_theme_font_size_override("font_size", 13)
	nm.add_theme_color_override("font_color", main.C_TEXT)
	nm.mouse_filter = Control.MOUSE_FILTER_IGNORE
	name_bar.add_child(nm)

	var txt := Label.new()
	txt.text = str(card.get("text", ""))
	txt.position = Vector2(9, 134)
	txt.size = Vector2(110, 48)
	txt.autowrap_mode = 3
	txt.add_theme_font_size_override("font_size", 11)
	txt.add_theme_color_override("font_color", main.C_SUB)
	txt.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(txt)

	btn.pressed.connect(main._on_play_card.bind(card_id))
	return btn

# ---------------------------------------------------------------- 结束回合

func build_end_button(main) -> void:
	var holder: Control = main._img(main.P_END, "结束回合按钮图\nassets/end_turn.png", 1090, 548, 156, 156, Color(0.10, 0.09, 0.07))
	main.add_child(holder)
	var btn := Button.new()
	btn.position = Vector2(1090, 548)
	btn.size = Vector2(156, 156)
	btn.add_theme_stylebox_override("normal", main._sb(Color(0.16, 0.13, 0.07, 0.85), main.C_GOLD, 3, 78))
	btn.add_theme_stylebox_override("hover", main._sb(Color(0.24, 0.19, 0.09, 0.92), Color(1.0, 0.86, 0.45), 3, 78))
	btn.add_theme_stylebox_override("pressed", main._sb(Color(0.28, 0.22, 0.10, 0.95), Color(1.0, 0.86, 0.45), 3, 78))
	btn.add_theme_font_size_override("font_size", 20)
	btn.add_theme_color_override("font_color", main.C_GOLD)
	btn.text = "结束\n回合"
	btn.pressed.connect(main._on_end_turn)
	main.add_child(btn)

func build_charge_button(main) -> void:
	main._charge_button = Button.new()
	main._charge_button.position = Vector2(920, 572)
	main._charge_button.size = Vector2(158, 112)
	main._charge_button.tooltip_text = "本回合一次：获得能量，并失去主动移动机会"
	main._charge_button.text = "集气\n+%d 能量" % int(RuleEngine.kernel.rules.charge_gain if RuleEngine.kernel != null else 3)
	main._charge_button.add_theme_font_size_override("font_size", 18)
	main._charge_button.add_theme_color_override("font_color", main.C_GOLD)
	main._charge_button.add_theme_stylebox_override("normal", main._sb(Color(0.10, 0.13, 0.17, 0.94), main.C_GOLD_DIM, 2, 10))
	main._charge_button.add_theme_stylebox_override("hover", main._sb(Color(0.17, 0.20, 0.24, 0.98), main.C_GOLD, 2, 10))
	main._charge_button.add_theme_stylebox_override("pressed", main._sb(Color(0.20, 0.17, 0.10, 0.98), main.C_GOLD, 2, 10))
	main._charge_button.pressed.connect(main._on_charge)
	main.add_child(main._charge_button)
	main._update_action_buttons()

func update_player(main, pid: String, p: Dictionary) -> void:
	if not main._player_boxes.has(pid):
		return
	var w: Dictionary = main._player_boxes[pid]
	(w["name"] as Label).text = str(p.get("name", pid))
	(w["lv"] as Label).text = str(int(p.get("level", 1)))
	var e_box: HBoxContainer = w["energy"] as HBoxContainer
	if e_box.get_child_count() >= 2:
		(e_box.get_child(1) as Label).text = str(int(p.get("energy", 0)))
	var g_box: HBoxContainer = w["hand"] as HBoxContainer
	if g_box.get_child_count() >= 2:
		(g_box.get_child(1) as Label).text = str((p.get("hand", []) as Array).size())

func refresh_log(main, data: Dictionary, players: Dictionary) -> void:
	var log: Array = data.get("action_log", []) as Array
	for i in range(main._logged, log.size()):
		var e: Dictionary = log[i] as Dictionary
		var who := str(e.get("player", ""))
		if players.has(who):
			who = str((players[who] as Dictionary).get("name", who))
		main._log.append_text("[color=#b8a06a]%s[/color] %s   " % [who, str(e.get("type", ""))])
	main._logged = log.size()
	main._log.scroll_to_line(main._log.get_line_count() - 1)

# ================================================================ 操作

