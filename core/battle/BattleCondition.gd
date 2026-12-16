extends RefCounted
class_name BattleCondition
#
# 条件表达式：数据里的 when / filter 都走这里。
#
# 支持两种书写方式：
#   {"all": [cond, cond]} / {"any": [...]} / {"not": cond}
#   {"type": "hp_pct", "of": "target", "cmp": "<=", "value": 50}
#
# of 的取值：self（钩子拥有者）/ source（效果来源）/ target / candidate / 具体单位 id

static func check(cond, ctx: Dictionary, state, content = null, kernel = null) -> bool:
	if cond == null:
		return true
	if cond is Array:
		for c in cond:
			if not check(c, ctx, state, content, kernel):
				return false
		return true
	if not (cond is Dictionary) or (cond as Dictionary).is_empty():
		return true
	var c: Dictionary = cond
	if c.has("all"):
		for sub in c["all"]:
			if not check(sub, ctx, state, content, kernel):
				return false
		return true
	if c.has("any"):
		for sub in c["any"]:
			if check(sub, ctx, state, content, kernel):
				return true
		return false
	if c.has("not"):
		return not check(c["not"], ctx, state, content, kernel)

	var kind := str(c.get("type", "always"))
	match kind:
		"always":
			return true
		"owner_is_target":
			return str(ctx.get("owner_id", "")) == str(ctx.get("target_id", ""))
		"owner_is_source":
			return str(ctx.get("owner_id", "")) == str(ctx.get("source_id", ""))
		"owner_is_candidate":
			return str(ctx.get("owner_id", "")) == str(ctx.get("candidate_id", ""))
		"reactor_is_target":
			# 响应窗口用：这次响应者是不是这张卡原本的目标（「仅目标可以响应」）
			var who := str(ctx.get("player_id", ctx.get("owner_id", "")))
			return who != "" and who == str(ctx.get("target_id", ""))
		"hp_pct":
			var u := _unit(ctx, str(c.get("of", "self")))
			if u.is_empty():
				return false
			var pct := 0.0
			var max_hp := int(u.get("max_hp", 0))
			if max_hp > 0:
				pct = float(int(u.get("hp", 0))) * 100.0 / float(max_hp)
			return _cmp(pct, str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"hp":
			var u2 := _unit(ctx, str(c.get("of", "self")))
			return not u2.is_empty() and _cmp(float(u2.get("hp", 0)), str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"energy":
			var u3 := _unit(ctx, str(c.get("of", "self")))
			return not u3.is_empty() and _cmp(float(u3.get("energy", 0)), str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"shield":
			var u4 := _unit(ctx, str(c.get("of", "self")))
			return not u4.is_empty() and _cmp(float(u4.get("shield", 0)), str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"has_status":
			var u5 := _unit(ctx, str(c.get("of", "self")))
			if u5.is_empty():
				return false
			var statuses: Dictionary = u5.get("statuses", {})
			var sid := str(c.get("status", ""))
			var has := statuses.has(sid)
			return has if not c.has("negate") else not has
		"resource":
			var u6 := _unit(ctx, str(c.get("of", "self")))
			if u6.is_empty():
				return false
			var res: Dictionary = u6.get("resources", {})
			var val := float(res.get(str(c.get("resource", "")), 0))
			return _cmp(val, str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"card_tag":
			var card: Dictionary = ctx.get("card", {})
			return (card.get("tags", []) as Array).has(str(c.get("tag", "")))
		"last_card_is":
			if kernel == null:
				return false
			var who_last := str(ctx.get("owner_id", ctx.get("source_id", "")))
			var expected_last := _card_reference(c)
			if who_last == "" or expected_last == "":
				return false
			var actual_last := str(kernel.last_card_of(who_last))
			var last_matches := _card_id_or_name_matches(content, actual_last, expected_last)
			return last_matches != bool(c.get("negate", false))
		"played_this_turn":
			if kernel == null:
				return false
			var who_played := str(ctx.get("owner_id", ctx.get("source_id", "")))
			var expected_played := _card_reference(c)
			if who_played == "" or expected_played == "":
				return false
			var played_matches := bool(kernel.played_this_turn(who_played, expected_played))
			if not played_matches and state != null and state.players.has(who_played):
				var turn_limits: Dictionary = (state.players[who_played].get("limits", {}) as Dictionary).get("turn", {})
				for played_id in turn_limits.get("played", []):
					if _card_id_or_name_matches(content, str(played_id), expected_played):
						played_matches = true
						break
			return played_matches != bool(c.get("negate", false))
		"card_policy":
			# 卡牌词条声明的策略开关（no_response / instant / ignore_block / crit ...）
			if kernel == null:
				return false
			var pol := str(c.get("policy", ""))
			if pol == "":
				return false
			var card_p: Dictionary = ctx.get("card", {})
			return bool(kernel.keyword_policy(card_p, ctx, pol, false))
		"reacting":
			# 这张卡是不是作为响应打出的（升龙的「后手打出时生效」）
			return bool(ctx.get("reacting", false)) != bool(c.get("negate", false))
		"first_attack_card_this_turn":
			# 先制的条件：这张卡是不是我本回合打出的第一张攻击卡。
			# 计数在出牌后立刻 +1，所以第一张时正好是 1。
			var who0 := str(ctx.get("owner_id", ctx.get("source_id", "")))
			if state == null or not state.players.has(who0):
				return false
			var L0 = (state.players[who0].get("limits", {}) as Dictionary).get("turn", {})
			if not (L0 is Dictionary):
				return false
			return int((L0 as Dictionary).get("attack_cards", 0)) == 1
		"in_range":
			var from := _unit(ctx, str(c.get("from", "source")))
			var to := _unit(ctx, str(c.get("to", "target")))
			if from.is_empty() or to.is_empty():
				return false
			var limit := int(c.get("value", 0))
			if limit < 0:
				return true
			return state.distance(int(from.get("position", 0)), int(to.get("position", 0))) <= limit
		"alive_count":
			if state == null:
				return false
			var side := str(c.get("side", "enemy"))
			var owner_id := str(ctx.get("owner_id", ctx.get("source_id", "")))
			var ids: Array = []
			if side == "enemy":
				ids = state.enemies_of(owner_id)
			elif side == "ally":
				ids = state.allies_of(owner_id)
			else:
				ids = state.alive_ids()
			if c.has("team"):
				var t := int(c["team"])
				ids = ids.filter(func(x): return state.team_of(str(x)) == t)
			return _cmp(float(ids.size()), str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"round":
			return state != null and _cmp(float(state.round), str(c.get("cmp", ">=")), float(c.get("value", 0)))
		"has_trait":
			var u7 := _unit(ctx, str(c.get("of", "self")))
			return not u7.is_empty() and (u7.get("traits", []) as Array).has(str(c.get("trait", "")))
		_:
			return true

static func _card_reference(cond: Dictionary) -> String:
	return str(cond.get("card_id", cond.get("card_name", cond.get("card", cond.get("value", "")))))


static func _card_id_or_name_matches(content, actual_id: String, expected: String) -> bool:
	if actual_id == "" or expected == "":
		return false
	if actual_id == expected:
		return true
	if content == null:
		return false
	var definition: Dictionary = content.get_card(actual_id)
	return str(definition.get("name", "")) == expected


static func _unit(ctx: Dictionary, of: String) -> Dictionary:
	var state = ctx.get("state", null)
	if state == null:
		return {}
	var pid := ""
	match of:
		"self", "owner", "":
			pid = str(ctx.get("owner_id", ctx.get("source_id", "")))
		"source":
			pid = str(ctx.get("source_id", ""))
		"target":
			pid = str(ctx.get("target_id", ""))
		"candidate":
			pid = str(ctx.get("candidate_id", ""))
		_:
			pid = of
	if pid == "" or not state.players.has(pid):
		return {}
	return state.players[pid]

static func _cmp(a: float, op: String, b: float) -> bool:
	match op:
		"<": return a < b
		"<=": return a <= b
		">": return a > b
		">=": return a >= b
		"==", "=": return is_equal_approx(a, b)
		"!=": return not is_equal_approx(a, b)
		_:
			return a >= b
