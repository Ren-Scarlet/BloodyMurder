extends Control
#
# 卡组构筑界面（MD 风格简化版）：
#   左侧卡池（搜索/类型筛选），右侧当前卡组（加减/张数统计），逐玩家构筑。
#   卡池来自 res://data/cards.json（当前为 10 张示例卡，非真实卡池）。

const C_GOLD := Color(0.86, 0.71, 0.38)
const C_GOLD_DIM := Color(0.45, 0.38, 0.22)
const C_TEAM_A := Color(0.36, 0.72, 0.86)
const C_TEAM_B := Color(0.88, 0.40, 0.42)
const C_TEXT := Color(0.94, 0.95, 0.97)
const C_SUB := Color(0.62, 0.68, 0.76)

const TYPE_NAMES := {"attack":"攻击", "defense":"防御", "ability":"能力", "special":"特殊"}

var _pool: Array = []              # 卡池 card 字典
var _filtered: Array = []
var _deck: Dictionary = {}         # {card_id: count}
var _cur_seat: int = 0
var _search: String = ""
var _type_filter: String = ""
var _pool_list: VBoxContainer
var _deck_list: VBoxContainer
var _count_lbl: Label
var _player_lbl: Label
var _done_btn: Button
var _toast_lbl: Label
var _aid_lbl: Label
var _aid_card: String = ""

func _ready() -> void:
	_load_pool()
	if Session.seats.is_empty():
		# 编辑器直接运行时建立完整的四人构筑测试阵容。
		Session.add_seat("gojo_example", 0, "玩家 1")
		Session.add_seat("black_witch_example", 1, "玩家 2")
		Session.add_seat("gojo_example", 0, "玩家 3")
		Session.add_seat("black_witch_example", 1, "玩家 4")
	_build_ui()
	_load_seat_deck()
	_rebuild_pool()
	_rebuild_deck()

func _load_pool() -> void:
	# 走内容库而不是直接读 cards.json：这样角色目录里的专属卡也会出现在卡池里。
	_pool.clear()
	for cid in GameRegistry.all_card_ids():
		var d: Dictionary = GameRegistry.get_card(str(cid))
		if not d.is_empty():
			_pool.append(d)

