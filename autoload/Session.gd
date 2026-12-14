extends Node
#
# 会话数据：在「选人 → 构筑 → 对战」三个场景之间共享。
# 每个玩家：座位 seat、角色 id、卡组 card id 数组、队伍 team。

const MAX_DECK := 30
const MIN_DECK := 10
const MAX_COPIES := 3

# 固定四人测试阵容：跳过选人、逐人构筑与逐人调度。
const TEST_DECK := [
	"basic_attack", "basic_attack", "basic_attack",
	"guard", "guard", "guard",
	"heal", "heal",
	"dodge", "dodge",
	"spirit_bolt", "spirit_bolt", "spirit_bolt",
	"sword", "sword", "sword",
	"charge", "charge"
]

var seats: Array = []          # [{seat, name, character_id, team}]
var decks: Dictionary = {}     # {seat_index: [card_id, ...]}
var aids: Dictionary = {}       # {seat_index: aid_card_id}，援助不进入常规牌组
var selected_omens: Array = []
var start_positions: Dictionary = {}   # {player_id: grid_index}
var quick_test: bool = false

func reset() -> void:
	seats.clear()
	decks.clear()
	aids.clear()
	selected_omens.clear()
	start_positions.clear()
	quick_test = false

func start_test_match() -> void:
	reset()
	quick_test = true
	add_seat("61黑暗骑士", 0, "测试玩家 1")
	add_seat("197断魂小丑", 1, "测试玩家 2")
	add_seat("61黑暗骑士", 0, "测试玩家 3")
	add_seat("197断魂小丑", 1, "测试玩家 4")
	set_deck(0, TEST_DECK)
	set_deck(1, TEST_DECK)
	set_deck(2, TEST_DECK)
	set_deck(3, TEST_DECK)

func add_seat(character_id: String, team: int, name: String) -> void:
	seats.append({
		"seat": seats.size(),
		"name": name,
		"character_id": character_id,
		"team": team
	})

func set_deck(seat_index: int, deck: Array) -> void:
	if seat_index < 0 or seat_index >= seats.size():
		return
	decks[seat_index] = deck.duplicate(true)

func get_deck(seat_index: int) -> Array:
	return (decks.get(seat_index, []) as Array).duplicate(true)

func set_aid(seat_index: int, card_id: String) -> void:
	if seat_index < 0 or seat_index >= seats.size():
		return
	if card_id == "":
		aids.erase(seat_index)
	else:
		aids[seat_index] = card_id

func get_aid(seat_index: int) -> String:
	return str(aids.get(seat_index, ""))

func all_ready() -> bool:
	if seats.size() != 4:
		return false
	var team_counts := {0: 0, 1: 0}
	for i in range(seats.size()):
		var seat: Dictionary = seats[i]
		var cid := str(seat.get("character_id", ""))
		var team := int(seat.get("team", -1))
		if cid == "" or not decks.has(i) or team not in [0, 1]:
			return false
		var deck: Array = decks[i]
		var aid_id := get_aid(i)
		if aid_id != "":
			var aid_card := GameRegistry.get_card(aid_id) if Engine.has_singleton("GameRegistry") else {}
			if not aid_card.is_empty() and str(aid_card.get("type", "")) != "aid":
				return false
			for j in range(i):
				if int((seats[j] as Dictionary).get("team", -1)) == team and get_aid(j) == aid_id:
					return false
		if deck.size() < MIN_DECK or deck.size() > MAX_DECK:
			return false
		var copies: Dictionary = {}
		for card_id in deck:
			var id := str(card_id)
			if id == "":
				return false
			copies[id] = int(copies.get(id, 0)) + 1
			if int(copies[id]) > MAX_COPIES:
				return false
		team_counts[team] += 1
	return team_counts[0] == 2 and team_counts[1] == 2
