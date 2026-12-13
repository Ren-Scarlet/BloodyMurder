extends Control
#
# ACG 战棋客户端 —— 界面外壳 (UI Shell)
# 布局按参考图：顶部信息条 / 中央大棋盘 / 左右四人面板 / 底部扇形手牌 / 右下结束回合。
#
# 图片资源约定（把图放进去即可自动显示，无需改代码）：
#   res://assets/bg.png                 背景庭院
#   res://assets/board.png              棋盘底图
#   res://assets/rune.png               棋盘中央法阵
#   res://assets/end_turn.png           结束回合按钮
#   res://assets/avatars/{角色id}.png    角色头像
#   res://assets/cards/{卡牌id}.png      卡图
# 未提供时：头像/卡图回退到工程内已有素材，其余显示占位提示。

# ---------------- 配色 ----------------
const C_GOLD := Color(0.86, 0.71, 0.38)
const C_GOLD_DIM := Color(0.45, 0.38, 0.22)
const C_TEAM_A := Color(0.36, 0.72, 0.86)
const C_TEAM_B := Color(0.88, 0.40, 0.42)
const C_TEXT := Color(0.94, 0.95, 0.97)
const C_SUB := Color(0.62, 0.68, 0.76)

# 地图场地：竖 15 格、横 17 格
const MAP_COLS: int = 17
const MAP_ROWS: int = 15
const CELL_W: float = 24.0
const CELL_H: float = 24.0

# ---------------- 资源路径 ----------------
const P_BG := "res://assets/bg.png"
const P_BOARD := "res://assets/board.png"
const P_RUNE := "res://assets/rune.png"
const P_END := "res://assets/end_turn.png"
const P_AVATAR := "res://assets/avatars/%s.png"
const P_CARD := "res://assets/cards/%s.png"

# ---------------- 状态 ----------------
var _round_lbl: Label
var _phase_lbl: Label
var _weather_lbl: Label
var _piles_lbl: Label
var _log: RichTextLabel
var _hand_root: Control
var _board_grid: GridContainer
var _player_boxes: Dictionary = {}
var _token_cells: Dictionary = {}
var _prompt_panel: Panel
var _prompt_lbl: Label
var _prompt_opts: HBoxContainer
var _mulligan_root: Control
var _mulligan_cards_root: Control
var _mulligan_title: Label
var _mulligan_count: Label
var _mulligan_ids: Array = []
var _mulligan_seat: int = 0
var _mulligan_selected: Array = []
var _callback: Callable = Callable()
var _logged: int = 0

# ---------------- 点选交互（出牌选目标 / 主动走位） ----------------
const PICK_NONE := 0
const PICK_TARGET := 1
const PICK_MOVE := 2
var _pick_mode: int = PICK_NONE
var _pending_card: String = ""
var _pick_cells: Dictionary = {}     # 格索引 -> true（目标模式里值为单位 id）
var _cell_base: Dictionary = {}      # 格索引 -> 原始 StyleBoxFlat

# ================================================================ 生命周期

func _ready() -> void:
	_build_ui()
	RuleEngine.state_changed.connect(_on_state_changed)
	RuleEngine.prompt_requested.connect(_on_prompt)
	RuleEngine.game_over.connect(_on_game_over)

	var specs := _build_player_specs()
	RuleEngine.start_game(specs)
	_startup_procedure()      # 抽令咒 + 随机出生点
	RuleEngine.apply_omens(Session.selected_omens)   # 令咒的全局效果挂到内核
	_show_omens()
	_setup_tokens()
	_start_mulligan()         # 开局调度手牌：四名玩家依次换牌

func _build_player_specs() -> Array:
	var specs: Array = []
	if Session.seats.size() >= 2:
		for i in range(Session.seats.size()):
			var s: Dictionary = Session.seats[i] as Dictionary
			specs.append({
				"id": "p%d" % (i + 1),
				"character_id": str(s.get("character_id", "")),
				"team": int(s.get("team", i % 2)),
				"name": str(s.get("name", "玩家 %d" % (i + 1))),
				"deck": Session.get_deck(str(s.get("character_id", "")))
			})
	else:
		# 没走选人流程（比如直接在编辑器里运行本场景）时的兜底阵容，仅供调试。
		# 正式流程应从 ui/SelectCharacter.tscn 进入，Session.seats 会带真实角色与卡组。
		push_warning("Session.seats 不足 2 人：使用演示阵容直接开局，这不是正式对局")
		specs = [
			{"id": "p1", "character_id": "gojo_example", "team": 0, "name": "玩家 1"},
			{"id": "p2", "character_id": "black_witch_example", "team": 1, "name": "玩家 2"},
			{"id": "p3", "character_id": "gojo_example", "team": 0, "name": "玩家 3"},
			{"id": "p4", "character_id": "black_witch_example", "team": 1, "name": "玩家 4"}
		]
	return specs

# 开局流程：随机抽 3 张令咒；出生点由内核统一分配（保证射程内可交互）
func _startup_procedure() -> void:
	if RuleEngine.state == null:
		return
	# 随机 3 张令咒（不重复）
	var pool: Array = _load_json_arr("res://data/omens.json")
	pool.shuffle()
	Session.selected_omens.clear()
	for i in range(mini(3, pool.size())):
		Session.selected_omens.append((pool[i] as Dictionary).duplicate())

	# 内核已经按队伍铺开出生点，这里只做记录，不再随机覆盖
	Session.start_positions.clear()
	for pid in RuleEngine.state.player_ids():
		var p: Dictionary = RuleEngine.state.players[str(pid)]
		Session.start_positions[str(p.get("character_id", ""))] = int(p.get("position", 0))

	RuleEngine.state.log({
		"type": "GAME_START", "player": "",
		"omens": Session.selected_omens.map(func(o): return str((o as Dictionary).get("name", "")))
	})
	RuleEngine.emit_state()