func _build_ui() -> void:
	var bg := ColorRect.new()
	bg.set_anchors_preset(15)
	bg.color = Color(0.04, 0.055, 0.08)
	bg.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(bg)

	var title := Label.new()
	title.text = "卡组构筑"
	title.position = Vector2(40, 16)
	title.add_theme_font_size_override("font_size", 26)
	title.add_theme_color_override("font_color", C_GOLD)
	add_child(title)

	_player_lbl = Label.new()
	_player_lbl.position = Vector2(40, 52)
	_player_lbl.add_theme_font_size_override("font_size", 15)
	add_child(_player_lbl)

	# 左侧卡池面板
	var left := Panel.new()
	left.position = Vector2(40, 90)
	left.size = Vector2(560, 520)
	left.add_theme_stylebox_override("panel", _sb(Color(0.06, 0.08, 0.11, 0.9), C_GOLD_DIM, 2, 8))
	add_child(left)
	var lh := Label.new()
	lh.text = "卡池（点击加入）"
	lh.position = Vector2(16, 10)
	lh.add_theme_color_override("font_color", C_GOLD)
	left.add_child(lh)
	var search := LineEdit.new()
	search.placeholder_text = "搜索卡名…"
	search.position = Vector2(150, 8)
	search.size = Vector2(230, 30)
	search.add_theme_color_override("font_color", C_TEXT)
	search.text_changed.connect(_on_search)
	left.add_child(search)

	var type_bar := HBoxContainer.new()
	type_bar.position = Vector2(16, 46)
	type_bar.add_theme_constant_override("separation", 6)
	left.add_child(type_bar)
	var type_specs: Array = [["全部",""],["攻击","attack"],["防御","defense"],["能力","ability"],["特殊","special"],["援助","aid"]]
	for spec in type_specs:
		var b := Button.new()
		b.text = str(spec[0])
		b.add_theme_color_override("font_color", C_SUB)
		b.pressed.connect(_on_type.bind(str(spec[1])))
		type_bar.add_child(b)

	var pool_scroll := ScrollContainer.new()
	pool_scroll.position = Vector2(16, 84)
	pool_scroll.size = Vector2(528, 420)
	left.add_child(pool_scroll)
	_pool_list = VBoxContainer.new()
	_pool_list.add_theme_constant_override("separation", 4)
	pool_scroll.add_child(_pool_list)

	# 右侧卡组面板
	var right := Panel.new()
	right.position = Vector2(620, 90)
	right.size = Vector2(440, 520)
	right.add_theme_stylebox_override("panel", _sb(Color(0.06, 0.08, 0.11, 0.9), C_GOLD_DIM, 2, 8))
	add_child(right)
	var rh := Label.new()
	rh.text = "当前卡组"
	rh.position = Vector2(16, 10)
	rh.add_theme_color_override("font_color", C_GOLD)
	right.add_child(rh)
	_count_lbl = Label.new()
	_count_lbl.position = Vector2(240, 10)
	_count_lbl.add_theme_color_override("font_color", C_TEXT)
	right.add_child(_count_lbl)

	_aid_lbl = Label.new()
	_aid_lbl.position = Vector2(16, 34)
	_aid_lbl.size = Vector2(408, 24)
	_aid_lbl.add_theme_color_override("font_color", C_GOLD)
	right.add_child(_aid_lbl)

	var deck_scroll := ScrollContainer.new()
	deck_scroll.position = Vector2(16, 66)
	deck_scroll.size = Vector2(408, 390)
	right.add_child(deck_scroll)
	_deck_list = VBoxContainer.new()
	_deck_list.add_theme_constant_override("separation", 4)
	deck_scroll.add_child(_deck_list)

	# 底部
	var back := Button.new()
	back.text = "返回选人"
	back.position = Vector2(40, 636)
	back.size = Vector2(130, 44)
	back.pressed.connect(_on_back)
	add_child(back)

	_done_btn = Button.new()
	_done_btn.text = "完成构筑 →"
	_done_btn.position = Vector2(900, 636)
	_done_btn.size = Vector2(340, 44)
	_done_btn.add_theme_stylebox_override("normal", _sb(Color(0.22, 0.17, 0.07), C_GOLD, 2, 8))
	_done_btn.add_theme_color_override("font_color", C_GOLD)
	_done_btn.add_theme_font_size_override("font_size", 18)
	_done_btn.pressed.connect(_on_done)
	add_child(_done_btn)

	_toast_lbl = Label.new()
	_toast_lbl.position = Vector2(620, 622)
	_toast_lbl.size = Vector2(270, 60)
	_toast_lbl.add_theme_color_override("font_color", Color(1.0, 0.6, 0.5))
	_toast_lbl.autowrap_mode = 3
	add_child(_toast_lbl)

	_refresh_header()

func _on_search(text: String) -> void:
	_search = text.strip_edges()
	_rebuild_pool()

func _on_type(t: String) -> void:
	_type_filter = t
	_rebuild_pool()

func _rebuild_pool() -> void:
	for c in _pool_list.get_children():
		c.queue_free()
	_filtered.clear()
	for d in _pool:
		var card := d as Dictionary
		if _type_filter != "" and str(card.get("type", "")) != _type_filter:
			continue
		if _search != "" and _search.to_lower() not in str(card.get("name", "")).to_lower():
			continue
		_filtered.append(card)
	for card in _filtered:
		_pool_list.add_child(_pool_row(card))

