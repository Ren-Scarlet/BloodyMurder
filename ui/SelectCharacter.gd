extends Control
#
# 选人界面：按 IP/作品分类展示角色，搜索，四名玩家轮流选择。
# 数据来源 res://data/characters_index.json + res://data/ips.json
# 头像 res://assets/avatars/{id}.png（无图时显示名字占位）。

const C_GOLD := Color(0.86, 0.71, 0.38)
const C_GOLD_DIM := Color(0.45, 0.38, 0.22)
const C_TEAM_A := Color(0.36, 0.72, 0.86)
const C_TEAM_B := Color(0.88, 0.40, 0.42)
const C_TEXT := Color(0.94, 0.95, 0.97)
const C_SUB := Color(0.62, 0.68, 0.76)

var _all_chars: Array = []
var _ips: Array = []
var _filtered: Array = []
var _cur_ip: String = ""
var _search: String = ""
var _picked: Dictionary = {}          # {char_id: seat_index}
var _cur_seat: int = 0
var _grid: GridContainer
var _ip_bar: HBoxContainer
var _seat_labels: Array = []
var _confirm_btn: Button
var _scroll: ScrollContainer

const SEAT_NAMES := ["玩家 1", "玩家 2", "玩家 3", "玩家 4"]
const SEAT_TEAM := [0, 1, 0, 1]

func _ready() -> void:
	_load_data()
	Session.reset()
	_build_ui()
	_apply_filter()

func _load_data() -> void:
	_all_chars = _load_json_arr("res://data/characters_index.json")
	_ips = _load_json_arr("res://data/ips.json")
	if _ips.is_empty():
		for c in _all_chars:
			var ip := str((c as Dictionary).get("ip", ""))
			if not _ips.has(ip):
				_ips.append(ip)

func _load_json_arr(path: String) -> Array:
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return []
	var j := JSON.new()
	if j.parse(f.get_as_text()) != OK:
		return []
	return j.get_data() if j.get_data() is Array else []

func _build_ui() -> void:
	var bg := ColorRect.new()
	bg.set_anchors_preset(15)
	bg.color = Color(0.04, 0.055, 0.08)
	bg.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(bg)

	# 标题栏
	var title := Label.new()
	title.text = "选择你的角色"
	title.position = Vector2(40, 18)
	title.add_theme_font_size_override("font_size", 28)
	title.add_theme_color_override("font_color", C_GOLD)
	add_child(title)
	var sub := Label.new()
	sub.text = "按作品分类，选择角色后进入卡组构筑"
	sub.position = Vector2(40, 54)
	sub.add_theme_color_override("font_color", C_SUB)
	add_child(sub)

	# 顶部：当前选人座位提示 + 已选四人
	var seat_bar := HBoxContainer.new()
	seat_bar.position = Vector2(40, 88)
	seat_bar.add_theme_constant_override("separation", 10)
	add_child(seat_bar)
	for i in range(4):
		var card := PanelContainer.new()
		card.custom_minimum_size = Vector2(190, 62)
		var accent := C_TEAM_A if SEAT_TEAM[i] == 0 else C_TEAM_B
		card.add_theme_stylebox_override("panel", _sb(Color(0.07, 0.09, 0.13, 0.9), accent, 2, 6))
		var vb := VBoxContainer.new()
		vb.add_theme_constant_override("separation", 2)
		card.add_child(vb)
		var who := Label.new()
		who.text = "%s  ·  %s" % [SEAT_NAMES[i], "队伍A" if SEAT_TEAM[i] == 0 else "队伍B"]
		who.add_theme_color_override("font_color", accent)
		who.add_theme_font_size_override("font_size", 11)
		vb.add_child(who)
		var who_val := Label.new()
		who_val.text = "未选择"
		who_val.add_theme_color_override("font_color", C_TEXT)
		vb.add_child(who_val)
		_seat_labels.append(who_val)
		seat_bar.add_child(card)

	# 分类栏（可横向滚动，IP 分类较多）
	var ip_scroll := ScrollContainer.new()
	ip_scroll.position = Vector2(40, 166)
	ip_scroll.size = Vector2(1200, 40)
	ip_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_AUTO
	ip_scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	add_child(ip_scroll)
	_ip_bar = HBoxContainer.new()
	_ip_bar.add_theme_constant_override("separation", 6)
	ip_scroll.add_child(_ip_bar)
	_build_ip_bar()

	# 搜索框
	var search := LineEdit.new()
	search.placeholder_text = "搜索角色名…"
	search.position = Vector2(940, 120)
	search.size = Vector2(300, 34)
	search.add_theme_color_override("font_color", C_TEXT)
	search.text_changed.connect(_on_search)
	add_child(search)

	# 角色网格（滚动）
	_scroll = ScrollContainer.new()
	_scroll.position = Vector2(40, 210)
	_scroll.size = Vector2(1200, 400)
	add_child(_scroll)
	_grid = GridContainer.new()
	_grid.columns = 8
	_grid.add_theme_constant_override("h_separation", 12)
	_grid.add_theme_constant_override("v_separation", 12)
	_scroll.add_child(_grid)

	# 底部操作
	var back := Button.new()
	back.text = "返回"
	back.position = Vector2(40, 636)
	back.size = Vector2(110, 44)
	back.pressed.connect(_on_back)
	add_child(back)

	var quick_test := Button.new()
	quick_test.text = "快速测试（固定四人）"
	quick_test.position = Vector2(760, 636)
	quick_test.size = Vector2(250, 44)
	quick_test.add_theme_color_override("font_color", C_TEAM_A)
	quick_test.pressed.connect(_on_quick_test)
	add_child(quick_test)

	_confirm_btn = Button.new()
	_confirm_btn.text = "确认选择 →"
	_confirm_btn.position = Vector2(1040, 636)
	_confirm_btn.size = Vector2(200, 44)
	_confirm_btn.add_theme_stylebox_override("normal", _sb(Color(0.22, 0.17, 0.07), C_GOLD, 2, 8))
	_confirm_btn.add_theme_color_override("font_color", C_GOLD)
	_confirm_btn.add_theme_font_size_override("font_size", 18)
	_confirm_btn.pressed.connect(_on_confirm)
	add_child(_confirm_btn)

	_refresh_seats()