func _load_json_arr(path: String) -> Array:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return []
	var j := JSON.new()
	if j.parse(f.get_as_text()) != OK:
		return []
	return j.get_data() if j.get_data() is Array else []

# ================================================================ 总装

func _build_ui() -> void:
	var bg := _img(P_BG, "背景庭院图\nassets/bg.png", 0, 0, 1280, 720, Color(0.05, 0.07, 0.11))
	add_child(bg)

	_build_top_bar()
	_build_board()
	_build_side_players()
	_build_self_panel()
	_build_piles()
	_build_hand()
	_build_end_button()

	_log = RichTextLabel.new()
	_log.position = Vector2(690, 54)
	_log.size = Vector2(350, 22)
	_log.scroll_active = false
	_log.bbcode_enabled = true
	_log.add_theme_font_size_override("normal_font_size", 11)
	_log.add_theme_color_override("default_color", C_SUB)
	add_child(_log)

	_prompt_panel = _make_dialog()
	add_child(_prompt_panel)
	_build_mulligan_overlay()

# ---------------------------------------------------------------- 顶部条

func _build_top_bar() -> void:
	var bar := Panel.new()
	bar.position = Vector2(0, 0)
	bar.size = Vector2(1280, 52)
	bar.add_theme_stylebox_override("panel", _sb(Color(0.05, 0.06, 0.09, 0.92), C_GOLD_DIM, 1, 0))
	add_child(bar)

	var menu := Button.new()
	menu.text = "菜 单"
	menu.position = Vector2(16, 10)
	menu.size = Vector2(88, 32)
	menu.add_theme_color_override("font_color", C_TEXT)
	menu.pressed.connect(_on_top_button.bind("菜单"))
	bar.add_child(menu)
	var ping := Label.new()
	ping.text = "● 32ms"
	ping.position = Vector2(114, 16)
	ping.add_theme_color_override("font_color", C_SUB)
	bar.add_child(ping)

	var mid := Panel.new()
	mid.position = Vector2(490, 0)
	mid.size = Vector2(300, 52)
	mid.add_theme_stylebox_override("panel", _sb(Color(0, 0, 0, 0), C_GOLD, 1, 0))
	bar.add_child(mid)
	_round_lbl = Label.new()
	_round_lbl.text = "◆ 第 1 回合 ◆"
	_round_lbl.position = Vector2(0, 5)
	_round_lbl.size = Vector2(300, 24)
	_round_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_round_lbl.add_theme_font_size_override("font_size", 17)
	_round_lbl.add_theme_color_override("font_color", C_GOLD)
	mid.add_child(_round_lbl)
	_phase_lbl = Label.new()
	_phase_lbl.text = "请选择行动"
	_phase_lbl.position = Vector2(0, 28)
	_phase_lbl.size = Vector2(300, 20)
	_phase_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_phase_lbl.add_theme_color_override("font_color", C_SUB)
	mid.add_child(_phase_lbl)

	for spec in [["任务", 900], ["天气 · 晴天", 990], ["令 咒", 1140]]:
		var b := Button.new()
		b.text = str(spec[0])
		b.flat = true
		b.position = Vector2(float(spec[1]), 12)
		b.size = Vector2(110, 28)
		b.add_theme_color_override("font_color", C_TEXT)
		b.pressed.connect(_on_top_button.bind(str(spec[0])))
		bar.add_child(b)
	_weather_lbl = Label.new()
	_weather_lbl.text = ""
	_weather_lbl.position = Vector2(990, 30)
	_weather_lbl.add_theme_font_size_override("font_size", 10)
	_weather_lbl.add_theme_color_override("font_color", C_SUB)
	bar.add_child(_weather_lbl)

# ---------------------------------------------------------------- 中央棋盘

func _build_board() -> void:
	# 17列×24 + 16间距×2 = 440 宽；15行×24 + 14间距×2 = 388 高
	var board_w: float = MAP_COLS * CELL_W + (MAP_COLS - 1) * 2
	var board_h: float = MAP_ROWS * CELL_H + (MAP_ROWS - 1) * 2
	var gx: float = 640.0 - board_w / 2.0   # 水平居中于 x=640
	var gy: float = 92.0

	var frame := Panel.new()
	frame.position = Vector2(gx - 12, gy - 12)
	frame.size = Vector2(board_w + 24, board_h + 24)
	frame.add_theme_stylebox_override("panel", _sb(Color(0.06, 0.08, 0.11, 0.88), C_GOLD_DIM, 2, 6))
	add_child(frame)

	var board_img := _img(P_BOARD, "棋盘底图\nassets/board.png", gx - 6, gy - 6, board_w + 12, board_h + 12, Color(0.13, 0.16, 0.20))
	add_child(board_img)

	_board_grid = GridContainer.new()
	_board_grid.columns = MAP_COLS
	_board_grid.position = Vector2(gx, gy)
	_board_grid.add_theme_constant_override("h_separation", 2)
	_board_grid.add_theme_constant_override("v_separation", 2)
	add_child(_board_grid)
	for r in range(MAP_ROWS):
		for c in range(MAP_COLS):
			_board_grid.add_child(_make_cell(r, c))

	# 中央法阵：叠在棋盘正中，不拦截鼠标
	var rune := _img(P_RUNE, "中央法阵\nassets/rune.png",
		640 - 90, gy + board_h / 2.0 - 72, 180, 144, Color(0, 0, 0, 0))
	rune.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(rune)

func _make_cell(r: int, c: int) -> Control:
	var cell := Panel.new()
	cell.custom_minimum_size = Vector2(CELL_W, CELL_H)
	var shade := Color(0.16, 0.19, 0.23, 0.55)
	if (r + c) % 2 == 0:
		shade = Color(0.22, 0.25, 0.29, 0.55)
	var base := _sb(shade, Color(0.30, 0.34, 0.40, 0.7), 1, 0)
	cell.add_theme_stylebox_override("panel", base)
	cell.mouse_filter = Control.MOUSE_FILTER_STOP
	var idx := r * MAP_COLS + c
	_cell_base[idx] = base
	cell.gui_input.connect(_on_cell_gui_input.bind(idx))
	return cell

