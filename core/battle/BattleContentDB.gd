extends RefCounted
class_name BattleContentDB
#
# 内容库：把「策划写的数据」翻译成内核认识的统一格式。
#
# 关键点：旧格式（effects / passives / ON_XXX 触发）在加载时自动转成新格式，
# 所以新框架可以先跑起来，再一批批把旧卡改成 ops 格式，不用停机迁移。

const CHARACTER_ROOTS := ["res://characters", "user://characters"]
const DATA_DIR := "res://data"

const KNOWN_OPS := [
	"damage", "drain", "lose_hp", "heal", "revive", "modify_max_hp", "execute",
	"shield", "gain_energy", "gain_resource", "add_modifier",
	"apply_status", "remove_status", "draw", "discard", "set_aside_exclusive", "modify_aid_cooldown",
	"move", "choose", "ask", "modify", "cancel", "log", "script", "sequence"
]

var cards: Dictionary = {}
var characters: Dictionary = {}
var traits: Dictionary = {}
var statuses: Dictionary = {}
var keywords: Dictionary = {}
var weather_defs: Dictionary = {}   # id 与名称都建索引
var omens: Dictionary = {}
var weather_names: Array = []
var errors: Array = []
var warnings: Array = []
# 没有 characters/<id>/character.json 的索引角色，先用通用面板补一个可玩版本。
# 这样「加索引 → 能进对局 → 之后再补专属机制」，不会卡在内容制作上。
var autogen_from_index: bool = true

func load_all() -> Dictionary:
	cards.clear()
	characters.clear()
	traits.clear()
	statuses.clear()
	keywords.clear()
	weather_names.clear()
	weather_defs.clear()
	omens.clear()
	errors.clear()
	warnings.clear()

	_load_global_traits()
	_load_legacy_abilities()
	_load_statuses()
	_load_keywords()
	_load_global_cards()
	_load_weather()
	_load_omens()
	for root in CHARACTER_ROOTS:
		_load_character_root(str(root))
	if autogen_from_index:
		_load_index_fallback()
	_validate()
	return {"errors": errors.duplicate(), "warnings": warnings.duplicate()}

func _load_index_fallback() -> void:
	var data: Variant = _read_json(DATA_DIR + "/characters_index.json")
	if not (data is Array):
		return
	for entry in data:
		if not (entry is Dictionary):
			continue
		var cid := str(entry.get("id", ""))
		if cid == "" or characters.has(cid):
			continue
		var cname := str(entry.get("name", cid))
		characters[cid] = {
			"id": cid,
			"name": cname,
			"num": int(entry.get("num", 0)),
			"ip": str(entry.get("ip", "")),
			"portrait": "res://assets/avatars/%s.png" % cid,
			"max_hp": 10,
			"level": 1,
			"energy_max": 4,
			"move": 3,
			"resources": {},
			"traits": [],
			"exclusive_cards": [],
			"_root": "",
			"_script_path": "",
			"generated": true
		}

# ---------------------------------------------------------------- 查询

func get_card(id: String) -> Dictionary:
	return cards.get(id, {})

func get_character(id: String) -> Dictionary:
	return characters.get(id, {})

func get_trait(id: String) -> Dictionary:
	return traits.get(id, {})

func get_status(id: String) -> Dictionary:
	return statuses.get(id, {})

func get_keyword(id: String) -> Dictionary:
	return keywords.get(id, {})

func get_weather(id_or_name: String) -> Dictionary:
	return weather_defs.get(id_or_name, {})

func get_omen(id_or_name: String) -> Dictionary:
	return omens.get(id_or_name, {})

func all_card_ids() -> Array:
	return cards.keys()

func cards_for_character(character_id: String) -> Array:
	var char_def := get_character(character_id)
	var ids: Array = []
	for cid in char_def.get("exclusive_cards", []):
		ids.append(str(cid))
	for cid in cards.keys():
		var c: Dictionary = cards[cid]
		if str(c.get("owner", "")) == character_id:
			ids.append(str(cid))
	return ids

# ---------------------------------------------------------------- 加载：数据表

func _load_global_cards() -> void:
	var data: Variant = _read_json(DATA_DIR + "/cards.json")
	if data is Dictionary:
		_merge_cards(data, "")
	elif data is Array:
		_merge_cards_array(data, "")

func _load_global_traits() -> void:
	var data: Variant = _read_json(DATA_DIR + "/traits.json")
	if data is Dictionary:
		for id in data.keys():
			if data[id] is Dictionary:
				_merge_trait(str(id), data[id], "")

