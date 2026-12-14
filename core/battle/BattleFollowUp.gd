extends RefCounted
class_name BattleFollowUp
#
# 追打窗口服务：按目标记录匹配追打卡，处理目标选择、优先权交接与连锁。
# 不拥有 BattleState；所有状态和正式出牌均通过唯一 BattleKernel。
#

const MAX_CHAIN_DEPTH := 8

var kernel = null
var _active: bool = false
var _depth: int = 0
var _priority_owner := ""
var _participants: Array = []
var _records: Array = []


func setup(p_kernel) -> void:
	kernel = p_kernel


func reset() -> void:
	_active = false
	_depth = 0
	_priority_owner = ""
	_participants.clear()
	_records.clear()


func open_follow_up(triggers: Array, actor_id: String, others: Array = []) -> bool:
	if kernel == null or kernel.state == null or triggers.is_empty() or _active or kernel._ended:
		return false
	_records = _normalize_records(triggers)
	if _records.is_empty():
		return false
	_active = true
	_depth = 0
	_priority_owner = actor_id
	_participants.clear()
	_add_participant(actor_id)
	for other in others:
		_add_participant(str(other))
	_ask_window()
	return true


# 追打卡结算后，由 BattleResolution 把这张卡新产生的目标事实交回来。
# 新事实存在时继续链式窗口；没有新事实或达到深度上限则结束。
func continue_after_card(triggers: Array, actor_id: String, others: Array = []) -> void:
	if not _active:
		return
	_depth += 1
	if _depth >= MAX_CHAIN_DEPTH:
		kernel.state.log({"type": "FOLLOW_UP_CHAIN_LIMIT", "depth": _depth})
		end_follow_up()
		return
	_records = _normalize_records(triggers)
	if _records.is_empty():
		end_follow_up()
		return
	if actor_id != "" and kernel.state.is_alive(actor_id):
		_priority_owner = actor_id
	for other in others:
		_add_participant(str(other))
	_ask_window()


func _add_participant(uid: String) -> void:
	if uid != "" and kernel.state.players.has(uid) and kernel.state.is_alive(uid) and not _participants.has(uid):
		_participants.append(uid)


func _normalize_records(triggers: Array) -> Array:
	var out: Array = []
	for entry in triggers:
		if entry is Dictionary:
			var record: Dictionary = (entry as Dictionary).duplicate(true)
			record["target_id"] = str(record.get("target_id", ""))
			if not (record.get("triggers", []) is Array):
				record["triggers"] = []
			if not (record.get("effects", []) is Array):
				record["effects"] = []
			out.append(record)
		elif str(entry) != "":
			# 兼容旧调用方与旧测试：字符串触发器视为没有指定目标的全局事实。
			out.append({"target_id": "", "triggers": [str(entry)], "effects": [], "card_id": "", "card_name": ""})
	return out


func _ask_window() -> void:
	if not _active or kernel == null or kernel.state == null or kernel._ended:
		end_follow_up()
		return
	var order := _ordered_participants()
	if order.is_empty():
		end_follow_up()
		return
	_ask_at(order, 0)


func _ordered_participants() -> Array:
	var order: Array = []
	var preferred: Array = []
	for uid in _participants:
		var pid := str(uid)
		if kernel.state.is_alive(pid) and kernel.status_flag(pid, "follow_up_priority"):
			preferred.append(pid)
	# 具有「优先追打」状态的玩家先行；否则当前临时先手优先。
	for pid in preferred:
		if not order.has(pid):
			order.append(pid)
	if _priority_owner != "" and kernel.state.is_alive(_priority_owner) and not order.has(_priority_owner):
		order.append(_priority_owner)
	# 其余参与者保持座位顺序，避免多目标时按字典/触发顺序乱序。
	for pid in kernel.state.order:
		var sid := str(pid)
		if _participants.has(sid) and kernel.state.is_alive(sid) and not order.has(sid):
			order.append(sid)
	for pid in _participants:
		var sid := str(pid)
		if kernel.state.is_alive(sid) and not order.has(sid):
			order.append(sid)
	return order


func _ask_at(order: Array, index: int) -> void:
	if not _active or kernel == null or kernel.state == null or kernel._ended:
		end_follow_up()
		return
	if index >= order.size():
		end_follow_up()
		return
	var uid := str(order[index])
	if not kernel.state.is_alive(uid):
		_pass_to_next(order, index)
		return
	var candidates := _candidate_options(uid)
	if candidates.is_empty():
		_pass_to_next(order, index)
		return
	var options: Array = [{"label": "不追打"}]
	for candidate in candidates:
		var card: Dictionary = candidate["card"]
		options.append({
			"label": "追打「%s」" % str(card.get("name", candidate["card_id"])),
			"card_id": str(candidate["card_id"])
		})
	var prompt := {
		"type": "CHOOSE_OPTION",
		"kind": "FOLLOW_UP",
		"player_id": uid,
		"depth": _depth,
		"priority_owner": _priority_owner,
		"text": "有符合当前目标/效果的追打卡，是否立即打出？",
		"triggers": _records,
		"options": options
	}
	kernel.ask(prompt, func(choice: Dictionary) -> void:
		if not _active or kernel == null or kernel.state == null or kernel._ended:
			end_follow_up()
			return
		var selected := int(choice.get("index", 0))
		if selected <= 0 or selected > candidates.size():
			_pass_to_next(order, index)
			return
		_choose_target(uid, candidates[selected - 1], order, index)
	)