func _setup_tokens() -> void:
	var ids: Array = RuleEngine.state.player_ids() if RuleEngine.state != null else []
	for pid in ids:
		var idx: int = 0
		if RuleEngine.state != null and RuleEngine.state.players.has(str(pid)):
			idx = int(RuleEngine.state.players[str(pid)].get("position", 0))
		_token_cells[str(pid)] = idx
	_refresh_tokens()

# 顶部显示随机抽到的 3 张令咒
func _show_omens() -> void:
	var host := HBoxContainer.new()
	host.position = Vector2(240, 55)
	host.add_theme_constant_override("separation", 6)
	add_child(host)
	var tip := Label.new()
	tip.text = "令咒："
	tip.add_theme_color_override("font_color", C_GOLD)
	host.add_child(tip)
	for o in Session.selected_omens:
		var d := o as Dictionary
		var chip := PanelContainer.new()
		chip.add_theme_stylebox_override("panel", _sb(Color(0.10, 0.12, 0.16, 0.95), C_GOLD_DIM, 1, 4))
		var lbl := Label.new()
		lbl.text = str(d.get("name", "?"))
		lbl.add_theme_font_size_override("font_size", 12)
		lbl.add_theme_color_override("font_color", C_TEXT)
		chip.add_child(lbl)
		host.add_child(chip)

func _refresh_tokens() -> void:
	for i in range(_board_grid.get_child_count()):
		var cell := _board_grid.get_child(i) as Panel
		if cell == null:
			continue
		for ch in cell.get_children():
			if ch.has_meta("token"):
				ch.queue_free()
	for pid in _token_cells.keys():
		var idx: int = int(_token_cells[pid])
		if RuleEngine.state != null and RuleEngine.state.players.has(str(pid)):
			idx = int(RuleEngine.state.players[str(pid)].get("position", idx))
			_token_cells[str(pid)] = idx
		if idx < 0 or idx >= _board_grid.get_child_count():
			continue
		var cell := _board_grid.get_child(idx) as Panel
		if cell == null:
			continue
		var tok := Label.new()
		tok.text = "◆"
		tok.set_meta("token", true)
		tok.set_anchors_preset(15)
		tok.mouse_filter = Control.MOUSE_FILTER_IGNORE
		tok.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		tok.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		tok.add_theme_font_size_override("font_size", 17)
		var team := 0
		if RuleEngine.state != null and RuleEngine.state.players.has(pid):
			team = int(RuleEngine.state.players[pid].get("team", 0))
		tok.add_theme_color_override("font_color", C_TEAM_A if team == 0 else C_TEAM_B)
		cell.add_child(tok)

# ---------------------------------------------------------------- 左右玩家面板

func _build_side_players() -> void:
	var spots: Array = [
		["p3", 12, 66], ["p4", 1058, 66], ["p2", 1058, 200]
	]
	for s in spots:
		add_child(_player_panel(str(s[0]), float(s[1]), float(s[2]), false))

func _build_self_panel() -> void:
	add_child(_player_panel("p1", 12, 504, true))

func _player_panel(pid: String, x: float, y: float, big: bool) -> Control:
	var team := 0
	if RuleEngine.state != null and RuleEngine.state.players.has(pid):
		team = int(RuleEngine.state.players[pid].get("team", 0))
	var accent := C_TEAM_A if team == 0 else C_TEAM_B
	var w := 230.0 if big else 210.0
	var h := 196.0 if big else 122.0

	var panel := Panel.new()
	panel.position = Vector2(x, y)
	panel.size = Vector2(w, h)
	panel.add_theme_stylebox_override("panel", _sb(Color(0.05, 0.07, 0.10, 0.90), accent, 2, 6))
	# 注意：不在此处 add_child，由调用方（_build_side_players/_build_self_panel）添加

	var char_id := ""
	if RuleEngine.state != null and RuleEngine.state.players.has(pid):
		char_id = str(RuleEngine.state.players[pid].get("character_id", ""))
	panel.add_child(_char_avatar(char_id, 6, 6, 58 if big else 54, 62))

	var name := Label.new()
	name.text = pid
	name.position = Vector2(70, 8)
	name.size = Vector2(w - 76, 22)
	name.add_theme_font_size_override("font_size", 14)
	name.add_theme_color_override("font_color", accent)
	panel.add_child(name)

	var team_lbl := Label.new()
	team_lbl.text = "队伍A" if team == 0 else "队伍B"
	team_lbl.position = Vector2(70, 28)
	team_lbl.add_theme_font_size_override("font_size", 11)
	team_lbl.add_theme_color_override("font_color", C_SUB)
	panel.add_child(team_lbl)

	var nums := HBoxContainer.new()
	nums.position = Vector2(70, 52)
	nums.add_theme_constant_override("separation", 6)
	panel.add_child(nums)
	var e := _num_chip("◆", "4", C_TEAM_A)
	var k := _num_chip("●", "5", C_GOLD)
	var g := _num_chip("■", "6", C_SUB)
	nums.add_child(e)
	nums.add_child(k)
	nums.add_child(g)

	var lv := Panel.new()
	lv.position = Vector2(8, 68 if big else 62)
	lv.size = Vector2(34, 34)
	lv.add_theme_stylebox_override("panel", _sb(Color(0.12, 0.15, 0.20), accent, 2, 17))
	panel.add_child(lv)
	var lv_txt := Label.new()
	lv_txt.text = "1"
	lv_txt.set_anchors_preset(15)
	lv_txt.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	lv_txt.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	lv_txt.add_theme_color_override("font_color", C_TEXT)
	lv.add_child(lv_txt)

	if big:
		var dots := HBoxContainer.new()
		dots.position = Vector2(8, 118)
		dots.add_theme_constant_override("separation", 3)
		panel.add_child(dots)
		for i in range(7):
			var dot := Panel.new()
			dot.custom_minimum_size = Vector2(11, 11)
			dot.add_theme_stylebox_override("panel", _sb(C_GOLD, Color(0, 0, 0, 0), 0, 6))
			dots.add_child(dot)
		var back := HBoxContainer.new()
		back.position = Vector2(70, 118)
		back.add_theme_constant_override("separation", 2)
		panel.add_child(back)
		for i in range(6):
			back.add_child(_mini_back())

	_player_boxes[pid] = {"name": name, "team": team_lbl, "lv": lv_txt,
		"energy": e, "hand": g}
	return panel

