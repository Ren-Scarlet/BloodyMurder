extends RefCounted
class_name BattleCardPlay
#
# 卡牌行动事务：预检、费用/牌区提交、延迟队列与结算入口。
# 规则查询交给 BattleCardRules；单卡响应/效果时序交给 BattleResolution。
# 不持有 BattleState 副本，唯一状态仍由 BattleKernel 持有。
#
const BattleResolutionScript = preload("res://core/battle/BattleResolution.gd")
const BattleOpsScript = preload("res://core/battle/BattleOps.gd")

var kernel = null

func setup(p_kernel) -> void:
	kernel = p_kernel

func play_card(pid: String, card_id: String, target_id: String = "", play_ctx: Dictionary = {}) -> bool:
	var state = kernel.state
	if state == null or not kernel.is_running() or not state.players.has(pid):
		return false
	var unit: Dictionary = state.players[pid]
	if not (unit.get("hand", []) as Array).has(card_id):
		return false
	var card: Dictionary = kernel.content.get_card(card_id)
	if card.is_empty():
		kernel.warn("卡牌不存在: " + card_id)
		return false
	card = kernel._derived_card(pid, card).duplicate(true)
	var gate_ctx := {
		"source_id": pid, "owner_id": pid, "target_id": target_id,
		"card": card, "active_card": card, "active_card_owner": pid,
		"follow_up": bool(play_ctx.get("follow_up", false)),
		"state": state, "api": kernel
	}
	if not can_play_now(pid, card, gate_ctx, play_ctx):
		return false
	if not kernel._card_playable(pid, card):
		return false
	var required_level := int(card.get("level", 1))
	if int(unit.get("level", 1)) < required_level:
		state.log({"type": "PLAY_REJECTED", "player": pid, "card": card_id, "reason": "level"})
		return false
	var cost: int = kernel.cost_of(pid, card)
	if not kernel._can_pay(pid, card, cost):
		state.log({"type": "PLAY_REJECTED", "player": pid, "card": card_id, "reason": "cost"})
		return false
	if (unit.get("sealed_cards", []) as Array).has(card_id):
		card = card.duplicate(true)
		card["ops"] = []
		card["sealed"] = true
		state.log({"type": "CARD_SEALED", "player": pid, "card": card_id})
	var ctx := {
		"source_id": pid, "owner_id": pid, "target_id": target_id,
		"card": card, "active_card": card, "active_card_owner": pid,
		"derived": bool(card.get("derived", false)),
		"follow_up": bool(play_ctx.get("follow_up", false)),
		"state": state
	}
	if play_ctx.has("move_choice"):
		ctx["move_choice"] = play_ctx["move_choice"]
	var move_anchor_selector: Variant = null
	for op in card.get("ops", []):
		if op is Dictionary and str(op.get("op", "")) == "move" and op.has("anchor_selector"):
			move_anchor_selector = op.get("anchor_selector")
			break
	if move_anchor_selector != null:
		var anchor_targets: Array = kernel.resolve_targets(move_anchor_selector, ctx)
		if target_id == "" or not anchor_targets.has(target_id):
			return false
		ctx["targets"] = anchor_targets
	elif kernel._card_needs_target(card):
		var targets: Array = kernel.resolve_targets(card.get("target", "others"), ctx)
		if targets.is_empty():
			return false
		if target_id != "" and not targets.has(target_id) and not kernel._uses_line(card):
			return false
		ctx["targets"] = targets
	else:
		ctx["targets"] = [target_id] if target_id != "" else []
	if bool(card.get("once_per_turn", false)) and not kernel._consume_limit(pid, "card:%s" % card_id, {"per_turn": 1}):
		state.log({"type": "PLAY_REJECTED", "player": pid, "card": card_id, "reason": "once_per_turn"})
		return false
	if bool(play_ctx.get("special", false)):
		kernel._consume_limit(pid, "special_play", {"per_turn": 1})
	BattleOpsScript.snapshot_card_modifiers(kernel, pid, card)
	pay_cost(pid, card, cost)
	(unit["hand"] as Array).erase(card_id)
	if bool(kernel.keyword_policy(card, ctx, "remove_from_game", false)):
		var removed: Array = unit.get("removed", [])
		removed.append(card_id)
		unit["removed"] = removed
		state.log({"type": "CARD_REMOVED", "player": pid, "card": card_id})
	else:
		(unit["discard"] as Array).append(card_id)
	state.log({"type": "PLAY_CARD", "player": pid, "card": card_id, "target": target_id})
	var played_targets: Array = ctx.get("targets", [])
	kernel.note_card_played(pid, card, target_id, played_targets)
	kernel.close_charge_window(pid, "card")
	if bool(kernel.keyword_policy(card, ctx, "delay", false)):
		kernel.emit_event("card_played", ctx)
		(unit.get("pending", []) as Array).append({
			"card_id": card_id, "target_id": target_id, "card": card
		})
		state.log({"type": "CARD_DELAYED", "player": pid, "card": card_id})
		kernel.changed.emit()
		if bool(play_ctx.get("follow_up", false)):
			kernel.end_follow_up()
		return true
	flush_pending(pid, ctx)
	ctx["played_card_id"] = card_id
	var flip_page = card.get("flip_page", {})
	var has_flip_page := bool(kernel.keyword_policy(card, ctx, "flip_page", false)) and flip_page is Dictionary and not (flip_page as Dictionary).is_empty()
	ctx["flip_page_pending"] = has_flip_page
	var resolution = BattleResolutionScript.new()
	resolution.setup(kernel, pid, card, ctx)
	resolution.run()
	if has_flip_page and not resolution.cancelled:
		var flip_card: Dictionary = (flip_page as Dictionary).duplicate(true)
		flip_card["id"] = str(card.get("id", card_id)) + "::page2"
		flip_card["name"] = str(flip_card.get("name", str(card.get("name", "演出卡")) + "（第二页）"))
		flip_card["cost"] = 0
		flip_card["level"] = int(flip_card.get("level", card.get("level", 1)))
		if not flip_card.has("type"):
			flip_card["type"] = "ability"
		if not flip_card.has("target"):
			flip_card["target"] = card.get("target", "self")
		if not flip_card.has("ops"):
			flip_card["ops"] = []
		var flip_ctx := ctx.duplicate(true)
		flip_ctx["card"] = flip_card
		flip_ctx["active_card"] = flip_card
		flip_ctx["active_card_owner"] = pid
		flip_ctx["target_id"] = target_id
		flip_ctx["targets"] = ctx.get("targets", [])
		flip_ctx["flip_page_pending"] = false
		flip_ctx["follow_up"] = false
		var flip_resolution = BattleResolutionScript.new()
		flip_resolution.setup(kernel, pid, flip_card, flip_ctx)
		flip_resolution.run()
	return true