func _load_legacy_abilities() -> void:
	var data: Variant = _read_json(DATA_DIR + "/abilities.json")
	if data is Dictionary:
		for id in data.keys():
			if data[id] is Dictionary:
				_merge_legacy_ability(str(id), data[id])

func _load_statuses() -> void:
	var data: Variant = _read_json(DATA_DIR + "/statuses.json")
	if data is Dictionary:
		for id in data.keys():
			if data[id] is Dictionary:
				var s: Dictionary = (data[id] as Dictionary).duplicate(true)
				s["id"] = str(s.get("id", id))
				s["hooks"] = _norm_hooks(s.get("hooks", []))
				statuses[str(id)] = s
	elif data is Array:
		for entry in data:
			if entry is Dictionary and entry.has("id"):
				var s: Dictionary = entry.duplicate(true)
				s["hooks"] = _norm_hooks(s.get("hooks", []))
				statuses[str(s["id"])] = s

func _load_keywords() -> void:
	var data: Variant = _read_json(DATA_DIR + "/keywords.json")
	if data is Dictionary:
		for id in data.keys():
			if data[id] is Dictionary:
				var k: Dictionary = data[id]
				k["id"] = str(k.get("id", id))
				keywords[str(id)] = k
	elif data is Array:
		for entry in data:
			if entry is Dictionary and entry.has("id"):
				keywords[str(entry["id"])] = entry

func _load_weather() -> void:
	var data: Variant = _read_json(DATA_DIR + "/weather.json")
	if data is Array:
		for entry in data:
			if not (entry is Dictionary):
				continue
			var w: Dictionary = (entry as Dictionary).duplicate(true)
			w["id"] = str(w.get("id", w.get("name", "")))
			w["hooks"] = _norm_hooks(w.get("hooks", []))
			weather_names.append(str(w.get("name", "")))
			weather_defs[str(w["id"])] = w
			weather_defs[str(w.get("name", w["id"]))] = w

func _load_omens() -> void:
	var data: Variant = _read_json(DATA_DIR + "/omens.json")
	var list: Array = data if data is Array else []
	for entry in list:
		if not (entry is Dictionary):
			continue
		var o: Dictionary = (entry as Dictionary).duplicate(true)
		o["id"] = str(o.get("id", o.get("name", "")))
		o["hooks"] = _norm_hooks(o.get("hooks", []))
		omens[str(o["id"])] = o

# ---------------------------------------------------------------- 加载：角色

func _load_character_root(root: String) -> void:
	var dir := DirAccess.open(root)
	if dir == null:
		return
	dir.list_dir_begin()
	var entry := dir.get_next()
	while entry != "":
		if dir.current_is_dir() and not entry.begins_with(".") and entry != "_template":
			_load_character_dir(root.path_join(entry))
		entry = dir.get_next()
	dir.list_dir_end()

func _load_character_dir(dir_path: String) -> void:
	var data: Variant = _read_json(dir_path.path_join("character.json"))
	if not (data is Dictionary) or not data.has("id"):
		return
	var char_def: Dictionary = data
	char_def["_root"] = dir_path
	# 角色专属卡与特质：跟着角色目录走，新增角色不需要动全局表
	var local_cards: Variant = _read_json(dir_path.path_join("cards.json"))
	if local_cards is Dictionary:
		_merge_cards(local_cards, str(char_def["id"]))
	elif local_cards is Array:
		_merge_cards_array(local_cards, str(char_def["id"]))
	var local_traits: Variant = _read_json(dir_path.path_join("traits.json"))
	if local_traits is Dictionary:
		for id in local_traits.keys():
			if local_traits[id] is Dictionary:
				_merge_trait(str(id), local_traits[id], str(char_def["id"]))
	# 兼容旧字段 passives
	if not char_def.has("traits"):
		char_def["traits"] = (char_def.get("passives", []) as Array).duplicate()
	# 脚本：显式路径优先，否则自动找脚本文件
	var script_path := str(char_def.get("script", ""))
	if script_path == "":
		var guess := dir_path.path_join("script.gd")
		if ResourceLoader.exists(guess):
			script_path = guess
	char_def["_script_path"] = script_path
	characters[str(char_def["id"])] = char_def

# ---------------------------------------------------------------- 合并 / 归一化

