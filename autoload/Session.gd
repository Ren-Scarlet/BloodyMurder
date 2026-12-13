extends Node
#
# 会话数据：在「选人 → 构筑 → 对战」三个场景之间共享。
# 每个玩家：座位 seat、角色 id、卡组 card id 数组、队伍 team。

const MAX_DECK := 30
const MIN_DECK := 10
const MAX_COPIES := 3

var seats: Array = []          # [{seat, name, character_id, team}]
var decks: Dictionary = {}     # {character_id: [card_id, ...]}
var selected_omens: Array = []
var start_positions: Dictionary = {}   # {character_id: grid_index}

func reset() -> void:
	seats.clear()
	decks.clear()
	selected_omens.clear()
	start_positions.clear()

func add_seat(character_id: String, team: int, name: String) -> void:
	seats.append({
		"seat": seats.size(),
		"name": name,
		"character_id": character_id,
		"team": team
	})

func set_deck(character_id: String, deck: Array) -> void:
	decks[character_id] = deck.duplicate()

func get_deck(character_id: String) -> Array:
	return decks.get(character_id, [])

func all_ready() -> bool:
	if seats.size() < 2:
		return false
	for s in seats:
		var cid := str((s as Dictionary).get("character_id", ""))
		if cid == "" or not decks.has(cid):
			return false
	return true
