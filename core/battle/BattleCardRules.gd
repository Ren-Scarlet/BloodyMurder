extends RefCounted
class_name BattleCardRules
#
# 卡牌静态/动态规则查询：派生形态、目标点选、费用与可支付性。
# 不持有状态副本；状态与条件查询统一通过 BattleKernel。
#
var kernel = null

func setup(p_kernel) -> void:
	kernel = p_kernel

func needs_pick(card: Dictionary) -> bool:
	return pick_selector(card) != null

func pick_selector(card: Dictionary):
	var selector = card.get("target", "self")
	if selector_needs_pick(selector):
		return selector
	return find_pick_selector(card.get("ops", []), 0)

func selector_needs_pick(selector) -> bool:
	if selector is Dictionary:
		return str(selector.get("side", "enemy")) != "self" and str(selector.get("select", "single")) == "single"
	return str(selector) in ["selected", "target"]

func find_pick_selector(ops: Array, forward_distance: int):
	var moved := forward_distance
	for entry in ops:
		if not (entry is Dictionary):
			continue
		var op: Dictionary = entry
		var anchor_selector = op.get("anchor_selector", null)
		if anchor_selector != null and selector_needs_pick(anchor_selector):
			if anchor_selector is Dictionary and moved > 0 and anchor_selector.has("range"):
				var adjusted_anchor: Dictionary = anchor_selector.duplicate(true)
				var anchor_range := int(adjusted_anchor.get("range", -1))
				if anchor_range >= 0:
					adjusted_anchor["range"] = anchor_range + moved
				return adjusted_anchor
			return anchor_selector
		var selector = op.get("target", null)
		if selector != null and selector_needs_pick(selector):
			if selector is Dictionary and moved > 0 and selector.has("range"):
				var adjusted: Dictionary = selector.duplicate(true)
				var original_range := int(adjusted.get("range", -1))
				if original_range >= 0:
					adjusted["range"] = original_range + moved
				return adjusted
			return selector
		if str(op.get("op", "")) == "move":
			var mode := str(op.get("mode", "dash"))
			if mode in ["forward", "toward"]:
				moved += maxi(0, int(op.get("distance", 1)))
		if str(op.get("op", "")) == "sequence":
			var nested = find_pick_selector(op.get("steps", []), moved)
			if nested != null:
				return nested
		if str(op.get("op", "")) == "ask":
			var nested_ask = find_pick_selector(op.get("do", []), moved)
			if nested_ask != null:
				return nested_ask
	return null

func uses_line(card: Dictionary) -> bool:
	var selector = card.get("target", null)
	if selector is Dictionary and bool((selector as Dictionary).get("line", false)):
		return true
	for op in card.get("ops", []):
		if not (op is Dictionary):
			continue
		var child_selector = (op as Dictionary).get("target", null)
		if child_selector is Dictionary and bool((child_selector as Dictionary).get("line", false)):
			return true
	return false

func derived_card(pid: String, card: Dictionary) -> Dictionary:
	var out: Dictionary = card
	var copied := false
	var derive = card.get("derive", null)
	if derive is Dictionary:
		var derive_ctx := {"source_id": pid, "owner_id": pid, "card": card, "state": kernel.state, "api": kernel}
		if not derive.has("when") or kernel.check(derive["when"], derive_ctx):
			out = card.duplicate(true)
			copied = true
			out["name"] = str(derive.get("name", out.get("name", "")))
			var keywords: Array = (out.get("keywords", []) as Array).duplicate()
			for keyword in derive.get("add_keywords", []):
				if not keywords.has(str(keyword)):
					keywords.append(str(keyword))
			out["keywords"] = keywords
			var ops: Array = (out.get("ops", []) as Array).duplicate()
			ops.append_array(derive.get("add_ops", []))
			out["ops"] = ops
			var hooks: Array = (out.get("hooks", []) as Array).duplicate()
			hooks.append_array(derive.get("hooks", []))
			out["hooks"] = hooks
			out["derived"] = true
	if card.get("conditionals") is Array:
		var conditional_ctx := {"source_id": pid, "owner_id": pid, "card": card, "state": kernel.state, "api": kernel}
		var extra: Array = []
		for conditional in card["conditionals"]:
			if conditional is Dictionary and (not conditional.has("when") or kernel.check(conditional["when"], conditional_ctx)):
				extra.append_array(conditional.get("do", []))
		if not extra.is_empty():
			if not copied:
				out = card.duplicate(true)
			var conditional_ops: Array = (out.get("ops", []) as Array).duplicate()
			conditional_ops.append_array(extra)
			out["ops"] = conditional_ops
			out["condition_met"] = true
	return out