func _num_chip(icon: String, value: String, color: Color) -> Control:
	var hb := HBoxContainer.new()
	var a := Label.new()
	a.text = icon
	a.add_theme_color_override("font_color", color)
	a.add_theme_font_size_override("font_size", 13)
	hb.add_child(a)
	var b := Label.new()
	b.text = value
	b.add_theme_color_override("font_color", C_TEXT)
	b.add_theme_font_size_override("font_size", 13)
	hb.add_child(b)
	return hb

func _mini_back() -> Control:
	var p := Panel.new()
	p.custom_minimum_size = Vector2(15, 21)
	p.add_theme_stylebox_override("panel", _sb(Color(0.16, 0.30, 0.46), C_TEAM_A, 1, 2))
	return p

# ---------------------------------------------------------------- 牌堆 / 弃牌

func _build_piles() -> void:
	var p := Panel.new()
	p.position = Vector2(1080, 336)
	p.size = Vector2(188, 48)
	p.add_theme_stylebox_override("panel", _sb(Color(0.05, 0.07, 0.10, 0.9), C_GOLD_DIM, 1, 5))
	add_child(p)
	_piles_lbl = Label.new()
	_piles_lbl.text = "牌堆 0      弃牌堆 0"
	_piles_lbl.position = Vector2(8, 12)
	_piles_lbl.add_theme_color_override("font_color", C_SUB)
	p.add_child(_piles_lbl)

# ---------------------------------------------------------------- 底部扇形手牌

func _build_hand() -> void:
	_hand_root = Control.new()
	_hand_root.position = Vector2(0, 0)
	_hand_root.size = Vector2(1280, 720)
	add_child(_hand_root)
	_refresh_hand()

func _refresh_hand() -> void:
	for c in _hand_root.get_children():
		c.queue_free()
	var owner := _current_owner()
	if owner == "" or RuleEngine.state == null or not RuleEngine.state.players.has(owner):
		return
	var ids: Array = RuleEngine.state.players[owner].get("hand", [])
	var n: int = ids.size()
	for i in range(n):
		var card_id := str(ids[i])
		var card: Dictionary = GameRegistry.get_card(card_id)
		if card.is_empty():
			continue
		var card_ctrl := _hand_card(card_id, card)
		var mid: float = float(n - 1) / 2.0
		var off: float = float(i) - mid
		var spacing: float = minf(120.0, 760.0 / maxf(1.0, float(n)))
		card_ctrl.position = Vector2(636 + off * spacing - 64, 700 - 186 - absf(off) * 7.0)
		card_ctrl.pivot_offset = Vector2(64, 186)
		card_ctrl.rotation = deg_to_rad(off * 5.0)
		_hand_root.add_child(card_ctrl)

func _hand_card(card_id: String, card: Dictionary) -> Control:
	var btn := Button.new()
	btn.size = Vector2(128, 186)
	btn.clip_contents = true
	var is_pending := card_id == _pending_card
	btn.add_theme_stylebox_override("normal", _sb(
		Color(0.16, 0.19, 0.26) if is_pending else Color(0.10, 0.12, 0.17),
		Color(1.0, 0.90, 0.55) if is_pending else C_GOLD,
		3 if is_pending else 2, 6))
	btn.add_theme_stylebox_override("hover", _sb(Color(0.16, 0.19, 0.26), Color(1.0, 0.86, 0.5), 2, 6))
	btn.add_theme_stylebox_override("pressed", _sb(Color(0.18, 0.21, 0.28), Color(1.0, 0.86, 0.5), 2, 6))

	var cost := Panel.new()
	cost.position = Vector2(2, 2)
	cost.size = Vector2(28, 28)
	cost.add_theme_stylebox_override("panel", _sb(Color(0.12, 0.16, 0.22), C_GOLD, 2, 14))
	cost.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(cost)
	var ct := Label.new()
	ct.text = str(card.get("cost", 0))
	ct.set_anchors_preset(15)
	ct.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	ct.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	ct.add_theme_font_size_override("font_size", 15)
	ct.add_theme_color_override("font_color", C_GOLD)
	cost.add_child(ct)

	var art := _card_art(card_id, 8, 24, 112, 78)
	art.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(art)

	var name_bar := Panel.new()
	name_bar.position = Vector2(6, 106)
	name_bar.size = Vector2(116, 24)
	name_bar.add_theme_stylebox_override("panel", _sb(Color(0.14, 0.16, 0.21), C_GOLD_DIM, 1, 3))
	name_bar.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(name_bar)
	var nm := Label.new()
	nm.text = str(card.get("name", card_id))
	nm.set_anchors_preset(15)
	nm.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	nm.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	nm.add_theme_font_size_override("font_size", 13)
	nm.add_theme_color_override("font_color", C_TEXT)
	name_bar.add_child(nm)

	var txt := Label.new()
	txt.text = str(card.get("text", ""))
	txt.position = Vector2(9, 134)
	txt.size = Vector2(110, 48)
	txt.autowrap_mode = 3
	txt.add_theme_font_size_override("font_size", 11)
	txt.add_theme_color_override("font_color", C_SUB)
	txt.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(txt)

	btn.pressed.connect(_on_play_card.bind(card_id))
	return btn

