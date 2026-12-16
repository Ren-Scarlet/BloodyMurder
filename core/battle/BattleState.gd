extends RefCounted
class_name BattleState
#
# 战斗状态：只存数据，不含规则。
#
# 设计约束（给未来的自己）：
# 1. 所有字段必须是 JSON 可序列化的（Dictionary / Array / int / float / String / bool）。
# 2. 所有随机数必须走 rng()，这样「种子 + 操作序列」就能完整回放与断线重连。
# 3. 规则逻辑不要写在这里，写到 BattleKernel / BattleOps；状态只回答「现在是什么」。
#
# 单位（player）字段说明见 docs/战斗框架.md。

const GRID_COLS := 17
const GRID_ROWS := 15

var players: Dictionary = {}      # id -> 单位字典（兼容旧 UI 的命名）
var aids: Dictionary = {}          # owner_id -> {card_id, team, owner_id, cooldown_remaining}
var order: Array = []             # 出手顺序（id 数组），也是事件遍历顺序
var round: int = 1
var turn_index: int = 0
var phase: String = "ACTION"
var weather: String = ""
var weather_deck: Array = []
var action_log: Array = []
var seq: int = 0
var rng_seed: int = 0
var winner_team: int = -1
var cols: int = GRID_COLS
var rows: int = GRID_ROWS
var hand_limit: int = 10          # 手牌上限，超出部分直接进弃牌堆（燃烧）
var omens: Array = []             # 本局令咒 id，用于回放与展示
var domains: Array = []           # 领域：[{owner, center, radius, open, duration}]
var _rng := RandomNumberGenerator.new()

func _init(p_seed: int = 0) -> void:
	rng_seed = p_seed if p_seed != 0 else int(Time.get_unix_time_from_system())
	_rng.seed = rng_seed

# ---------------------------------------------------------------- 单位

func add_player(id: String, character_id: String, team: int, name: String, character: Dictionary) -> Dictionary:
	var max_hp := int(character.get("max_hp", 10))
	var level := int(character.get("level", 1))
	var base_energy := int(character.get("energy_max", 3 + level))
	var unit := {
		"id": id,
		"name": name,
		"character_id": character_id,
		"team": team,
		"alive": true,
		"position": int(character.get("start_position", 0)),
		"hp": max_hp,
		"max_hp": max_hp,
		"shield": 0,
		"energy": base_energy,
		"max_energy": base_energy,
		"move_points": int(character.get("move", 3)),
		"move_remaining": int(character.get("move", 3)),
		"level": level,
		"exp": 0,
		"wins": 0,
		"resources": (character.get("resources", {}) as Dictionary).duplicate(true),
		"hand": [],
		"deck": [],
		"discard": [],
		"set_aside": [],
		"removed": [],
		"statuses": {},
		"modifiers": [],
		"traits": (character.get("traits", []) as Array).duplicate(),
		"limits": {"turn": {}, "round": {}, "battle": {}},
		"script_state": {},
		"flags": {},
		"sealed_cards": [],      # 被封印的卡（打出时失去所有效果）
		"pending": [],           # 延迟：等下一个打牌时点才结算的卡
		"is_clone": false,       # 分身：视为一个目标，但不占出手顺位
		"clone_owner": ""
	}
	players[id] = unit
	if not order.has(id):
		order.append(id)
	return unit

func player_ids() -> Array:
	return order.duplicate()

func alive_ids() -> Array:
	var ids: Array = []
	for pid in order:
		if is_alive(str(pid)):
			ids.append(str(pid))
	return ids

func is_alive(pid: String) -> bool:
	return players.has(pid) and bool(players[pid].get("alive", false))

func current_player_id() -> String:
	if order.is_empty():
		return ""
	return str(order[turn_index % order.size()])

func team_of(pid: String) -> int:
	if not players.has(pid):
		return -1
	return int(players[pid].get("team", 0))

func allies_of(pid: String, include_self: bool = true) -> Array:
	var team := team_of(pid)
	var ids: Array = []
	for other in order:
		var oid := str(other)
		if not is_alive(oid):
			continue
		if not include_self and oid == pid:
			continue
		if team_of(oid) == team:
			ids.append(oid)
	return ids

