extends Node

signal loaded()

const RES_CHARACTERS := "res://characters"
const USER_CHARACTERS := "user://characters"
const DATA_DIR := "res://data"

var cards: Dictionary = {}
var abilities: Dictionary = {}
var characters: Dictionary = {}

func _ready() -> void:
	load_all()

func load_all() -> void:
	cards = _load_json(DATA_DIR + "/cards.json")
	abilities = _load_json(DATA_DIR + "/abilities.json")
	characters.clear()
	_load_character_root(RES_CHARACTERS)
	_load_character_root(USER_CHARACTERS)
	loaded.emit()

func _load_character_root(root: String) -> void:
	var dir := DirAccess.open(root)
	if dir == null:
		return
	dir.list_dir_begin()
	var entry := dir.get_next()
	while entry != "":
		if dir.current_is_dir() and not entry.begins_with("."):
			var path := root.path_join(entry).path_join("character.json")
			var data := _load_json(path)
			if not data.is_empty() and data.has("id"):
				data["_root"] = root.path_join(entry)
				characters[data["id"]] = data
		entry = dir.get_next()
	dir.list_dir_end()

func get_card(id: String) -> Dictionary:
	return cards.get(id, {})

func get_ability(id: String) -> Dictionary:
	return abilities.get(id, {})

func get_character(id: String) -> Dictionary:
	return characters.get(id, {})

func all_card_ids() -> Array:
	return cards.keys()

func _load_json(path: String) -> Dictionary:
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		push_warning("无法读取 JSON: " + path)
		return {}
	var json := JSON.new()
	var err := json.parse(file.get_as_text())
	if err != OK:
		push_error("JSON 解析失败: %s，第 %d 行" % [path, json.get_error_line()])
		return {}
	var data = json.get_data()
	return data if data is Dictionary else {}