# ---------------------------------------------------------------- 结束回合

func _build_end_button() -> void:
	var holder := _img(P_END, "结束回合按钮图\nassets/end_turn.png", 1090, 548, 156, 156, Color(0.10, 0.09, 0.07))
	add_child(holder)
	var btn := Button.new()
	btn.position = Vector2(1090, 548)
	btn.size = Vector2(156, 156)
	btn.add_theme_stylebox_override("normal", _sb(Color(0.16, 0.13, 0.07, 0.85), C_GOLD, 3, 78))
	btn.add_theme_stylebox_override("hover", _sb(Color(0.24, 0.19, 0.09, 0.92), Color(1.0, 0.86, 0.45), 3, 78))
	btn.add_theme_stylebox_override("pressed", _sb(Color(0.28, 0.22, 0.10, 0.95), Color(1.0, 0.86, 0.45), 3, 78))
	btn.add_theme_font_size_override("font_size", 20)
	btn.add_theme_color_override("font_color", C_GOLD)
	btn.text = "结束\n回合"
	btn.pressed.connect(_on_end_turn)
	add_child(btn)

# ================================================================ 图片占位工具

func _img(path: String, hint: String, x: float, y: float, w: float, h: float, fallback: Color) -> Control:
	var p := Panel.new()
	p.position = Vector2(x, y)
	p.size = Vector2(w, h)
	p.add_theme_stylebox_override("panel", _sb(Color(0, 0, 0, 0), Color(0, 0, 0, 0), 0, 0))
	if path != "" and ResourceLoader.exists(path):
		var tr := TextureRect.new()
		tr.set_anchors_preset(15)
		tr.offset_left = 0
		tr.offset_top = 0
		tr.offset_right = 0
		tr.offset_bottom = 0
		tr.expand_mode = 1
		tr.stretch_mode = 4
		tr.texture = load(path) as Texture2D
		p.add_child(tr)
	else:
		var fb := ColorRect.new()
		fb.set_anchors_preset(15)
		fb.color = fallback
		p.add_child(fb)
		if hint != "":
			var l := Label.new()
			l.text = hint
			l.set_anchors_preset(15)
			l.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
			l.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
			l.add_theme_font_size_override("font_size", 11)
			l.add_theme_color_override("font_color", Color(0.55, 0.60, 0.66))
			p.add_child(l)
	return p

func _char_avatar(char_id: String, x: float, y: float, w: float, h: float) -> Control:
	# 后台上传会保留图片原格式，按常见扩展名探测
	var own := ""
	for ext in [".png", ".jpg", ".jpeg", ".webp", ".bmp"]:
		var p := "res://assets/avatars/%s%s" % [char_id, ext]
		if ResourceLoader.exists(p):
			own = p
			break
	if own != "":
		return _img(own, "", x, y, w, h, Color(0, 0, 0, 0))
	var def: Dictionary = GameRegistry.get_character(char_id)
	var builtin := str(def.get("portrait", ""))
	if builtin != "" and ResourceLoader.exists(builtin):
		return _img(builtin, "", x, y, w, h, Color(0, 0, 0, 0))
	return _img("", "头像\navatars/" + char_id + ".png", x, y, w, h, Color(0.14, 0.18, 0.24))

func _card_art(card_id: String, x: float, y: float, w: float, h: float) -> Control:
	var own := P_CARD % card_id
	if ResourceLoader.exists(own):
		return _img(own, "", x, y, w, h, Color(0, 0, 0, 0))
	var def: Dictionary = GameRegistry.get_card(card_id)
	var builtin := str(def.get("image", ""))
	if builtin != "" and ResourceLoader.exists(builtin):
		return _img(builtin, "", x, y, w, h, Color(0, 0, 0, 0))
	return _img("", "卡图\ncards/" + card_id + ".png", x, y, w, h, Color(0.16, 0.20, 0.28))

# ================================================================ 开局调度手牌
# 规则：每名玩家把不要的手牌放到一旁，抽等量新牌，再把放一旁的洗回牌库。
# 本地热座下四名玩家依次调度，全部确认后进入对战。

func _build_mulligan_overlay() -> void:
	var shade := ColorRect.new()
	shade.color = Color(0.02, 0.03, 0.05, 0.86)
	shade.set_anchors_preset(15)
	_mulligan_root = shade

	var panel := Panel.new()
	panel.position = Vector2(240, 130)
	panel.size = Vector2(800, 460)
	panel.add_theme_stylebox_override("panel", _sb(Color(0.06, 0.08, 0.12, 0.98), C_GOLD, 2, 10))
	shade.add_child(panel)

	_mulligan_title = Label.new()
	_mulligan_title.position = Vector2(24, 18)
	_mulligan_title.size = Vector2(752, 30)
	_mulligan_title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_mulligan_title.add_theme_font_size_override("font_size", 22)
	_mulligan_title.add_theme_color_override("font_color", C_GOLD)
	panel.add_child(_mulligan_title)

	var hint := Label.new()
	hint.position = Vector2(24, 54)
	hint.size = Vector2(752, 26)
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	hint.text = "点击要换掉的牌（高亮=选中），确认后抽等量新牌，选中的牌洗回牌库"
	hint.add_theme_font_size_override("font_size", 13)
	hint.add_theme_color_override("font_color", C_SUB)
	panel.add_child(hint)

	_mulligan_cards_root = Control.new()
	_mulligan_cards_root.position = Vector2(0, 0)
	panel.add_child(_mulligan_cards_root)

	_mulligan_count = Label.new()
	_mulligan_count.position = Vector2(24, 360)
	_mulligan_count.size = Vector2(752, 24)
	_mulligan_count.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_mulligan_count.add_theme_color_override("font_color", C_SUB)
	panel.add_child(_mulligan_count)

	var confirm := Button.new()
	confirm.position = Vector2(250, 396)
	confirm.size = Vector2(300, 46)
	confirm.text = "确认调度 →"
	confirm.add_theme_font_size_override("font_size", 18)
	confirm.add_theme_stylebox_override("normal", _sb(Color(0.22, 0.17, 0.07), C_GOLD, 2, 8))
	confirm.add_theme_stylebox_override("hover", _sb(Color(0.32, 0.25, 0.10), Color(1.0, 0.86, 0.5), 2, 8))
	confirm.add_theme_color_override("font_color", C_GOLD)
	confirm.pressed.connect(_on_mulligan_confirm)
	panel.add_child(confirm)

	add_child(shade)
	shade.visible = false