func can_play_now(pid: String, card: Dictionary, ctx: Dictionary, play_ctx: Dictionary) -> bool:
	if kernel.no_instant_effects_active() and bool(kernel.keyword_policy(card, ctx, "instant", false)):
		return false
	if kernel._can_act(pid):
		return true
	if bool(play_ctx.get("force", false)):
		return kernel.state.is_alive(pid)
	if not kernel.state.is_alive(pid) or kernel.state.phase == "RESOLVE":
		return false
	if not bool(kernel.keyword_policy(card, ctx, "special_play", false)):
		return false
	var special_when = card.get("special_when", null)
	if special_when != null and not kernel.check(special_when, ctx):
		return false
	var limits = kernel.state.players[pid].get("limits", {}).get("turn", {})
	if limits is Dictionary and int(limits.get("special_play", 0)) >= 1:
		return false
	play_ctx["special"] = true
	return true

func pay_cost(pid: String, card: Dictionary, cost: int) -> void:
	var unit: Dictionary = kernel.state.players[pid]
	unit["energy"] = maxi(0, int(unit.get("energy", 0)) - cost)
	var resource_cost: Dictionary = kernel.resource_cost_of(card)
	if not resource_cost.is_empty():
		var resources: Dictionary = unit.get("resources", {})
		for key in resource_cost.keys():
			resources[str(key)] = int(resources.get(str(key), 0)) - int(resource_cost[key])
		unit["resources"] = resources
		kernel.state.log({"type": "RESOURCE_PAID", "player": pid, "resource": resource_cost})

func flush_pending(pid: String, base_ctx: Dictionary) -> void:
	var unit: Dictionary = kernel.state.players[pid]
	var pending: Array = unit.get("pending", [])
	if pending.is_empty():
		return
	var queued: Array = pending.duplicate()
	pending.clear()
	unit["pending"] = pending
	for entry in queued:
		var pending_card: Dictionary = (entry as Dictionary).get("card", {})
		if pending_card.is_empty():
			continue
		var pending_ctx := base_ctx.duplicate(true)
		pending_ctx["target_id"] = str((entry as Dictionary).get("target_id", ""))
		pending_ctx["card"] = pending_card
		pending_ctx["active_card"] = pending_card
		pending_ctx["owner_id"] = pid
		pending_ctx["source_id"] = pid
		pending_ctx["pending_resolve"] = true
		kernel.state.log({"type": "CARD_DELAY_RESOLVE", "player": pid, "card": str((entry as Dictionary).get("card_id", ""))})
		var resolution = BattleResolutionScript.new()
		resolution.setup(kernel, pid, pending_card, pending_ctx)
		resolution.run_immediate()