func _build_ip_bar() -> void:
	for c in _ip_bar.get_children():
		c.queue_free()
	var all_btn := Button.new()
	all_btn.text = "全部"
	all_btn.add_theme_color_override("font_color", C_GOLD if _cur_ip == "" else C_SUB)
	all_btn.pressed.connect(_on_ip.bind(""))
	_ip_bar.add_child(all_btn)
	for ip in _ips:
		var b := Button.new()
		b.text = str(ip)
		b.add_theme_color_override("font_color", C_GOLD if _cur_ip == str(ip) else C_SUB)
		b.pressed.connect(_on_ip.bind(str(ip)))
		_ip_bar.add_child(b)
	# 让分类栏横向滚动不便——这里仅展示前若干，完整靠搜索；分类栏宽度按内容自动
	_ip_bar.custom_minimum_size = Vector2(0, 34)

func _on_ip(ip: String) -> void:
	_cur_ip = ip
	_build_ip_bar()
	_apply_filter()

func _on_search(text: String) -> void:
	_search = text.strip_edges()
	_apply_filter()

func _apply_filter() -> void:
	_filtered.clear()
	for c in _all_chars:
		var d := c as Dictionary
		if _cur_ip != "" and str(d.get("ip", "")) != _cur_ip:
			continue
		if _search != "" and _search.to_lower() not in str(d.get("name", "")).to_lower():
			continue
		_filtered.append(d)
	_rebuild_grid()

func _rebuild_grid() -> void:
	for c in _grid.get_children():
		c.queue_free()
	for d in _filtered:
		_grid.add_child(_char_tile(d as Dictionary))