func _start_mulligan() -> void:
	if RuleEngine.state == null:
		return
	if not is_instance_valid(_mulligan_root):
		_build_mulligan_overlay()
	_mulligan_ids = RuleEngine.state.player_ids().duplicate()
	_mulligan_seat = 0
	_mulligan_root.visible = true
	_show_mulligan_seat()

func _show_mulligan_seat() -> void:
	if _mulligan_seat >= _mulligan_ids.size():
		_mulligan_root.visible = false
		_toast("调度完成，游戏开始！")
		return
	var pid := str(_mulligan_ids[_mulligan_seat])
	var p: Dictionary = RuleEngine.state.players.get(pid, {})
	var pname := str(p.get("name", pid))
	var char_id := str(p.get("character_id", ""))
	var cdef := GameRegistry.get_character(char_id)
	var cname := str(cdef.get("name", char_id))
	_mulligan_title.text = "调度手牌　·　%s（%s）　[%d/%d]" % [
		pname, cname, _mulligan_seat + 1, _mulligan_ids.size()]
	_mulligan_selected.clear()

	for c in _mulligan_cards_root.get_children():
		c.queue_free()
	var hand: Array = p.get("hand", [])
	var n := hand.size()
	var spacing := 112.0
	var total_w := spacing * maxf(1.0, float(n))
	var start_x := 400.0 - total_w / 2.0
	for i in range(n):
		var card_id := str(hand[i])
		var def := GameRegistry.get_card(card_id)
		var card := _mulligan_card(card_id, def, i)
		card.position = Vector2(start_x + i * spacing, 90)
		_mulligan_cards_root.add_child(card)
	_update_mulligan_count()

func _mulligan_card(card_id: String, def: Dictionary, index: int) -> Button:
	var btn := Button.new()
	btn.size = Vector2(104, 250)
	btn.clip_contents = true
	btn.add_theme_stylebox_override("normal", _sb(Color(0.10, 0.12, 0.17), C_GOLD_DIM, 2, 6))
	btn.add_theme_stylebox_override("hover", _sb(Color(0.16, 0.19, 0.26), C_GOLD, 2, 6))
	btn.add_theme_stylebox_override("pressed", _sb(Color(0.18, 0.21, 0.28), C_GOLD, 2, 6))
	btn.set_meta("card_index", index)

	var cost := Panel.new()
	cost.position = Vector2(2, 2)
	cost.size = Vector2(26, 26)
	cost.add_theme_stylebox_override("panel", _sb(Color(0.12, 0.16, 0.22), C_GOLD, 2, 13))
	cost.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(cost)
	var ct := Label.new()
	ct.text = str(def.get("cost", 0))
	ct.set_anchors_preset(15)
	ct.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	ct.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
	ct.add_theme_font_size_override("font_size", 14)
	ct.add_theme_color_override("font_color", C_GOLD)
	cost.add_child(ct)

	var art := _card_art(card_id, 6, 32, 92, 100)
	art.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(art)

	var nm := Label.new()
	nm.text = str(def.get("name", card_id))
	nm.position = Vector2(4, 138)
	nm.size = Vector2(96, 24)
	nm.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	nm.add_theme_font_size_override("font_size", 13)
	nm.add_theme_color_override("font_color", C_TEXT)
	nm.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(nm)

	var mark := Label.new()
	mark.name = "Mark"
	mark.text = ""
	mark.position = Vector2(4, 218)
	mark.size = Vector2(96, 24)
	mark.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	mark.add_theme_font_size_override("font_size", 13)
	mark.add_theme_color_override("font_color", C_TEAM_B)
	mark.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(mark)

	btn.pressed.connect(_on_mulligan_toggle.bind(index))
	return btn

func _on_mulligan_toggle(index: int) -> void:
	if _mulligan_selected.has(index):
		_mulligan_selected.erase(index)
	else:
		_mulligan_selected.append(index)
	# 更新高亮
	for card in _mulligan_cards_root.get_children():
		var idx := int(card.get_meta("card_index"))
		var sel := _mulligan_selected.has(idx)
		var border := C_TEAM_B if sel else C_GOLD_DIM
		card.add_theme_stylebox_override("normal", _sb(
			Color(0.22, 0.10, 0.12) if sel else Color(0.10, 0.12, 0.17), border, 3 if sel else 2, 6))
		var mark := card.get_node_or_null("Mark") as Label
		if mark != null:
			mark.text = "换掉" if sel else ""
	_update_mulligan_count()

func _update_mulligan_count() -> void:
	_mulligan_count.text = "已选择换掉 %d 张牌" % _mulligan_selected.size()

func _on_mulligan_confirm() -> void:
	var pid := str(_mulligan_ids[_mulligan_seat])
	if not _mulligan_selected.is_empty():
		RuleEngine.mulligan(pid, _mulligan_selected.duplicate())
	_mulligan_seat += 1
	_show_mulligan_seat()

func _sb(bg: Color, border: Color, width: int, radius: int) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = border
	sb.set_border_width_all(width)
	sb.set_corner_radius_all(radius)
	return sb

# ================================================================ 弹窗