func _candidate_options(uid: String) -> Array:
	if kernel == null or kernel.state == null or not kernel.state.players.has(uid):
		return []
	var unit: Dictionary = kernel.state.players[uid]
	var out: Array = []
	var seen: Array = []
	for raw_id in unit.get("hand", []):
		var card_id := str(raw_id)
		if seen.has(card_id):
			continue
		seen.append(card_id)
		var card: Dictionary = kernel.content.get_card(card_id)
		if card.is_empty():
			continue
		var conditions = card.get("follow_up", [])
		if conditions is String:
			conditions = [str(conditions)]
		if not (conditions is Array) or conditions.is_empty():
			continue
		var needs_target: bool = bool(kernel.needs_pick(card))
		var targets: Array = []
		for record in _records:
			var matched := false
			for condition in conditions:
				if _record_matches(record, str(condition)):
					matched = true
					break
			if not matched:
				continue
			var target_id := _follow_up_target_for(uid, record)
			if needs_target:
				if target_id != "" and not targets.has(target_id):
					targets.append(target_id)
			elif not targets.has(""):
				targets.append("")
		if not targets.is_empty():
			out.append({"card_id": card_id, "card": card, "targets": targets, "needs_target": needs_target})
	return out


func _follow_up_target_for(uid: String, record: Dictionary) -> String:
	var source_id := str(record.get("source_id", ""))
	var affected_id := str(record.get("target_id", ""))
	if source_id == "" or affected_id == "":
		return ""
	if uid == source_id or kernel.state.team_of(uid) == kernel.state.team_of(source_id):
		return affected_id if affected_id != uid else ""
	if uid == affected_id or kernel.state.team_of(uid) == kernel.state.team_of(affected_id):
		return source_id if source_id != uid else ""
	return ""


func _record_matches(record: Dictionary, condition: String) -> bool:
	var key := condition.strip_edges()
	if key == "":
		return false
	var card_id := str(record.get("card_id", ""))
	var card_name := str(record.get("card_name", ""))
	var target_id := str(record.get("target_id", ""))
	var triggers: Array = record.get("triggers", [])
	var effects: Array = record.get("effects", [])
	if key.begins_with("card:") or key.begins_with("卡牌:"):
		var wanted := key.substr(key.find(":") + 1)
		return wanted == card_id or wanted == card_name
	if key.begins_with("effect:") or key.begins_with("效果:"):
		var wanted := key.substr(key.find(":") + 1)
		return triggers.has(wanted) or effects.has(wanted)
	if key.begins_with("target:") or key.begins_with("目标:"):
		return key.substr(key.find(":") + 1) == target_id
	return triggers.has(key) or effects.has(key) or key == card_id or key == card_name or key == target_id


func _choose_target(uid: String, candidate: Dictionary, order: Array, index: int) -> void:
	var targets: Array = candidate.get("targets", [])
	var card: Dictionary = candidate["card"]
	if not bool(candidate.get("needs_target", false)) or targets.size() <= 1:
		_play(uid, candidate, str(targets[0]) if not targets.is_empty() else "", order, index)
		return
	var options: Array = [{"label": "取消追打"}]
	for target_id in targets:
		var target: Dictionary = kernel.state.players.get(str(target_id), {})
		options.append({"label": "追打目标：%s" % str(target.get("name", target_id)), "target_id": str(target_id)})
	var prompt := {
		"type": "CHOOSE_OPTION",
		"kind": "FOLLOW_UP_TARGET",
		"player_id": uid,
		"card_id": str(candidate["card_id"]),
		"text": "「%s」可以追打多个目标，请选择一个。" % str(card.get("name", candidate["card_id"])),
		"options": options
	}
	kernel.ask(prompt, func(choice: Dictionary) -> void:
		if not _active or kernel == null or kernel.state == null or kernel._ended:
			end_follow_up()
			return
		var selected := int(choice.get("index", 0))
		if selected <= 0 or selected > targets.size():
			_pass_to_next(order, index)
			return
		_play(uid, candidate, str(targets[selected - 1]), order, index)
	)


func _play(uid: String, candidate: Dictionary, target_id: String, order: Array, index: int) -> void:
	var card_id := str(candidate["card_id"])
	kernel.state.log({"type": "FOLLOW_UP", "player": uid, "card": card_id, "target": target_id, "depth": _depth + 1})
	var played: bool = kernel.play_card(uid, card_id, target_id, {"follow_up": true, "force": true})
	if not played:
		_pass_to_next(order, index)


func _pass_to_next(order: Array, index: int) -> void:
	if index + 1 >= order.size():
		end_follow_up()
		return
	# 当前优先者没有可追打卡或主动放弃：把临时先手交给下一位参与者。
	_priority_owner = str(order[index + 1])
	_ask_at(order, index + 1)


func end_follow_up() -> void:
	reset()