func _char_tile(d: Dictionary) -> Control:
	var cid := str(d.get("id", ""))
	var picked: bool = _picked.has(cid)
	var btn := Button.new()
	btn.custom_minimum_size = Vector2(140, 180)
	var border := C_GOLD if picked else C_GOLD_DIM
	btn.add_theme_stylebox_override("normal", _sb(Color(0.08, 0.10, 0.14), border, 2 if picked else 1, 6))
	btn.add_theme_stylebox_override("hover", _sb(Color(0.13, 0.16, 0.22), C_GOLD, 2, 6))

	# 后台上传会保留图片原格式，按常见扩展名探测
	var avatar_path := ""
	for ext in [".png", ".jpg", ".jpeg", ".webp", ".bmp"]:
		var p := "res://assets/avatars/%s%s" % [cid, ext]
		if ResourceLoader.exists(p):
			avatar_path = p
			break
	if avatar_path != "":
		var tr := TextureRect.new()
		tr.position = Vector2(6, 6)
		tr.size = Vector2(128, 116)
		tr.expand_mode = 1
		tr.stretch_mode = 5
		tr.texture = load(avatar_path) as Texture2D
		tr.mouse_filter = Control.MOUSE_FILTER_IGNORE
		btn.add_child(tr)
	else:
		var ph := Panel.new()
		ph.position = Vector2(6, 6)
		ph.size = Vector2(128, 116)
		ph.add_theme_stylebox_override("panel", _sb(Color(0.12, 0.15, 0.20), C_GOLD_DIM, 1, 4))
		ph.mouse_filter = Control.MOUSE_FILTER_IGNORE
		var phl := Label.new()
		phl.text = str(d.get("name", "?"))
		phl.set_anchors_preset(15)
		phl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		phl.vertical_alignment = VERTICAL_ALIGNMENT_CENTER
		phl.autowrap_mode = 3
		phl.add_theme_color_override("font_color", C_SUB)
		phl.mouse_filter = Control.MOUSE_FILTER_IGNORE
		ph.add_child(phl)
		btn.add_child(ph)

	var name_lbl := Label.new()
	name_lbl.text = str(d.get("name", cid))
	name_lbl.position = Vector2(6, 128)
	name_lbl.size = Vector2(128, 22)
	name_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	name_lbl.add_theme_font_size_override("font_size", 14)
	name_lbl.add_theme_color_override("font_color", C_TEXT if not picked else C_GOLD)
	name_lbl.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(name_lbl)

	var ip_lbl := Label.new()
	ip_lbl.text = str(d.get("ip", ""))
	ip_lbl.position = Vector2(6, 152)
	ip_lbl.size = Vector2(128, 20)
	ip_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	ip_lbl.add_theme_font_size_override("font_size", 10)
	ip_lbl.add_theme_color_override("font_color", C_SUB)
	ip_lbl.mouse_filter = Control.MOUSE_FILTER_IGNORE
	btn.add_child(ip_lbl)

	if picked:
		var seat: int = int(_picked[cid])
		var tag := Label.new()
		tag.text = "✓ %s" % SEAT_NAMES[seat]
		tag.position = Vector2(6, 6)
		tag.size = Vector2(128, 24)
		tag.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		tag.add_theme_color_override("font_color", C_TEAM_A if SEAT_TEAM[seat] == 0 else C_TEAM_B)
		tag.add_theme_font_size_override("font_size", 13)
		tag.mouse_filter = Control.MOUSE_FILTER_IGNORE
		btn.add_child(tag)

	btn.pressed.connect(_on_pick.bind(cid))
	return btn

func _on_pick(cid: String) -> void:
	# 已选的再次点击 = 取消该座位的选择
	if _picked.has(cid):
		var old_seat: int = int(_picked[cid])
		_picked.erase(cid)
		_cur_seat = old_seat
		_refresh_seats()
		_apply_filter()
		return
	# 若该座位已有角色，先移除
	for key in _picked.keys():
		if int(_picked[key]) == _cur_seat:
			_picked.erase(key)
			break
	_picked[cid] = _cur_seat
	# 自动跳到下一个未选座位
	for s in range(4):
		var taken := false
		for k in _picked.keys():
			if int(_picked[k]) == s:
				taken = true
				break
		if not taken:
			_cur_seat = s
			break
	_refresh_seats()
	_apply_filter()

func _refresh_seats() -> void:
	for i in range(4):
		var chosen := ""
		for cid in _picked.keys():
			if int(_picked[cid]) == i:
				for d in _all_chars:
					if str((d as Dictionary).get("id", "")) == str(cid):
						chosen = str((d as Dictionary).get("name", cid))
						break
				break
		(_seat_labels[i] as Label).text = chosen if chosen != "" else "未选择"
	var all_picked := _picked.size() >= 4
	_confirm_btn.disabled = not all_picked
	_confirm_btn.text = "确认选择 →" if all_picked else "还需选择 %d 名" % (4 - _picked.size())

func _on_confirm() -> void:
	# 写入 Session：按座位顺序
	var order: Array = _picked.keys()
	order.sort_custom(func(a, b): return int(_picked[a]) < int(_picked[b]))
	for i in range(order.size()):
		var cid := str(order[i])
		Session.add_seat(cid, SEAT_TEAM[i], SEAT_NAMES[i])
	get_tree().change_scene_to_file("res://ui/DeckBuilder.tscn")

func _on_quick_test() -> void:
	Session.start_test_match()
	get_tree().change_scene_to_file("res://ui/Main.tscn")

func _on_back() -> void:
	get_tree().change_scene_to_file("res://ui/Main.tscn")

func _sb(bg: Color, border: Color, width: int, radius: int) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = border
	sb.set_border_width_all(width)
	sb.set_corner_radius_all(radius)
	return sb