func _make_dialog() -> Panel:
	var p := Panel.new()
	# 固定位置尺寸，避免锚点+offset 混用导致尺寸错乱
	p.position = Vector2(465, 280)
	p.size = Vector2(350, 160)
	p.add_theme_stylebox_override("panel", _sb(Color(0.06, 0.08, 0.12, 0.97), C_GOLD, 2, 8))
	var vb := VBoxContainer.new()
	vb.set_anchors_preset(15)
	vb.offset_left = 16
	vb.offset_top = 14
	vb.offset_right = -16
	vb.offset_bottom = -14
	vb.add_theme_constant_override("separation", 12)
	p.add_child(vb)
	_prompt_lbl = Label.new()
	_prompt_lbl.autowrap_mode = 3
	_prompt_lbl.add_theme_color_override("font_color", C_TEXT)
	vb.add_child(_prompt_lbl)
	_prompt_opts = HBoxContainer.new()
	_prompt_opts.alignment = BoxContainer.ALIGNMENT_CENTER
	vb.add_child(_prompt_opts)
	p.visible = false
	return p

func _on_prompt(prompt: Dictionary, callback: Callable) -> void:
	_callback = callback
	_prompt_lbl.text = str(prompt.get("text", "请选择"))
	for c in _prompt_opts.get_children():
		c.queue_free()
	var ptype := str(prompt.get("type", ""))
	if ptype == "YES_NO":
		_add_btn("响 应", {"accepted": true})
		_add_btn("不响应", {"accepted": false})
	elif ptype == "CHOOSE_OPTION":
		var options: Array = prompt.get("options", [])
		for i in range(options.size()):
			var label := "选项 %d" % (i + 1)
			if options[i] is Dictionary and str((options[i] as Dictionary).get("label", "")) != "":
				label = str((options[i] as Dictionary)["label"])
			_add_btn(label, {"index": i})
	else:
		_add_btn("确 定", {"accepted": false})
	_prompt_panel.visible = true

func _add_btn(text: String, result: Dictionary) -> void:
	var b := Button.new()
	b.text = text
	b.custom_minimum_size = Vector2(110, 32)
	b.pressed.connect(_on_choice.bind(result))
	_prompt_opts.add_child(b)

func _on_choice(result: Dictionary) -> void:
	_prompt_panel.visible = false
	var cb: Callable = _callback
	_callback = Callable()
	if cb.is_valid():
		cb.call(result)

# ================================================================ 状态刷新

func _on_state_changed(data: Dictionary) -> void:
	var players: Dictionary = data.get("players", {}) as Dictionary
	_round_lbl.text = "◆ 第 %d 回合 ◆" % int(data.get("round", 1))
	_weather_lbl.text = "天气：%s" % str(data.get("weather", "—"))
	# 状态已变：之前高亮的目标/落点全部作废，避免点到过期位置
	_pick_mode = PICK_NONE
	_pending_card = ""
	_clear_highlights()
	_phase_lbl.text = _idle_phase_text()
	_piles_lbl.text = "牌堆 %d      弃牌堆 %d" % [
		(data.get("deck", []) as Array).size(),
		(data.get("discard", []) as Array).size()
	]
	for pid in players.keys():
		_update_player(str(pid), players[pid] as Dictionary)
	_refresh_hand()
	_refresh_log(data, players)
	_refresh_tokens()

func _current_owner() -> String:
	if RuleEngine.state == null:
		return ""
	return RuleEngine.state.current_player_id()

func _owner_name() -> String:
	var owner := _current_owner()
	if owner == "" or RuleEngine.state == null or not RuleEngine.state.players.has(owner):
		return "—"
	return str(RuleEngine.state.players[owner].get("name", owner))

func _update_player(pid: String, p: Dictionary) -> void:
	if not _player_boxes.has(pid):
		return
	var w: Dictionary = _player_boxes[pid]
	(w["name"] as Label).text = str(p.get("name", pid))
	(w["lv"] as Label).text = str(int(p.get("level", 1)))
	var e_box: HBoxContainer = w["energy"] as HBoxContainer
	if e_box.get_child_count() >= 2:
		(e_box.get_child(1) as Label).text = str(int(p.get("energy", 0)))
	var g_box: HBoxContainer = w["hand"] as HBoxContainer
	if g_box.get_child_count() >= 2:
		(g_box.get_child(1) as Label).text = str((p.get("hand", []) as Array).size())

func _refresh_log(data: Dictionary, players: Dictionary) -> void:
	var log: Array = data.get("action_log", []) as Array
	for i in range(_logged, log.size()):
		var e: Dictionary = log[i] as Dictionary
		var who := str(e.get("player", ""))
		if players.has(who):
			who = str((players[who] as Dictionary).get("name", who))
		_log.append_text("[color=#b8a06a]%s[/color] %s   " % [who, str(e.get("type", ""))])
	_logged = log.size()
	_log.scroll_to_line(_log.get_line_count() - 1)

# ================================================================ 操作

func _on_play_card(card_id: String) -> void:
	if RuleEngine.state == null:
		return
	# 已经在选目标时：点同一张 = 取消，点别的 = 换一张重新选
	if _pick_mode != PICK_NONE:
		var same := _pending_card == card_id
		_clear_pick()
		if same:
			return
	var owner := _current_owner()
	var p: Dictionary = RuleEngine.state.players.get(owner, {})
	var cost: int = RuleEngine.cost_of(owner, card_id)
	if not p.has("hand") or not (p["hand"] as Array).has(card_id):
		_toast("手牌中没有这张卡")
		return
	if int(p.get("energy", 0)) < cost:
		_toast("能量不足，需要 %d 点" % cost)
		return
	# 指向性卡：先高亮合法目标，等玩家点人；其余直接结算
	if RuleEngine.card_needs_pick(owner, card_id):
		_enter_target_pick(card_id)
		return
	if not RuleEngine.play_card(owner, card_id, ""):
		_toast("此卡暂时无法打出")