func enemies_of(pid: String) -> Array:
	var team := team_of(pid)
	var ids: Array = []
	for other in order:
		var oid := str(other)
		if is_alive(oid) and team_of(oid) != team:
			ids.append(oid)
	return ids

# 分身：由某个单位生成的、被视为独立目标的单位。
func clones_of(pid: String) -> Array:
	var out: Array = []
	for other in order:
		var oid := str(other)
		if not is_alive(oid):
			continue
		var u: Dictionary = players[oid]
		if bool(u.get("is_clone", false)) and str(u.get("clone_owner", "")) == pid:
			out.append(oid)
	return out

func is_clone(pid: String) -> bool:
	return players.has(pid) and bool(players[pid].get("is_clone", false))

# 领域：某个格子在哪些领域里（用于「无法离开领域」「领域外无法影响领域内」）
func domain_of_cell(pos: int) -> Array:
	var out: Array = []
	for d in domains:
		if not (d is Dictionary):
			continue
		var center := int((d as Dictionary).get("center", -1))
		var radius := int((d as Dictionary).get("radius", 0))
		if center < 0:
			continue
		if distance(center, pos) <= radius:
			out.append(d)
	return out

func domains_covering(pid: String) -> Array:
	if not players.has(pid):
		return []
	return domain_of_cell(int(players[pid].get("position", -1)))

# ---------------------------------------------------------------- 位置 / 距离

func cell_of(pos: int) -> Vector2i:
	return Vector2i(pos % cols, int(pos / cols))

func pos_of(cell: Vector2i) -> int:
	return cell.y * cols + cell.x

func in_bounds(cell: Vector2i) -> bool:
	return cell.x >= 0 and cell.x < cols and cell.y >= 0 and cell.y < rows

func distance(a: int, b: int) -> int:
	var ca := cell_of(a)
	var cb := cell_of(b)
	return absi(ca.x - cb.x) + absi(ca.y - cb.y)

func is_cell_free(pos: int) -> bool:
	for pid in order:
		var u: Dictionary = players[pid]
		if bool(u.get("alive", false)) and int(u.get("position", -1)) == pos:
			return false
	return true

func nearest_free_cell(origin: int, preferred: int) -> int:
	if in_bounds(cell_of(preferred)) and is_cell_free(preferred):
		return preferred
	var oc := cell_of(origin)
	for ring in range(1, cols + rows):
		for dx in range(-ring, ring + 1):
			for dy in [-ring, ring]:
				var c := Vector2i(oc.x + dx, oc.y + dy)
				if in_bounds(c) and is_cell_free(pos_of(c)):
					return pos_of(c)
		for dy in range(-ring + 1, ring):
			for dx in [-ring, ring]:
				var c := Vector2i(oc.x + dx, oc.y + dy)
				if in_bounds(c) and is_cell_free(pos_of(c)):
					return pos_of(c)
	return origin

# ---------------------------------------------------------------- 随机

func rng() -> RandomNumberGenerator:
	return _rng

func rng_range(from: int, to: int) -> int:
	return _rng.randi_range(from, to)

func rng_pick(arr: Array):
	if arr.is_empty():
		return null
	return arr[_rng.randi_range(0, arr.size() - 1)]

func shuffle(arr: Array) -> void:
	for i in range(arr.size() - 1, 0, -1):
		var j := _rng.randi_range(0, i)
		var tmp = arr[i]
		arr[i] = arr[j]
		arr[j] = tmp

# ---------------------------------------------------------------- 牌堆

func draw(pid: String, count: int) -> Array:
	var drawn: Array = []
	if not players.has(pid):
		return drawn
	var u: Dictionary = players[pid]
	var burned := 0
	for _i in range(maxi(0, count)):
		if (u["deck"] as Array).is_empty():
			if (u["discard"] as Array).is_empty():
				break
			u["deck"] = (u["discard"] as Array).duplicate()
			u["discard"].clear()
			shuffle(u["deck"])
		if (u["deck"] as Array).is_empty():
			break
		var cid = (u["deck"] as Array).pop_back()
		(u["hand"] as Array).append(cid)
		drawn.append(cid)
		# 手牌上限：超出部分直接烧掉，避免无限囤牌
		if hand_limit > 0:
			while (u["hand"] as Array).size() > hand_limit:
				var overflow = (u["hand"] as Array).pop_back()
				(u["discard"] as Array).append(overflow)
				drawn.erase(overflow)
				burned += 1
	if burned > 0:
		self.log({"type": "HAND_OVERFLOW", "player": pid, "count": burned})
	return drawn