func resource_cost_of(card: Dictionary) -> Dictionary:
	var raw_cost = card.get("cost_resource", {})
	var resource_cost: Dictionary = raw_cost.duplicate(true) if raw_cost is Dictionary else {}
	var dragon_ball_cost := int(kernel.keyword_policy(card, {}, "dragon_ball_cost", 0))
	if dragon_ball_cost > 0:
		resource_cost["dragon_ball"] = maxi(int(resource_cost.get("dragon_ball", 0)), dragon_ball_cost)
	return resource_cost


func can_pay(pid: String, card: Dictionary, cost: int) -> bool:
	var unit: Dictionary = kernel.state.players[pid]
	if int(unit.get("energy", 0)) < cost:
		return false
	var resource_cost := resource_cost_of(card)
	var resources: Dictionary = unit.get("resources", {})
	for key in resource_cost.keys():
		if int(resources.get(str(key), 0)) < int(resource_cost[key]):
			return false
	return true

func card_playable(pid: String, card: Dictionary) -> bool:
	var controls: Dictionary = kernel.control_of(pid)
	if bool(controls.get("no_card", false)):
		kernel.state.log({"type": "PLAY_REJECTED", "player": pid, "reason": "silence"})
		return false
	if bool(card.get("unplayable", false)) or (card.get("tags", []) as Array).has("不可打出"):
		kernel.state.log({"type": "PLAY_REJECTED", "player": pid, "card": str(card.get("id", "")), "reason": "unplayable"})
		return false
	return true

func is_exhaust(card: Dictionary) -> bool:
	return bool(card.get("exhaust", false)) or (card.get("tags", []) as Array).has("消耗")

func cost_of(pid: String, card_or_id) -> int:
	var card: Dictionary = card_or_id if card_or_id is Dictionary else kernel.content.get_card(str(card_or_id))
	var base := int(card.get("cost", 0))
	if kernel.state == null or not kernel.state.players.has(pid):
		return maxi(0, base)
	var unit: Dictionary = kernel.state.players[pid]
	var flat := 0
	var multiplier := 1.0
	var tags: Array = card.get("tags", [])
	for modifier in unit.get("modifiers", []):
		var stat := str(modifier.get("stat", ""))
		var applies := stat == "card_cost"
		if not applies:
			for tag in tags:
				if stat == "card_cost:%s" % str(tag):
					applies = true
					break
		if not applies:
			continue
		if str(modifier.get("mode", "add")) == "mul":
			multiplier *= float(modifier.get("value", 1))
		else:
			flat += int(modifier.get("value", 0))
	var total := maxi(0, int(round(float(base + flat) * multiplier)))
	if bool(kernel.keyword_policy(card, {"source_id": pid, "owner_id": pid, "card": card, "state": kernel.state}, "half_cost", false)):
		total = int(ceil(float(total) / 2.0))
	return total

func card_needs_target(card: Dictionary) -> bool:
	var selector = card.get("target", "self")
	if selector is Dictionary:
		return str(selector.get("side", "any")) != "self"
	return str(selector) in ["selected", "target", "enemy", "other_ally", "all_enemies", "random_enemy", "nearest_enemy", "any_enemy"]