# ================================================================ 点选 / 走位

func _idle_phase_text() -> String:
	var owner := _owner_name()
	if RuleEngine.state == null:
		return "—"
	if RuleEngine.move_range_of(_current_owner()) > 0:
		return "当前行动：%s　·　点自己的棋子可走位" % owner
	return "当前行动：%s" % owner

func _enter_target_pick(card_id: String) -> void:
	var owner := _current_owner()
	var targets: Array = RuleEngine.legal_targets(owner, card_id)
	if targets.is_empty():
		_toast("这张卡现在没有合法目标")
		return
	_clear_highlights()
	_pick_mode = PICK_TARGET
	_pending_card = card_id
	for tid in targets:
		if RuleEngine.state == null or not RuleEngine.state.players.has(str(tid)):
			continue
		var pos := int(RuleEngine.state.players[str(tid)].get("position", -1))
		if pos < 0:
			continue
		_pick_cells[pos] = str(tid)
		_highlight_cell(pos, "target")
	_phase_lbl.text = "选择目标　·　再点这张牌或空白处取消"
	_refresh_hand()

func _enter_move_pick() -> void:
	var owner := _current_owner()
	var cells: Array = RuleEngine.reachable_cells(owner)
	if cells.is_empty():
		_toast("本回合不能移动（次数已用完 / 被定身 / 四周被占）")
		return
	_clear_highlights()
	_pick_mode = PICK_MOVE
	_pending_card = ""
	for pos in cells:
		_pick_cells[int(pos)] = true
		_highlight_cell(int(pos), "move")
	_phase_lbl.text = "选择落点　·　本回合可走 %d 格" % RuleEngine.move_range_of(owner)

# 退出点选，恢复棋盘与手牌外观
func _clear_pick() -> void:
	_pick_mode = PICK_NONE
	_pending_card = ""
	_clear_highlights()
	_phase_lbl.text = _idle_phase_text()
	_refresh_hand()

func _highlight_cell(idx: int, kind: String) -> void:
	if _board_grid == null:
		return
	var cell := _board_grid.get_child(idx) as Panel
	if cell == null:
		return
	var fill := Color(0.90, 0.35, 0.35, 0.30)
	var line := Color(1.00, 0.62, 0.48, 0.95)
	if kind == "move":
		fill = Color(0.35, 0.85, 0.55, 0.24)
		line = Color(0.55, 1.00, 0.75, 0.85)
	cell.add_theme_stylebox_override("panel", _sb(fill, line, 2, 0))

func _clear_highlights() -> void:
	if _board_grid != null:
		for key in _cell_base.keys():
			var idx := int(key)
			if idx < 0 or idx >= _board_grid.get_child_count():
				continue
			var cell := _board_grid.get_child(idx) as Panel
			if cell != null:
				cell.add_theme_stylebox_override("panel", _cell_base[key])
	_pick_cells.clear()

func _unit_at(idx: int) -> String:
	if RuleEngine.state == null:
		return ""
	for pid in RuleEngine.state.order:
		var u: Dictionary = RuleEngine.state.players.get(str(pid), {})
		if bool(u.get("alive", false)) and int(u.get("position", -1)) == idx:
			return str(pid)
	return ""

func _on_cell_gui_input(event: InputEvent, idx: int) -> void:
	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.pressed and mb.button_index == MOUSE_BUTTON_LEFT:
			_on_cell_clicked(idx)

func _on_cell_clicked(idx: int) -> void:
	match _pick_mode:
		PICK_TARGET:
			# 点高亮的单位才出牌；点别处视作取消
			if not _pick_cells.has(idx):
				_clear_pick()
				return
			var owner := _current_owner()
			var uid := str(_pick_cells[idx])
			var card_id := _pending_card
			_clear_pick()
			if not RuleEngine.play_card(owner, card_id, uid):
				_toast("此卡暂时无法打出（目标或射程已变化）")
		PICK_MOVE:
			if not _pick_cells.has(idx):
				_clear_pick()
				return
			var mover := _current_owner()
			_clear_pick()
			if not RuleEngine.move_unit(mover, idx):
				_toast("无法移动到这一格")
		_:
			# 空闲时点自己的棋子进入走位
			if idx >= 0 and _unit_at(idx) == _current_owner() and _current_owner() != "":
				_enter_move_pick()

func _unhandled_input(event: InputEvent) -> void:
	if _pick_mode != PICK_NONE and event.is_action_pressed("ui_cancel"):
		_clear_pick()
		get_viewport().set_input_as_handled()

func _toast(msg: String) -> void:
	_callback = Callable()
	_prompt_lbl.text = msg
	for c in _prompt_opts.get_children():
		c.queue_free()
	_add_btn("知道了", {"accepted": true})
	_prompt_panel.visible = true

func _on_top_button(which: String) -> void:
	var info := {
		"菜单": "菜单：联机大厅 / 卡组编辑 / 设置 / 回放\n（框架阶段，功能待接入）",
		"任务": "任务：本局任务与胜利目标\n胜利条件：累计击杀 3 名敌方角色。",
		"天气 · 晴天": "天气：每回合开始抽取一张，影响所有玩家。\n当前：晴天（框架阶段暂未接入天气效果）。",
		"令 咒": "令咒：一回合内可随时激活，无法被响应，用后移除游戏。\n（每局随机 3 张，待接入）"
	}
	_toast(str(info.get(which, which)))

func _on_end_turn() -> void:
	if _pick_mode != PICK_NONE:
		_clear_pick()
	RuleEngine.end_turn(_current_owner())

func _on_game_over(winner_id: String) -> void:
	_prompt_lbl.text = "游戏结束　获胜方：%s" % winner_id
	for c in _prompt_opts.get_children():
		c.queue_free()
	_add_btn("再来一局", {"accepted": true})
	_prompt_panel.visible = true