func _pool_row(card: Dictionary) -> Control:
	var cid := str(card.get("id", ""))
	var row := Button.new()
	row.custom_minimum_size = Vector2(500, 54)
	var cnt: int = int(_deck.get(cid, 0))
	var full: bool = cnt >= Session.MAX_COPIES
	row.add_theme_stylebox_override("normal", _sb(Color(0.09, 0.11, 0.15), C_GOLD_DIM if not full else Color(0.3,0.25,0.2), 1, 6))
	row.add_theme_stylebox_override("hover", _sb(Color(0.14, 0.17, 0.22), C_GOLD, 1, 6))
	row.disabled = full

	var cost := Label.new()
	cost.text = str(card.get("cost", 0))
	cost.position = Vector2(12, 12)
	cost.add_theme_font_size_override("font_size", 20)
	cost.add_theme_color_override("font_color", C_GOLD)
	cost.mouse_filter = Control.MOUSE_FILTER_IGNORE
	row.add_child(cost)

	var name := Label.new()
	name.text = str(card.get("name", cid))
	name.position = Vector2(50, 8)
	name.add_theme_font_size_override("font_size", 15)
	name.add_theme_color_override("font_color", C_TEXT)
	name.mouse_filter = Control.MOUSE_FILTER_IGNORE
	row.add_child(name)

	var meta := Label.new()
	var tname := str(TYPE_NAMES.get(str(card.get("type","")), card.get("type","")))
	meta.text = "%s  ·  费用%d  ·  已放 %d/%d" % [tname, int(card.get("cost",0)), cnt, Session.MAX_COPIES]
	meta.position = Vector2(50, 30)
	meta.add_theme_font_size_override("font_size", 11)
	meta.add_theme_color_override("font_color", C_SUB)
	meta.mouse_filter = Control.MOUSE_FILTER_IGNORE
	row.add_child(meta)

	row.pressed.connect(_on_pool_card.bind(cid))
	return row

func _rebuild_deck() -> void:
	for c in _deck_list.get_children():
		c.queue_free()
	_aid_lbl.text = "援助：%s（点击卡池中的其他援助可更换）" % str(_find_card(_aid_card).get("name", "未携带")) if _aid_card != "" else "援助：未携带（从卡池选择一张援助）"
	var total := 0
	for cid in _deck.keys():
		total += int(_deck[cid])
	_count_lbl.text = "%d / %d 张（最少 %d）" % [total, Session.MAX_DECK, Session.MIN_DECK]
	for cid in _deck.keys():
		var cnt: int = int(_deck[cid])
		if cnt <= 0:
			continue
		_deck_list.add_child(_deck_row(str(cid), cnt))

func _deck_row(cid: String, cnt: int) -> Control:
	var row := PanelContainer.new()
	row.add_theme_stylebox_override("panel", _sb(Color(0.09, 0.11, 0.15), C_GOLD_DIM, 1, 6))
	var hb := HBoxContainer.new()
	hb.add_theme_constant_override("separation", 8)
	row.add_child(hb)

	var name := Label.new()
	var card := _find_card(cid)
	name.text = str(card.get("name", cid))
	name.custom_minimum_size = Vector2(180, 0)
	name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	name.add_theme_color_override("font_color", C_TEXT)
	hb.add_child(name)

	var minus := Button.new()
	minus.text = "−"
	minus.custom_minimum_size = Vector2(36, 32)
	minus.pressed.connect(_remove_card.bind(cid))
	hb.add_child(minus)

	var num := Label.new()
	num.text = str(cnt)
	num.custom_minimum_size = Vector2(30, 0)
	num.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	num.add_theme_color_override("font_color", C_GOLD)
	hb.add_child(num)

	var plus := Button.new()
	plus.text = "+"
	plus.custom_minimum_size = Vector2(36, 32)
	plus.pressed.connect(_add_card.bind(cid))
	hb.add_child(plus)
	return row

func _find_card(cid: String) -> Dictionary:
	for d in _pool:
		if str((d as Dictionary).get("id", "")) == cid:
			return d as Dictionary
	return {}

func _deck_count() -> int:
	var total := 0
	for cid in _deck.keys():
		total += int(_deck[cid])
	return total

