extends RefCounted
class_name BattleFollowUp
#
# 追打窗口服务：负责候选查找、优先顺序、询问与追打出牌。
# 不拥有 BattleState；所有状态和正式出牌均通过唯一 BattleKernel。
#
var kernel = null
var _active: bool = false

func setup(p_kernel) -> void:
	kernel = p_kernel

func reset() -> void:
	_active = false

func open_follow_up(triggers: Array, actor_id: String, others: Array = []) -> bool:
	if kernel == null or kernel.state == null or triggers.is_empty() or _active or kernel._ended:
		return false
	var order: Array = [actor_id]
	for other in others:
		var uid := str(other)
		if uid != actor_id and not order.has(uid):
			order.append(uid)
	var prioritized: Array = []
	for uid in order:
		if kernel.status_flag(str(uid), "follow_up_priority"):
			prioritized.append(str(uid))
	for uid in order:
		if not prioritized.has(str(uid)):
			prioritized.append(str(uid))
	_active = true
	_ask_at(prioritized, 0, triggers.duplicate(), actor_id)
	return true

func _ask_at(order: Array, index: int, triggers: Array, actor_id: String) -> void:
	if kernel == null or kernel.state == null or kernel._ended or index >= order.size():
		_active = false
		return
	var uid := str(order[index])
	if not kernel.state.is_alive(uid):
		_ask_at(order, index + 1, triggers, actor_id)
		return
	var card_id := _candidate(uid, triggers)
	if card_id == "":
		_ask_at(order, index + 1, triggers, actor_id)
		return
	var card: Dictionary = kernel.content.get_card(card_id)
	var prompt := {
		"type": "CHOOSE_OPTION",
		"kind": "FOLLOW_UP",
		"player_id": uid,
		"text": "可以追打，是否立即打出「%s」？" % str(card.get("name", card_id)),
		"triggers": triggers,
		"options": [
			{"label": "不追打"},
			{"label": "追打", "card_id": card_id}
		]
	}
	kernel.ask(prompt, func(choice: Dictionary) -> void:
		if kernel == null or kernel.state == null or kernel._ended:
			_active = false
			return
		if int(choice.get("index", 0)) == 1:
			kernel.state.log({"type": "FOLLOW_UP", "player": uid, "card": card_id})
			var played: bool = kernel.play_card(uid, card_id, _target(uid, triggers), {"follow_up": true, "force": true})
			if played:
				return
		_ask_at(order, index + 1, triggers, actor_id)
	)

func _candidate(uid: String, triggers: Array) -> String:
	if kernel == null or kernel.state == null or not kernel.state.players.has(uid):
		return ""
	var unit: Dictionary = kernel.state.players[uid]
	for card_id in unit.get("hand", []):
		var card: Dictionary = kernel.content.get_card(str(card_id))
		if card.is_empty():
			continue
		for trigger in card.get("follow_up", []):
			if triggers.has(str(trigger)):
				return str(card_id)
	return ""

func _target(uid: String, triggers: Array) -> String:
	for trigger in triggers:
		var target_id := str(trigger)
		if kernel.state.players.has(target_id) and target_id != uid and kernel.state.is_alive(target_id):
			return target_id
	return ""

func end_follow_up() -> void:
	_active = false