func _merge_cards(source: Dictionary, owner: String) -> void:
	for id in source.keys():
		var raw = source[id]
		if raw is Dictionary:
			cards[str(id)] = _normalize_card(str(id), raw, owner)

func _merge_cards_array(source: Array, owner: String) -> void:
	for entry in source:
		if entry is Dictionary and entry.has("id"):
			cards[str(entry["id"])] = _normalize_card(str(entry["id"]), entry, owner)

func _normalize_card(id: String, raw: Dictionary, owner: String) -> Dictionary:
	var card: Dictionary = raw.duplicate(true)
	card["id"] = str(card.get("id", id))
	card["cost"] = int(card.get("cost", 0))
	card["level"] = maxi(1, int(card.get("level", 1)))
	card["type"] = str(card.get("type", "ability"))
	card["tags"] = (card.get("tags", []) as Array).duplicate()
	# 词条：卡面短词，行为由 keywords.json 提供；tags 仍用于筛选/归类
	var kws: Array = []
	if card.get("keywords") is Array:
		for k in card["keywords"]:
			kws.append(str(k))
	card["keywords"] = kws
	if owner != "":
		card["owner"] = owner
	# 效果统一叫 ops；旧字段 effects 自动转换
	card["ops"] = _norm_ops(card.get("ops", card.get("effects", [])))
	card.erase("effects")
	# 目标声明：攻击牌没写 target 就按射程选单体敌人
	if not card.has("target"):
		if str(card["type"]) == "attack":
			card["target"] = {"side": "enemy", "range": int(card.get("range", -1)), "select": "single"}
		else:
			card["target"] = "self"
	card["target"] = _norm_target(card["target"])
	# 响应卡：on 统一成数组，when 归一化成条件表达式
	if card.get("reaction") is Dictionary:
		var r: Dictionary = card["reaction"]
		var on = r.get("on", [])
		if on is String:
			r["on"] = [on]
		elif not (on is Array):
			r["on"] = []
		if r.has("when"):
			r["when"] = _norm_condition(r["when"])
		card["reaction"] = r
	if not card.has("text"):
		card["text"] = ""
	if not card.has("name"):
		card["name"] = str(card["id"])
	# 卡牌自身钩子：on_hit（命中时）直接展开成 hit 事件钩子
	var card_hooks: Array = []
	if card.get("on_hit") is Array:
		card_hooks.append({"on": "hit", "do": card["on_hit"]})
	if card.get("hooks") is Array:
		card_hooks.append_array(card["hooks"])
	card["hooks"] = _norm_hooks(card_hooks)
	# 派生：满足条件时换成派生形态（改名字、加词条、加效果）
	if card.get("derive") is Dictionary:
		var d: Dictionary = card["derive"]
		if d.has("when"):
			d["when"] = _norm_condition(d["when"])
		if not (d.get("add_keywords") is Array):
			d["add_keywords"] = []
		var dhooks: Array = []
		if d.get("on_hit") is Array:
			dhooks.append({"on": "hit", "do": d["on_hit"]})
		if d.get("add_ops") is Array:
			dhooks.append({"on": "card_resolved", "do": d["add_ops"]})
		if d.get("hooks") is Array:
			dhooks.append_array(d["hooks"])
		d["hooks"] = _norm_hooks(dhooks)
		card["derive"] = d
	# 条件效果：按条件在结算时追加/替换
	if card.get("conditionals") is Array:
		var conds: Array = []
		for c in card["conditionals"]:
			if not (c is Dictionary):
				continue
			if c.has("when"):
				c["when"] = _norm_condition(c["when"])
			if c.get("do") is Array:
				c["do"] = _norm_ops(c["do"])
			conds.append(c)
		card["conditionals"] = conds
	return card

func _merge_trait(id: String, raw: Dictionary, owner: String) -> void:
	var t: Dictionary = raw.duplicate(true)
	t["id"] = str(t.get("id", id))
	if owner != "":
		t["owner"] = owner
	t["hooks"] = _norm_hooks(t.get("hooks", []))
	traits[str(id)] = t