func _on_pool_card(cid: String) -> void:
	var card := _find_card(cid)
	if str(card.get("type", "")) == "aid":
		_select_aid(cid)
		return
	_add_card(cid)

func _select_aid(cid: String) -> void:
	var team := int((Session.seats[_cur_seat] as Dictionary).get("team", -1))
	var aid_name := str(GameRegistry.get_card(cid).get("name", cid))
	for i in range(Session.seats.size()):
		if i == _cur_seat:
			continue
		var other_team := int((Session.seats[i] as Dictionary).get("team", -2))
		var other_aid_id := Session.get_aid(i)
		var other_aid_name := str(GameRegistry.get_card(other_aid_id).get("name", other_aid_id)) if other_aid_id != "" else ""
		if other_team == team and other_aid_name == aid_name:
			_toast("同队已有玩家携带同名援助")
			return
	_aid_card = cid
	_rebuild_deck()

func _add_card(cid: String) -> void:
	if str(_find_card(cid).get("type", "")) == "aid":
		_select_aid(cid)
		return
	if _deck_count() >= Session.MAX_DECK:
		_toast("卡组已满 %d 张" % Session.MAX_DECK)
		return
	var cnt: int = int(_deck.get(cid, 0))
	if cnt >= Session.MAX_COPIES:
		_toast("每张卡最多 %d 张" % Session.MAX_COPIES)
		return
	_deck[cid] = cnt + 1
	_rebuild_pool()
	_rebuild_deck()

func _remove_card(cid: String) -> void:
	var cnt: int = int(_deck.get(cid, 0))
	if cnt <= 1:
		_deck.erase(cid)
	else:
		_deck[cid] = cnt - 1
	_rebuild_pool()
	_rebuild_deck()

func _toast(msg: String) -> void:
	_toast_lbl.text = msg

func _load_seat_deck() -> void:
	_deck.clear()
	_aid_card = Session.get_aid(_cur_seat)
	for card_id in Session.get_deck(_cur_seat):
		_deck[str(card_id)] = int(_deck.get(str(card_id), 0)) + 1

func _save_seat_deck() -> void:
	var arr: Array = []
	for card_id in _deck.keys():
		for _i in range(int(_deck[card_id])):
			arr.append(str(card_id))
	Session.set_deck(_cur_seat, arr)
	Session.set_aid(_cur_seat, _aid_card)

func _refresh_header() -> void:
	var seat: Dictionary = Session.seats[_cur_seat] as Dictionary
	var name := str(seat.get("name", "玩家"))
	var team: int = int(seat.get("team", 0))
	var char_id := str(seat.get("character_id", "?"))
	_player_lbl.text = "正在为 %s（%s · %s）构筑  [%d/%d]" % [
		name, char_id, "队伍A" if team == 0 else "队伍B", _cur_seat + 1, Session.seats.size()]
	_player_lbl.add_theme_color_override("font_color", C_TEAM_A if team == 0 else C_TEAM_B)
	_done_btn.text = "完成构筑 →" if _cur_seat >= Session.seats.size() - 1 else "下一位玩家 →"

func _on_done() -> void:
	var total := _deck_count()
	if total < Session.MIN_DECK:
		_toast("卡组至少需要 %d 张（当前 %d）" % [Session.MIN_DECK, total])
		return
	_save_seat_deck()
	if _cur_seat < Session.seats.size() - 1:
		_cur_seat += 1
		_load_seat_deck()
		_refresh_header()
		_rebuild_deck()
		_rebuild_pool()
	else:
		get_tree().change_scene_to_file("res://ui/Main.tscn")

func _on_back() -> void:
	get_tree().change_scene_to_file("res://ui/SelectCharacter.tscn")

func _sb(bg: Color, border: Color, width: int, radius: int) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = border
	sb.set_border_width_all(width)
	sb.set_corner_radius_all(radius)
	return sb