func discard_from_hand(pid: String, card_id: String) -> bool:
	if not players.has(pid):
		return false
	var u: Dictionary = players[pid]
	if not (u["hand"] as Array).has(card_id):
		return false
	(u["hand"] as Array).erase(card_id)
	(u["discard"] as Array).append(card_id)
	return true

func mulligan(pid: String, indices: Array) -> int:
	if not players.has(pid):
		return 0
	var u: Dictionary = players[pid]
	var hand: Array = u["hand"]
	var aside: Array = []
	var sorted: Array = indices.duplicate()
	sorted.sort()
	sorted.reverse()
	for idx in sorted:
		var i := int(idx)
		if i >= 0 and i < hand.size():
			aside.append(hand[i])
			hand.remove_at(i)
	# 抽等量新牌，放一旁的洗回牌库
	draw(pid, aside.size())
	for cid in aside:
		(u["deck"] as Array).append(cid)
	shuffle(u["deck"])
	return aside.size()

func draw_weather(weather_names: Array) -> String:
	if weather_names.is_empty():
		weather = ""
		return weather
	if weather_deck.is_empty():
		weather_deck = weather_names.duplicate()
		shuffle(weather_deck)
	weather = str(weather_deck.pop_back())
	return weather

# ---------------------------------------------------------------- 记录

func log(entry: Dictionary) -> void:
	seq += 1
	var e := entry.duplicate(true)
	e["seq"] = seq
	e["round"] = round
	action_log.append(e)
	# 日志只保留最近 400 条，避免长局状态膨胀；回放依赖操作序列而非日志。
	while action_log.size() > 400:
		action_log.pop_front()

# ---------------------------------------------------------------- 序列化

func serialize() -> Dictionary:
	var cur := current_player_id()
	var cur_unit: Dictionary = players.get(cur, {})
	return {
		"players": players.duplicate(true),
		"aids": aids.duplicate(true),
		"order": order.duplicate(),
		"deck": (cur_unit.get("deck", []) as Array).duplicate(),
		"discard": (cur_unit.get("discard", []) as Array).duplicate(),
		"removed": (cur_unit.get("removed", []) as Array).duplicate(),
		"weather": weather,
		"weather_deck": weather_deck.duplicate(),
		"round": round,
		"phase": phase,
		"current_player_index": turn_index,
		"action_log": action_log.duplicate(true),
		"rng_seed": rng_seed,
		"rng_state": _rng.state,
		"seq": seq,
		"winner_team": winner_team,
		"cols": cols,
		"rows": rows,
		"hand_limit": hand_limit,
		"omens": omens.duplicate(),
		"domains": domains.duplicate(true)
	}

func deserialize(data: Dictionary) -> void:
	players = (data.get("players", {}) as Dictionary).duplicate(true)
	aids = (data.get("aids", {}) as Dictionary).duplicate(true)
	order.clear()
	for pid in data.get("order", players.keys()):
		order.append(str(pid))
	round = int(data.get("round", 1))
	turn_index = int(data.get("current_player_index", 0))
	phase = str(data.get("phase", "ACTION"))
	weather = str(data.get("weather", ""))
	weather_deck.clear()
	for w in data.get("weather_deck", []):
		weather_deck.append(str(w))
	action_log.clear()
	for entry in data.get("action_log", []):
		if entry is Dictionary:
			action_log.append(entry)
	seq = int(data.get("seq", 0))
	rng_seed = int(data.get("rng_seed", 0))
	if data.has("rng_state"):
		_rng.state = int(data.get("rng_state", 0))
	else:
		_rng.seed = rng_seed
	winner_team = int(data.get("winner_team", -1))
	cols = int(data.get("cols", GRID_COLS))
	rows = int(data.get("rows", GRID_ROWS))
	hand_limit = int(data.get("hand_limit", 10))
	omens.clear()
	for o in data.get("omens", []):
		omens.append(str(o))
	domains.clear()
	for d in data.get("domains", []):
		if d is Dictionary:
			domains.append((d as Dictionary).duplicate(true))