func _merge_legacy_ability(id: String, raw: Dictionary) -> void:
	var trigger := str(raw.get("trigger", ""))
	var hooks: Array = []
	var when: Array = []
	for cond in raw.get("conditions", []):
		if cond is Dictionary:
			when.append(_norm_condition(cond))
	var hook := {
		"on": _map_trigger(trigger),
		"do": _norm_ops(raw.get("effects", [])),
		"limits": (raw.get("limits", {}) as Dictionary).duplicate(true)
	}
	if when.size() == 1:
		hook["when"] = when[0]
	elif when.size() > 1:
		hook["when"] = {"all": when}
	hooks.append(hook)
	_merge_trait(id, {
		"id": id,
		"name": str(raw.get("name", id)),
		"desc": str(raw.get("desc", "")),
		"hooks": hooks,
		"legacy": true
	}, "")

func _norm_hooks(hooks: Array) -> Array:
	var out: Array = []
	for hook in hooks:
		if not (hook is Dictionary):
			continue
		var h: Dictionary = hook.duplicate(true)
		h["on"] = _map_trigger(str(h.get("on", h.get("trigger", ""))))
		h["do"] = _norm_ops(h.get("do", h.get("effects", [])))
		if h.has("when"):
			h["when"] = _norm_condition(h["when"])
		out.append(h)
	return out

func _norm_ops(ops: Array) -> Array:
	var out: Array = []
	for op in ops:
		if not (op is Dictionary):
			continue
		var o: Dictionary = op.duplicate(true)
		if not o.has("op"):
			o = _convert_legacy_effect(o)
		if o.is_empty():
			continue
		if o.has("condition"):
			o["when"] = _norm_condition(o["condition"])
			o.erase("condition")
		if o.has("target"):
			o["target"] = _norm_target(o["target"])
		if o.has("options"):
			o["options"] = _norm_ops(o["options"])
		if o.has("do"):
			o["do"] = _norm_ops(o["do"])
		out.append(o)
	return out

func _convert_legacy_effect(effect: Dictionary) -> Dictionary:
	var t := str(effect.get("type", ""))
	var target: Variant = _norm_target(effect.get("target", "SELF"))
	match t:
		"DRAW_CARDS":
			return {"op": "draw", "count": int(effect.get("amount", 1)), "target": target}
		"GAIN_ENERGY":
			return {"op": "gain_energy", "amount": int(effect.get("amount", 0)), "target": target}
		"DEAL_DAMAGE":
			return {"op": "damage", "amount": int(effect.get("amount", 0)), "target": "selected"}
		"ADD_MODIFIER":
			var stat := str(effect.get("stat", ""))
			if stat == "final_damage":
				stat = "damage_dealt"
			return {
				"op": "add_modifier",
				"stat": stat,
				"value": int(effect.get("amount", 0)),
				"mode": str(effect.get("mode", "add")),
				"duration_turns": int(effect.get("duration_windows", effect.get("duration_turns", 1))),
				"target": target
			}
		"ADD_RESOURCE":
			return {
				"op": "gain_resource",
				"resource": str(effect.get("resource", "")),
				"amount": int(effect.get("amount", 0)),
				"target": target
			}
		"ADD_STATUS":
			return {
				"op": "apply_status",
				"status": str(effect.get("status", "")),
				"duration_turns": int(effect.get("duration_windows", effect.get("duration_turns", 1))),
				"target": target
			}
		"SET_ASIDE_EXCLUSIVE_CARD":
			return {"op": "set_aside_exclusive", "max": int(effect.get("max", 1)), "target": "self"}
		"CHOOSE_EFFECT":
			return {"op": "choose", "options": _norm_ops(effect.get("options", [])), "text": str(effect.get("text", "选择一个效果"))}
		"ASK_PLAY_ATTACK":
			return {
				"op": "ask",
				"text": "是否特殊打出一张专属攻击卡？",
				"do": [{"op": "damage", "amount": 3, "target": "selected"}]
			}
		_:
			return {"op": "custom", "type": t}

func _norm_target(value):
	if value is Dictionary:
		return value
	var s := str(value)
	match s:
		"SELF", "self", "":
			return "self"
		"SELECTED", "selected", "TARGET":
			return "selected"
		"OTHER_ALLY", "other_ally":
			return "other_ally"
		_:
			return s

func _norm_condition(cond: Dictionary) -> Dictionary:
	var c: Dictionary = cond.duplicate(true)
	var t := str(c.get("type", ""))
	match t:
		"CARD_HAS_TAG":
			return {"type": "card_tag", "tag": str(c.get("tag", ""))}
		"RESOURCE_AT_LEAST":
			return {"type": "resource", "resource": str(c.get("resource", "")), "cmp": ">=", "value": int(c.get("amount", 0)), "of": "self"}
		"TARGET_IN_RANGE":
			return {"type": "in_range", "value": int(c.get("value", 0))}
		"ALL_HOOKS":
			return c
		_:
			return c

