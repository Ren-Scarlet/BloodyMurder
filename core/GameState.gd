extends RefCounted
class_name GameState

var players: Dictionary = {}
var deck: Array[String] = []
var discard: Array[String] = []
var weather: String = ""
var weather_deck: Array[String] = []
var round: int = 1
var phase: String = "ACTION"
var current_player_index: int = 0
var action_log: Array[Dictionary] = []
var rng_seed: int = 0
var _rng: RandomNumberGenerator

func _init() -> void:
	rng_seed = int(Time.get_unix_time_from_system())
	_rng = RandomNumberGenerator.new()
	_rng.seed = rng_seed

func add_player(id: String, character_id: String, team: int, name: String) -> void:
	var char_def := GameRegistry.get_character(character_id)
	var max_hp := int(char_def.get("max_hp", 10))
	players[id] = {
		"id": id,
		"name": name,
		"character_id": character_id,
		"team": team,
		"hp": max_hp,
		"max_hp": max_hp,
		"energy": 4,
		"level": int(char_def.get("level", 1)),
		"exp": 0,
		"wins": 0,
		"position": 0,
		"hand": [],
		"discard": [],
		"set_aside": [],
		"resources": char_def.get("resources", {}).duplicate(true),
		"statuses": {},
		"modifiers": [],
		"ability_uses": {}
	}

func player_ids() -> Array:
	return players.keys()

func current_player_id() -> String:
	var ids := player_ids()
	if ids.is_empty():
		return ""
	return str(ids[current_player_index % ids.size()])

func draw(player_id: String, count: int) -> void:
	if not players.has(player_id):
		return
	var hand: Array = players[player_id]["hand"]
	for _i in range(count):
		if deck.is_empty():
			if discard.is_empty():
				break
			deck = discard.duplicate()
			discard.clear()
			shuffle_deck()
		if deck.is_empty():
			break
		hand.append(deck.pop_back())

# 调度手牌：把指定手牌放到一旁，抽等量新牌，再把放一旁的洗回牌库。
# discard_indices 是手牌里的下标数组（调用方按选中顺序收集）。
func mulligan(player_id: String, discard_indices: Array) -> int:
	if not players.has(player_id):
		return 0
	var hand: Array = players[player_id]["hand"]
	var aside: Array[String] = []
	# 从大到小移除，避免下标偏移
	var sorted: Array = discard_indices.duplicate()
	sorted.sort()
	sorted.reverse()
	for idx in sorted:
		var i := int(idx)
		if i >= 0 and i < hand.size():
			aside.append(str(hand[i]))
			hand.remove_at(i)
	# 抽等量新牌
	draw(player_id, aside.size())
	# 放一旁的洗回牌库
	for cid in aside:
		deck.append(cid)
	shuffle_deck()
	return aside.size()

# 随机抽一张天气卡；牌库空了则重新装填后再抽。
func draw_weather() -> String:
	if weather_deck.is_empty():
		_reload_weather_deck()
	if weather_deck.is_empty():
		weather = ""
		return weather
	weather = weather_deck.pop_back()
	return weather

func _reload_weather_deck() -> void:
	weather_deck.clear()
	var file := FileAccess.open("res://data/weather.json", FileAccess.READ)
	if file == null:
		return
	var json := JSON.new()
	if json.parse(file.get_as_text()) != OK:
		return
	var data = json.get_data()
	if data is Array:
		for entry in data:
			if entry is Dictionary:
				weather_deck.append(str(entry.get("name", "")))
	_shuffle_array(weather_deck)

func _shuffle_array(arr: Array) -> void:
	for i in range(arr.size() - 1, 0, -1):
		var j := _rng.randi_range(0, i)
		var tmp = arr[i]
		arr[i] = arr[j]
		arr[j] = tmp

func spend_energy(player_id: String, amount: int) -> bool:
	if not players.has(player_id):
		return false
	var p: Dictionary = players[player_id]
	var current := int(p.get("energy", 0))
	if current < amount:
		return false
	p["energy"] = current - amount
	return true

func remove_from_hand(player_id: String, card_id: String) -> bool:
	if not players.has(player_id):
		return false
	var hand: Array = players[player_id]["hand"]
	if not hand.has(card_id):
		return false
	hand.erase(card_id)
	return true

func shuffle_deck() -> void:
	for i in range(deck.size() - 1, 0, -1):
		var j := _rng.randi_range(0, i)
		var tmp = deck[i]
		deck[i] = deck[j]
		deck[j] = tmp

func serialize() -> Dictionary:
	return {
		"players": players.duplicate(true),
		"deck": deck.duplicate(),
		"discard": discard.duplicate(),
		"weather": weather,
		"weather_deck": weather_deck.duplicate(),
		"round": round,
		"phase": phase,
		"current_player_index": current_player_index,
		"action_log": action_log.duplicate(true),
		"rng_seed": rng_seed
	}

func deserialize(data: Dictionary) -> void:
	players = data.get("players", {}).duplicate(true)
	deck.clear()
	for card_id in data.get("deck", []):
		deck.append(str(card_id))
	discard.clear()
	for card_id in data.get("discard", []):
		discard.append(str(card_id))
	weather = str(data.get("weather", ""))
	weather_deck.clear()
	for w in data.get("weather_deck", []):
		weather_deck.append(str(w))
	round = int(data.get("round", 1))
	phase = str(data.get("phase", "ACTION"))
	current_player_index = int(data.get("current_player_index", 0))
	action_log.clear()
	for entry in data.get("action_log", []):
		if entry is Dictionary:
			action_log.append(entry)
	rng_seed = int(data.get("rng_seed", 0))
	_rng.seed = rng_seed
