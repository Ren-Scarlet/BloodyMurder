extends Control
class_name BoardView
#
# 棋盘表现模块：只负责棋盘格、单位标记、高亮和格子命中查询。
# 战斗状态与点击行为仍由 Main / RuleEngine 提供，不复制规则。

var grid: GridContainer
var cell_base: Dictionary = {}
var token_cells: Dictionary = {}


func build(main) -> void:
	var board_w: float = main.MAP_COLS * main.CELL_W + (main.MAP_COLS - 1) * 2
	var board_h: float = main.MAP_ROWS * main.CELL_H + (main.MAP_ROWS - 1) * 2
	var gx: float = 640.0 - board_w / 2.0
	var gy: float = 76.0

	var frame := Panel.new()
	frame.position = Vector2(gx - 12, gy - 12)
	frame.size = Vector2(board_w + 24, board_h + 24)
	frame.add_theme_stylebox_override("panel", main._sb(Color(0.06, 0.08, 0.11, 0.88), main.C_GOLD_DIM, 2, 6))
	add_child(frame)

	var board_img: Control = main._img(main.P_BOARD, "棋盘底图\nassets/board.png", gx - 6, gy - 6, board_w + 12, board_h + 12, Color(0.13, 0.16, 0.20))
	add_child(board_img)

	grid = GridContainer.new()
	grid.columns = main.MAP_COLS
	grid.position = Vector2(gx, gy)
	grid.add_theme_constant_override("h_separation", 2)
	grid.add_theme_constant_override("v_separation", 2)
	add_child(grid)
	for r in range(main.MAP_ROWS):
		for c in range(main.MAP_COLS):
			grid.add_child(make_cell(main, r, c))

	var rune: Control = main._img(main.P_RUNE, "中央法阵\nassets/rune.png",
		640 - 90, gy + board_h / 2.0 - 72, 180, 144, Color(0, 0, 0, 0))
	rune.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(rune)


func make_cell(main, r: int, c: int) -> Control:
	var cell := Panel.new()
	cell.custom_minimum_size = Vector2(main.CELL_W, main.CELL_H)
	var shade := Color(0.16, 0.19, 0.23, 0.55)
	if (r + c) % 2 == 0:
		shade = Color(0.22, 0.25, 0.29, 0.55)
	var base: StyleBoxFlat = main._sb(shade, Color(0.30, 0.34, 0.40, 0.7), 1, 0)
	cell.add_theme_stylebox_override("panel", base)
	cell.mouse_filter = Control.MOUSE_FILTER_STOP
	var idx: int = r * main.MAP_COLS + c
	cell_base[idx] = base
	cell.gui_input.connect(main._on_cell_gui_input.bind(idx))
	return cell


func setup_tokens(main) -> void:
	token_cells.clear()
	var ids: Array = RuleEngine.state.player_ids() if RuleEngine.state != null else []
	for pid in ids:
		var idx := 0
		if RuleEngine.state != null and RuleEngine.state.players.has(str(pid)):
			idx = int(RuleEngine.state.players[str(pid)].get("position", 0))
		token_cells[str(pid)] = idx
	refresh_tokens(main)


func refresh_tokens(main) -> void:
	if grid == null:
		return
	for i in range(grid.get_child_count()):
		var cell := grid.get_child(i) as Panel
		if cell == null:
			continue
		for child in cell.get_children():
			if child.has_meta("token"):
				child.queue_free()
	for pid in token_cells.keys():
		var idx := int(token_cells[pid])
		if RuleEngine.state != null and RuleEngine.state.players.has(str(pid)):
			idx = int(RuleEngine.state.players[str(pid)].get("position", idx))
			token_cells[str(pid)] = idx
		if idx < 0 or idx >= grid.get_child_count():
			continue
		var cell := grid.get_child(idx) as Panel
		if cell == null:
			continue
		var token := Label.new()
		token.text = str(pid).replace("p", "")
		token.set_meta("token", true)
		token.set_anchors_preset(15)
		token.mouse_filter = Control.MOUSE_FILTER_IGNORE
		token.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		token.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		token.add_theme_font_size_override("font_size", 21)
		token.add_theme_color_override("font_outline_color", Color(0.025, 0.035, 0.055, 1.0))
		token.add_theme_constant_override("outline_size", 4)
		var team := 0
		if RuleEngine.state != null and RuleEngine.state.players.has(str(pid)):
			team = int(RuleEngine.state.players[str(pid)].get("team", 0))
		token.add_theme_color_override("font_color", main.C_TEAM_A if team == 0 else main.C_TEAM_B)
		cell.add_child(token)


func highlight_cell(main, idx: int, kind: String) -> void:
	if grid == null or idx < 0 or idx >= grid.get_child_count():
		return
	var cell := grid.get_child(idx) as Panel
	if cell == null:
		return
	var fill := Color(0.90, 0.35, 0.35, 0.30)
	var line := Color(1.00, 0.62, 0.48, 0.95)
	if kind == "move":
		fill = Color(0.35, 0.85, 0.55, 0.24)
		line = Color(0.55, 1.00, 0.75, 0.85)
	cell.add_theme_stylebox_override("panel", main._sb(fill, line, 2, 0))


func clear_highlights() -> void:
	if grid != null:
		for key in cell_base.keys():
			var idx := int(key)
			if idx < 0 or idx >= grid.get_child_count():
				continue
			var cell := grid.get_child(idx) as Panel
			if cell != null:
				cell.add_theme_stylebox_override("panel", cell_base[key])


func unit_at(idx: int) -> String:
	if RuleEngine.state == null:
		return ""
	for pid in RuleEngine.state.order:
		var unit: Dictionary = RuleEngine.state.players.get(str(pid), {})
		if bool(unit.get("alive", false)) and int(unit.get("position", -1)) == idx:
			return str(pid)
	return ""