func _map_trigger(trigger: String) -> String:
	match trigger:
		"ON_GAME_START": return "battle_start"
		"ON_CARD_PLAYED": return "card_played"
		"ON_EXCLUSIVE_CARD_PLAYED": return "exclusive_card_played"
		"ON_ROUND_END": return "round_end"
		"ON_ROUND_START": return "round_start"
		"ON_TURN_START": return "turn_start"
		"ON_TURN_END": return "turn_end"
		"ON_INTERVENE": return "intervene"
		"ON_DISCARD_THREE": return "cards_discarded"
		"ON_DAMAGE_TAKEN": return "after_damage"
		"ON_KILL": return "unit_killed"
		"": return ""
		_: return trigger.to_lower()

# ---------------------------------------------------------------- 校验

func _validate() -> void:
	for cid in cards.keys():
		var c: Dictionary = cards[cid]
		if str(c.get("name", "")) == "":
			errors.append("卡牌 %s 缺少 name" % cid)
		if int(c.get("cost", 0)) < 0:
			errors.append("卡牌 %s 的 cost 不能为负" % cid)
		if int(c.get("level", 1)) < 1:
			errors.append("卡牌 %s 的 level 必须大于等于 1" % cid)
		for kw in c.get("keywords", []):
			if not keywords.has(str(kw)):
				warnings.append("卡牌 %s 引用了未定义词条 %s" % [cid, kw])
		if not (c.get("ops") is Array):
			errors.append("卡牌 %s 的 ops 必须是数组" % cid)
			continue
		for op in c["ops"]:
			_validate_op(str(cid), op)
		if c.has("reaction"):
			var r = c["reaction"]
			if not (r is Dictionary):
				errors.append("卡牌 %s 的 reaction 必须是对象" % cid)
			elif (r.get("on", []) as Array).is_empty():
				errors.append("卡牌 %s 的 reaction.on 不能为空" % cid)
	for ch_id in characters.keys():
		var ch: Dictionary = characters[ch_id]
		if str(ch.get("name", "")) == "":
			errors.append("角色 %s 缺少 name" % ch_id)
		if int(ch.get("max_hp", 0)) <= 0:
			errors.append("角色 %s 的 max_hp 必须大于 0" % ch_id)
		for tid in ch.get("traits", []):
			if not traits.has(str(tid)):
				errors.append("角色 %s 引用了不存在的特质 %s" % [ch_id, tid])
		for cid in ch.get("exclusive_cards", []):
			if not cards.has(str(cid)):
				warnings.append("角色 %s 的专属卡 %s 尚未定义" % [ch_id, cid])
		var sp := str(ch.get("_script_path", ""))
		if sp != "" and not ResourceLoader.exists(sp):
			errors.append("角色 %s 的脚本不存在：%s" % [ch_id, sp])

func _validate_op(owner: String, op) -> void:
	if not (op is Dictionary):
		errors.append("卡牌 %s 的效果条目不是对象" % owner)
		return
	var kind := str(op.get("op", ""))
	if kind == "":
		errors.append("卡牌 %s 存在缺少 op 的效果" % owner)
		return
	if kind == "custom":
		warnings.append("卡牌 %s 含未迁移的旧效果 %s" % [owner, str(op.get("type", ""))])
		return
	if not KNOWN_OPS.has(kind):
		errors.append("卡牌 %s 使用了未知效果 op=%s" % [owner, kind])
	if kind == "apply_status":
		var sid := str(op.get("status", ""))
		if sid != "" and not statuses.has(sid):
			errors.append("卡牌 %s 施加了未定义状态 %s" % [owner, sid])
	for child_key in ["options", "do", "steps"]:
		var children: Variant = op.get(child_key, [])
		if children is Array:
			for sub in children:
				_validate_op(owner, sub)
		elif op.has(child_key):
			errors.append("卡牌 %s 的效果 %s 必须是数组" % [owner, child_key])

# ---------------------------------------------------------------- 工具

func _read_json(path: String):
	var f := FileAccess.open(path, FileAccess.READ)
	if f == null:
		return null
	var parser := JSON.new()
	if parser.parse(f.get_as_text()) != OK:
		errors.append("JSON 解析失败 %s：第 %d 行 %s" % [path, parser.get_error_line(), parser.get_error_message()])
		return null
	return parser.get_data()
